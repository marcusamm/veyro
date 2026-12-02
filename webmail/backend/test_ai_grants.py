import os
from pathlib import Path
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor

from cryptography.fernet import Fernet

from ai_grants import ACCESS_TTL, LEGACY_TTL, Store, StoreFull, StoreScopeError, StoreUnavailable


class GrantStoreTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name)
        self.path = base / "grants.sqlite3"
        self.key = base / "session-key"
        self.key.write_bytes(Fernet.generate_key())
        self.now = 1800000000
        self.store = self.open()
        self.address = "fixture@example.test"
        self.password = "synthetic-mailbox-secret"
        self.resource = "https://mail.example.test/mcp"
        self.scopes = {"mail.read", "mail.draft", "offline_access"}

    def open(self):
        return Store(self.path, self.key, clock=lambda: self.now)

    def issue(self, address=None, **options):
        scopes = self.scopes if options.get("renewable", True) else {"mail.read"}
        return self.store.issue(address or self.address, self.password, "g1", "fixture-client",
                                "Example", scopes, self.resource, **options)

    def refresh(self, tokens, **options):
        kw = {"client": "fixture-client", "resource": self.resource, "credential_version": lambda address: "g1"}
        return self.store.refresh(tokens["refresh_token"], **{**kw, **options})

    def test_restart_expiry_and_storage(self):
        original = self.issue()
        self.assertEqual(original["expires_in"], ACCESS_TTL)
        self.store = self.open()
        self.assertEqual(self.store.access(original["access_token"], self.resource)["password"], self.password)
        self.assertEqual(self.store.connections(self.address)[0]["expires"], None)
        self.now += ACCESS_TTL
        self.assertIsNone(self.store.access(original["access_token"], self.resource))
        self.now += 365 * 86400
        refreshed = self.refresh(original)
        self.assertEqual(self.open().access(refreshed["access_token"], self.resource)["address"], self.address)
        data = self.path.read_bytes()
        for value in (self.address, self.password, original["access_token"], original["refresh_token"],
                      refreshed["access_token"], refreshed["refresh_token"]):
            self.assertNotIn(value.encode(), data)
        self.assertEqual(os.stat(self.path).st_mode & 0o777, 0o600)

    def test_binding_and_limited_access_scope(self):
        original = self.issue()
        self.assertIsNone(self.store.access(original["access_token"], self.resource + "/other"))
        self.assertIsNone(self.refresh(original, client="other-client"))
        self.assertIsNone(self.refresh(original, resource=self.resource + "/other"))
        for bad in [{"mail.send"}, {"offline_access"}, set()]:
            with self.assertRaises(StoreScopeError):
                self.refresh(original, scopes=bad)
        narrowed = self.refresh(original, scopes={"mail.read"})
        self.assertEqual(narrowed["scope"], "mail.read")
        self.assertEqual(self.store.access(narrowed["access_token"], self.resource)["scopes"], {"mail.read"})
        self.assertIsNone(self.store.access(original["access_token"], self.resource))
        full = self.refresh(narrowed)
        self.assertEqual(set(full["scope"].split()), self.scopes)

    def test_old_refresh_replay_retires_only_its_family(self):
        original = self.issue()
        separate = self.issue()
        latest = original
        for _ in range(5):
            latest = self.refresh(latest)
        self.assertIsNone(self.refresh(original, client="other-client"))
        self.assertIsNotNone(self.store.access(latest["access_token"], self.resource))
        # A guessed replacement nonce or signature cannot retire another grant.
        forged = dict(original, refresh_token=original["refresh_token"][:-2] + "!!")
        self.assertIsNone(self.refresh(forged))
        self.assertIsNotNone(self.store.access(latest["access_token"], self.resource))
        self.assertIsNone(self.refresh(original))
        self.assertIsNone(self.refresh(latest))
        self.assertIsNone(self.store.access(latest["access_token"], self.resource))
        self.assertIsNotNone(self.refresh(separate))

    def test_concurrent_refresh_detects_reuse(self):
        original = self.issue()
        barrier = threading.Barrier(2)
        def lookup(address):
            barrier.wait(timeout=5)
            return "g1"
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(self.refresh, original, credential_version=lookup) for _ in range(2)]
            results = [f.result(timeout=10) for f in futures]
        self.assertEqual(sum(r is not None for r in results), 1)
        self.assertEqual(self.store.connections(self.address), [])
        winner = next(r for r in results if r)
        self.assertIsNone(self.store.access(winner["access_token"], self.resource))

    def test_transient_credential_error_then_generation_change(self):
        original = self.issue()
        def unavailable(address):
            raise OSError("Temporary identity outage")
        with self.assertRaises(OSError):
            self.refresh(original, credential_version=unavailable)
        replacement = self.refresh(original)
        self.assertIsNone(self.refresh(replacement, credential_version=lambda address: "new-generation"))
        self.assertEqual(self.store.connections(self.address), [])
        self.assertIsNone(self.store.access(replacement["access_token"], self.resource))

    def test_revocation_paths_and_account_isolation(self):
        first, second = self.issue(), self.issue()
        other = self.issue("other@example.test")
        identifier = self.store.connections(self.address)[0]["id"]
        self.store.disconnect("other@example.test", identifier)
        self.assertEqual(len(self.store.connections(self.address)), 2)
        self.store.disconnect(self.address, identifier)
        self.assertIsNone(self.refresh(first))
        self.store.revoke(second["access_token"], "wrong-client")
        self.assertEqual(len(self.store.connections(self.address)), 1)
        self.store.revoke(second["refresh_token"], "fixture-client")
        self.assertIsNone(self.store.access(second["access_token"], self.resource))
        third = self.issue()
        self.store.revoke(third["access_token"], "fixture-client")
        self.assertIsNone(self.refresh(third))
        self.issue()
        self.store.revoke_account(self.address)
        self.assertEqual(self.store.connections(self.address), [])
        self.assertIsNotNone(self.refresh(other))

    def test_revocation_during_external_check_wins(self):
        original = self.issue()
        def revoke(address):
            self.open().revoke_account(address)
            return "g1"
        self.assertIsNone(self.refresh(original, credential_version=revoke))
        self.assertEqual(self.store.connections(self.address), [])

    def test_nonrenewable_connections_expire_and_release_slots(self):
        original = self.issue(renewable=False)
        self.assertNotIn("refresh_token", original)
        self.assertEqual(original["expires_in"], LEGACY_TTL)
        self.assertEqual(self.store.connections(self.address)[0]["expires"], self.now + LEGACY_TTL)
        self.now += LEGACY_TTL
        self.assertEqual(self.store.connections(self.address), [])
        self.assertIsNone(self.store.access(original["access_token"], self.resource))

    def test_missing_and_replaced_key_fail_closed(self):
        original = self.issue()
        intended = self.key.read_bytes()
        self.key.unlink()
        with self.assertRaises(StoreUnavailable):
            self.store.access(original["access_token"], self.resource)
        self.key.write_bytes(Fernet.generate_key())
        with self.assertRaises(StoreUnavailable):
            self.store.access(original["access_token"], self.resource)
        with self.assertRaises(StoreUnavailable):
            self.store.revoke_account(self.address)
        with self.assertRaises(StoreUnavailable):
            self.issue()
        self.key.write_bytes(intended)
        self.assertIsNotNone(self.refresh(original))

    def test_connection_limit_is_per_mailbox(self):
        from unittest.mock import patch
        with patch("ai_grants.MAX_PER_ACCOUNT", 1):
            self.issue()
            with self.assertRaises(StoreFull):
                self.issue()
            self.assertIsNotNone(self.issue("another@example.test"))
