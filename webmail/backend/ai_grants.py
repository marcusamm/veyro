"""Persistent mailbox OAuth grants. Only token digests and encrypted credentials reach disk."""
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager

from cryptography.fernet import Fernet, InvalidToken

from remembered_sessions import KEY_FILE

DATABASE = "/var/lib/veyro-webmail/ai-grants.sqlite3"
ACCESS_TTL = 3600
LEGACY_TTL = 8 * 3600
MAX_PER_ACCOUNT = 24
MAIL_SCOPES = {"mail.read", "mail.draft"}
ACCESS = re.compile(r"[A-Za-z0-9_-]{54}\Z")
IDENTIFIER = re.compile(r"[A-Za-z0-9_-]{24}\Z")
REFRESH = re.compile(r"r1\.([A-Za-z0-9_-]{24})\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}\Z")


class StoreUnavailable(Exception):
    """The database, encryption key or encrypted record could not be used."""


class StoreFull(Exception):
    """This mailbox already has the maximum number of active connections."""


class StoreScopeError(Exception):
    """A requested scope was empty or exceeds the original grant."""


def digest(token):
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def mac(key, label, value):
    return hmac.digest(key, label + b"\0" + value.encode(), "sha256")


def encoded(data):
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


class Store:
    def __init__(self, database=DATABASE, key_file=KEY_FILE, *, clock=time.time):
        self.database = Path(database)
        self.key_file = Path(key_file)
        self.clock = clock

    def _keys(self):
        try:
            root = base64.b64decode(self.key_file.read_bytes().strip(), altchars=b"-_", validate=True)
            if len(root) != 32:
                raise ValueError()
            key = hmac.digest(root, b"veyro-mail-ai-grants-v1", "sha256")
            cipher = Fernet(base64.urlsafe_b64encode(mac(key, b"encryption", "")))
            return key, cipher
        except (OSError, ValueError):
            raise StoreUnavailable() from None

    @contextmanager
    def _connection(self, key):
        db = None
        try:
            fd = os.open(self.database, os.O_CREAT | os.O_RDWR, 0o600)
            try:
                os.fchmod(fd, 0o600)
            finally:
                os.close(fd)
            db = sqlite3.connect(self.database, timeout=5)
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA secure_delete=ON")
            db.execute("BEGIN IMMEDIATE")
            # A different valid key would otherwise hide existing account indexes,
            # causing an apparently successful revocation to leave the old grant live.
            db.execute("CREATE TABLE IF NOT EXISTS ai_store (id INTEGER PRIMARY KEY CHECK(id=1), key_check BLOB NOT NULL)")
            marker = mac(key, b"database-key-check", "")
            db.execute("INSERT OR IGNORE INTO ai_store(id,key_check) VALUES (1,?)", (marker,))
            if not hmac.compare_digest(db.execute("SELECT key_check FROM ai_store WHERE id=1").fetchone()[0], marker):
                raise StoreUnavailable()
            db.execute("""CREATE TABLE IF NOT EXISTS ai_grants (
                id TEXT PRIMARY KEY, account_hash BLOB NOT NULL, payload BLOB NOT NULL,
                access_hash TEXT NOT NULL UNIQUE, access_until INTEGER NOT NULL,
                access_scopes TEXT NOT NULL, refresh_hash TEXT
            )""")
            db.execute("CREATE INDEX IF NOT EXISTS ai_account ON ai_grants(account_hash)")
            db.execute("DELETE FROM ai_grants WHERE refresh_hash IS NULL AND access_until<=?", (int(self.clock()),))
            yield db
            db.commit()
        except (OSError, sqlite3.Error):
            raise StoreUnavailable() from None
        finally:
            if db is not None:
                db.close()

    @staticmethod
    def _decode(row, cipher):
        try:
            data = json.loads(cipher.decrypt(row["payload"]))
            if data["identifier"] != row["id"]:
                raise ValueError()
            return data
        except (InvalidToken, KeyError, TypeError, ValueError):
            raise StoreUnavailable() from None

    @staticmethod
    def _tokens(key, identifier, scopes, renewable):
        access = secrets.token_urlsafe(40)
        tokens = dict(access_token=access, token_type="Bearer", expires_in=ACCESS_TTL if renewable else LEGACY_TTL,
                      scope=" ".join(sorted(scopes)))
        if renewable:
            # Authenticating the random family ID and nonce identifies reuse of ANY
            # old refresh token without retaining an ever-growing history of them.
            body = "r1." + identifier + "." + secrets.token_urlsafe(32)
            tokens["refresh_token"] = body + "." + encoded(mac(key, b"refresh", body))
        return tokens

    @staticmethod
    def _family(key, token):
        if not isinstance(token, str):
            return None
        match = REFRESH.fullmatch(token)
        if not match:
            return None
        body, signature = token.rsplit(".", 1)
        if hmac.compare_digest(signature, encoded(mac(key, b"refresh", body))):
            return match.group(1)
        return None

    def issue(self, address, password, generation, client, provider, scopes, resource, *, identifier=None, renewable=True):
        identifier = identifier or secrets.token_urlsafe(18)
        if not IDENTIFIER.fullmatch(identifier):
            raise ValueError("Invalid grant identifier")
        key, cipher = self._keys()
        scopes = sorted(set(scopes))
        if not MAIL_SCOPES.intersection(scopes) or set(scopes) - (MAIL_SCOPES | {"offline_access"}):
            raise StoreScopeError()
        if not renewable and "offline_access" in scopes:
            raise StoreScopeError()
        data = dict(identifier=identifier, address=address, password=password.decode() if isinstance(password, bytes) else password,
                    generation=generation, client=client, provider=provider, scopes=scopes, resource=resource)
        account = mac(key, b"account", address)
        tokens = self._tokens(key, identifier, scopes, renewable)
        with self._connection(key) as db:
            if db.execute("SELECT COUNT(*) FROM ai_grants WHERE account_hash=?", (account,)).fetchone()[0] >= MAX_PER_ACCOUNT:
                raise StoreFull()
            db.execute("""INSERT INTO ai_grants (id,account_hash,payload,access_hash,access_until,access_scopes,refresh_hash)
                          VALUES (?,?,?,?,?,?,?)""",
                       (identifier, account, cipher.encrypt(json.dumps(data).encode()), digest(tokens["access_token"]),
                        int(self.clock()) + tokens["expires_in"], tokens["scope"],
                        digest(tokens["refresh_token"]) if renewable else None))
        return tokens

    def access(self, access_token, resource):
        if not isinstance(access_token, str) or not ACCESS.fullmatch(access_token):
            return None
        key, cipher = self._keys()
        with self._connection(key) as db:
            row = db.execute("SELECT * FROM ai_grants WHERE access_hash=? AND access_until>?",
                             (digest(access_token), int(self.clock()))).fetchone()
            if row:
                data = self._decode(row, cipher)
                if data["resource"] == resource:
                    data["scopes"] = set(row["access_scopes"].split())
                    return data
        return None

    def refresh(self, refresh_token, client, resource, scopes=None, *, credential_version):
        key, cipher = self._keys()
        identifier = self._family(key, refresh_token)
        if not identifier:
            return None
        token_hash = digest(refresh_token)
        with self._connection(key) as db:
            row = db.execute("SELECT * FROM ai_grants WHERE id=?", (identifier,)).fetchone()
            if not row:
                return None
            data = self._decode(row, cipher)
            if data["client"] != client or data["resource"] != resource:
                return None
            if row["refresh_hash"] != token_hash:
                db.execute("DELETE FROM ai_grants WHERE id=?", (identifier,))
                return None
            granted = set(data["scopes"])
            requested = set(scopes.split() if isinstance(scopes, str) else scopes) if scopes is not None else granted
            if not MAIL_SCOPES.intersection(requested) or not requested <= granted:
                raise StoreScopeError()

        # Credential lookup can involve a network call. An outage leaves the old
        # token usable; compare its digest again before committing any rotation.
        generation = credential_version(data["address"])
        with self._connection(key) as db:
            row = db.execute("SELECT refresh_hash FROM ai_grants WHERE id=?", (identifier,)).fetchone()
            if not row:
                return None
            if row["refresh_hash"] != token_hash or not generation or generation != data["generation"]:
                db.execute("DELETE FROM ai_grants WHERE id=?", (identifier,))
                return None
            tokens = self._tokens(key, identifier, requested, True)
            db.execute("""UPDATE ai_grants SET access_hash=?,access_until=?,access_scopes=?,refresh_hash=? WHERE id=?""",
                       (digest(tokens["access_token"]), int(self.clock()) + ACCESS_TTL, tokens["scope"],
                        digest(tokens["refresh_token"]), identifier))
        return tokens

    def connections(self, address):
        key, cipher = self._keys()
        with self._connection(key) as db:
            rows = db.execute("SELECT * FROM ai_grants WHERE account_hash=? ORDER BY rowid", (mac(key, b"account", address),))
            result = []
            for row in rows:
                data = self._decode(row, cipher)
                result.append(dict(id=row["id"], provider=data["provider"], scopes=data["scopes"],
                                   expires=None if row["refresh_hash"] else row["access_until"]))
            return result

    def revoke(self, token, client=None):
        key, cipher = self._keys()
        identifier = self._family(key, token)
        if not identifier and (not isinstance(token, str) or not ACCESS.fullmatch(token)):
            return
        with self._connection(key) as db:
            if identifier:
                row = db.execute("SELECT * FROM ai_grants WHERE id=?", (identifier,)).fetchone()
            else:
                row = db.execute("SELECT * FROM ai_grants WHERE access_hash=?", (digest(token),)).fetchone()
            if row and (client is None or self._decode(row, cipher)["client"] == client):
                db.execute("DELETE FROM ai_grants WHERE id=?", (row["id"],))

    def disconnect(self, address, identifier):
        key, _ = self._keys()
        with self._connection(key) as db:
            db.execute("DELETE FROM ai_grants WHERE account_hash=? AND id=?", (mac(key, b"account", address), identifier))

    def revoke_account(self, address):
        key, _ = self._keys()
        with self._connection(key) as db:
            db.execute("DELETE FROM ai_grants WHERE account_hash=?", (mac(key, b"account", address),))
