"""HTTP account boundary, OAuth renewal, and encrypted restoration with synthetic providers."""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlsplit

from cryptography.fernet import Fernet

os.environ.setdefault("WEBMAIL_ORIGIN", "https://mail.veyro.dk")
os.environ.setdefault("WEBMAIL_STAFF", "staff@example.test")
import app as web
import remembered_sessions


def edge_value(record):
    return base64.urlsafe_b64encode(json.dumps(record, separators=(",",":")).encode()).decode().rstrip("=")


class ExternalAccounts(unittest.TestCase):
    slot = "ab" * 16
    other = "cd" * 16
    address = "person@example.test"
    password = "synthetic-app-password"

    def setUp(self):
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        key = directory / "key"
        key.write_bytes(Fernet.generate_key())
        self.now = int(time.time())
        self.db = directory / "external.sqlite3"
        self.store = remembered_sessions.Store(self.db, key, clock=lambda: self.now, secret_limit=36000)
        self.mock(web, "EXTERNAL_STORE", self.store)
        self.mock(web, "REMEMBERED", remembered_sessions.Store(directory / "company.sqlite3", key))
        for name in ("EXTERNAL_SESSIONS", "OAUTH_ATTEMPTS", "SESSIONS", "LIMITS", "DELIVERIES"):
            self.mock(web, name, {})
        self.mock(web, "KEY", Fernet(Fernet.generate_key()))
        self.mock(time, "time", side_effect=lambda: self.now)
        token = "synthetic-origin-" * 5
        read = Path.read_text
        self.mock(Path, "read_text", autospec=True, side_effect=lambda p, *a, **kw:
                  token if p.name == "origin-token" else read(p, *a, **kw))
        self.headers = {"X-Veyro-Origin-Token":token, "X-Veyro-Client-IP":"192.0.2.1", "Origin":web.ORIGIN}
        self.http = web.app.test_client()
        self.connect = self.mock(web.mailstore, "external_connect", side_effect=lambda *a, **kw: MagicMock())
        self.mock(web.mailstore, "folder_list", return_value=[{"id":"SU5CT1g","name":"INBOX","role":"inbox"}])
        self.send = self.mock(web.mailstore, "external_send", return_value={"sent":True,"savedCopy":True})
        self.company_send = self.mock(web.mailstore, "send_message", side_effect=AssertionError("unexpected company SMTP"))
        self.mock(web.mailstore, "connect", side_effect=AssertionError("unexpected company IMAP"))
        self.mock(web, "credential_version", side_effect=AssertionError("unexpected Mailcow credential lookup"))
        self.real_registration = web.account.web_registration
        self.registration = self.mock(web.account, "web_registration", return_value={"clientId":"app-id", "clientSecret":"fixture"})
        self.provider = self.mock(web.account, "_provider_json", side_effect=self.provider_response)

    def mock(self, obj, attr, *args, **kwargs):
        return self.enterContext(patch.object(obj, attr, *args, **kwargs))

    def provider_response(self, host, path, *, form=None, authorization=None):
        if host == "openidconnect.googleapis.com" and path == "/v1/userinfo":
            self.assertEqual(authorization, "synthetic-access")
            return {"email_verified":True, "email":self.address}
        self.assertIn(host, {"oauth2.googleapis.com", "login.microsoftonline.com"})
        self.assertEqual((form["client_id"],form["client_secret"]), ("app-id","fixture"))
        if form["grant_type"] == "refresh_token":
            self.assertEqual(form["refresh_token"], "synthetic-refresh")
            return {"token_type":"Bearer", "access_token":"new-access", "refresh_token":"rotated-refresh", "expires_in":3600}
        self.assertEqual(form["grant_type"], "authorization_code")
        return {"token_type":"Bearer", "access_token":"synthetic-access", "refresh_token":"synthetic-refresh", "expires_in":3600}

    def request(self, path, data=None, *, slot=None, csrf=None, http=None, headers=None):
        edge = {**self.headers, "X-Veyro-Mail-Slot":slot or self.slot, **(headers or {})}
        if csrf is not None:
            edge["X-CSRF-Token"] = csrf
        http = http or self.http
        if data is not None:
            return http.post(path, base_url=web.ORIGIN, headers=edge, json=data)
        return http.get(path, base_url=web.ORIGIN, headers=edge)

    def cookie(self, name=web.EXTERNAL_COOKIE):
        return self.http.get_cookie(name, domain="mail.veyro.dk")

    def login(self, remember=True, **kwargs):
        result = self.request("/api/external/login", {"address":self.address, "provider":"fastmail",
                              "password":self.password, "remember":remember}, **kwargs)
        self.assertEqual(result.status_code, 200, result.json)
        return result

    def begin(self, provider="google", remember=True):
        response = self.request("/api/external/oauth/start", {"provider":provider,"remember":remember,"address":self.address})
        self.assertEqual(response.status_code, 200, response.json)
        return parse_qs(urlsplit(response.json["url"]).query)

    def finish(self, state, provider="google", *, http=None, error=None, **kwargs):
        http = http or self.http
        params = {"state":state, **({"error":error} if error else {"code":"fixture-code"})}
        http.set_cookie("veyro_callback", edge_value(params), domain="mail.veyro.dk")
        try:
            return self.request("/api/external/oauth/callback/" + provider, http=http, **kwargs)
        finally:
            http.delete_cookie("veyro_callback", domain="mail.veyro.dk")

    def test_remembered_password_login_restores_after_restart_and_logout_removes_it(self):
        signed = self.login()
        self.assertTrue(signed.json["external"])
        self.assertFalse(signed.json["canManageOrganizations"])
        csrf = signed.json["csrfToken"]
        self.assertNotIn(self.password, signed.get_data(as_text=True))
        sid = self.cookie().value
        self.assertEqual(len(sid), 48)
        self.assertTrue(self.cookie().secure and self.cookie().http_only)
        self.assertEqual(self.cookie().max_age, remembered_sessions.LIFETIME)
        self.assertNotIn(self.password.encode(), self.db.read_bytes())
        self.assertNotIn(sid.encode(), self.db.read_bytes())
        self.assertEqual(json.loads(self.store.get(sid)["password"])["password"], self.password)
        web.EXTERNAL_SESSIONS.clear()
        self.mock(web, "KEY", Fernet(Fernet.generate_key()))
        self.assertEqual(self.request("/api/external/session", slot=self.other).status_code, 401)
        self.assertEqual(self.request("/api/external/session").json["csrfToken"], csrf)
        self.assertEqual(self.request("/api/external/folders").status_code, 200)
        self.assertEqual(self.connect.call_args.args[:3], ("fastmail", self.address, self.password))
        self.assertEqual(self.request("/api/external/logout", {}, csrf="wrong").status_code, 403)
        self.assertIsNotNone(self.store.get(sid))
        cleared = self.request("/api/external/logout", {}, csrf=csrf)
        self.assertEqual(cleared.status_code, 200)
        self.assertIsNone(self.cookie())
        self.assertIsNone(self.store.get(sid))
        self.http.set_cookie(web.EXTERNAL_COOKIE, sid, domain="mail.veyro.dk")
        self.assertEqual(self.request("/api/external/session").status_code, 401)

    def test_ephemeral_login_cannot_authenticate_to_company_or_other_slots(self):
        csrf = self.login(False).json["csrfToken"]
        self.assertIsNone(self.cookie().max_age)
        self.assertIsNone(self.store.get(self.cookie().value))
        for path in ("/api/session", "/api/admin/organizations"):
            self.assertEqual(self.request(path).status_code, 401)
        self.assertEqual(self.request("/api/external/session", slot=self.other).status_code, 401)
        self.assertEqual(self.request("/api/external/messages/1.2/action?folder=SU5CT1g", {"action":"category"}, csrf=csrf).status_code, 422)
        self.assertEqual(self.request("/api/send", {"to":self.address,"text":"fixture"}, csrf=csrf).status_code, 401)
        self.assertEqual(self.request("/api/send", {}, csrf=csrf, slot=self.other, headers={"X-Veyro-Mail-External":"1"}).status_code, 401)
        self.send.assert_not_called()
        self.company_send.assert_not_called()
        web.EXTERNAL_SESSIONS.clear()
        self.assertEqual(self.request("/api/external/session").status_code, 401)

    def test_external_attachment_send_is_idempotent_even_with_an_in_flight_request(self):
        csrf = self.login(False).json["csrfToken"]
        extra = {"X-Veyro-Mail-External":"1", "Idempotency-Key":"synthetic-external-send-001"}
        data = {"to":"recipient@example.test", "subject":"fixture", "text":"",
                "attachments":[{"filename":"fixture.txt","content":base64.b64encode(b"sample attachment").decode()}]}
        started, release = threading.Event(), threading.Event()

        def deliver(client, provider, address, credential, message, folders, *, oauth, **kwargs):
            self.assertEqual((provider, address, credential, oauth), ("fastmail", self.address, self.password, False))
            mime, _ = web.mailstore.prepare_message(client, address, message)
            part, = mime.iter_attachments()
            self.assertEqual((part.get_filename(), part.get_payload(decode=True)), ("fixture.txt", b"sample attachment"))
            started.set()
            self.assertTrue(release.wait(5))
            return {"sent":True, "savedCopy":True}
        self.send.side_effect = deliver
        second = web.app.test_client()
        second.set_cookie(web.EXTERNAL_COOKIE, self.cookie().value, domain="mail.veyro.dk")
        def submit(http, message=data, proof=csrf):
            return self.request("/api/send", {"attachmentSubmission":message}, csrf=proof, headers=extra, http=http)
        self.assertEqual(submit(second, proof="different-account-token").status_code, 403)
        with ThreadPoolExecutor(max_workers=1) as pool:
            one = pool.submit(submit, self.http)
            try:
                self.assertTrue(started.wait(5))
                self.assertEqual(submit(second).status_code, 409)
            finally:
                release.set()
            self.assertEqual(one.result(timeout=5).json, {"sent":True, "savedCopy":True})
        self.assertEqual(submit(second).status_code, 200)
        self.assertEqual(submit(second, {**data,"subject":"changed"}).status_code, 409)
        self.send.assert_called_once()
        self.company_send.assert_not_called()

    def test_oauth_state_provider_pkce_single_use_and_refresh_survives_restart(self):
        query = self.begin()
        state = query["state"][0]
        self.assertRegex(state, "^" + self.slot + r"\.[a-zA-Z0-9_-]{43}$")
        self.assertEqual(query["redirect_uri"], [web.ORIGIN+"/external/callback/google"])
        self.assertEqual(query["code_challenge_method"], ["S256"])
        self.assertTrue(self.cookie(web.OAUTH_COOKIE).http_only)
        self.assertEqual(self.cookie(web.OAUTH_COOKIE).max_age, 600)
        for kwargs in ({"provider":"microsoft"}, {"slot":self.other}, {"http":web.app.test_client()}):
            self.assertEqual(self.finish(state, **kwargs).status_code, 400)
        self.assertEqual(self.finish(state+"x").status_code, 400)
        raw_query = "/api/external/oauth/callback/google?state=" + state + "&code=fixture-code"
        self.assertEqual(self.request(raw_query).status_code, 400)
        self.provider.assert_not_called()
        response = self.finish(state)
        self.assertEqual((response.status_code, response.location), (303, "/e/"+self.slot+"/"))
        self.assertIsNone(self.cookie(web.OAUTH_COOKIE))
        grant = self.provider.call_args_list[0].kwargs["form"]
        proof = hashlib.sha256(grant["code_verifier"].encode()).digest()
        self.assertEqual(query["code_challenge"], [base64.urlsafe_b64encode(proof).decode().rstrip("=")])
        self.assertEqual(grant["redirect_uri"], web.ORIGIN+"/external/callback/google")
        self.assertEqual(self.connect.call_args.args[:3], ("google", self.address, "synthetic-access"))
        self.assertTrue(self.connect.call_args.kwargs["oauth"])
        self.assertEqual(self.finish(state).status_code, 400)
        sid = self.cookie().value
        original = self.store.get(sid)
        self.now += 3600
        web.EXTERNAL_SESSIONS.clear()
        self.assertEqual(self.request("/api/external/folders").status_code, 200)
        self.assertEqual(self.connect.call_args.args[:3], ("google", self.address, "new-access"))
        saved = self.store.get(sid)
        self.assertEqual(json.loads(saved["password"])["refresh"], "rotated-refresh")
        self.assertEqual((saved["issued"], saved["expires"]), (original["issued"], original["expires"]))
        web.EXTERNAL_SESSIONS.clear()
        self.assertEqual(self.request("/api/external/session").json["csrfToken"], original["csrf"])
        self.now = original["expires"]
        self.assertEqual(self.request("/api/external/session").status_code, 401)
        self.assertIsNone(self.store.get(sid))

    def test_oauth_denial_or_expiry_never_creates_a_mailbox_session(self):
        first = self.begin("microsoft")
        self.assertEqual(first["login_hint"], [self.address])
        state = first["state"][0]
        denied = self.finish(state, provider="microsoft", error="access_denied")
        self.assertEqual((denied.status_code, denied.location), (303, "/e/"+self.slot+"/?error=oauth"))
        self.assertIsNone(self.cookie(web.EXTERNAL_COOKIE))
        self.assertIsNone(self.cookie(web.OAUTH_COOKIE))
        second = self.begin("microsoft")
        web.OAUTH_ATTEMPTS[self.cookie(web.OAUTH_COOKIE).value]["until"] = time.monotonic() - 1
        self.assertEqual(self.finish(second["state"][0], provider="microsoft").status_code, 400)
        self.provider.assert_not_called()
        self.connect.assert_not_called()

    def test_oauth_replacement_revokes_only_the_browser_slot_that_started_it(self):
        self.login()
        original = self.cookie().value
        other_browser = web.app.test_client()
        other_browser.set_cookie(web.EXTERNAL_COOKIE, original, domain="mail.veyro.dk")
        self.login(slot=self.other, http=other_browser)
        other_sid = other_browser.get_cookie(web.EXTERNAL_COOKIE, domain="mail.veyro.dk").value
        self.assertIsNotNone(self.store.get(original))
        query = self.begin()
        # The callback carries only the verifier cookie from the redirect, never an old session.
        self.http.delete_cookie(web.EXTERNAL_COOKIE, domain="mail.veyro.dk")
        response = self.finish(query["state"][0])
        self.assertEqual(response.status_code, 303)
        self.assertIsNone(self.store.get(original))
        self.assertNotIn(original, web.EXTERNAL_SESSIONS)
        self.assertIsNotNone(self.store.get(other_sid))
        self.assertEqual(self.request("/api/external/session", slot=self.other, http=other_browser).status_code, 200)

    def test_temporary_refresh_failure_preserves_session_and_revoked_grant_retires_it(self):
        state = self.begin()["state"][0]
        self.assertEqual(self.finish(state).status_code, 303)
        sid = self.cookie().value
        web.EXTERNAL_SESSIONS.clear()
        self.now += 3600
        self.provider.side_effect = web.MailError("Provider unavailable", 502)
        self.assertEqual(self.request("/api/external/folders").status_code, 502)
        self.assertEqual(self.request("/api/external/session").status_code, 200)
        self.assertIsNotNone(self.store.get(sid))
        self.provider.side_effect = web.account.ProviderGrantExpired("Provider ended consent", 401)
        self.assertEqual(self.request("/api/external/folders").status_code, 401)
        self.assertEqual(self.request("/api/external/session").status_code, 401)
        self.assertIsNone(self.store.get(sid))

    def test_public_provider_availability_reports_only_configured_registrations(self):
        self.registration.side_effect = self.real_registration
        self.mock(Path, "read_bytes", side_effect=FileNotFoundError())
        path = "/api/external/providers"
        spoof = {"X-Veyro-Web-Google-OAuth":'{"clientId":"spoof","clientSecret":"spoof"}'}
        self.assertEqual(self.request(path, headers=spoof).json, {"google":False, "microsoft":False})
        config = edge_value({"clientId":"id","clientSecret":"private-fixture"})
        self.http.set_cookie("veyro_reg_microsoft", config, domain="mail.veyro.dk")
        self.http.set_cookie("veyro_reg_google", "invalid!", domain="mail.veyro.dk")
        result = self.request("/api/external/providers")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json, {"google":False, "microsoft":True})
        self.assertNotIn("Set-Cookie", result.headers)
        self.assertNotIn("private-fixture", result.get_data(as_text=True))
        with patch.object(Path, "read_bytes", return_value=b'{"google":{"clientId":"mounted","clientSecret":"private"}}'):
            self.assertEqual(self.request(path).json, {"google":True, "microsoft":True})

    def test_rotated_refresh_is_saved_after_a_temporary_database_failure_without_another_exchange(self):
        state = self.begin()["state"][0]
        self.assertEqual(self.finish(state).status_code, 303)
        sid = self.cookie().value
        expiry = self.store.get(sid)["expires"]
        web.EXTERNAL_SESSIONS.clear()
        self.now += 3600
        with patch.object(self.store, "replace_secret", side_effect=remembered_sessions.Unavailable()):
            self.assertEqual(self.request("/api/external/folders").status_code, 503)
        self.assertEqual(self.request("/api/external/folders").status_code, 200)
        grants = [call.kwargs["form"] for call in self.provider.call_args_list if call.kwargs.get("form")]
        self.assertEqual([g["grant_type"] for g in grants], ["authorization_code", "refresh_token"])
        stored = self.store.get(sid)
        self.assertEqual(stored["expires"], expiry)
        self.assertEqual(json.loads(stored["password"])["refresh"], "rotated-refresh")


if __name__ == "__main__":
    unittest.main()
