"""Assemble the exact update set offline. Never writes to a release provider."""

import base64
import gzip
import hashlib
import json
import os
import sys
from pathlib import Path


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def digest(path, algo):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, algo).digest()


def stage(root, out, version):
    import yaml

    prefix = f"Aegis-{version}-"
    out.mkdir()
    manifests = {}
    for key, feed, targets, extra in [
        ("x64", "latest-mac.yml", ["x64-mac.zip", "x64-mac.dmg"], []),
        ("arm64", "latest-mac.yml", ["arm64-mac.zip", "arm64-mac.dmg"], []),
        ("windows", "latest.yml", ["win-x64-setup.exe"], ["win-x64-portable.exe"]),
        ("linux", "latest-linux.yml", ["linux-x86_64.AppImage"], []),
    ]:
        folder = root / ("rc-" + key)
        data = yaml.safe_load((folder / feed).read_text())
        files = [prefix + f for f in targets]
        maps = [f + ".blockmap" for f in files if not f.endswith("AppImage")]
        binaries = files + maps + [prefix + f for f in extra]
        expected = set(binaries + [feed])
        require({p.name for p in folder.iterdir()} == expected, f"asset set {key}")
        require(str(data["version"]) == version, f"wrong version {key}")
        require(
            sorted(f["url"] for f in data["files"]) == sorted(files),
            f"wrong urls {key}",
        )
        require(data["path"] == files[0], f"wrong default {key}")
        for name in binaries:
            path = folder / name
            require(
                path.is_file() and not path.is_symlink() and path.stat().st_size, name
            )
            os.link(path, out / name)
        for f in data["files"]:
            path = folder / f["url"]
            size = path.stat().st_size
            require(f["size"] == size, f"size {path}")
            require(
                base64.b64encode(digest(path, "sha512")).decode() == f["sha512"],
                f"hash {path}",
            )
            if data["path"] == f["url"]:
                require(data["sha512"] == f["sha512"], f"default hash {path}")
            if maps:
                bm = json.loads(
                    gzip.decompress(Path(str(path) + ".blockmap").read_bytes())
                )
                require(
                    str(bm["version"]) == "2" and len(bm["files"]) == 1, "map format"
                )
                item = bm["files"][0]
                require(
                    item["offset"] == 0
                    and len(item["sizes"]) == len(item["checksums"])
                    and sum(item["sizes"]) == size
                    and min(item["sizes"]) > 0,
                    f"map {path}",
                )
            else:
                require(0 < f["blockMapSize"] < size, "missing AppImage blockmap")
        if feed in manifests:
            mac = manifests[feed]
            mac["files"].extend(data["files"])
            mac["files"].sort(key=lambda f: f["url"].endswith(".dmg"))
            mac["releaseDate"] = max(mac["releaseDate"], data["releaseDate"])
        else:
            manifests[feed] = data
            if feed != "latest-mac.yml":
                os.link(folder / feed, out / feed)
    (out / "latest-mac.yml").write_text(
        yaml.safe_dump(manifests["latest-mac.yml"], sort_keys=False)
    )
    files = {p.name: digest(p, "sha256").hex() for p in sorted(out.iterdir())}
    require(len(files) == 15, "missing distribution file")
    return {
        "sha": os.environ["GITHUB_SHA"],
        "run": os.environ["GITHUB_RUN_ID"],
        "version": version,
        "sha256": files,
    }


if __name__ == "__main__":
    version = json.loads(Path("package.json").read_text())["version"]
    result = stage(Path("inputs"), Path("staged"), version)
    if sys.argv[1] == "seal":
        Path("receipt.json").write_text(json.dumps(result, sort_keys=True, indent=2))
    elif sys.argv[1] == "check":
        require(
            result == json.loads(Path("receipt/receipt.json").read_text()),
            "candidate mismatch",
        )
    else:
        raise ValueError("invalid mode")
    print(json.dumps(result, indent=2))
