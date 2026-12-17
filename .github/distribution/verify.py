"""Check sealed rehearsal bytes without dispatching or authorizing a publication."""

import json
import os
import re
import time
from pathlib import Path

from candidate import (
    api,
    download,
    load_receipt,
    parse_source,
    rehearsal_snapshot,
    restore,
)
from stage import require, stage


def verify(env):
    started = time.monotonic()
    sha, version = env["EXPECTED_SHA"], env["VERSION"]
    require(
        env["INTENT"] == "verify"
        and re.fullmatch("[a-f0-9]{40}", sha)
        and api("git/ref/heads/master")["object"]["sha"] == sha,
        "expected a read-only check of the current master",
    )
    prefix = f"verify v{version} {sha} "
    require(env["CONFIRMATION"].startswith(prefix), "wrong verification confirmation")
    source = parse_source(env["CONFIRMATION"][len(prefix) :])
    ctx = {"sha": sha, "version": version, "compression": env["COMPRESSION"]}
    pin, current = rehearsal_snapshot(ctx, source)
    receipt = load_receipt(pin, current)
    print("Verified rehearsal", json.dumps(current, sort_keys=True), flush=True)
    download(current)
    restore(receipt)
    restored = time.monotonic()
    require(
        stage(Path("inputs"), Path("reassembled"), version) == receipt["sha256"],
        "reassembled update set differs from the receipt",
    )
    require(
        rehearsal_snapshot(ctx, source) == (pin, current)
        and api("git/ref/heads/master")["object"]["sha"] == sha,
        "rehearsal or master changed during verification",
    )
    print(
        "Verified 15 original release files",
        json.dumps(receipt["sha256"], sort_keys=True),
    )
    print(f"Restore including evidence and downloads: {restored - started:.2f}s")
    print(f"Total including stage and final checks: {time.monotonic() - started:.2f}s")


if __name__ == "__main__":
    verify(os.environ)
