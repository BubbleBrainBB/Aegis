"""Small offline policy and simulated GitHub tests. Never require credentials."""

import hashlib
import io
import tempfile
import unittest
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

import candidate as c
import publish as p
import yaml

SHA = "a" * 40
CTX = {
    "run": "42",
    "sha": SHA,
    "version": "0.2.0",
    "compression": "hybrid",
    "intent": "publish",
}
NOW = datetime(2026, 1, 1, tzinfo=UTC)


class Gates(unittest.TestCase):
    def test_scope(self):
        env = {
            "GITHUB_REPOSITORY": c.REPO,
            "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_REF": "refs/heads/master",
            "GITHUB_RUN_ID": "42",
            "EXPECTED_SHA": SHA,
            "GITHUB_SHA": SHA,
            "VERSION": "0.2.0",
            "INTENT": "publish",
            "COMPRESSION": "hybrid",
        }
        pkg = {"version": "0.2.0"}
        lock = {**pkg, "packages": {"": pkg}}
        self.assertEqual(c.identity(env, SHA, pkg, lock), CTX)
        for k, value in {
            "GITHUB_REF": "refs/tags/v0.2.0",
            "GITHUB_REPOSITORY": "fork/Aegis",
            "GITHUB_EVENT_NAME": "push",
            "GITHUB_SHA": "0" * 40,
            "EXPECTED_SHA": "b" * 40,
            "VERSION": "0.1.9",
            "INTENT": "other",
            "COMPRESSION": "other",
        }.items():
            with self.subTest(k=k), self.assertRaises(ValueError):
                c.identity({**env, k: value}, SHA, pkg, lock)
        with self.assertRaises(ValueError):
            c.identity(env, SHA, pkg, {**lock, "version": "0.0.1"})

    def test_workflow(self):
        def workflow(name):
            return yaml.load(
                Path(".github/workflows/" + name + ".yml").read_text(),
                Loader=yaml.BaseLoader,
            )

        flow = workflow("release")
        self.assertEqual(list(flow["on"]), ["workflow_dispatch"])
        self.assertEqual(flow["permissions"], {"contents": "read"})
        jobs = flow["jobs"]
        self.assertEqual(
            [
                k
                for k, j in jobs.items()
                if j.get("permissions", {}).get("contents") == "write"
            ],
            ["publish"],
        )
        self.assertEqual(jobs["test"]["uses"], workflow("ci")["jobs"]["test"]["uses"])
        self.assertEqual(jobs["seal"]["needs"], ["build", "test"])
        self.assertEqual(jobs["build"]["strategy"]["fail-fast"], "false")
        for mode, (name, _) in c.ENVIRONMENTS.items():
            self.assertEqual(jobs[mode]["environment"], name)
            self.assertEqual(jobs[mode]["needs"], "seal")
            self.assertEqual(jobs[mode]["if"], "inputs.intent == '" + mode + "'")
            self.assertEqual(
                [
                    s["run"]
                    for s in jobs[mode]["steps"]
                    if "candidate.py" in s.get("run", "")
                ],
                ["python3 .github/distribution/candidate.py " + mode],
            )

    def test_jobs(self):
        steps = [
            "Test",
            "Build (Vite + TS)",
            "Verify selected commit",
            "Test release safeguards",
            "Upload build artifacts",
            "Package (electron-builder)",
            "Verify Linux architecture",
            "Verify Windows application architecture",
            "Package (electron-builder, signed + notarized)",
            "Verify macOS signature and notarization",
            "Verify signed update ZIP and disk image",
        ]
        rows = [
            {
                "id": i,
                "name": n,
                "started_at": "2026-12-16T04:48:32Z",
                "completed_at": "2026-12-16T05:01:11Z",
                "conclusion": "success",
                "run_id": 42,
                "head_sha": SHA,
                "steps": [{"name": s, "conclusion": "success"} for s in steps],
            }
            for i, n in enumerate(
                ["test / " + n for n in c.TESTS] + [f"Package ({k})" for k in c.KEYS]
            )
        ]
        sealed = c.jobs_for(rows, SHA, "42")
        self.assertEqual(len(sealed), 8)
        copied = [{**row, "id": row["id"] + 100} for row in rows]
        self.assertEqual(c.carried_jobs(copied, rows, CTX), sealed)
        for change in [
            {"started_at": "2026-12-16T04:49:00Z"},
            {"conclusion": "failure"},
            {
                "steps": [
                    *copied[0]["steps"],
                    {"name": "extra", "conclusion": "success"},
                ]
            },
        ]:
            with self.assertRaises(ValueError):
                c.carried_jobs([{**copied[0], **change}, *copied[1:]], rows, CTX)
        with self.assertRaises(ValueError):
            c.carried_jobs(
                copied, [{**rows[0], "conclusion": "failure"}, *rows[1:]], CTX
            )
        for k, v in [
            ("conclusion", "failure"),
            ("conclusion", "cancelled"),
            ("run_id", 99),
            ("head_sha", "b" * 40),
        ]:
            with self.assertRaises(ValueError):
                c.jobs_for([{**rows[0], k: v}, *rows[1:]], SHA, "42")
        with self.assertRaises(ValueError):
            c.jobs_for(rows[:-1], SHA, "42")
        for i, step in [
            (0, "Test"),
            (1, "Test"),
            (4, "Verify macOS signature and notarization"),
            (5, "Verify signed update ZIP and disk image"),
        ]:
            row = rows[i]
            with (
                patch.dict(row, steps=[s for s in row["steps"] if s["name"] != step]),
                self.assertRaises(ValueError),
            ):
                c.jobs_for(rows, SHA, "42")

    def test_approval(self):
        name, env_id = c.ENVIRONMENTS["rehearse"]
        ok = {
            "state": "approved",
            "user": {"id": 108770159},
            "environments": [{"name": name, "id": env_id}],
        }
        c.approval([ok], "rehearse")
        for rows in [
            [],
            [{**ok, "state": "rejected"}],
            [{**ok, "user": {"id": 7}}],
            [{**ok, "environments": [{"name": name, "id": 123}]}],
        ]:
            with self.assertRaises(ValueError):
                c.approval(rows, "rehearse")
        with self.assertRaises(ValueError):
            c.approval([ok], "publish")

    def test_archives(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("receipt.json", "{}")
        source = {"id": 42, "head_sha": SHA, "head_branch": "master"}
        meta = {
            "id": 1,
            "name": "receipt-1",
            "digest": "sha256:" + hashlib.sha256(buf.getvalue()).hexdigest(),
            "workflow_run": source,
            "expired": False,
            "expires_at": "2026-01-03T00:00:00Z",
        }
        pin = c.archive_pin(meta, CTX, NOW)
        for changes in [
            {"expired": True},
            {"expires_at": "2025-12-31T00:00:00Z"},
            {"workflow_run": {**source, "id": 17}},
            {"workflow_run": {**source, "head_sha": "b" * 40}},
            {"digest": ""},
        ]:
            with self.assertRaises(ValueError):
                c.archive_pin({**meta, **changes}, CTX, NOW)
        with tempfile.TemporaryDirectory() as d:
            c.unpack(buf, pin, Path(d))
            with self.assertRaises(ValueError):
                c.unpack(buf, {**pin, "digest": "sha256:" + "0" * 64}, Path(d))
        receipt = {
            "candidate": {**CTX, "archives": [pin]},
            "sha256": {str(i): "00" for i in range(15)},
        }
        for bad in [
            {"run": "1"},
            {"sha": "b" * 40},
            {"archives": [{**pin, "id": 2}]},
            {"intent": "rehearse"},
        ]:
            with self.assertRaises(ValueError):
                c.verify_receipt(receipt, {**receipt["candidate"], **bad})


class Promotion(unittest.TestCase):
    def setUp(self):
        self.release = None
        self.ref = None
        self.calls = []
        self.hashes = {
            f"file-{i}": hashlib.sha256(str(i).encode()).hexdigest() for i in range(15)
        }
        self.newest = "v0.1.10"

    def fake(self, path, body=None, method="POST"):
        if body is not None:
            self.calls.append(path)
        if path == "releases/latest":
            return {"tag_name": self.newest}
        if path == "releases?per_page=100":
            return [self.release] if self.release else []
        if path.startswith("git/matching-refs/"):
            return [self.ref] if self.ref else []
        if path == "releases/generate-notes":
            return {"body": "Changes"}
        if path == "releases":
            self.release = dict(
                **body, id=7, prerelease=False, assets=[], html_url="local"
            )
            return self.release
        if path == "releases/7":
            if body:
                self.assertEqual(method, "PATCH")
                self.assertEqual(len(self.release["assets"]), 15)
                self.assertIsNotNone(self.ref)
                self.release.update(body)
            return self.release
        if path == "git/tags":
            self.tag = {
                "tag": body["tag"],
                "message": body["message"],
                "object": {"type": "commit", "sha": body["object"]},
            }
            return {"sha": "annotation"}
        if path == "git/refs":
            self.ref = {
                "ref": body["ref"],
                "object": {"type": "tag", "sha": body["sha"]},
            }
            return self.ref
        if path == "git/tags/annotation":
            return self.tag
        self.fail(path)

    def attach(self, ident, file):
        self.assertEqual(ident, 7)
        self.release["assets"].append(
            {
                "name": file.name,
                "state": "uploaded",
                "digest": "sha256:" + self.hashes[file.name],
            }
        )

    def deliver(self, ctx=CTX):
        with patch.object(p, "api", self.fake), patch.object(p, "upload", self.attach):
            p.publish(ctx, self.hashes, Path("staged"), "sha256:receipt")

    def test_repeat_and_resume(self):
        self.deliver()
        before = list(self.calls)
        self.deliver()
        self.assertEqual(self.calls, before)
        self.release["draft"] = True
        self.release["assets"].pop()
        self.deliver()
        self.assertEqual(len(self.release["assets"]), 15)
        self.assertEqual(self.calls.count("git/refs"), 1)
        self.release["assets"][0]["digest"] = "changed"
        with self.assertRaises(ValueError):
            self.deliver()

    def test_collision(self):
        self.newest = "v0.3.0"
        with self.assertRaises(ValueError):
            self.deliver()
        self.assertEqual(self.calls, [])
        self.newest = "v0.1.10"
        with self.assertRaises(ValueError):
            self.deliver({**CTX, "intent": "rehearse"})
        self.deliver()
        before = list(self.calls)
        with self.assertRaises(ValueError):
            self.deliver({**CTX, "run": "43"})
        self.tag["object"]["sha"] = "0" * 40
        with self.assertRaises(ValueError):
            self.deliver()
        self.assertEqual(self.calls, before)


if __name__ == "__main__":
    unittest.main(verbosity=2)
