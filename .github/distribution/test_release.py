"""Small offline policy and simulated GitHub tests. Never require credentials."""

import hashlib
import io
import json
import os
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
        self.assertEqual(jobs["seal"]["needs"], ["select", "build", "test"])
        self.assertEqual(jobs["build"]["needs"], "select")
        self.assertEqual(jobs["test"]["needs"], "select")
        self.assertEqual(
            flow["on"]["workflow_dispatch"]["inputs"]["confirmation"]["required"],
            "true",
        )
        for key in ("select", "build", "seal", "publish", "rehearse"):
            guard = jobs[key]["if"]
            self.assertIn("github.actor_id == '108770159'", guard)
            self.assertIn("github.triggering_actor == 'BubbleBrainBB'", guard)
            self.assertIn("github.ref == 'refs/heads/master'", guard)
            self.assertIn("github.event_name == 'workflow_dispatch'", guard)
            self.assertNotIn("always()", guard)
            if key in ("seal", "publish", "rehearse"):
                step = next(
                    s for s in jobs[key]["steps"] if "candidate.py" in s.get("run", "")
                )
                self.assertEqual(
                    step["env"]["AUTHORIZATION"],
                    "${{ needs.select.outputs.authorization }}",
                )
        self.assertEqual(jobs["build"]["strategy"]["fail-fast"], "false")
        for mode, (name, _) in c.ENVIRONMENTS.items():
            self.assertEqual(jobs[mode]["environment"], name)
            self.assertEqual(jobs[mode]["needs"], ["select", "seal"])
            self.assertTrue(jobs[mode]["if"].endswith(f"&& inputs.intent == '{mode}'"))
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

    def test_owner_dispatch(self):
        env = {
            "GITHUB_ACTOR_ID": "108770159",
            "GITHUB_ACTOR": "BubbleBrainBB",
            "GITHUB_TRIGGERING_ACTOR": "BubbleBrainBB",
            "GITHUB_WORKFLOW_REF": f"{c.REPO}/{c.PATH}@refs/heads/master",
            "GITHUB_WORKFLOW_SHA": SHA,
            "GITHUB_REF": "refs/heads/master",
            "GITHUB_RUN_ATTEMPT": "1",
        }
        user = {"id": c.OWNER}
        repo = {"id": c.REPOSITORY, "owner": user}
        run = {
            "id": 42,
            "workflow_id": c.WORKFLOW,
            "path": c.PATH,
            "actor": user,
            "triggering_actor": user,
            "repository": repo,
            "run_attempt": 1,
            "event": "workflow_dispatch",
            "head_branch": "master",
            "head_sha": SHA,
            "created_at": "2026-01-01T00:00:00Z",
        }
        inputs = {k: CTX[k] for k in ("sha", "version", "intent", "compression")}
        inputs["confirmation"] = f"publish v0.2.0 {SHA}"
        event = {"inputs": inputs, "sender": user, "repository": repo}
        ok = c.authorization(CTX, env, event, run, NOW)
        self.assertEqual(ok["environment_id"], 30928668949)
        self.assertEqual(
            c.authorization(
                CTX,
                {**env, "GITHUB_RUN_ATTEMPT": "2"},
                event,
                {**run, "run_attempt": 2},
                NOW,
            ),
            ok,
        )
        for obj, key, value in [
            (event, "sender", {"id": 7}),
            (run, "actor", {"id": 7}),
            (run, "triggering_actor", {"id": 7}),
            (env, "GITHUB_TRIGGERING_ACTOR", "another"),
            (env, "GITHUB_ACTOR_ID", "777"),
            (repo, "id", 9),
            (run, "workflow_id", 1),
            (run, "path", "other.yml"),
            (env, "GITHUB_WORKFLOW_SHA", "b" * 40),
            (run, "head_branch", "other"),
            (run, "id", 43),
            (run, "run_attempt", 2),
            (run, "created_at", "2025-12-27T00:00:00Z"),
            (run, "event", "pull_request"),
            (run, "event", "push"),
            (run, "head_sha", "b" * 40),
            (inputs, "compression", "maximum"),
            (inputs, "version", "0.2.1"),
            (inputs, "sha", "1" * 40),
            (inputs, "intent", "rehearse"),
            (inputs, "confirmation", ""),
            (inputs, "confirmation", f"rehearse v0.2.0 {SHA}"),
        ]:
            with (
                self.subTest(key=key),
                patch.dict(obj, {key: value}),
                self.assertRaises(ValueError),
            ):
                c.authorization(CTX, env, event, run, NOW)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "event").write_text(json.dumps(event))
            env.update(
                GITHUB_EVENT_PATH=str(root / "event"),
                GITHUB_OUTPUT=str(root / "output"),
                GITHUB_STEP_SUMMARY=str(root / "summary"),
            )
            run["created_at"] = datetime.now(UTC).isoformat()
            with (
                patch.dict(os.environ, env),
                patch.object(c, "verify_environment"),
                patch.object(
                    c,
                    "api",
                    side_effect=lambda p: (
                        run if p.startswith("actions/") else {"object": {"sha": SHA}}
                    ),
                ),
            ):
                original = c.authorize(CTX, "select")
                os.environ["AUTHORIZATION"] = (
                    (root / "output").read_text().strip().split("=")[1]
                )
                for step in ["seal", "publish"]:
                    self.assertEqual(c.authorize(CTX, step), original)
                os.environ["AUTHORIZATION"] = "0" * 64
                with self.assertRaises(ValueError):
                    c.authorize(CTX, "publish")
                with (
                    patch.object(
                        c, "api", side_effect=[run, {"object": {"sha": "f" * 40}}]
                    ),
                    self.assertRaises(ValueError),
                ):
                    c.authorize(CTX, "select")

    def test_environment(self):
        settings = {
            "id": 30928668949,
            "name": "aegis-release",
            "can_admins_bypass": False,
            "deployment_branch_policy": {"custom_branch_policies": True},
        }
        policies = {
            "total_count": 1,
            "branch_policies": [{"type": "branch", "name": "master"}],
        }
        with patch.object(c, "api", side_effect=[settings, policies]):
            c.verify_environment("publish")
        for obj, key, value in [
            (settings, "id", 7),
            (settings, "can_admins_bypass", True),
            (policies, "total_count", 2),
            (policies["branch_policies"][0], "name", "*"),
            (policies["branch_policies"][0], "type", "tag"),
        ]:
            with (
                patch.dict(obj, {key: value}),
                patch.object(c, "api", side_effect=[settings, policies]),
                self.assertRaises(ValueError),
            ):
                c.verify_environment("publish")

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
            {"authorization": {"owner_id": 7}},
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
