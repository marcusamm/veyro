#!/usr/bin/python3
"""Pull and deploy tested, source-only updates to the Veyro mail API."""
import argparse
import ast
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request

ROOT = Path("/etc/veyro-webmail-api")
STATE = Path("/var/lib/veyro-mail-api-updater")
PROJECT = "veyro-webmail-api"
IMAGE = "veyro-webmail-api-api"
BASE_TAG = "veyro-api-updater:base"
PREVIOUS_TAG = "veyro-api-updater:previous"
CANDIDATE_TAG = "veyro-api-updater:candidate"
REPO = "marcusamm/veyro"
REPO_ID = 1424161959
WORKFLOW_ID = 431141669
WORKFLOW = ".github/workflows/deploy-webmail.yml"
BASELINE = "9cec6c77e958ede2ded02b9cd585862211e590c9"
SNOOZE_RUNTIME = "d1c64bfc3a2105fa7a047ee35786aa720727106949455bbf662c2c4abf96dcad"
SNOOZE = "2c9fb7db90944c1bd2f64d1ffbdeb7585d252fb6c46df044b096e30a441bcb78"
ALLOWED = frozenset("""account.py ai_connector.py ai_grants.py app.py company_organizer.py
email_css.py mail_categories.py mail_labels.py mail_views.py mailstore.py message_view.py
org_admin_client.py remembered_sessions.py rich_email.py snooze.py team.py web_push.py mail_push_dispatch.py""".split())
RUNTIME = ALLOWED | {"org_admin.py", "org_broker.py", "requirements.txt"}
TRACKED = RUNTIME | {"Dockerfile", "compose.yaml"}
MAX_BYTES = 2 * 1024 * 1024


class Hold(Exception):
    """Stop without applying an unverified release."""


def need(ok, explanation):
    if not ok:
        raise Hold(explanation)


def commit_sha(value):
    need(isinstance(value, str) and re.fullmatch("[0-9a-f]{40}", value),
         "Invalid immutable Git object identifier")
    return value


def digest(data):
    return hashlib.sha256(data).hexdigest()


def blob_id(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


HTTP = build_opener(ProxyHandler({}), NoRedirect())


def download(url):
    request = Request(url, headers={"User-Agent": "veyro-mail-api-updater/1"})
    with HTTP.open(request, timeout=20) as response:
        data = response.read(MAX_BYTES + 1)
    need(len(data) <= MAX_BYTES, "Remote object exceeds size limit")
    return data


def github(path):
    return json.loads(download(f"https://api.github.com/repos/{REPO}/{path}"))


def contains(older, newer):
    if older == newer:
        return True
    compared = github(f"compare/{commit_sha(older)}...{commit_sha(newer)}?per_page=1")
    return (compared.get("base_commit", {}).get("sha") == older
            and compared.get("merge_base_commit", {}).get("sha") == older
            and compared.get("status") == "ahead")


def main_tip():
    ref = github("git/ref/heads/main")
    need(ref["ref"] == "refs/heads/main" and ref["object"]["type"] == "commit",
         "Unexpected main branch ref")
    return commit_sha(ref["object"]["sha"])


def select_run(run):
    need(run.get("event") == "push" and run.get("head_branch") == "main"
         and run.get("status") == "completed" and run.get("conclusion") == "success"
         and run.get("workflow_id") == WORKFLOW_ID and run.get("path") == WORKFLOW
         and all((run.get(field) or {}).get("id") == REPO_ID
                 and (run.get(field) or {}).get("full_name") == REPO
                 for field in ("repository", "head_repository")),
         "Latest workflow run does not match the pinned main push workflow")
    return commit_sha(run["head_sha"])


def release():
    # GitHub's filtered runs listing can lag its workflow feed.
    for page in range(1, 4):
        runs = github(f"actions/workflows/{WORKFLOW_ID}/runs?per_page=30&page={page}")["workflow_runs"]
        for run in runs:
            if (run.get("event") == "push" and run.get("head_branch") == "main"
                    and run.get("status") == "completed" and run.get("conclusion") == "success"):
                return select_run(run)
        if len(runs) < 30:
            break
    raise Hold("No successful main push in the recent workflow feed")


def tree(sha):
    listing = github(f"git/trees/{commit_sha(sha)}")
    need(listing.get("truncated") is False, "Incomplete Git tree")
    return {entry["path"]: entry for entry in listing["tree"]}


def backend_tree(sha):
    for directory in ("webmail", "backend"):
        entry = tree(sha)[directory]
        need(entry["type"] == "tree" and entry["mode"] == "040000", "Unexpected backend tree")
        sha = entry["sha"]
    return {name: [entry["mode"], commit_sha(entry["sha"])]
            for name, entry in tree(sha).items()}


def release_files(before, after):
    changes = []
    for name in sorted(before.keys() | after.keys()):
        if before.get(name) == after.get(name):
            continue
        if name.endswith(".md") or (name.startswith("test_") and name.endswith(".py")):
            continue
        need(name in ALLOWED and name in before and name in after
             and before[name][0] == after[name][0] == "100644",
             f"Manual release required for backend change {name}")
        need(name != "snooze.py", "Manual reconciliation required for origin snooze.py")
        changes.append(name)
    return changes


def source(sha, name, entry):
    need(name in ALLOWED and entry[0] == "100644", "Invalid runtime source")
    data = download(f"https://raw.githubusercontent.com/{REPO}/{commit_sha(sha)}/webmail/backend/{name}")
    need(blob_id(data) == entry[1], f"Git blob integrity check failed for {name}")
    return data


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic(path, data, original=None):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        try:
            if original is not None:
                os.fchown(handle.fileno(), original.st_uid, original.st_gid)
                os.fchmod(handle.fileno(), stat.S_IMODE(original.st_mode))
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
            os.replace(temp, path)
            sync_dir(path.parent)
        finally:
            temp.unlink(missing_ok=True)


def save(name, value):
    atomic(STATE / name, json.dumps(value, sort_keys=True).encode())


def read(name):
    return json.loads((STATE / name).read_bytes())


def remove(name):
    (STATE / name).unlink(missing_ok=True)
    sync_dir(STATE)


def local(name):
    p = ROOT / name
    need(name in TRACKED and stat.S_ISREG(p.lstat().st_mode) and p.stat().st_size <= MAX_BYTES,
         f"Unexpected installed file {name}")
    return p.read_bytes()


def installed():
    need(ROOT.resolve() == ROOT, "Unexpected origin source directory")
    return {name: digest(local(name)) for name in sorted(TRACKED)}


def run(args, timeout=60):
    # Avoid logging Compose/environment output or exposing the derived configuration.
    result = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True,
                            timeout=timeout, check=False)
    need(result.returncode == 0, f"Command failed: {' '.join(args[:3])} (exit {result.returncode})")
    return result.stdout.decode().strip()


def docker(*args, timeout=60):
    return run(["docker", *args], timeout)


def compose(*args):
    return docker("compose", "--project-directory", str(ROOT), "-p", PROJECT,
                  "-f", str(ROOT / "compose.yaml"), *args, timeout=120)


def inspect(cid, template):
    return docker("inspect", "-f", template, cid)


def label(cid, name):
    return inspect(cid, '{{index .Config.Labels "com.docker.compose.' + name + '"}}')


def image_id(ref):
    value = docker("image", "inspect", "-f", "{{.Id}}", ref)
    need(re.fullmatch("sha256:[0-9a-f]{64}", value), "Unexpected Docker image ID")
    return value


def api_id():
    cid = compose("ps", "-q", "api")
    need(re.fullmatch("[0-9a-f]{12,64}", cid), "Expected one running API container")
    return cid


def siblings():
    result = {}
    for service in ("org-broker", "postfix-mailcow", "dovecot-mailcow"):
        filters = ["--filter", f"label=com.docker.compose.service={service}"]
        if service == "org-broker":
            filters += ["--filter", f"label=com.docker.compose.project={PROJECT}"]
        cid = docker("ps", "--no-trunc", "-q", *filters)
        need(re.fullmatch("[0-9a-f]{64}", cid), f"Expected one running {service}")
        result[service] = [cid, inspect(cid, "{{.State.StartedAt}}")]
    return result


def probe(url, expected):
    try:
        with HTTP.open(Request(url, headers={"User-Agent": "veyro-mail-updater/1"}), timeout=10) as response:
            status = response.status
    except HTTPError as exc:
        status = exc.code
        exc.close()
    need(status == expected, f"Unexpected unauthenticated health status {status} at {url}")


def health():
    probe("http://127.0.0.1:18082/api/session", 403)
    probe("https://mail.veyro.dk/api/session", 401)
    probe("https://mail.veyro.dk/mcp", 401)


def verify_live(files, expected_image=None):
    need(installed() == files, "Installed backend files differ from recorded baseline")
    cid = api_id()
    need(inspect(cid, "{{.State.Health.Status}}") == "healthy", "API container is not healthy")
    need(label(cid, "project") == PROJECT and label(cid, "service") == "api"
         and label(cid, "project.working_dir") == str(ROOT)
         and label(cid, "project.config_files") == str(ROOT / "compose.yaml"),
         "Unexpected live Compose project")
    config_hash = label(cid, "config-hash")
    need(re.fullmatch("[0-9a-f]{64}", config_hash)
         and compose("config", "--hash", "api").split() == ["api", config_hash],
         "Installed Compose config differs from running API")
    need(inspect(cid, "{{.HostConfig.ReadonlyRootfs}} {{.Config.User}}") == "true 65532:65532",
         "Expected an unprivileged read-only API runtime")
    mounts = json.loads(inspect(cid, "{{json .Mounts}}"))
    need(all(m["Destination"] not in ("/", "/app") and not m["Destination"].startswith("/app/")
             for m in mounts)
         and any(m["Destination"] == "/var/lib/veyro-webmail" and m["RW"] for m in mounts)
         and any(m["Destination"] == "/run/veyro" and not m["RW"] for m in mounts),
         "Unexpected API mounts")
    runtime = inspect(cid, "{{.Image}}")
    need(inspect(cid, "{{.Config.Image}}") == IMAGE and image_id(IMAGE) == runtime
         and (expected_image is None or expected_image == runtime), "Live API image drift")
    hashes = docker("exec", cid, "sha256sum", *[f"/app/{n}" for n in sorted(RUNTIME)])
    actual = {path: h for h, path in (line.split() for line in hashes.splitlines())}
    expected = {f"/app/{n}": files[n] for n in RUNTIME}
    expected["/app/snooze.py"] = SNOOZE_RUNTIME
    need(actual == expected, "Running API source drift")
    health()
    return runtime


def bootstrap(sha):
    need(sha == BASELINE, "Bootstrap requires the reviewed origin baseline commit")
    if (STATE / "state.json").exists():
        state = read("state.json")
        need(state["commit"] == sha, "Origin updater already initialized at another commit")
        verify_live(state["files"], state["image"])
        print("Verified existing bootstrap", sha)
        return
    need(contains(sha, main_tip()), "Reviewed bootstrap commit is outside main")
    repo = backend_tree(sha)
    files = installed()
    for name in TRACKED:
        need(repo[name][0] == "100644", f"Unexpected mode for {name}")
        if name == "compose.yaml":
            continue  # Local production config is verified against the running service.
        if name == "snooze.py":
            need(files[name] == SNOOZE, "Unknown local snooze.py drift")
        else:
            need(blob_id(local(name)) == repo[name][1], f"Bootstrap differs from main for {name}")
    current = verify_live(files)
    siblings()
    docker("image", "tag", current, BASE_TAG)
    save("state.json", {"commit": sha, "repo": repo, "files": files, "image": current,
                        "base_image": current, "config_hash": label(api_id(), "config-hash")})
    print("Verified and recorded origin baseline", sha)


def verify_state(state):
    need(image_id(BASE_TAG) == state["base_image"], "Pinned overlay base changed")
    need(label(api_id(), "config-hash") == state["config_hash"], "Running Compose config drift")
    return verify_live(state["files"], state["image"])


def candidate(build_dir, state, changed, sha):
    need(image_id(BASE_TAG) == state["base_image"], "Pinned overlay base changed")
    # Preserve the separately verified running snooze.py from the immutable base.
    overlay = sorted(ALLOWED - {"snooze.py"})
    for name in overlay:
        data = changed.get(name)
        if data is None:
            data = local(name)
            need(digest(data) == state["files"][name], f"Installed {name} changed during staging")
        (build_dir / name).write_bytes(data)
        (build_dir / name).chmod(0o644)
    dockerfile = f"FROM {BASE_TAG}\nENV VEYRO_MAIL_RELEASE={commit_sha(sha)}\nCOPY {' '.join(overlay)} /app/\n"
    (build_dir / "Dockerfile").write_text(dockerfile)
    docker("build", "--pull=false", "--network", "none", "-t", CANDIDATE_TAG,
           str(build_dir), timeout=240)
    image = image_id(CANDIDATE_TAG)
    docker("run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL",
           "--security-opt", "no-new-privileges", "--pids-limit", "64", "--memory", "256m",
           "-e", "WEBMAIL_STAFF=fixture@example.invalid", "-e", "WEBMAIL_ORIGIN=https://example.invalid",
           image, "python", "-I", "-c",
           "from pathlib import Path\nfor p in Path('/app').glob('*.py'): compile(p.read_bytes(), str(p), 'exec')\n"
           "import sys,threading\nsys.path.insert(0, '/app')\nthreading.Thread.start=lambda self: None\n"
           "from app import app\nassert any(r.rule == '/api/session' for r in app.url_map.iter_rules())")
    return image


def recreate():
    compose("up", "-d", "--no-deps", "--no-build", "--pull", "never", "--force-recreate", "api")
    for _ in range(45):
        try:
            if inspect(api_id(), "{{.State.Health.Status}}") == "healthy":
                return
        except Hold:
            pass
        time.sleep(2)
    raise Hold("API failed to reach healthy state after recreation")


def subtree_signature(repo):
    return digest(json.dumps({n: repo[n] for n in sorted(ALLOWED)}, sort_keys=True).encode())


def install_source(name, data, allowed_hashes):
    old_hash = digest(local(name))
    need(old_hash in allowed_hashes, f"Concurrent source change in {name}")
    if old_hash != digest(data):
        path = ROOT / name
        atomic(path, data, path.lstat())


def transaction_path(record):
    name = record["directory"]
    need(re.fullmatch("release-[a-zA-Z0-9_-]+", name), "Unexpected transaction path")
    path = STATE / name
    need(path.is_dir() and not path.is_symlink(), "Missing transaction backup")
    return path


def restore(record):
    directory = transaction_path(record)
    previous = record["before"]
    need(digest(local("compose.yaml")) == previous["files"]["compose.yaml"],
         "Installed Compose config drift during rollback")
    need(image_id(IMAGE) in (previous["image"], record["new_image"]),
         "Unrelated API image present during rollback")
    need(image_id(PREVIOUS_TAG) == previous["image"], "Rollback image is unavailable")
    for name in record["changed"]:
        need(name in ALLOWED, "Unexpected rollback file")
        data = (directory / name).read_bytes()
        expected = previous["files"][name]
        need(digest(data) == expected, f"Invalid rollback backup for {name}")
        install_source(name, data, {expected, record["new_files"][name]})
    docker("image", "tag", previous["image"], IMAGE)
    # A prior recovery may have completed the local cutover before a transient
    # edge health failure. Avoid restarting a correctly restored API repeatedly.
    try:
        archived_is_live = inspect(api_id(), "{{.Image}} {{.State.Health.Status}}") == previous["image"] + " healthy"
    except Hold:
        archived_is_live = False
    if not archived_is_live:
        recreate()
    verify_state(previous)
    save("state.json", previous)
    save("blocked.json", {"commit": record["target"], "runtime": record["signature"]})
    # Restoring this release consumes the sole retained previous image.
    remove("previous.json")
    remove("pending.json")
    print("Restored healthy mail API", previous["commit"], "and held", record["target"], flush=True)


def database_schema(data):
    # Origin-only updates cannot reverse a schema change by restoring the old image.
    # A new migrations directory/script is separately rejected in release_files().
    markers = r"\b(?:CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)|ALTER\s+TABLE|DROP\s+(?:TABLE|INDEX|TRIGGER|VIEW)|PRAGMA\b|VACUUM\b|REINDEX\b)"
    return sorted(node.value for node in ast.walk(ast.parse(data))
                  if isinstance(node, ast.Constant) and isinstance(node.value, str)
                  and re.search(markers, node.value, re.I))


def apply(state, sha, repo, changes):
    changed = {n: source(sha, n, repo[n]) for n in changes}
    for name in changes:
        need(database_schema(changed[name]) == database_schema(local(name)),
             f"Manual release required for database schema change in {name}")
    new_files = {**state["files"], **{n: digest(data) for n, data in changed.items()}}
    sibling_ids = siblings()
    with tempfile.TemporaryDirectory(prefix="build-", dir=STATE) as folder:
        image = candidate(Path(folder), state, changed, sha)
    verify_state(state)
    need(siblings() == sibling_ids, "Broker or mail transport changed during staging")
    # Keep one verified predecessor. Backup data must survive abrupt service/host termination.
    directory = Path(tempfile.mkdtemp(prefix="release-", dir=STATE))
    for name in changes:
        data = local(name)
        need(digest(data) == state["files"][name], f"Installed {name} changed during backup")
        atomic(directory / name, data)
    sync_dir(STATE)
    record = {"target": sha, "directory": directory.name, "before": state, "changed": changes,
              "signature": subtree_signature(repo), "new_files": new_files, "new_image": image}
    # The journal precedes the first mutable tag/source operation. Recovery pins the prior image
    # directly by ID as well, including a crash before PREVIOUS_TAG has been installed.
    save("pending.json", record)
    try:
        docker("image", "tag", state["image"], PREVIOUS_TAG)
        for name, data in changed.items():
            install_source(name, data, {state["files"][name]})
        docker("image", "tag", image, IMAGE)
        recreate()
        verify_live(new_files, image)
        need(siblings() == sibling_ids, "Broker or mail transport restarted during API cutover")
        save("state.json", {**state, "commit": sha, "repo": repo, "files": new_files, "image": image})
        save("previous.json", record)
        remove("pending.json")
    except Exception:
        recover(record)
        raise
    print("Deployed verified mail API", sha, "from", state["commit"], flush=True)
    for path in STATE.glob("release-*"):
        if path != directory and path.is_dir() and not path.is_symlink():
            shutil.rmtree(path)


def recover(record):
    previous = record["before"]
    need(image_id(previous["image"]) == previous["image"], "Journaled prior image is unavailable")
    docker("image", "tag", previous["image"], PREVIOUS_TAG)
    restore(record)


def update(action):
    if (STATE / "pending.json").exists():
        need(action != "check", "Interrupted cutover pending recovery")
        recover(read("pending.json"))
        return
    need((STATE / "state.json").exists(), "Initialize the reviewed origin baseline first")
    state = read("state.json")
    if action == "rollback":
        verify_state(state)
        need((STATE / "previous.json").exists(), "No previous deployment available to roll back")
        record = read("previous.json")
        need(state["image"] == record["new_image"], "Rollback belongs to a different live image")
        save("pending.json", record)
        recover(record)
        return
    sha = release()
    if sha == state["commit"]:
        if action == "check":
            verify_state(state)
        print("Already at tested main commit", sha)
        return
    need(contains(state["commit"], sha) and contains(sha, main_tip()),
         "Candidate is outside main ancestry or older than the installed release")
    repo = backend_tree(sha)
    changes = release_files(state["repo"], repo)
    if (STATE / "blocked.json").exists():
        blocked = read("blocked.json")
        need(blocked["runtime"] != subtree_signature(repo), "This API revision is held after rollback")
    verify_state(state)
    print("Tested main commit", sha, "changed API sources:", ", ".join(changes) or "(none)", flush=True)
    if action == "check":
        return
    if changes:
        apply(state, sha, repo, changes)
    else:
        save("state.json", {**state, "commit": sha, "repo": repo})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    args = parser.add_subparsers(dest="action", required=True)
    args.add_parser("bootstrap").add_argument("--commit", required=True)
    for action in ("check", "update", "rollback"):
        args.add_parser(action)
    options = parser.parse_args()
    need(os.geteuid() == 0, "Run the installed updater as root on the mail guest")
    os.umask(0o077)
    STATE.mkdir(mode=0o700, exist_ok=True)
    st = STATE.lstat()
    need(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and stat.S_IMODE(st.st_mode) == 0o700,
         "Unsafe updater state directory")
    # Empty host-local Docker CLI config. No registry or GitHub credential is needed.
    client_config = STATE / "docker-client"
    client_config.mkdir(mode=0o700, exist_ok=True)
    os.environ["DOCKER_CONFIG"] = str(client_config)
    with (STATE / "lock").open("a") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        if options.action == "bootstrap":
            bootstrap(options.commit)
        else:
            update(options.action)


if __name__ == "__main__":
    try:
        main()
    except (Hold, OSError, URLError, ValueError, KeyError, subprocess.SubprocessError) as err:
        print(f"Mail API update stopped: {err}", file=sys.stderr)
        sys.exit(1)
