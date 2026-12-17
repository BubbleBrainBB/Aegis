"""Only used by the protected production job. Never replace a tag or clobber an asset."""

import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from candidate import REPO, api, require, semver


def check_new(version):
    latest = api("releases/latest")["tag_name"]
    require(
        latest.startswith("v") and semver(latest[1:]) < semver(version),
        "not newer than Latest",
    )
    for release in api("releases?per_page=100"):
        tag = release["tag_name"]
        if not release["draft"] and not release["prerelease"] and tag.startswith("v"):
            require(
                semver(tag[1:]) < semver(version), "already published or superseded"
            )


def upload(release_id, file):
    url = f"https://uploads.github.com/repos/{REPO}/releases/{release_id}/assets?name={file.name}"
    with file.open("rb") as stream:
        request = urllib.request.Request(
            url,
            data=stream,
            method="POST",
            headers={
                "Authorization": "Bearer " + os.environ["GH_TOKEN"],
                "Content-Type": "application/octet-stream",
                "Content-Length": str(file.stat().st_size),
            },
        )
        with urllib.request.urlopen(request, timeout=180) as response:
            require(response.status == 201, "upload failed")


def missing(release, expected):
    actual = {}
    for asset in release["assets"]:
        key = asset["name"]
        require(
            key in expected
            and key not in actual
            and asset["state"] == "uploaded"
            and asset["digest"] == "sha256:" + expected[key],
            f"unexpected or corrupt asset: {key}",
        )
        actual[key] = asset["digest"]
    return sorted(set(expected) - set(actual))


def tag_exists(tag, sha, marker):
    target = "refs/tags/" + tag
    matches = [r for r in api("git/matching-refs/tags/" + tag) if r["ref"] == target]
    if not matches:
        return False
    obj = matches[0]["object"]
    require(obj["type"] == "tag", "foreign lightweight tag")
    annotation = api("git/tags/" + obj["sha"])
    require(
        annotation["object"]["type"] == "commit"
        and annotation["object"]["sha"] == sha
        and annotation["tag"] == tag
        and annotation["message"].strip() == marker,
        "foreign tag",
    )
    return True


def publish(ctx, hashes, folder, digest, *, recheck=None):
    require(
        ctx["intent"] in ("publish", "promote") and len(hashes) == 15, "production only"
    )
    if ctx["intent"] == "promote":
        require(
            recheck is not None
            and digest == "sha256:" + ctx["authorization"]["source"]["digest"],
            "promotion requires a pinned rehearsal",
        )
        recheck()
    version, sha = ctx["version"], ctx["sha"]
    tag = "v" + version
    marker = f"<!-- Aegis {sha} run {ctx['run']} receipt {digest} -->"
    existing = [r for r in api("releases?per_page=100") if r["tag_name"] == tag]
    require(len(existing) <= 1, "multiple matching releases")
    tagged = tag_exists(tag, sha, marker)
    if existing:
        release = existing[0]
        require(
            marker in (release["body"] or "")
            and release["target_commitish"] == sha
            and not release["prerelease"],
            "foreign release",
        )
        if not release["draft"]:
            require(tagged and not missing(release, hashes), "published assets differ")
            print("Already published", release["html_url"])
            return
    else:
        require(not tagged, "orphan tag")
        check_new(version)
        notes = api(
            "releases/generate-notes", {"tag_name": tag, "target_commitish": sha}
        )
        release = api(
            "releases",
            {
                "tag_name": tag,
                "target_commitish": sha,
                "name": "Aegis " + tag,
                "body": notes["body"] + "\n\n" + marker,
                "draft": True,
            },
        )
    require(release["draft"], "expected a draft")
    endpoint = "releases/" + str(release["id"])
    with ThreadPoolExecutor(5) as pool:
        list(
            pool.map(
                lambda name: upload(release["id"], folder / name),
                missing(release, hashes),
            )
        )
    if ctx["intent"] == "promote":
        recheck()
    draft = api(endpoint)
    require(
        draft["draft"]
        and draft["tag_name"] == tag
        and draft["target_commitish"] == sha
        and marker in draft["body"]
        and not draft["prerelease"]
        and not missing(draft, hashes),
        "draft changed or incomplete",
    )
    check_new(version)
    if not tagged:
        annotated = api(
            "git/tags", {"tag": tag, "message": marker, "object": sha, "type": "commit"}
        )
        api("git/refs", {"ref": "refs/tags/" + tag, "sha": annotated["sha"]})
    require(tag_exists(tag, sha, marker), "unverified tag")
    published = api(endpoint, {"draft": False, "make_latest": "true"}, method="PATCH")
    require(
        not published["draft"]
        and not published["prerelease"]
        and published["target_commitish"] == sha
        and marker in published["body"]
        and published["tag_name"] == tag
        and tag_exists(tag, sha, marker)
        and not missing(published, hashes),
        "check public release",
    )
    print(published["html_url"])
