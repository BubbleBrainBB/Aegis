"""Read only the pinned Actions jobs and their immutable artifacts for this rehearsal."""

import hashlib
import json
import subprocess
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def require(ok, name):
    if not ok:
        raise RuntimeError(name)


source = "010e384afcba98611e149856bd0165455b9d45f1"
require(
    subprocess.check_output(["git", "rev-parse", "HEAD"]).decode().strip() == source,
    "source",
)
pin = json.loads(Path("../audit/pins.json").read_text())
require(pin["source"] == source, "unexpected checkout")
api = "repos/BubbleBrainBB/Aegis/actions/"
tests = ["Test & Build (Linux)"] + [
    f"Test (macOS, shard {idx}/3)" for idx in range(1, 4)
]
keys = ["windows", "linux", "arm64", "x64"]
require(
    set(pin["jobs"]) == set(tests + [f"Package ({k})" for k in keys]), "wrong matrix"
)
require(set(pin["archives"]) == set(keys), "incomplete set")


def get(path):
    return json.loads(subprocess.check_output(["gh", "api", api + path]))


def check(name):
    selected = pin["jobs"][name]
    job = get("jobs/" + str(selected["id"]))
    require(
        job["name"] == name
        and job["run_id"] == selected["run"]
        and job["head_sha"] == selected["workflow_sha"]
        and job["conclusion"] == "success",
        name,
    )
    passed = {s["name"] for s in job["steps"] if s["conclusion"] == "success"}
    # Recovered jobs check out the same immutable source and verify git rev-parse HEAD.
    # Their workflow commits differ. Pin each audited workflow SHA and job ID as well.
    require(job["head_sha"] == source or "Verify selected commit" in passed, "checkout")
    if name in tests:
        require("Test" in passed, "missing full test")
        if name == "Test & Build (Linux)":
            require("Build (Vite + TS)" in passed, "missing Linux build")
    else:
        require(
            {"Build (Vite + TS)", "Upload build artifacts"} <= passed, "no artifact"
        )
        if name in ["Package (linux)", "Package (windows)"]:
            require("Package (electron-builder)" in passed, "missing package")
        if name in ["Package (arm64)", "Package (x64)"]:
            require(
                {
                    "Verify macOS signature and notarization",
                    "Verify signed update ZIP and disk image",
                    "Package (electron-builder, signed + notarized)",
                }
                <= passed,
                "mac gate",
            )
    print("checked", name, job["html_url"], flush=True)


def fetch(key):
    selected = pin["archives"][key]
    meta = get("artifacts/" + str(selected["id"]))
    run = pin["jobs"][f"Package ({key})"]["run"]
    require(
        meta["name"] == "rc-" + key
        and meta["workflow_run"]["id"] == run
        and not meta["expired"]
        and meta["digest"] == selected["digest"],
        "archive identity " + key,
    )
    with tempfile.TemporaryFile() as buf:
        subprocess.run(
            ["gh", "api", api + "artifacts/" + str(meta["id"]) + "/zip"],
            stdout=buf,
            check=True,
        )
        buf.seek(0)
        require(
            "sha256:" + hashlib.file_digest(buf, "sha256").hexdigest()
            == selected["digest"],
            key,
        )
        with zipfile.ZipFile(buf) as archive:
            names = archive.namelist()
            require(
                all(n not in ("", ".", "..") and Path(n).name == n for n in names)
                and len(names) == len(set(names)),
                "unsafe path",
            )
            archive.extractall(Path("inputs") / meta["name"])
    print("verified", key, meta["id"], meta["digest"], flush=True)


with ThreadPoolExecutor(4) as pool:
    list(pool.map(check, pin["jobs"]))
    list(pool.map(fetch, keys))
