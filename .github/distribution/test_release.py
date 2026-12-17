"""Small offline policy and simulated GitHub tests. Never require credentials."""

import hashlib
import io
import json
import os
import tempfile
import unittest
import zipfile
from contextlib import chdir
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import candidate as c
import publish as p
import verify
import yaml
from stage import stage
from test_stage import fixtures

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
        self.assertEqual(c.ENVIRONMENTS["promote"], c.ENVIRONMENTS["publish"])
        self.assertEqual(jobs["test"]["if"], "inputs.intent != 'promote'")
        self.assertIn("inputs.intent != 'promote'", jobs["build"]["if"])
        self.assertEqual(jobs["upgrade"]["needs"], ["rehearse", "seal"])
        self.assertEqual(
            flow["on"]["workflow_dispatch"]["inputs"]["intent"]["options"],
            ["rehearse", "verify", "promote", "publish"],
        )
        self.assertNotIn("verify", c.ENVIRONMENTS)
        self.assertNotIn("environment", jobs["verify"])
        self.assertEqual(
            jobs["verify"]["permissions"],
            {"actions": "read", "deployments": "read", "contents": "read"},
        )
        self.assertIn("inputs.intent == 'verify'", jobs["verify"]["if"])
        self.assertIn("inputs.intent != 'verify'", jobs["select"]["if"])
        for mode in ("publish", "rehearse"):
            name, _ = c.ENVIRONMENTS[mode]
            self.assertEqual(jobs[mode]["environment"], name)
            self.assertEqual(jobs[mode]["needs"], ["select", "seal"])
            if mode == "rehearse":
                self.assertTrue(
                    jobs[mode]["if"].endswith("&& inputs.intent == 'rehearse'")
                )
            else:
                guard = jobs[mode]["if"]
                self.assertIn("!cancelled() && needs.select.result == 'success'", guard)
                self.assertIn(
                    "inputs.intent == 'publish' && needs.seal.result == 'success'",
                    guard,
                )
                self.assertIn(
                    "inputs.intent == 'promote' && needs.seal.result == 'skipped'",
                    guard,
                )
                self.assertEqual(
                    jobs[mode]["concurrency"]["group"], "aegis-production-publish"
                )
            self.assertEqual(
                [
                    s["run"]
                    for s in jobs[mode]["steps"]
                    if "candidate.py" in s.get("run", "")
                ],
                ["python3 .github/distribution/candidate.py " + mode],
            )

    @staticmethod
    def matrix():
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
        return [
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

    def test_jobs(self):
        rows = self.matrix()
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
        source = {
            "id": 42,
            "head_sha": SHA,
            "head_branch": "master",
            "repository_id": c.REPOSITORY,
            "head_repository_id": c.REPOSITORY,
        }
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
            {"workflow_run": {**source, "head_repository_id": 17}},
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


class Rehearsal(unittest.TestCase):
    """Use a real sealed fixture with simulated GitHub GET responses and no credentials."""

    def setUp(self):
        self.enterContext(chdir(self.enterContext(tempfile.TemporaryDirectory())))
        self.now = datetime.now(UTC)
        self.run = {
            "id": 42,
            "run_attempt": 2,
            "workflow_id": c.WORKFLOW,
            "path": c.PATH,
            "event": "workflow_dispatch",
            "created_at": self.now.isoformat(),
            "actor": {"id": c.OWNER},
            "triggering_actor": {"id": c.OWNER},
            "head_sha": SHA,
            "head_branch": "master",
            "repository": {"id": c.REPOSITORY},
            "head_repository": {"id": c.REPOSITORY},
            "display_title": f"rehearse Aegis v0.1.10 at {SHA}",
            "status": "completed",
            "conclusion": "success",
            "referenced_workflows": [
                {
                    "path": f"{c.REPO}/.github/workflows/full-tests.yml@{SHA}",
                    "sha": SHA,
                    "ref": "refs/heads/master",
                }
            ],
        }
        self.jobs = Gates.matrix()
        for row in self.jobs:
            row["run_attempt"] = 2
        for name in ("verify", "publish verified receipt 77"):
            self.jobs.append(
                dict(
                    self.jobs[0],
                    name=name,
                    id=len(self.jobs),
                    conclusion="skipped",
                    steps=[],
                )
            )
        for name, steps in [
            ("select", ["Verify owner dispatch, master commit, version and intent"]),
            (
                "seal",
                [
                    "Validate exact jobs, archives and update files",
                    "Record sealed delivery",
                ],
            ),
            (
                "rehearse verified receipt 77",
                [
                    "Verify dispatch and deliver exact files",
                    "Bind the upgrade test to the verified bytes",
                ],
            ),
            ("upgrade", ["Install v0.1.9 and update from loopback only"]),
        ]:
            self.jobs.append(
                dict(
                    self.jobs[0],
                    name=name,
                    id=len(self.jobs),
                    steps=[{"name": step, "conclusion": "success"} for step in steps],
                )
            )
        self.blobs = {}
        self.enterContext(patch.object(c, "api", self.get))
        self.enterContext(patch.object(c, "verify_environment"))
        self.enterContext(patch.object(c.subprocess, "run", self.download))
        fixtures()
        self.hashes = stage(Path("inputs"), Path("sealed"), "0.1.10")
        self.archives = [
            self.archive(i, "rc-" + key, Path("inputs", "rc-" + key))
            for i, key in enumerate(c.KEYS, 10)
        ]
        Path("inputs").rename("original")
        ctx = dict(CTX, intent="rehearse", version="0.1.10")
        ctx["authorization"] = c.dispatch(ctx, self.run, "2", self.now)
        current = c.snapshot(ctx, rows=self.jobs)
        Path("receipt").mkdir()
        Path("receipt/receipt.json").write_text(
            json.dumps(
                {
                    "candidate": current,
                    "mac": Path("sealed/latest-mac.yml").read_text(),
                    "sha256": self.hashes,
                }
            )
        )
        self.meta = self.archive(77, "receipt-2", Path("receipt"))
        self.source = {
            "run": "42",
            "attempt": "2",
            "receipt": "77",
            "digest": self.meta["digest"][7:],
        }
        self.ctx = dict(
            CTX,
            intent="promote",
            run="51",
            version="0.1.10",
            authorization={"source": self.source},
        )

    def archive(self, ident, name, folder):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for file in folder.iterdir():
                z.write(file, file.name)
        self.blobs[ident] = buf.getvalue()
        return {
            "id": ident,
            "name": name,
            "expired": False,
            "expires_at": (self.now + timedelta(days=4)).isoformat(),
            "workflow_run": {
                **self.run,
                "repository_id": c.REPOSITORY,
                "head_repository_id": c.REPOSITORY,
            },
            "digest": "sha256:" + hashlib.sha256(buf.getvalue()).hexdigest(),
        }

    def get(self, path):
        return {
            "actions/runs/42": self.run,
            "actions/runs/42/attempts/2/jobs?per_page=100": {
                "total_count": 14,
                "jobs": self.jobs,
            },
            "actions/runs/42/artifacts?per_page=100": {
                "total_count": 4,
                "artifacts": self.archives,
            },
            "actions/artifacts/77": getattr(self, "meta", None),
            "git/ref/heads/master": {"object": {"sha": SHA}},
        }[path]

    def download(self, args, stdout, check):
        self.assertEqual(args[:2], ["gh", "api"])
        stdout.write(self.blobs[int(args[2].split("/")[-2])])

    def test_select_and_promote(self):
        pkg = {"version": "0.1.10"}
        Path("package.json").write_text(json.dumps(pkg))
        Path("package-lock.json").write_text(json.dumps(dict(pkg, packages={"": pkg})))
        inputs = {
            "sha": SHA,
            "version": "0.1.10",
            "intent": "promote",
            "compression": "hybrid",
            "confirmation": f"promote v0.1.10 {SHA} 42/2/77/{self.source['digest']}",
        }
        sender = {"id": c.OWNER}
        Path("event").write_text(
            json.dumps(
                {
                    "sender": sender,
                    "inputs": inputs,
                    "repository": {"id": c.REPOSITORY, "owner": sender},
                }
            )
        )
        env = {
            "GITHUB_REPOSITORY": c.REPO,
            "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_REF": "refs/heads/master",
            "GITHUB_RUN_ID": "51",
            "GITHUB_RUN_ATTEMPT": "1",
            "GITHUB_ACTOR_ID": str(c.OWNER),
            "GITHUB_ACTOR": "BubbleBrainBB",
            "GITHUB_TRIGGERING_ACTOR": "BubbleBrainBB",
            "GITHUB_WORKFLOW_SHA": SHA,
            "GITHUB_WORKFLOW_REF": f"{c.REPO}/{c.PATH}@refs/heads/master",
            "EXPECTED_SHA": SHA,
            "GITHUB_SHA": SHA,
            "VERSION": "0.1.10",
            "INTENT": "promote",
            "COMPRESSION": "hybrid",
            "GITHUB_EVENT_PATH": "event",
            "GITHUB_OUTPUT": "output",
            "GITHUB_STEP_SUMMARY": "summary",
        }

        def get(path):
            if path == "actions/runs/51":
                return dict(self.run, id=51, run_attempt=1)
            return self.get(path)

        with (
            patch.dict(os.environ, env),
            patch.object(c, "api", get),
            patch.object(c.subprocess, "check_output", return_value=SHA),
            patch.object(p, "check_new") as fresh,
            patch.object(p, "publish") as publish,
        ):
            c.main("select")
            fresh.assert_called_once_with("0.1.10")
            outputs = dict(
                line.split("=") for line in Path("output").read_text().splitlines()
            )
            self.assertEqual(outputs["receipt"], "77")
            os.environ["AUTHORIZATION"] = outputs["authorization"]
            Path("inputs").rename("preflight")
            with self.assertRaises(ValueError):
                c.main("seal")
            publish.assert_not_called()
            c.main("publish")
            publish.assert_called_once()
            args, kwargs = publish.call_args
            self.assertEqual(args[0]["authorization"]["source"], self.source)
            self.assertEqual(args[1], self.hashes)
            self.assertEqual(args[3], self.meta["digest"])
            for file in Path("sealed").iterdir():
                self.assertEqual(file.read_bytes(), (args[2] / file.name).read_bytes())
            kwargs["recheck"]()
            with patch.dict(self.run, run_attempt=3), self.assertRaises(ValueError):
                kwargs["recheck"]()
            for suffix in [
                "",
                " 42/2/77/no",
                " 51/2/77/" + "0" * 64,
                " 42/2/77/" + "1" * 64,
            ]:
                event = json.loads(Path("event").read_text())
                event["inputs"]["confirmation"] = f"promote v0.1.10 {SHA}" + suffix
                Path("event").write_text(json.dumps(event))
                with self.assertRaises(ValueError):
                    c.main("publish")
            publish.assert_called_once()

    def test_verify_has_no_publication_path(self):
        env = {
            "EXPECTED_SHA": SHA,
            "VERSION": "0.1.10",
            "INTENT": "verify",
            "COMPRESSION": "hybrid",
            "CONFIRMATION": f"verify v0.1.10 {SHA} 42/2/77/{self.source['digest']}",
        }
        with (
            patch.object(verify, "api", self.get),
            patch.object(p, "publish") as publish,
        ):
            for bad in [
                {"INTENT": "promote"},
                {"EXPECTED_SHA": "c" * 40},
                {"CONFIRMATION": "promote"},
                {"COMPRESSION": "maximum"},
            ]:
                with self.assertRaises(ValueError):
                    verify.verify({**env, **bad})
            verify.verify(env)
            publish.assert_not_called()
            for file in Path("sealed").iterdir():
                self.assertEqual(
                    file.read_bytes(), (Path("staged") / file.name).read_bytes()
                )

    def test_promotion_after_upgrade_retry(self):
        # A successful upgrade retry carries forward the sealed job executions.
        copied = [dict(row, id=row["id"] + 100, run_attempt=3) for row in self.jobs]

        def get(path):
            if path == "actions/runs/42/attempts/3/jobs?per_page=100":
                return {"total_count": len(copied), "jobs": copied}
            return self.get(path)

        with (
            patch.object(c, "api", get),
            patch.dict(self.run, run_attempt=3),
            patch.dict(self.source, attempt="3"),
        ):
            pin, current = c.source_snapshot(self.ctx)
            c.load_receipt(pin, current)
            copied[1]["completed_at"] = "changed"
            with self.assertRaisesRegex(ValueError, "execution changed"):
                c.source_snapshot(self.ctx)

    def test_full_publish_uses_own_seal(self):
        ctx = dict(CTX, version="0.1.10")
        ctx["authorization"] = c.dispatch(ctx, self.run, "2", self.now)
        path = Path("receipt/receipt.json")
        receipt = json.loads(path.read_text())
        receipt["candidate"] = c.snapshot(ctx, rows=self.jobs)
        path.write_text(json.dumps(receipt))
        self.meta = self.archive(77, "receipt-2", path.parent)

        def get(key):
            return self.get(key.replace("/jobs?filter=latest&", "/attempts/2/jobs?"))

        with (
            patch.object(c, "api", get),
            patch.object(p, "publish") as publish,
            patch.dict(
                os.environ,
                RECEIPT="77",
                DIGEST=self.meta["digest"][7:],
                GITHUB_RUN_ATTEMPT="2",
            ),
        ):
            c.deliver(ctx)
            publish.assert_called_once()
            self.assertEqual(publish.call_args.args[:2], (ctx, self.hashes))

    def test_reject_source(self):
        for obj, key, value in [
            (self.run, "actor", {"id": 1}),
            (self.run, "triggering_actor", {"id": 1}),
            (self.run, "head_repository", {"id": 1}),
            (self.run, "event", "pull_request"),
            (self.run, "workflow_id", 17),
            (self.run, "head_sha", "b" * 40),
            (self.run, "head_branch", "fork"),
            (self.run, "run_attempt", 3),
            (self.run, "status", "in_progress"),
            (self.run, "conclusion", "failure"),
            (self.run, "referenced_workflows", []),
            (self.run, "display_title", "publish"),
            (self.run, "created_at", (self.now - timedelta(days=5)).isoformat()),
            (self.jobs[0], "steps", []),
            (self.jobs[1], "conclusion", "skipped"),
            (self.jobs[2], "name", self.jobs[3]["name"]),
            (self.jobs[2], "id", self.jobs[3]["id"]),
            (self.jobs[4], "steps", []),
            (self.jobs[8], "conclusion", "success"),
            (self.jobs[9], "conclusion", "success"),
            (self.jobs[-2], "name", "rehearse verified receipt 99"),
            (self.jobs[-1], "conclusion", "failure"),
            (self.jobs[-1], "steps", []),
            (self.archives[0], "expired", True),
            (self.archives[1], "name", "rc-arm64"),
            (self.archives[1], "id", self.archives[0]["id"]),
            (self.meta, "expired", True),
            (self.meta, "id", 78),
            (self.meta, "name", "receipt-3"),
            (self.meta, "digest", "sha256:" + "0" * 64),
        ]:
            with (
                self.subTest(key=key),
                patch.dict(obj, {key: value}),
                self.assertRaises(ValueError),
            ):
                c.source_snapshot(self.ctx)
        self.jobs.pop()
        with self.assertRaisesRegex(ValueError, "incomplete"):
            c.source_snapshot(self.ctx)

    def test_reject_substitution_before_publish(self):
        with patch.object(p, "publish") as publish:
            for obj, key, value in [
                (self.ctx, "compression", "maximum"),
                (self.jobs[0], "id", 80),
                (self.archives[0], "id", 121),
                (self.blobs, 77, b"wrong"),
                (self.blobs, 10, b"wrong"),
            ]:
                with (
                    self.subTest(key=key),
                    patch.dict(obj, {key: value}),
                    self.assertRaises(ValueError),
                ):
                    c.deliver(self.ctx)
            publish.assert_not_called()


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

    def deliver(self, ctx=CTX, *, recheck=None, upload=None):
        with (
            patch.object(p, "api", self.fake),
            patch.object(p, "upload", upload or self.attach),
        ):
            p.publish(
                ctx, self.hashes, Path("staged"), "sha256:receipt", recheck=recheck
            )

    def test_promote_resume_only_same_dispatch(self):
        ctx = dict(
            CTX, intent="promote", authorization={"source": {"digest": "receipt"}}
        )
        checks = []

        def validate():
            checks.append(len(self.calls))

        def interrupt(ident, file):
            if file.name == "file-4":
                raise TimeoutError()
            self.attach(ident, file)

        with self.assertRaises(ValueError):
            self.deliver(ctx)
        self.assertFalse(self.calls)
        with self.assertRaises(TimeoutError):
            self.deliver(ctx, recheck=validate, upload=interrupt)
        self.assertTrue(self.release["draft"])
        self.assertIsNone(self.ref)
        self.assertEqual(checks, [0])
        before = list(self.calls)
        with self.assertRaisesRegex(ValueError, "foreign release"):
            self.deliver(dict(ctx, run="99"), recheck=validate)
        self.assertEqual(self.calls, before)
        self.deliver(ctx, recheck=validate)
        self.assertEqual(len(self.release["assets"]), 15)
        self.assertEqual(self.calls.count("releases"), 1)
        self.assertEqual(self.calls.count("git/refs"), 1)
        before = list(self.calls)
        self.deliver(ctx, recheck=validate)
        self.assertEqual(self.calls, before)

    def test_revoke_before_tag(self):
        ctx = dict(
            CTX, intent="promote", authorization={"source": {"digest": "receipt"}}
        )

        def revoke():
            if self.release:
                raise ValueError("source changed during upload")

        with self.assertRaisesRegex(ValueError, "source changed"):
            self.deliver(ctx, recheck=revoke)
        self.assertTrue(self.release["draft"])
        self.assertIsNone(self.ref)
        self.assertEqual(len(self.release["assets"]), 15)
        self.assertNotIn("releases/7", self.calls)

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
