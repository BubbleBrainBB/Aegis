"""Exercise the exact seal and delivery paths with small offline fixtures."""

import base64
import gzip
import hashlib
import json
import shutil
import tempfile
import zlib
from contextlib import chdir
from pathlib import Path

import yaml
from candidate import restore
from stage import stage


def fixtures():
    for key, feed, suffixes in [
        ("arm64", "latest-mac.yml", ["arm64-mac.zip", "arm64-mac.dmg"]),
        ("x64", "latest-mac.yml", ["x64-mac.zip", "x64-mac.dmg"]),
        ("windows", "latest.yml", ["win-x64-setup.exe"]),
        ("linux", "latest-linux.yml", ["linux-x86_64.AppImage"]),
    ]:
        folder = Path("inputs") / ("rc-" + key)
        folder.mkdir(parents=True)
        files = []
        for suffix in suffixes:
            p = folder / ("Aegis-0.1.10-" + suffix)
            data = suffix.encode()
            entry = {"url": p.name}
            bm = json.dumps(
                {
                    "version": "2",
                    "files": [
                        {"offset": 0, "sizes": [len(data)], "checksums": ["digest"]}
                    ],
                }
            ).encode()
            if key == "linux":
                raw = zlib.compress(bm, wbits=-15)
                data += raw + len(raw).to_bytes(4, "big")
                entry["blockMapSize"] = len(raw)
            else:
                Path(str(p) + ".blockmap").write_bytes(gzip.compress(bm))
            p.write_bytes(data)
            entry.update(
                size=len(data),
                sha512=base64.b64encode(hashlib.sha512(data).digest()).decode(),
            )
            files.append(entry)
        if key == "windows":
            (folder / "Aegis-0.1.10-win-x64-portable.exe").write_bytes(b"portable")
        (folder / feed).write_text(
            yaml.safe_dump(
                {
                    "version": "0.1.10",
                    "files": files,
                    "path": files[0]["url"],
                    "sha512": files[0]["sha512"],
                    "releaseDate": "2026-12-15T00:00:00.000Z",
                }
            )
        )


def check():
    fixtures()
    out = Path("staged")
    hashes = stage(Path("inputs"), out, "0.1.10")
    receipt = {"mac": (out / "latest-mac.yml").read_text(), "sha256": hashes}
    mac = yaml.safe_load(receipt["mac"])
    assert [f["url"].split("-")[2] for f in mac["files"]] == [
        "x64",
        "arm64",
        "x64",
        "arm64",
    ]
    assert len(hashes) == 15
    shutil.rmtree(out)
    restore(receipt)
    shutil.rmtree(out)
    print("PASS seal and restore 15 original assets")
    for key, item, change, error in [
        ("arm64", "Aegis-0.1.10-arm64-mac.zip", None, "asset set"),
        ("x64", "Aegis-0.1.10-x64-mac.zip", lambda b: b[::-1], "hash "),
        ("x64", "Aegis-0.1.10-x64-mac.dmg.blockmap", lambda _: b"broken", "gzip"),
        ("windows", "Aegis-0.1.10-win-x64-portable.exe", lambda _: b"x", "file digest"),
        (
            "linux",
            "latest-linux.yml",
            lambda b: b.replace(b"0.1.10", b"0.1.11"),
            "wrong version",
        ),
        (
            "linux",
            "latest-linux.yml",
            lambda b: yaml.safe_dump(
                {
                    **yaml.safe_load(b),
                    "files": [{**yaml.safe_load(b)["files"][0], "blockMapSize": 1}],
                }
            ).encode(),
            "map length",
        ),
        (
            "arm64",
            "latest-mac.yml",
            lambda b: b.replace(b"arm64", b"x64"),
            "wrong urls",
        ),
    ]:
        p = Path("inputs") / ("rc-" + key) / item
        original = p.read_bytes()
        if change:
            p.write_bytes(change(original))
        else:
            p.unlink()
        try:
            if error == "file digest":
                restore(receipt)
            else:
                stage(Path("inputs"), out, "0.1.10")
        except (ValueError, gzip.BadGzipFile) as exc:
            assert error in str(exc), exc
        else:
            raise AssertionError(item)
        print("PASS reject", item, error)
        shutil.rmtree(out)
        p.write_bytes(original)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as work, chdir(work):
        check()
