"""Authenticated Web Push registration and delivery using synthetic IMAP and handsets."""
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from cryptography.fernet import Fernet
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

os.environ.setdefault("WEBMAIL_ORIGIN", "https://mail.veyro.dk")
os.environ.setdefault("WEBMAIL_STAFF", "staff@example.test")
import app as web
import remembered_sessions
import web_push


class PushIntegration(unittest.TestCase):
    def setUp(self):
        path = Path(self.enterContext(tempfile.TemporaryDirectory()))
        key = path / "key"
        key.write_bytes(Fernet.generate_key())
        self.now = int(time.time())
        self.patch(web, "REMEMBERED", remembered_sessions.Store(path / "remembered", key))
        self.patch(web, "EXTERNAL_STORE", remembered_sessions.Store(path / "external", key, secret_limit=48000))
        self.store = web_push.Store(path / "push", key, clock=lambda: self.now)
        self.due = self.store.due
        self.patch(self.store, "due", return_value=[])  # drive polling explicitly
        self.patch(web, "PUSH", self.store)
        self.deliver = self.patch(self.store, "deliver", return_value=201)
        for name in ("SESSIONS", "EXTERNAL_SESSIONS", "LIMITS"):
            self.patch(web, name, {})
        self.version = self.patch(web, "credential_version", return_value="a" * 64)
        self.imap = Mock()
        self.uidnext = 42
        self.validity = 123
        self.highest = 41
        self.imap.select_folder.side_effect = lambda name, readonly: {
            b"UIDNEXT": self.uidnext, b"UIDVALIDITY": self.validity, b"EXISTS": 10}
        self.imap.fetch.side_effect = lambda *_: {self.highest: {b"SEQ": 10}}
        self.patch(web.mailstore, "connect", return_value=self.imap)
        self.ext_connect = self.patch(web.mailstore, "external_connect", return_value=self.imap)
        original = Path.read_text
        token = "test-origin-" * 5
        self.patch(Path, "read_text", autospec=True, side_effect=lambda p, *a, **k:
                   token if p.name == "origin-token" else original(p, *a, **k))
        self.http = web.app.test_client()
        self.headers = {"X-Veyro-Origin-Token": token, "X-Veyro-Client-IP": "192.0.2.1",
                        "Origin": web.ORIGIN, "X-Veyro-Push-Mailbox": "/"}
        self.endpoint = "https://web.push.apple.com/synthetic"
        pub = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
        self.subscription = {"endpoint": self.endpoint, "keys": {"auth": web_push.b64url(os.urandom(16)),
                                                                 "p256dh": web_push.b64url(pub)}}
        self.mailbox = "/"
        self.prefix = "/api"

    def patch(self, obj, attr, *a, **kw):
        return self.enterContext(patch.object(obj, attr, *a, **kw))

    def post(self, path, data):
        return self.http.post(self.prefix + path, json=data, headers=self.headers, base_url=web.ORIGIN)

    def login(self, remember=True):
        response = self.post("/login", {"email": "user@example.test", "password": "synthetic", "rememberMe": remember})
        self.assertEqual(response.status_code, 200, response.json)
        self.headers["X-CSRF-Token"] = response.json["csrfToken"]
        self.sid = self.http.get_cookie(web.COOKIE, domain="mail.veyro.dk").value

    def enable(self):
        response = self.post("/push/subscribe", {"mailbox": self.mailbox, "subscription": self.subscription})
        self.assertEqual(response.status_code, 200, response.json)

    def poll(self):
        rows = self.due()
        self.assertEqual(len(rows), 1)
        web.poll_push(rows[0])
        return rows[0]

    def test_device_status_csrf_slot_and_disable(self):
        self.login()
        self.enable()
        body = {"mailbox": "/", "endpoint": self.endpoint}
        self.assertTrue(self.post("/push/status", body).json["subscribed"])
        self.assertFalse(self.post("/push/status", {**body, "endpoint": self.endpoint + "2"}).json["subscribed"])
        self.assertEqual(self.post("/push/subscribe", {"mailbox": "/u/" + "12"*16 + "/", "subscription": self.subscription}).status_code, 400)
        csrf = self.headers.pop("X-CSRF-Token")
        self.assertEqual(self.post("/push/unsubscribe", body).status_code, 403)
        self.headers["X-CSRF-Token"] = csrf
        self.assertEqual(self.post("/push/unsubscribe", body).json, {"subscribed": False})
        self.assertEqual(self.due(), [])

    def test_baseline_retry_rollover_and_dedup_without_reading_mail(self):
        self.login()
        self.enable()
        self.poll()
        self.deliver.assert_not_called()
        self.uidnext = 46
        self.highest = 45
        self.now += 60
        self.deliver.return_value = 503
        self.assertEqual(self.poll()["uid"], 41)
        self.now += 121
        self.deliver.return_value = 201
        self.assertEqual(self.poll()["uid"], 41)
        self.now += 60
        self.assertEqual(self.poll()["uid"], 45)
        self.assertEqual(self.deliver.call_count, 2)
        self.validity += 1
        self.uidnext = 6
        self.now += 60
        self.poll()
        self.assertEqual(self.deliver.call_count, 2)
        self.uidnext = 9
        self.highest = 5  # new UID expunged before polling
        self.now += 60
        self.poll()
        self.assertEqual(self.deliver.call_count, 2)
        for call in self.imap.select_folder.call_args_list:
            self.assertEqual(call.args, ("INBOX",))
            self.assertEqual(call.kwargs, {"readonly": True})
        for call in self.imap.fetch.call_args_list:
            self.assertEqual(call.args, ("*", ["UID"]))

    def test_polls_do_not_extend_idle_or_restore_logged_out_session(self):
        self.login(remember=False)
        self.enable()
        current = web.SESSIONS[self.sid]
        touched = current.touched
        self.poll()
        self.assertEqual(current.touched, touched)
        current.touched -= web.IDLE + 1
        self.now += 60
        self.poll()
        self.assertEqual(self.due(), [])
        self.deliver.assert_not_called()

    def test_remembered_restart_revocation_and_fixed_expiry(self):
        self.login()
        self.enable()
        expires = web.REMEMBERED.get(self.sid)["expires"]
        web.SESSIONS.clear()
        self.uidnext, self.highest = 50, 49
        self.poll()
        self.deliver.assert_called_once()
        self.assertEqual(web.REMEMBERED.get(self.sid)["expires"], expires)
        self.assertEqual(web.SESSIONS, {})
        self.version.return_value = "b" * 64
        self.uidnext, self.highest = 52, 51
        self.now += 60
        self.poll()
        self.deliver.assert_called_once()
        self.assertEqual(self.due(), [])

    def test_logout_and_account_replacement_invalidate_bindings(self):
        self.login()
        self.enable()
        self.login()  # same slot, new login
        self.assertEqual(self.due(), [])
        self.enable()
        response = self.post("/logout", {})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.due(), [])

    def test_external_oauth_restores_and_refreshes_without_browser_or_request(self):
        slot = "12" * 16
        self.mailbox = "/e/" + slot + "/"
        self.headers.update({"X-Veyro-Mail-Slot": slot, "X-Veyro-Push-Mailbox": self.mailbox})
        self.prefix = "/api/external"
        sid = "x" * 48
        cred = dict(provider="google", access="old", refresh="grant", expires=time.time() - 3)
        current = web.ExternalSession(sid, "user@gmail.test", cred, self.imap, slot)
        current.remembered_until = web.EXTERNAL_STORE.put(sid, email=current.email, password=current.password(),
                                                          csrf=current.csrf, generation=current.generation)
        web.EXTERNAL_SESSIONS[sid] = current
        self.http.set_cookie(web.EXTERNAL_COOKIE, sid, domain="mail.veyro.dk")
        self.headers["X-CSRF-Token"] = current.csrf
        reg = {"clientId": "id", "clientSecret": "synthetic-secret"}
        with patch.object(web.account, "web_registration", return_value=reg):
            self.enable()
        web.EXTERNAL_SESSIONS.clear()
        self.uidnext, self.highest = 50, 49
        with patch.object(web.account, "web_registration", side_effect=AssertionError("browser-only config")), \
                patch.object(web.account, "_provider_json", return_value={
                    "access_token": "new", "refresh_token": "rotated", "token_type": "Bearer", "expires_in": 3600}) as token:
            self.poll()
        self.deliver.assert_called_once()
        self.assertEqual(token.call_args.kwargs["form"]["client_secret"], "synthetic-secret")
        self.assertEqual(self.ext_connect.call_args.args[2], "new")
        self.assertIn("rotated", web.EXTERNAL_STORE.get(sid)["password"])
        self.version.assert_not_called()
