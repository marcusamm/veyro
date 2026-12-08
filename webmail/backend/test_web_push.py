"""Offline regression tests for device binding, encrypted delivery and retry cursors."""
import base64
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
import http_ece
from py_vapid import Vapid02

import web_push


class BrowserPushTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.key = self.directory / "session-key"
        self.key.write_bytes(Fernet.generate_key())
        self.now = 1800000000
        self.store = web_push.Store(self.directory / "push.db", self.key, clock=lambda: self.now)
        self.client_key = ec.generate_private_key(ec.SECP256R1())
        self.auth = bytes(range(16))
        point = self.client_key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
        self.endpoint = "https://web.push.apple.com/privateDeviceEndpoint"
        self.keys = {"auth": web_push.b64url(self.auth), "p256dh": web_push.b64url(point)}
        self.sid = "s" * 48

    def subscribe(self, **overrides):
        params = dict(sid=self.sid, mailbox="/", email="User@Example.test",
                      subscription={"endpoint": self.endpoint, "keys": self.keys},
                      validity=15, uid=300, expires=self.now + 3600)
        self.store.subscribe(**dict(params, **overrides))

    def test_public_key_stable_valid_and_separate_from_encryption_key(self):
        public = self.store.public_key()
        parsed = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), web_push.key_bytes(public, 65))
        self.assertEqual(parsed.key_size, 256)
        other = web_push.Store(self.directory / "other.db", self.key)
        self.assertEqual(public, other.public_key())
        self.key.write_bytes(Fernet.generate_key())
        self.assertNotEqual(public, other.public_key())
        self.key.write_bytes(b"broken")
        with self.assertRaises(web_push.Unavailable):
            self.store.public_key()

    def test_only_accepted_provider_routes_and_valid_keys(self):
        for endpoint in ("https://fcm.googleapis.com/fcm/send/012abc:xyz_-",
                         "https://fcm.googleapis.com/wp/abc_", self.endpoint,
                         "https://updates.push.services.mozilla.com/wpush/v2/a_bc",
                         "https://wns2-am3p.notify.windows.com/w/?token=abc%2Fdef%3D"):
            self.assertTrue(web_push.endpoint_parts(endpoint))
        for endpoint in ("https://example.test/test", "http://web.push.apple.com/a", self.endpoint + "?",
                         self.endpoint + "#", self.endpoint + "\r\n", "https://web.push.apple.com@localhost/a",
                         "https://fcm.googleapis.com:443/wp/a", "https://fcm.googleapis.com/wp/../secrets",
                         "https://fcm.googleapis.com/wp/..", "https://web.push.apple.com.evil/a",
                         "https://example.test/https://web.push.apple.com/a", "https://web.push.apple.com/%2f",
                         "https://fcm.googleapis.com/messaging/send", "https://x.notify.windows.com/w/?token=abc&x=1"):
            with self.subTest(endpoint=endpoint), self.assertRaises(web_push.Invalid):
                self.subscribe(subscription={"endpoint": endpoint, "keys": self.keys})
        for keys in ({}, dict(self.keys, auth="abcd"), dict(self.keys, p256dh=web_push.b64url(b"\x04" + bytes(64))),
                     dict(self.keys, p256dh=self.keys["p256dh"] + "=")):
            with self.assertRaises(web_push.Invalid):
                self.subscribe(subscription={"endpoint": self.endpoint, "keys": keys})
        for kwargs in ({"expires": self.now}, {"sid": "bad"}, {"mailbox": "/../"}, {"uid": -1},
                       {"subscription": {"endpoint": self.endpoint, "keys": self.keys, "expirationTime": self.now * 1000}}):
            with self.assertRaises(web_push.Invalid):
                self.subscribe(**kwargs)

    def test_baseline_resume_rebind_logout_and_encrypted_storage(self):
        self.subscribe()
        saved = self.store.database.read_bytes()
        for value in (self.endpoint, self.sid, "user@example.test", self.keys["auth"], self.keys["p256dh"]):
            self.assertNotIn(value.encode(), saved)
        self.assertEqual(self.store.database.stat().st_mode & 0o777, 0o600)
        claimed, = self.store.due()
        self.assertEqual((claimed["validity"], claimed["uid"]), (15, 300))
        self.subscribe(uid=999)
        self.assertEqual(self.store.due(), [])
        self.store.update(claimed, validity=15, uid=301, delay=1)
        self.now += 1
        updated, = self.store.due()
        self.assertEqual(updated["uid"], 301)
        other_sid = "t" * 48
        slot = "/u/" + "a" * 32 + "/"
        self.subscribe(sid=other_sid, mailbox=slot)
        self.subscribe(sid=other_sid, email="new@example.test", uid=1)
        self.store.unsubscribe(sid=self.sid, mailbox="/", endpoint=self.endpoint)
        self.assertFalse(self.store.enabled(sid=self.sid, mailbox="/", endpoint=self.endpoint))
        new_rows = self.store.due()
        self.assertEqual({r["mailbox"] for r in new_rows}, {"/", slot})
        new = next(r for r in new_rows if r["mailbox"] == "/")
        self.assertEqual((new["sid"], new["uid"]), (other_sid, 1))
        self.store.update(updated, validity=11, uid=111)
        self.store.remove(updated)
        with patch("web_push.http.client.HTTPSConnection") as send:
            self.assertEqual(self.store.deliver(updated), 409)
            send.assert_not_called()
        self.store.unsubscribe(sid=other_sid, mailbox=slot, endpoint=self.endpoint)
        self.assertTrue(self.store.enabled(sid=other_sid, mailbox="/", endpoint=self.endpoint))
        self.assertFalse(self.store.enabled(sid=other_sid, mailbox=slot, endpoint=self.endpoint))
        self.store.forget_session(other_sid)
        self.assertFalse(self.store.enabled(sid=other_sid, mailbox="/", endpoint=self.endpoint))

    def test_retry_lease_and_expiration(self):
        self.subscribe(subscription={"endpoint": self.endpoint, "keys": self.keys,
                                     "expirationTime": (self.now + 300) * 1000})
        old, = self.store.due()
        self.now += web_push.LEASE_SECONDS - 1
        self.assertEqual(self.store.due(), [])
        self.now += 1
        retry, = self.store.due()
        self.store.remove(old)
        self.store.defer(retry, delay=2)
        self.now += 2
        retry, = self.store.due()
        self.assertEqual((retry["validity"], retry["uid"]), (15, 300))
        self.now += 1000
        self.assertEqual(self.store.due(), [])
        self.assertFalse(self.store.enabled(sid=self.sid, mailbox="/", endpoint=self.endpoint))

    def test_limits_and_repeat_subscriptions(self):
        with patch("web_push.MAX_PER_ACCOUNT", 1), patch("web_push.MAX_SUBSCRIPTIONS", 2):
            self.subscribe()
            self.subscribe(uid=4)
            slot = "/u/" + "b" * 32 + "/"
            with self.assertRaises(web_push.Full):
                self.subscribe(mailbox=slot)
            self.subscribe(mailbox=slot, email="second@example.test")
            with self.assertRaises(web_push.Full):
                self.subscribe(mailbox="/u/" + "c" * 32 + "/", email="third@example.test")
        self.assertEqual(len(self.store.due()), 2)

    def test_signed_encrypted_delivery_and_no_redirects(self):
        self.subscribe()
        row, = self.store.due()
        with patch("web_push.http.client.HTTPSConnection") as factory:
            connection = factory.return_value
            connection.getresponse.return_value.status = 307
            self.assertEqual(self.store.deliver(row), 307)
            factory.assert_called_once_with("web.push.apple.com", timeout=5)
            connection.request.assert_called_once()
            args, kwargs = connection.request.call_args
            self.assertEqual(args, ("POST", "/privateDeviceEndpoint"))
            headers = kwargs["headers"]
            self.assertTrue(Vapid02.verify(headers["Authorization"]))
            token, key = headers["Authorization"].removeprefix("vapid t=").split(",k=")
            self.assertEqual(key, self.store.public_key())
            encoded_claims = token.split(".")[1]
            claims = json.loads(base64.urlsafe_b64decode(encoded_claims + "=" * (-len(encoded_claims) % 4)))
            self.assertEqual(claims["aud"], "https://web.push.apple.com")
            self.assertEqual(claims["exp"], self.now + 12 * 3600)
            self.assertEqual(headers["Content-Encoding"], "aes128gcm")
            self.assertLessEqual(len(headers["Topic"]), 32)
            encrypted = kwargs["body"]
            self.assertNotIn(b"mailbox", encrypted)
            decrypted = http_ece.decrypt(encrypted, private_key=self.client_key, auth_secret=self.auth,
                                         version="aes128gcm")
            expected_tag = "veyro-mail-notifications-" + hashlib.sha256(b"/\nuser@example.test").hexdigest()
            self.assertEqual(json.loads(decrypted), {"mailbox": "/", "tag": expected_tag})
            connection.close.assert_called_once()
            connection.getresponse.return_value.status = 410
            self.assertEqual(self.store.deliver(row), 410)
            self.assertNotEqual(encrypted, connection.request.call_args.kwargs["body"])
            connection.request.side_effect = TimeoutError()
            self.assertEqual(self.store.deliver(row), 0)
            self.store.remove(row)
            self.assertEqual(self.store.deliver(row), 409)


if __name__ == "__main__":
    unittest.main()
