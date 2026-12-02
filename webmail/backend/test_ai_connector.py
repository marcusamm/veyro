"""Exercise the delegated-access boundary without connecting to employee mail."""
import hashlib
import json
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlsplit

from cryptography.fernet import Fernet
from flask import Flask, g
from werkzeug.datastructures import MultiDict
import ai_grants
import ai_connector as ai


class ConnectorTest(unittest.TestCase):
    def setUp(self):
        self.address = "owner@example.test"
        self.version = "credential-version-one"
        self.cb = "https://claude.ai/api/mcp/auth_callback"
        self.verifier = "v" * 48
        self.provider = "claude"

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.database = Path(tmp.name) / "grants.sqlite3"
        self.key_file = Path(tmp.name) / "storage-key"
        self.key_file.write_bytes(Fernet.generate_key())
        self.now = time.time()
        self.restart()
        self.sign = patch.object(ai, "signing_key", return_value=b"fixture-signing-key")
        self.sign.start()
        self.addCleanup(self.sign.stop)

    def restart(self):
        app = Flask(__name__)
        app.testing = True
        self.key = Fernet(Fernet.generate_key())
        store = ai_grants.Store(self.database, self.key_file, clock=lambda: self.now)

        @app.before_request
        def fake_authenticated_gateway():
            g.ip = "127.0.0.1"
            g.session = SimpleNamespace(email=self.address, generation=self.version, secret=self.key.encrypt(b"fixture"))

        self.revoke_mailbox = ai.install(app, lambda address: self.version, lambda *args: None, self.key, store)
        self.http = app.test_client()

    def register(self, callback=None, method="none", **metadata):
        return self.http.post("/api/ai/protocol/register", json={
            "redirect_uris": [callback or self.cb], "token_endpoint_auth_method": method, **metadata})

    def params(self, cid, **overrides):
        return {"client_id": cid, "redirect_uri": self.cb, "state": "opaque state", "response_type": "code",
                "resource": ai.RESOURCE, "scope": "mail.read mail.draft", "code_challenge_method": "S256",
                "code_challenge": ai.encode(hashlib.sha256(self.verifier.encode()).digest()), **overrides}

    def start(self, params, scopes):
        response = self.http.post("/api/ai/authorize", json={"action":"allow", "params":params, "scopes":scopes, "persistent":True})
        self.assertEqual(response.status_code, 200, response.json)
        url = urlsplit(response.json["redirect"])
        parsed = parse_qs(url.query)
        self.assertEqual(parsed["iss"], [ai.ISSUER])
        self.assertEqual(parsed["state"], [params["state"]])
        return parsed["code"][0]

    def exchange(self, cid, code, **overrides):
        data = dict(grant_type="authorization_code", code=code, client_id=cid, redirect_uri=self.cb,
                    code_verifier=self.verifier, resource=ai.RESOURCE)
        return self.http.post("/api/ai/protocol/token", data={**data, **overrides})

    def renew(self, cid, refresh, **data):
        return self.http.post("/api/ai/protocol/token", data=dict(
            grant_type="refresh_token", client_id=cid, refresh_token=refresh, **data))

    def grant(self, scopes):
        cid = self.register().json["client_id"]
        return self.exchange(cid, self.start(self.params(cid), scopes)).json["access_token"]

    def rpc(self, token, method, params=None):
        return self.http.post("/api/ai/protocol/mcp", json=dict(jsonrpc="2.0", id=1, method=method, params=params or {}),
                              headers={"Authorization": "Bearer " + token})

    def test_registration_and_authorization_bind_exact_callback(self):
        for uri in ["https://claude.ai@other.test/api/mcp/auth_callback", self.cb + "?redirect=bad", "http://other.test/oauth/callback"]:
            self.assertEqual(self.register(uri).status_code, 400)
        for uri in [self.cb, "https://chatgpt.com/connector_platform_oauth_redirect",
                    "https://oauth-redirect.googleusercontent.com/r/fixture", "http://localhost:7365/oauth/callback"]:
            self.assertEqual(self.register(uri).status_code, 201)
        cid = self.register().json["client_id"]
        for overrides in [dict(redirect_uri="https://chatgpt.com/connector_platform_oauth_redirect"), dict(code_challenge_method="plain"),
                          dict(resource="https://other.test/mcp"), dict(scope="mail.send")]:
            res = self.http.post("/api/ai/authorize", json={"action":"review", "params":self.params(cid, **overrides)})
            self.assertEqual(res.status_code, 400)
        res = self.http.post("/api/ai/authorize", json={"action":"allow", "params":self.params(cid, scope=ai.READ), "scopes":[ai.DRAFT]})
        self.assertEqual(res.status_code, 400)

    def test_exchange_rejects_wrong_verifier_client_audience_replay(self):
        cid = self.register().json["client_id"]
        code = self.start(self.params(cid), [ai.READ])
        for client, p in [(self.register().json["client_id"],{}),(cid,{"code_verifier":"wrong"*12}),(cid,{"resource":"https://other.test/mcp"})]:
            self.assertEqual(self.exchange(client, code, **p).status_code, 400)
        access = self.exchange(cid, code)
        self.assertEqual(access.json["scope"], ai.READ)
        self.assertEqual(self.exchange(cid, code).status_code, 400)

    def test_disabling_mailbox_retires_issued_and_pending_grants(self):
        cid = self.register().json["client_id"]
        issued = self.exchange(cid, self.start(self.params(cid), [ai.READ])).json
        pending = self.start(self.params(cid), [ai.READ])
        self.revoke_mailbox(self.address)
        self.assertEqual(self.exchange(cid, pending).json["error"], "invalid_grant")
        self.assertEqual(self.rpc(issued["access_token"], "tools/list").status_code, 401)
        self.assertEqual(self.renew(cid, issued["refresh_token"]).json["error"], "invalid_grant")

    def test_confidential_client_secret(self):
        client = self.register(method="client_secret_post").json
        cid = client["client_id"]
        code = self.start(self.params(cid), [ai.READ])
        self.assertEqual(self.exchange(cid, code, client_secret="wrong").status_code, 400)
        self.assertEqual(self.exchange(cid, code, client_secret=client["client_secret"]).status_code, 200)

    def test_chatgpt_registration_without_secret_then_discovery(self):
        self.cb = "https://chatgpt.com/connector_platform_oauth_redirect"
        registered = self.http.post("/api/ai/protocol/register", json={"redirect_uris":[self.cb]}).json
        self.assertNotIn("client_secret", registered)
        cid = registered["client_id"]
        code = self.start(self.params(cid), [ai.READ])
        token = self.exchange(cid, code).json["access_token"]
        for desc in self.rpc(token, "tools/list").json["result"]["tools"]:
            self.assertEqual(desc["_meta"]["securitySchemes"], [{"type":"oauth2", "scopes":[ai.READ]}])
        err = self.rpc(token, "tools/call", dict(name="save_draft", arguments={})).json["result"]
        self.assertIn('scope="mail.draft"', err["_meta"]["mcp/www_authenticate"][0])

    def test_mailbox_binding_revocation_and_password_change(self):
        owner = self.address
        token = self.grant([ai.READ])
        grant = self.http.get("/api/ai/connections").json["connections"][0]
        self.address = "other@example.test"
        self.assertFalse(self.http.get("/api/ai/connections").json["connections"])
        self.http.post("/api/ai/revoke", json=dict(id=grant["id"]))
        with patch.object(ai.mailstore, "connect") as connect, patch.object(ai.mailstore, "read_message") as read:
            read.return_value = dict(subject="fixture", date="", text="hello", cc="", to="", **{"from":""})
            result = self.rpc(token, "tools/call", {"name":"read_inbox_message","arguments":{"id":"1.2"}}).json["result"]
            self.assertEqual(json.loads(result["content"][0]["text"])["text"], "hello")
            connect.assert_called_once_with(owner, "fixture")
            read.assert_called_once_with(connect.return_value, "INBOX", "1.2", mark_seen=False)
        self.address = owner
        token2 = self.grant([ai.DRAFT])
        self.http.post("/api/ai/revoke", json=dict(id=grant["id"]))
        self.assertEqual(self.rpc(token, "tools/list").status_code, 401)
        self.assertEqual([t["name"] for t in self.rpc(token2, "tools/list").json["result"]["tools"]], ["save_draft"])
        self.version = "changed"
        self.assertEqual(self.rpc(token2, "tools/list").status_code, 401)

    def test_draft_only_does_not_send_and_a_retry_is_deduplicated_across_renewal(self):
        cid = self.register().json["client_id"]
        issued = self.exchange(cid, self.start(self.params(cid), [ai.DRAFT])).json
        token = issued["access_token"]
        params = dict(name="save_draft", arguments=dict(request_id="stable-fixture-2000", to="to@example.test", subject="Fixture", text="Body"))
        client = MagicMock()
        client.search.side_effect = [[],[12]]
        with patch.object(ai.mailstore, "connect", return_value=client), patch.object(ai.mailstore,"folder_list", return_value=[dict(name="Drafts",role="drafts")]):
            self.assertTrue(self.rpc(token, "tools/call", {"name":"read_inbox_message","arguments":{"id":"1.2"}}).json["result"]["isError"])
            self.assertTrue(json.loads(self.rpc(token,"tools/call",params).json["result"]["content"][0]["text"])["saved"])
            renewed = self.renew(cid, issued["refresh_token"]).json["access_token"]
            self.assertTrue(json.loads(self.rpc(renewed,"tools/call",params).json["result"]["content"][0]["text"])["saved"])
        self.assertEqual(client.search.call_args_list[0], client.search.call_args_list[1])
        client.append.assert_called_once()
        self.assertIn(b"\\Draft", client.append.call_args.kwargs["flags"])

    def test_access_expiry_and_mcp_discovery(self):
        token = self.grant([ai.READ])
        self.assertEqual(self.rpc(token, "initialize", dict(protocolVersion="2025-06-18")).json["result"]["protocolVersion"], "2025-06-18")
        self.now += ai_grants.ACCESS_TTL + 1
        expired = self.rpc(token, "tools/list")
        self.assertEqual(expired.status_code, 401)
        self.assertIn("oauth-protected-resource/mcp", expired.headers["WWW-Authenticate"])


    def test_explicit_renewable_consent_survives_restart_and_the_original_eight_hours(self):
        cid = self.register().json["client_id"]
        params = self.params(cid, scope="mail.read offline_access")
        review = self.http.post("/api/ai/authorize", json={"action":"review", "params":params}).json
        self.assertIs(review["renewable"], True)
        self.assertEqual(review["scopes"], [ai.READ])
        stale = self.http.post("/api/ai/authorize", json={"action":"allow", "params":params, "scopes":[ai.READ]})
        self.assertEqual(stale.status_code, 409)
        token = self.exchange(cid, self.start(params, [ai.READ])).json
        self.assertEqual(token["scope"], "mail.read offline_access")
        self.assertEqual(token["expires_in"], 3600)
        self.now += 3 * 86400
        self.restart()
        self.assertEqual(self.rpc(token["access_token"], "tools/list").status_code, 401)
        connection, = self.http.get("/api/ai/connections").json["connections"]
        self.assertIsNone(connection["expires"])
        self.assertEqual(connection["scopes"], [ai.READ])
        fresh = self.renew(cid, token["refresh_token"]).json
        self.assertNotEqual(fresh["refresh_token"], token["refresh_token"])
        self.assertEqual(self.rpc(fresh["access_token"], "ping").status_code, 200)
        with patch.object(ai.mailstore, "connect") as connect, patch.object(ai.mailstore, "list_messages", return_value={"messages":[], "nextCursor":None}):
            self.rpc(fresh["access_token"], "tools/call", {"name":"search_inbox", "arguments":{}})
            connect.assert_called_once_with(self.address, "fixture")
        self.http.post("/api/ai/revoke", json={"id":connection["id"]})
        self.assertEqual(self.renew(cid, fresh["refresh_token"]).json["error"], "invalid_grant")
        self.assertEqual(self.rpc(fresh["access_token"], "ping").status_code, 401)

    def test_refresh_validates_client_resource_scopes_and_replay_revokes_the_family(self):
        cid = self.register().json["client_id"]
        token = self.exchange(cid, self.start(self.params(cid), [ai.READ])).json
        refresh = token["refresh_token"]
        other = self.register().json["client_id"]
        self.assertEqual(self.renew(other, refresh).json["error"], "invalid_grant")
        self.assertEqual(self.renew(cid, refresh, resource=ai.ISSUER).json["error"], "invalid_target")
        self.assertEqual(self.renew(cid, refresh, scope=ai.DRAFT).json["error"], "invalid_scope")
        fresh = self.renew(cid, refresh, resource=ai.RESOURCE, scope=ai.READ).json
        self.assertEqual(self.rpc(token["access_token"], "ping").status_code, 401)
        self.assertEqual(self.rpc(fresh["access_token"], "ping").status_code, 200)
        self.assertEqual(self.renew(cid, refresh).json["error"], "invalid_grant")
        self.assertEqual(self.renew(cid, fresh["refresh_token"]).json["error"], "invalid_grant")
        self.assertEqual(self.rpc(fresh["access_token"], "ping").status_code, 401)

    def test_revocation_authenticates_the_client_and_credential_changes_retire_its_connection(self):
        client = self.register(method="client_secret_basic").json
        cid, secret = client["client_id"], client["client_secret"]
        code = self.start(self.params(cid), [ai.READ])
        data = dict(grant_type="authorization_code", code=code, code_verifier=self.verifier, redirect_uri=self.cb)
        token = self.http.post("/api/ai/protocol/token", data=data, auth=(cid,secret)).json
        form = {"grant_type":"refresh_token", "refresh_token":token["refresh_token"]}
        self.assertEqual(self.http.post("/api/ai/protocol/token", data=form, auth=(cid,"wrong")).json["error"], "invalid_client")
        revoke = "/api/ai/protocol/revoke"
        denied = self.http.post(revoke, data={"token":token["refresh_token"]}, auth=(cid,"wrong"))
        self.assertEqual(denied.status_code, 401)
        self.assertIn("Basic", denied.headers["WWW-Authenticate"])
        other = self.register().json["client_id"]
        self.assertEqual(self.http.post(revoke, data={"token":token["refresh_token"], "client_id":other}).status_code, 200)
        newer = self.http.post("/api/ai/protocol/token", data=form, auth=(cid,secret)).json
        self.http.post(revoke, data={"token":newer["access_token"]}, auth=(cid,secret))
        form["refresh_token"] = newer["refresh_token"]
        self.assertEqual(self.http.post("/api/ai/protocol/token", data=form, auth=(cid,secret)).json["error"], "invalid_grant")
        public = self.exchange(other, self.start(self.params(other), [ai.READ])).json
        self.version = "rotated"
        self.assertEqual(self.renew(other, public["refresh_token"]).json["error"], "invalid_grant")
        self.assertEqual(self.rpc(public["access_token"], "tools/list").status_code, 401)

    def test_code_only_registration_stays_temporary_and_ambiguous_requests_are_rejected(self):
        cid = self.register(grant_types=["authorization_code"]).json["client_id"]
        params = self.params(cid)
        self.assertFalse(self.http.post("/api/ai/authorize", json={"action":"review", "params":params}).json["renewable"])
        self.assertEqual(self.http.post("/api/ai/authorize", json={"action":"review", "params":self.params(cid, scope="mail.read offline_access")}).json["error"], "invalid_scope")
        token = self.exchange(cid, self.start(params, [ai.READ])).json
        self.assertEqual(token["expires_in"], 8*3600)
        self.assertNotIn("refresh_token", token)
        self.assertEqual(self.renew(cid, token["access_token"]).json["error"], "unauthorized_client")
        ambiguous = MultiDict([("client_id",cid), ("client_id","other"), ("grant_type","refresh_token")])
        self.assertEqual(self.http.post("/api/ai/protocol/token", data=ambiguous).json["error"], "invalid_request")
        for grants in [[], ["refresh_token"], ["authorization_code", "password"], {"authorization_code":True}]:
            self.assertEqual(self.register(grant_types=grants).json["error"], "invalid_client_metadata")

    def test_existing_signed_registration_needs_fresh_consent_for_renewal(self):
        old = {"redirect_uris":[self.cb], "token_endpoint_auth_method":"none"}
        key = ai.encode(json.dumps(["original-test-identifier",old], separators=(",",":")).encode())
        cid = key + "." + ai.signed("id", key)
        params = self.params(cid)
        self.assertTrue(self.http.post("/api/ai/authorize", json={"action":"review", "params":params}).json["renewable"])
        stale = self.http.post("/api/ai/authorize", json={"action":"allow", "params":params, "scopes":[ai.READ]})
        self.assertEqual(stale.status_code, 409)
        token = self.exchange(cid, self.start(params, [ai.READ])).json
        self.assertIn("refresh_token", token)


if __name__ == "__main__":
    unittest.main()
