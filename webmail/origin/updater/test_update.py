"""Public Git metadata and isolated origin transaction fixtures. No daemon or credentials."""
import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import update as u

A, B, C = "a" * 40, "b" * 40, "c" * 40


def workflow(**values):
    repository = {"id": u.REPO_ID, "full_name": u.REPO}
    return dict({"repository": repository, "head_repository": repository, "head_sha": B,
                 "event": "push", "head_branch": "main", "conclusion": "success",
                 "status": "completed", "workflow_id": u.WORKFLOW_ID, "path": u.WORKFLOW}, **values)


class ProvenanceTests(unittest.TestCase):
    def test_exact_repo_workflow_branch_event_and_commit(self):
        self.assertEqual(u.select_run(workflow()), B)
        for override in ({"event": "pull_request"}, {"head_branch": "feature"},
                         {"conclusion": "skipped"}, {"status": "in_progress"},
                         {"repository": {"id": 8, "full_name": u.REPO}},
                         {"head_repository": None}, {"workflow_id": 8}, {"path": "other.yml"},
                         {"head_sha": "../main"}):
            with self.subTest(override=override), self.assertRaises(u.Hold):
                u.select_run(workflow(**override))

    def test_filters_unfiltered_feed_locally(self):
        with patch.object(u, "github", return_value={"workflow_runs": [
                workflow(event="workflow_dispatch"), workflow(conclusion="failure"), workflow()
        ]}) as api:
            self.assertEqual(u.release(), B)
            self.assertNotIn("branch=", api.call_args.args[0])

    def test_ancestry_checks_the_exact_merge_base(self):
        with patch.object(u, "github", return_value={"status": "ahead", "base_commit": {"sha": A},
                                                      "merge_base_commit": {"sha": A}}):
            self.assertTrue(u.contains(A, B))
        with patch.object(u, "github", return_value={"status": "ahead", "base_commit": {"sha": A},
                                                      "merge_base_commit": {"sha": C}}):
            self.assertFalse(u.contains(A, B))

    def test_blob_hash_pinned_to_tree(self):
        raw = b"print('fixture')\n"
        with patch.object(u, "download", return_value=raw) as net:
            self.assertEqual(u.source(B, "app.py", ["100644", u.blob_id(raw)]), raw)
            self.assertIn("/" + B + "/", net.call_args.args[0])
            with self.assertRaises(u.Hold):
                u.source(B, "app.py", ["100644", A])

    def test_closed_file_set(self):
        baseline = {n: ["100644", A] for n in u.TRACKED}
        accepted = dict(baseline, **{"app.py": ["100644", B], "test_new.py": ["100644", B]})
        self.assertEqual(u.release_files(baseline, accepted), ["app.py"])
        for name, entry in (("app.py", ["120000", B]), ("snooze.py", ["100644", B]),
                            ("org_admin.py", ["100644", B]), ("org_broker.py", ["100644", B]),
                            ("requirements.txt", ["100644", B]), ("Dockerfile", ["100644", B]),
                            ("compose.yaml", ["100644", B]), ("migrations", ["040000", B]),
                            ("new_api.py", ["100644", B])):
            with self.subTest(name=name), self.assertRaises(u.Hold):
                u.release_files(baseline, dict(accepted, **{name: entry}))
        with self.assertRaises(u.Hold):
            u.release_files(baseline, {})

    def test_schema_change_requires_manual_release(self):
        baseline = b'db.execute("CREATE TABLE a(id)")\n'
        self.assertEqual(u.database_schema(baseline + b'print(4)\n'), u.database_schema(baseline))
        self.assertNotEqual(u.database_schema(baseline + b'db.execute("ALTER TABLE a ADD x")\n'),
                            u.database_schema(baseline))


    def test_candidate_uses_origin_base_excludes_snooze_and_stamps_only_commit(self):
        old = b"pass\n"
        new = b"print(2)\n"
        state = {"base_image": "origin-base", "files": {n: u.digest(old) for n in u.TRACKED}}
        tags = {u.BASE_TAG: "origin-base", u.CANDIDATE_TAG: "built"}
        with tempfile.TemporaryDirectory() as tmp, patch.object(u, "local", return_value=old), \
                patch.object(u, "image_id", side_effect=lambda ref: tags[ref]), patch.object(u, "docker") as d:
            folder = Path(tmp)
            self.assertEqual(u.candidate(folder, state, {"app.py": new}, B), "built")
            self.assertEqual((folder / "app.py").read_bytes(), new)
            self.assertEqual({p.name for p in folder.iterdir()}, (u.ALLOWED - {"snooze.py"}) | {"Dockerfile"})
            self.assertEqual((folder / "Dockerfile").read_text().splitlines(), [
                f"FROM {u.BASE_TAG}", f"ENV VEYRO_MAIL_RELEASE={B}",
                "COPY " + " ".join(sorted(u.ALLOWED - {"snooze.py"})) + " /app/"])
            self.assertIn("--pull=false", d.call_args_list[0].args)
            self.assertIn("--read-only", d.call_args_list[1].args)
            self.assertNotIn("--mount", d.call_args_list[1].args)
            self.assertNotIn("-v", d.call_args_list[1].args)

    def test_verify_live_distinguishes_host_and_image_snooze(self):
        host = {n: "sha-value" for n in u.TRACKED}
        host["snooze.py"] = u.SNOOZE
        def hashes(running_snooze):
            return "\n".join(f"{running_snooze if n == 'snooze.py' else host[n]}  /app/{n}" for n in u.RUNTIME)
        def details(cid, template):
            return {"{{.State.Health.Status}}": "healthy", "{{.HostConfig.ReadonlyRootfs}} {{.Config.User}}":
                    "true 65532:65532", "{{json .Mounts}}": '[{"Destination":"/var/lib/veyro-webmail","RW":true},{"Destination":"/run/veyro","RW":false}]',
                    "{{.Image}}": "base-image", "{{.Config.Image}}": u.IMAGE}[template]
        labels = {"project": u.PROJECT, "service": "api", "project.working_dir": str(u.ROOT),
                  "project.config_files": str(u.ROOT / "compose.yaml"), "config-hash": "f" * 64}
        with patch.object(u, "installed", return_value=host), patch.object(u, "api_id", return_value="cid"), \
                patch.object(u, "inspect", side_effect=details), patch.object(u, "health"), \
                patch.object(u, "label", side_effect=lambda cid, k: labels[k]), \
                patch.object(u, "compose", return_value="api " + "f" * 64), \
                patch.object(u, "image_id", return_value="base-image"), patch.object(u, "docker") as docker:
            docker.return_value = hashes(u.SNOOZE_RUNTIME)
            self.assertEqual(u.verify_live(host), "base-image")
            docker.return_value = hashes(u.SNOOZE)
            with self.assertRaisesRegex(u.Hold, "Running API source drift"):
                u.verify_live(host)


class OriginTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve() / "host"
        self.state = Path(tmp.name).resolve() / "state"
        self.root.mkdir()
        self.state.mkdir()
        for name in u.TRACKED:
            (self.root / name).write_bytes(b"pass\n")
        self.before = {"commit": A, "image": "old-image", "base_image": "old-image", "config_hash": "h",
                       "files": {n: u.digest(b"pass\n") for n in u.TRACKED},
                       "repo": {n: ["100644", u.blob_id(b"pass\n")] for n in u.TRACKED}}
        self.repo = copy.deepcopy(self.before["repo"])
        self.new = b"print(4)\n"
        self.repo["app.py"][1] = u.blob_id(self.new)
        self.tags = {u.IMAGE: "old-image", u.BASE_TAG: "old-image"}
        self.active = "old-image"
        self.fail_new = False
        self.recreations = []
        self.mock("ROOT", self.root)
        self.mock("STATE", self.state)
        self.mock("source", lambda sha, name, entry: self.new)
        self.mock("siblings", lambda: {"broker": "unchanged"})
        self.mock("candidate", lambda *args: "new-image")
        self.mock("docker", self.docker)
        self.mock("image_id", lambda ref: self.tags.get(ref, ref))
        self.mock("inspect", lambda *args: self.active + " healthy")
        self.mock("api_id", lambda: "cid")
        self.mock("verify_state", self.verify)
        self.mock("verify_live", lambda files, image: self.verify({"files": files, "image": image}))
        self.mock("recreate", self.recreate)
        u.save("state.json", self.before)

    def mock(self, name, value):
        replacement = patch.object(u, name, value)
        replacement.start()
        self.addCleanup(replacement.stop)

    def docker(self, *args, **kwargs):
        self.assertEqual(args[:2], ("image", "tag"))
        self.tags[args[3]] = args[2]

    def recreate(self):
        self.active = self.tags[u.IMAGE]
        self.recreations.append(self.active)

    def verify(self, state):
        self.assertEqual(state["files"], u.installed())
        self.assertEqual(state["image"], self.active)
        if self.fail_new and self.active == "new-image":
            raise u.Hold("fixture failed health")

    def test_success_and_operator_rollback_hold_equivalent_future_revision(self):
        u.apply(self.before, B, self.repo, ["app.py"])
        self.assertEqual(u.read("state.json")["commit"], B)
        self.assertEqual((self.root / "app.py").read_bytes(), self.new)
        u.update("rollback")
        self.assertEqual(self.recreations, ["new-image", "old-image"])
        self.assertEqual(u.read("state.json"), self.before)
        self.assertEqual(u.read("blocked.json")["runtime"], u.subtree_signature(self.repo))
        with patch.object(u, "release", return_value=C), patch.object(u, "main_tip", return_value=C), \
             patch.object(u, "contains", return_value=True), patch.object(u, "backend_tree", return_value=self.repo):
            with self.assertRaisesRegex(u.Hold, "held"):
                u.update("update")

    def test_failed_health_restores_files_tag_state_and_quarantines(self):
        self.fail_new = True
        with self.assertRaisesRegex(u.Hold, "fixture failed health"):
            u.apply(self.before, B, self.repo, ["app.py"])
        self.assertEqual(u.read("state.json"), self.before)
        self.assertEqual(u.installed(), self.before["files"])
        self.assertEqual(self.active, self.tags[u.IMAGE])
        self.assertFalse((self.state / "pending.json").exists())
        self.assertEqual(u.read("blocked.json")["commit"], B)

    def test_interrupted_cutover_recovers_before_next_network_request(self):
        with patch.object(u, "recreate", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                u.apply(self.before, B, self.repo, ["app.py"])
        self.assertTrue((self.state / "pending.json").exists())
        with patch.object(u, "release", side_effect=AssertionError("unexpected network")):
            with self.assertRaisesRegex(u.Hold, "Interrupted"):
                u.update("check")
            u.update("update")
        self.assertEqual(u.installed(), self.before["files"])
        self.assertEqual(u.read("state.json"), self.before)
        self.assertFalse((self.state / "pending.json").exists())

    def test_concurrent_operator_source_edit_survives_recovery(self):
        with patch.object(u, "recreate", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                u.apply(self.before, B, self.repo, ["app.py"])
        manual = b"print('operator')\n"
        (self.root / "app.py").write_bytes(manual)
        with self.assertRaisesRegex(u.Hold, "Concurrent"):
            u.update("update")
        self.assertTrue((self.state / "pending.json").exists())
        self.assertEqual((self.root / "app.py").read_bytes(), manual)

    def test_check_does_not_apply_and_older_commit_never_downgrades(self):
        with patch.object(u, "release", return_value=B), patch.object(u, "main_tip", return_value=B), \
             patch.object(u, "contains", return_value=True), patch.object(u, "backend_tree", return_value=self.repo):
            u.update("check")
        self.assertEqual(u.read("state.json"), self.before)
        with patch.object(u, "release", return_value=B), patch.object(u, "contains", return_value=False):
            with self.assertRaisesRegex(u.Hold, "older"):
                u.update("update")


if __name__ == "__main__":
    unittest.main()
