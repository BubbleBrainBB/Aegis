"""Authorize a master dispatch, seal after all gates, then verify the same bytes."""

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path

from stage import digest, require

REPO = "BubbleBrainBB/Aegis"
API = f"repos/{REPO}/"
OWNER = 108770159
REPOSITORY = 1134205792
WORKFLOW = 224144298
PATH = ".github/workflows/release.yml"
ENVIRONMENTS = {
    "publish": ("aegis-release", 30928668949),
    "rehearse": ("aegis-release-check", 30983424293),
}
ENVIRONMENTS["promote"] = ENVIRONMENTS["publish"]
KEYS = ("arm64", "x64", "windows", "linux")
TESTS = ["Test & Build (Linux)"] + [f"Test (macOS, shard {i}/3)" for i in range(1, 4)]


def api(path, body=None, method="POST"):
    args = ["gh", "api", API + path]
    if body is not None:
        args += ["--method", method, "--input", "-"]
    return json.loads(
        subprocess.check_output(
            args, input=json.dumps(body).encode() if body is not None else None
        )
    )


def semver(version):
    require(
        re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", version),
        "stable version required",
    )
    return tuple(map(int, version.split(".")))


def identity(env, checkout, pkg, lock):
    require(
        env["GITHUB_REPOSITORY"] == REPO
        and env["GITHUB_EVENT_NAME"] == "workflow_dispatch"
        and env["GITHUB_REF"] == "refs/heads/master",
        "not a master dispatch",
    )
    version = env["VERSION"]
    semver(version)
    require(
        pkg["version"] == lock["version"] == lock["packages"][""]["version"] == version,
        "version mismatch",
    )
    require(
        re.fullmatch("[a-f0-9]{40}", checkout)
        and env["EXPECTED_SHA"] == env["GITHUB_SHA"] == checkout,
        "source mismatch",
    )
    require(
        env["INTENT"] in ENVIRONMENTS and env["COMPRESSION"] in ("hybrid", "maximum"),
        "invalid request",
    )
    return {
        "sha": checkout,
        "version": version,
        "run": env["GITHUB_RUN_ID"],
        "intent": env["INTENT"],
        "compression": env["COMPRESSION"],
    }


def jobs_for(rows, sha, run):
    expected = set(TESTS + [f"Package ({k})" for k in KEYS])
    jobs = {}
    for job in rows:
        name = job["name"].split(" / ")[-1]
        if name not in expected:
            continue
        require(
            name not in jobs
            and job["head_sha"] == sha
            and str(job["run_id"]) == run
            and job["conclusion"] == "success",
            f"job failed or changed: {name}",
        )
        passed = {s["name"] for s in job["steps"] if s["conclusion"] == "success"}
        gates = {"Verify selected commit"}
        if name in TESTS:
            gates.add("Test")
            if name == TESTS[0]:
                gates.update(["Build (Vite + TS)", "Test release safeguards"])
        else:
            gates.update(["Upload build artifacts", "Build (Vite + TS)"])
            if name in ("Package (arm64)", "Package (x64)"):
                gates.update(
                    [
                        "Package (electron-builder, signed + notarized)",
                        "Verify macOS signature and notarization",
                        "Verify signed update ZIP and disk image",
                    ]
                )
            else:
                gates.update(
                    [
                        "Package (electron-builder)",
                        "Verify Windows application architecture"
                        if name == "Package (windows)"
                        else "Verify Linux architecture",
                    ]
                )
        require(gates <= passed, f"missing gate in {name}: {gates - passed}")
        jobs[name] = job["id"]
    require(set(jobs) == expected, f"missing jobs: {expected - set(jobs)}")
    return jobs


def archive_pin(meta, context, now):
    source = meta["workflow_run"]
    require(
        str(source["id"]) == context["run"]
        and source["repository_id"] == source["head_repository_id"] == REPOSITORY
        and source["head_sha"] == context["sha"]
        and source["head_branch"] == "master",
        "archive source",
    )
    require(
        not meta["expired"] and datetime.fromisoformat(meta["expires_at"]) > now,
        "archive expired",
    )
    require(re.fullmatch("sha256:[a-f0-9]{64}", meta["digest"]), "missing digest")
    return {k: meta[k] for k in ("id", "digest", "name", "expires_at")}


def carried_jobs(current, original, context):
    # GitHub creates new IDs even for successful jobs copied to a later attempt.
    # Validate both attempts and compare execution evidence before using the original IDs.
    latest = jobs_for(current, context["sha"], context["run"])
    pinned = jobs_for(original, context["sha"], context["run"])

    def evidence(rows, ids):
        keys = ("name", "started_at", "completed_at", "steps")
        return {
            row["name"]: [row[key] for key in keys]
            for row in rows
            if row["id"] in ids.values()
        }

    require(
        evidence(current, latest) == evidence(original, pinned),
        "job execution changed since sealing",
    )
    return pinned


def page(path, key):
    result = api(path)
    require(result["total_count"] == len(result[key]), "incomplete GitHub response")
    return result[key]


def snapshot(context, receipt_attempt=None, *, rows=None, attempt=None):
    endpoint = "actions/runs/" + context["run"]
    current = (
        rows
        if rows is not None
        else page(endpoint + "/jobs?filter=latest&per_page=100", "jobs")
    )
    if receipt_attempt and receipt_attempt != (
        attempt or os.environ["GITHUB_RUN_ATTEMPT"]
    ):
        previous = page(
            f"{endpoint}/attempts/{receipt_attempt}/jobs?per_page=100", "jobs"
        )
        jobs = carried_jobs(current, previous, context)
    else:
        jobs = jobs_for(current, context["sha"], context["run"])
    rows = page(endpoint + "/artifacts?per_page=100", "artifacts")
    archives = {}
    for meta in rows:
        if not meta["name"].startswith("rc-"):
            continue
        key = meta["name"][3:]
        require(key in KEYS and key not in archives, "duplicate or unknown archive")
        archives[key] = archive_pin(meta, context, datetime.now(UTC))
    require(
        set(archives) == set(KEYS)
        and len({pin["id"] for pin in archives.values()}) == len(KEYS),
        "incomplete or repeated archives",
    )
    return {**context, "jobs": jobs, "archives": archives}


def unpack(stream, pin, folder):
    stream.seek(0)
    require(
        "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest() == pin["digest"],
        "archive digest",
    )
    with zipfile.ZipFile(stream) as archive:
        names = archive.namelist()
        require(
            len(names) == len(set(names))
            and all(re.fullmatch("[a-zA-Z0-9][a-zA-Z0-9._-]*", n) for n in names),
            "unsafe archive",
        )
        if pin["name"].startswith("receipt-"):
            require(names == ["receipt.json"], "receipt contents")
        archive.extractall(folder)


def fetch(pin):
    with tempfile.TemporaryFile() as stream:
        subprocess.run(
            ["gh", "api", API + f"actions/artifacts/{pin['id']}/zip"],
            stdout=stream,
            check=True,
        )
        unpack(stream, pin, Path("inputs") / pin["name"])
    print("Verified", pin["name"], pin["id"], pin["digest"], flush=True)


def download(snapshot):
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(fetch, snapshot["archives"].values()))


def dispatch(ctx, run, attempt, now):
    """Reconstruct authorization from GitHub, never from a downloaded receipt."""
    require(
        str(run["id"]) == ctx["run"]
        and str(run["run_attempt"]) == attempt
        and run["actor"]["id"] == run["triggering_actor"]["id"] == OWNER
        and run["repository"]["id"] == REPOSITORY
        and run["event"] == "workflow_dispatch"
        and run["workflow_id"] == WORKFLOW
        and run["path"] == PATH
        and run["head_branch"] == "master"
        and run["head_sha"] == ctx["sha"],
        "unexpected workflow or run",
    )
    require(
        timedelta(0)
        <= now - datetime.fromisoformat(run["created_at"])
        < timedelta(days=5),
        "dispatch expired or invalid",
    )
    return {
        "confirmation": f"{ctx['intent']} v{ctx['version']} {ctx['sha']}",
        "owner_id": OWNER,
        "repository_id": REPOSITORY,
        "workflow_id": WORKFLOW,
        "ref": "refs/heads/master",
        "created_at": run["created_at"],
        "environment_id": ENVIRONMENTS[ctx["intent"]][1],
    }


def parse_source(token):
    require(
        re.fullmatch(r"(?:[1-9][0-9]{0,19}/){3}[0-9a-f]{64}", token),
        "invalid promotion pin",
    )
    source, attempt, receipt, digest = token.split("/")
    return {
        "run": source,
        "attempt": attempt,
        "receipt": receipt,
        "digest": digest,
    }


def authorization(ctx, env, event, run, now):
    owner = REPO.split("/")[0]
    require(
        event["sender"]["id"] == event["repository"]["owner"]["id"] == OWNER
        and event["repository"]["id"] == REPOSITORY
        and env["GITHUB_ACTOR_ID"] == str(OWNER)
        and env["GITHUB_ACTOR"] == env["GITHUB_TRIGGERING_ACTOR"] == owner
        and env["GITHUB_REF"] == "refs/heads/master"
        and env["GITHUB_WORKFLOW_REF"] == f"{REPO}/{PATH}@refs/heads/master"
        and env["GITHUB_WORKFLOW_SHA"] == ctx["sha"],
        "only the repository owner may dispatch or retry on master",
    )
    auth = dispatch(ctx, run, env["GITHUB_RUN_ATTEMPT"], now)
    inputs = event["inputs"]
    if ctx["intent"] == "promote":
        # The owner's confirmation pins the exact successful attempt and immutable ZIP.
        token = inputs["confirmation"].split(" ")[-1]
        auth["source"] = parse_source(token)
        require(auth["source"]["run"] != ctx["run"], "self promotion")
        auth["confirmation"] += " " + token
    require(
        all(
            inputs[key] == ctx[key]
            for key in ("intent", "sha", "version", "compression")
        )
        and inputs.get("confirmation") == auth["confirmation"],
        "confirmation must match intent, version, full SHA and source",
    )
    return auth


def verify_environment(intent):
    name, expected_id = ENVIRONMENTS[intent]
    endpoint = "environments/" + name
    settings = api(endpoint)
    policies = api(endpoint + "/deployment-branch-policies")
    require(
        settings["id"] == expected_id
        and settings["name"] == name
        and settings["can_admins_bypass"] is False
        and settings["deployment_branch_policy"]["custom_branch_policies"] is True
        and policies["total_count"] == 1
        and [(p["type"], p["name"]) for p in policies["branch_policies"]]
        == [("branch", "master")],
        "unexpected release environment or deployment scope",
    )


def authorize(ctx, command):
    run = api("actions/runs/" + ctx["run"])
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    auth = authorization(ctx, os.environ, event, run, datetime.now(UTC))
    verify_environment(ctx["intent"])
    bound = {**ctx, "authorization": auth}
    encoded = json.dumps(bound, sort_keys=True, separators=(",", ":")).encode()
    fingerprint = hashlib.sha256(encoded).hexdigest()
    if command == "select":
        require(
            api("git/ref/heads/master")["object"]["sha"] == ctx["sha"], "master moved"
        )
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print("authorization=" + fingerprint, file=output)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
            print(
                "Owner dispatch",
                fingerprint,
                "\n~~~json",
                json.dumps(bound, indent=2),
                "~~~",
                sep="\n",
                file=summary,
            )
    else:
        require(
            fingerprint == os.environ["AUTHORIZATION"], "dispatch authorization changed"
        )
    print(
        "Verified owner dispatch",
        fingerprint,
        "attempt",
        run["run_attempt"],
        flush=True,
    )
    return bound


def verify_receipt(receipt, current):
    require(receipt["candidate"] == current, "authorized candidate changed")
    require(len(receipt["sha256"]) == 15, "missing hashes")


def restore(receipt):
    # The write-capable job never runs builder, installs dependencies or executes archive contents.
    out = Path("staged")
    out.mkdir()
    for key in KEYS:
        for p in (Path("inputs") / ("rc-" + key)).iterdir():
            if p.name != "latest-mac.yml":
                os.link(p, out / p.name)
    (out / "latest-mac.yml").write_text(receipt["mac"])
    hashes = {p.name: digest(p, "sha256").hex() for p in out.iterdir()}
    require(hashes == receipt["sha256"], "file digest mismatch")
    return out


def receipt_pin(context, ident, digest):
    pin = archive_pin(api("actions/artifacts/" + ident), context, datetime.now(UTC))
    require(
        str(pin["id"]) == ident
        and re.fullmatch(r"receipt-[1-9][0-9]*", pin["name"])
        and pin["digest"] == "sha256:" + digest,
        "unsealed receipt",
    )
    return pin


def source_snapshot(context):
    """A promotion needs the rehearsal's authorization AND a fresh production one."""
    require(context["intent"] == "promote", "not a promotion")
    return rehearsal_snapshot(context, context["authorization"]["source"])


def rehearsal_snapshot(context, source):
    attempt = source["attempt"]
    ctx = {k: context[k] for k in ("sha", "version", "compression")}
    ctx.update(run=source["run"], intent="rehearse")
    endpoint = "actions/runs/" + ctx["run"]
    run = api(endpoint)
    ctx["authorization"] = dispatch(ctx, run, attempt, datetime.now(UTC))
    sha = ctx["sha"]
    require(
        run["head_repository"]["id"] == REPOSITORY
        and run["status"] == "completed"
        and run["conclusion"] == "success"
        and run["display_title"] == f"rehearse Aegis v{ctx['version']} at {sha}"
        and run["referenced_workflows"]
        == [
            {
                "path": f"{REPO}/.github/workflows/full-tests.yml@{sha}",
                "ref": "refs/heads/master",
                "sha": sha,
            }
        ],
        "expected a completed master rehearsal with the selected full tests",
    )
    verify_environment("rehearse")
    pin = receipt_pin(ctx, source["receipt"], source["digest"])
    sealed = pin["name"].removeprefix("receipt-")
    require(int(sealed) <= int(attempt), "future receipt")
    rows = page(f"{endpoint}/attempts/{attempt}/jobs?per_page=100", "jobs")
    require(len({row["id"] for row in rows}) == len(rows), "duplicate source job")
    matrix = {f"test / {test}" for test in TESTS} | {f"Package ({k})" for k in KEYS}
    gates = {
        "select": {"Verify owner dispatch, master commit, version and intent"},
        "seal": {
            "Validate exact jobs, archives and update files",
            "Record sealed delivery",
        },
        f"rehearse verified receipt {pin['id']}": {
            "Verify dispatch and deliver exact files",
            "Bind the upgrade test to the verified bytes",
        },
        "upgrade": {"Install v0.1.9 and update from loopback only"},
    }
    for job in rows:
        name = job["name"]
        require(
            str(job["run_id"]) == ctx["run"]
            and str(job["run_attempt"]) == attempt
            and job["head_sha"] == sha,
            "different source job",
        )
        # GitHub lists inactive jobs too. Older rehearsals predate verify.
        if name == "verify" or name.startswith("publish verified receipt "):
            require(job["conclusion"] == "skipped", f"unexpected active job: {name}")
        elif name in gates:
            passed = {
                step["name"] for step in job["steps"] if step["conclusion"] == "success"
            }
            require(
                job["conclusion"] == "success" and gates.pop(name) <= passed,
                f"source gate failed: {name}",
            )
        else:
            require(name in matrix, f"unexpected source job: {name}")
    require(not gates, f"missing source gates: {list(gates)}")
    return pin, snapshot(ctx, sealed, rows=rows, attempt=attempt)


def load_receipt(pin, current):
    fetch(pin)
    receipt = json.loads((Path("inputs") / pin["name"] / "receipt.json").read_text())
    verify_receipt(receipt, current)
    return receipt


def deliver(context):
    if context["intent"] == "promote":
        pin, current = source_snapshot(context)
    else:
        pin = receipt_pin(context, os.environ["RECEIPT"], os.environ["DIGEST"])
        current = snapshot(context, pin["name"].removeprefix("receipt-"))
    receipt = load_receipt(pin, current)
    download(current)
    folder = restore(receipt)
    print(
        "Verified 15 original release files",
        json.dumps(receipt["sha256"], sort_keys=True),
        flush=True,
    )
    if context["intent"] in ("publish", "promote"):
        from publish import publish

        def recheck():
            if context["intent"] == "promote":
                require(source_snapshot(context) == (pin, current), "rehearsal changed")
                require(
                    api("git/ref/heads/master")["object"]["sha"] == context["sha"],
                    "master moved",
                )

        publish(context, receipt["sha256"], folder, pin["digest"], recheck=recheck)
    else:
        print("Read-only rehearsal complete. No tag or release writes.")


def main(command):
    checkout = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    ctx = identity(
        os.environ,
        checkout,
        json.loads(Path("package.json").read_text()),
        json.loads(Path("package-lock.json").read_text()),
    )
    ctx = authorize(ctx, command)
    print(json.dumps(ctx), flush=True)
    if command == "select":
        if ctx["intent"] in ("publish", "promote"):
            from publish import check_new

            check_new(ctx["version"])
            if ctx["intent"] == "promote":
                pin, current = source_snapshot(ctx)
                load_receipt(pin, current)
                with open(os.environ["GITHUB_OUTPUT"], "a") as output:
                    print("receipt=" + str(pin["id"]), file=output)
    elif command == "seal":
        require(ctx["intent"] != "promote", "cannot reseal a promotion")
        from stage import stage

        current = snapshot(ctx)
        download(current)
        result = stage(Path("inputs"), Path("staged"), ctx["version"])
        receipt = {
            "candidate": current,
            "sha256": result,
            "mac": Path("staged/latest-mac.yml").read_text(),
        }
        Path("receipt.json").write_text(
            json.dumps(receipt, sort_keys=True, indent=2) + "\n"
        )
    else:
        expected = "publish" if ctx["intent"] == "promote" else ctx["intent"]
        require(command == expected, "wrong delivery job")
        deliver(ctx)


if __name__ == "__main__":
    main(sys.argv[1])
