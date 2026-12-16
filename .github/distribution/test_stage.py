# Run in the candidate worktree with Python >=3.11 and PyYAML.
import base64
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import yaml

script = Path(".github/distribution/stage.py").resolve()
version = "0.1.10"
with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    (root / "package.json").write_text(json.dumps({"version": version}))
    for key, feed, suffixes in [
        ("arm64", "latest-mac.yml", ["arm64-mac.zip", "arm64-mac.dmg"]),
        ("x64", "latest-mac.yml", ["x64-mac.zip", "x64-mac.dmg"]),
        ("windows", "latest.yml", ["win-x64-setup.exe"]),
        ("linux", "latest-linux.yml", ["linux-x86_64.AppImage"]),
    ]:
        folder = root / "inputs" / ("rc-" + key)
        folder.mkdir(parents=True)
        files = []
        for suffix in suffixes:
            p = folder / ("Aegis-" + version + "-" + suffix)
            data = suffix.encode()
            p.write_bytes(data)
            entry = {
                "url": p.name,
                "size": len(data),
                "sha512": base64.b64encode(hashlib.sha512(data).digest()).decode(),
            }
            files.append(entry)
            if key == "linux":
                entry["blockMapSize"] = 1
            else:
                Path(str(p) + ".blockmap").write_bytes(
                    gzip.compress(
                        json.dumps(
                            {
                                "version": "2",
                                "files": [
                                    {
                                        "offset": 0,
                                        "sizes": [len(data)],
                                        "checksums": ["digest"],
                                    }
                                ],
                            }
                        ).encode()
                    )
                )
        if key == "windows":
            (folder / "Aegis-0.1.10-win-x64-portable.exe").write_bytes(b"portable")
        (folder / feed).write_text(
            yaml.safe_dump(
                {
                    "version": version,
                    "files": files,
                    "path": files[0]["url"],
                    "sha512": files[0]["sha512"],
                    "releaseDate": "2026-12-15T00:00:00.000Z",
                }
            )
        )
    env = dict(os.environ, GITHUB_SHA="a" * 40, GITHUB_RUN_ID="123")

    def attempt(name, *, mode="check", error=None, **overrides):
        r = subprocess.run(
            [sys.executable, str(script), mode],
            cwd=root,
            check=False,
            env=dict(env, **overrides),
            capture_output=True,
            text=True,
        )
        if error:
            assert r.returncode and error in r.stderr, (name, r.stderr)
        else:
            assert r.returncode == 0, r.stderr
            assert len(json.loads(r.stdout)["sha256"]) == 15
        shutil.rmtree(root / "staged")
        print("PASS", name)

    attempt("seal 15", mode="seal")
    (root / "receipt").mkdir()
    shutil.move(root / "receipt.json", root / "receipt/receipt.json")
    attempt("replay 15")
    attempt("wrong SHA", GITHUB_SHA="b" * 40, error="candidate mismatch")
    attempt("wrong run", GITHUB_RUN_ID="124", error="candidate mismatch")
    for key, item, change, err in [
        ("arm64", "Aegis-0.1.10-arm64-mac.zip", None, "asset set"),
        ("x64", "Aegis-0.1.10-x64-mac.zip", lambda b: b[::-1], "hash "),
        ("x64", "Aegis-0.1.10-x64-mac.dmg.blockmap", lambda b: b"broken", "gzip"),
        (
            "windows",
            "Aegis-0.1.10-win-x64-portable.exe",
            lambda b: b"x",
            "candidate mismatch",
        ),
        (
            "linux",
            "latest-linux.yml",
            lambda b: b.replace(b"0.1.10", b"0.1.11"),
            "wrong version",
        ),
        (
            "arm64",
            "latest-mac.yml",
            lambda b: b.replace(b"arm64", b"x64"),
            "wrong urls",
        ),
    ]:
        p = root / "inputs" / ("rc-" + key) / item
        orig = p.read_bytes()
        if change:
            p.write_bytes(change(orig))
        else:
            p.unlink()
        attempt("reject " + item, error=err)
        p.write_bytes(orig)
