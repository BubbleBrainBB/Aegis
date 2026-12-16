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


def snapshot(context, receipt_attempt=None):
    endpoint = "actions/runs/" + context["run"]
    current = api(endpoint + "/jobs?filter=latest&per_page=100")["jobs"]
    if receipt_attempt and receipt_attempt != os.environ["GITHUB_RUN_ATTEMPT"]:
        previous = api(f"{endpoint}/attempts/{receipt_attempt}/jobs?per_page=100")[
            "jobs"
        ]
        jobs = carried_jobs(current, previous, context)
    else:
        jobs = jobs_for(current, context["sha"], context["run"])
    rows = api(endpoint + "/artifacts?per_page=100")["artifacts"]
    archives = {}
    for meta in rows:
        if not meta["name"].startswith("rc-"):
            continue
        key = meta["name"][3:]
        require(key in KEYS and key not in archives, "duplicate or unknown archive")
        archives[key] = archive_pin(meta, context, datetime.now(UTC))
    require(set(archives) == set(KEYS), "incomplete archives")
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


def authorization(ctx, env, event, run, now):
    """GitHub owns the sender, original actor and latest retry actor, never inputs."""
    owner = REPO.split("/")[0]
    require(
        event["sender"]["id"]
        == run["actor"]["id"]
        == run["triggering_actor"]["id"]
        == OWNER
        and env["GITHUB_ACTOR_ID"] == str(OWNER)
        and env["GITHUB_ACTOR"] == env["GITHUB_TRIGGERING_ACTOR"] == owner
        and event["repository"]["owner"]["id"] == OWNER
        and event["repository"]["id"] == run["repository"]["id"] == REPOSITORY,
        "only the repository owner may dispatch or retry",
    )
    require(
        str(run["id"]) == ctx["run"]
        and str(run["run_attempt"]) == env["GITHUB_RUN_ATTEMPT"]
        and run["event"] == "workflow_dispatch"
        and run["workflow_id"] == WORKFLOW
        and run["path"] == PATH
        and env["GITHUB_WORKFLOW_REF"] == f"{REPO}/{PATH}@refs/heads/master"
        and run["head_branch"] == "master"
        and run["head_sha"] == env["GITHUB_WORKFLOW_SHA"] == ctx["sha"],
        "unexpected workflow or run",
    )
    inputs = event["inputs"]
    confirmation = f"{ctx['intent']} v{ctx['version']} {ctx['sha']}"
    require(
        all(
            inputs[key] == ctx[key]
            for key in ("intent", "sha", "version", "compression")
        )
        and inputs.get("confirmation") == confirmation,
        "confirmation must match intent, version and full SHA",
    )
    require(
        timedelta(0)
        <= now - datetime.fromisoformat(run["created_at"])
        < timedelta(days=5),
        "dispatch expired or invalid",
    )
    return {
        "confirmation": confirmation,
        "owner_id": OWNER,
        "repository_id": REPOSITORY,
        "workflow_id": WORKFLOW,
        "ref": env["GITHUB_REF"],
        "created_at": run["created_at"],
        "environment_id": ENVIRONMENTS[ctx["intent"]][1],
    }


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


def deliver(context):
    pin = archive_pin(
        api("actions/artifacts/" + os.environ["RECEIPT"]),
        context,
        datetime.now(UTC),
    )
    require(
        re.fullmatch(r"receipt-[1-9][0-9]*", pin["name"])
        and pin["digest"] == "sha256:" + os.environ["DIGEST"],
        "unsealed receipt",
    )
    fetch(pin)
    receipt = json.loads((Path("inputs") / pin["name"] / "receipt.json").read_text())
    current = snapshot(context, pin["name"].removeprefix("receipt-"))
    verify_receipt(receipt, current)
    download(current)
    folder = restore(receipt)
    print(
        "Verified 15 original release files",
        json.dumps(receipt["sha256"], sort_keys=True),
        flush=True,
    )
    if context["intent"] == "publish":
        from publish import publish

        publish(context, receipt["sha256"], folder, pin["digest"])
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
        if ctx["intent"] == "publish":
            from publish import check_new

            check_new(ctx["version"])
    elif command == "seal":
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
        require(command == ctx["intent"], "wrong delivery job")
        deliver(ctx)


if __name__ == "__main__":
    main(sys.argv[1])
