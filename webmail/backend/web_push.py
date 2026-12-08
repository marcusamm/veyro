"""Encrypted, session-bound browser subscriptions and RFC 8291 Web Push delivery."""
import base64
from contextlib import contextmanager
import hashlib
import hmac
import http.client
import json
import math
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
import http_ece
from py_vapid import Vapid02

import remembered_sessions

DATABASE = "/var/lib/veyro-webmail/web-push.sqlite3"
MAX_SUBSCRIPTIONS = 2048
MAX_PER_ACCOUNT = 24
LEASE_SECONDS = 180
P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551
MAILBOX = re.compile(r"/(?:[ue]/[0-9a-f]{32}/)?")
TOKEN = r"[A-Za-z0-9_:=.-]+"
FCM_PATH = re.compile(r"/(?:fcm/send|wp)/" + TOKEN)
MOZILLA_PATH = re.compile(r"/wpush/v[12]/" + TOKEN)
APPLE_PATH = re.compile(r"/" + TOKEN)
WINDOWS_HOST = re.compile(r"[a-z0-9-]+\.notify\.windows\.com")
WINDOWS_QUERY = re.compile(r"token=(?:[a-zA-Z0-9_.=~+/-]|%[0-9a-fA-F]{2})+")


class Invalid(ValueError):
    """The subscription, binding or cursor is invalid."""


class Full(Exception):
    """The account or server subscription limit has been reached."""


class Unavailable(Exception):
    """The encrypted subscription store is unavailable."""


def endpoint_parts(endpoint):
    if (not isinstance(endpoint, str) or not 1 <= len(endpoint) <= 4096
            or not endpoint.isascii() or not all(32 < ord(c) < 127 for c in endpoint)
            or "#" in endpoint or "\\" in endpoint):
        raise Invalid()
    try:
        parts = urlsplit(endpoint)
    except ValueError:
        raise Invalid() from None
    host = parts.netloc  # Reject user info, alternate ports, uppercase and absolute DNS names.
    if parts.scheme != "https" or not endpoint.startswith("https://"):
        raise Invalid()
    if WINDOWS_HOST.fullmatch(host) and parts.path == "/w/" and WINDOWS_QUERY.fullmatch(parts.query):
        return host, parts.path + "?" + parts.query
    provider_paths = {
        "web.push.apple.com": APPLE_PATH,
        "fcm.googleapis.com": FCM_PATH,
        "updates.push.services.mozilla.com": MOZILLA_PATH,
    }
    path_rule = provider_paths.get(host)
    if ("?" in endpoint or not path_rule or not path_rule.fullmatch(parts.path)
            or parts.path.rsplit("/", 1)[-1] in (".", "..")):
        raise Invalid()
    return host, parts.path


def b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def key_bytes(value, expected_length):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,90}", value):
        raise Invalid()
    try:
        decoded = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except ValueError:
        raise Invalid() from None
    if len(decoded) != expected_length or b64url(decoded) != value:
        raise Invalid()
    return decoded


def validate_subscription(subscription, now):
    if not isinstance(subscription, dict) or not isinstance(subscription.get("keys"), dict):
        raise Invalid()
    endpoint = subscription.get("endpoint")
    endpoint_parts(endpoint)
    keys = subscription["keys"]
    auth = keys.get("auth")
    p256dh = keys.get("p256dh")
    key_bytes(auth, 16)
    point = key_bytes(p256dh, 65)
    if point[0] != 4:
        raise Invalid()
    try:
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), point)
    except ValueError:
        raise Invalid() from None
    expiration = subscription.get("expirationTime")
    if expiration is not None and (type(expiration) not in (int, float)
                                   or not now * 1000 < expiration <= 253402300799000):
        raise Invalid()
    return {"endpoint": endpoint, "keys": {"auth": auth, "p256dh": p256dh}, "expirationTime": expiration}


def digest(key, domain, value):
    return hmac.digest(key, domain + b"\x00" + value.encode(), "sha256")


def valid_cursor(validity, uid):
    return (type(validity) is int and type(uid) is int
            and 0 <= validity <= 0xffffffff and 0 <= uid <= 0xffffffff)


class Store:
    def __init__(self, database=DATABASE, key_file=remembered_sessions.KEY_FILE, *, clock=time.time):
        self.database = Path(database)
        self.key_file = Path(key_file)
        self.clock = clock

    def _key(self):
        try:
            raw = self.key_file.read_bytes().strip()
            key = base64.b64decode(raw, altchars=b"-_", validate=True)
            if len(key) != 32:
                raise ValueError()
            return key
        except (OSError, ValueError):
            raise Unavailable() from None

    @staticmethod
    def _vapid_key(key):
        seed = hmac.digest(key, b"veyro-webpush-vapid-v1", "sha512")
        scalar = int.from_bytes(seed, "big") % (P256_ORDER - 1) + 1
        return ec.derive_private_key(scalar, ec.SECP256R1())

    def public_key(self):
        public = self._vapid_key(self._key()).public_key()
        return b64url(public.public_bytes(Encoding.X962, PublicFormat.UncompressedPoint))

    @staticmethod
    def _cipher(key):
        return Fernet(base64.urlsafe_b64encode(hmac.digest(key, b"veyro-webpush-encryption-v1", "sha256")))

    @contextmanager
    def _connection(self):
        db = None
        try:
            fd = os.open(self.database, os.O_CREAT | os.O_RDWR, 0o600)
            os.close(fd)
            os.chmod(self.database, 0o600)
            db = sqlite3.connect(self.database, timeout=5)
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA secure_delete=ON")
            db.execute("PRAGMA max_page_count=8192")
            db.execute("""CREATE TABLE IF NOT EXISTS subscriptions (
                id TEXT PRIMARY KEY, rev TEXT NOT NULL, session_hash BLOB NOT NULL,
                account_hash BLOB NOT NULL, expires INTEGER NOT NULL, payload BLOB NOT NULL,
                validity INTEGER NOT NULL, uid INTEGER NOT NULL, next_due INTEGER NOT NULL
            )""")
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM subscriptions WHERE expires<=?", (int(self.clock()),))
            yield db
            db.commit()
        except (OSError, sqlite3.Error):
            raise Unavailable() from None
        finally:
            if db is not None:
                db.close()

    def subscribe(self, *, sid, mailbox, email, subscription, validity, uid, expires):
        now = int(self.clock())
        if (not isinstance(sid, str) or not remembered_sessions.TOKEN.fullmatch(sid)
                or not isinstance(mailbox, str) or not MAILBOX.fullmatch(mailbox)
                or not isinstance(email, str) or not 1 <= len(email.strip()) <= 254
                or not valid_cursor(validity, uid)
                or type(expires) not in (int, float) or not now < expires <= 253402300799):
            raise Invalid()
        email = email.strip().lower()
        sub = validate_subscription(subscription, now)
        expires = min(int(expires), now + remembered_sessions.LIFETIME)
        if sub["expirationTime"] is not None:
            expires = min(expires, math.floor(sub["expirationTime"] / 1000))
        if expires <= now:
            raise Invalid()
        key = self._key()
        identity = digest(key, b"push-binding", mailbox + "\n" + sub["endpoint"]).hex()
        session = digest(key, b"push-session", sid)
        account = digest(key, b"push-account", email)
        tag = "veyro-mail-notifications-" + hashlib.sha256((mailbox + "\n" + email).encode()).hexdigest()
        payload = dict(id=identity, sid=sid, email=email, mailbox=mailbox, subscription=sub, tag=tag)
        encrypted = self._cipher(key).encrypt(json.dumps(payload, separators=(",", ":")).encode())
        with self._connection() as db:
            prior = db.execute("SELECT session_hash,account_hash FROM subscriptions WHERE id=?", (identity,)).fetchone()
            if prior and prior["session_hash"] == session and prior["account_hash"] == account:
                # The browser rebinds on launch. Preserve its cursor and any active delivery lease.
                db.execute("UPDATE subscriptions SET expires=?,payload=? WHERE id=?", (expires, encrypted, identity))
                return
            total = db.execute("SELECT COUNT(*) FROM subscriptions WHERE id<>?", (identity,)).fetchone()[0]
            count = db.execute("SELECT COUNT(*) FROM subscriptions WHERE id<>? AND account_hash=?",
                               (identity, account)).fetchone()[0]
            if total >= MAX_SUBSCRIPTIONS or count >= MAX_PER_ACCOUNT:
                raise Full()
            db.execute("""INSERT OR REPLACE INTO subscriptions
                          (id,rev,session_hash,account_hash,expires,payload,validity,uid,next_due)
                          VALUES (?,?,?,?,?,?,?,?,?)""",
                       (identity, secrets.token_hex(16), session, account, expires, encrypted, validity, uid, now))

    def _binding(self, sid, mailbox, endpoint):
        endpoint_parts(endpoint)
        if (not isinstance(sid, str) or not remembered_sessions.TOKEN.fullmatch(sid)
                or not isinstance(mailbox, str) or not MAILBOX.fullmatch(mailbox)):
            raise Invalid()
        key = self._key()
        return digest(key, b"push-binding", mailbox + "\n" + endpoint).hex(), digest(key, b"push-session", sid)

    def enabled(self, *, sid, mailbox, endpoint):
        binding = self._binding(sid, mailbox, endpoint)
        with self._connection() as db:
            return db.execute("SELECT 1 FROM subscriptions WHERE id=? AND session_hash=?", binding).fetchone() is not None

    def unsubscribe(self, *, sid, mailbox, endpoint):
        binding = self._binding(sid, mailbox, endpoint)
        with self._connection() as db:
            db.execute("DELETE FROM subscriptions WHERE id=? AND session_hash=?", binding)

    def forget_session(self, sid):
        if not self.database.exists() or not isinstance(sid, str) or not remembered_sessions.TOKEN.fullmatch(sid):
            return
        session = digest(self._key(), b"push-session", sid)
        with self._connection() as db:
            db.execute("DELETE FROM subscriptions WHERE session_hash=?", (session,))

    def due(self, limit=100):
        if not self.database.exists():
            return []
        cipher = self._cipher(self._key())
        now = int(self.clock())
        records = []
        with self._connection() as db:
            rows = db.execute("""SELECT id,payload,validity,uid,expires FROM subscriptions WHERE next_due<=?
                                 ORDER BY next_due,id LIMIT ?""", (now, max(0, min(limit, 100)))).fetchall()
            for row in rows:
                try:
                    record = json.loads(cipher.decrypt(row["payload"]))
                    if record["id"] != row["id"]:
                        raise ValueError()
                except (InvalidToken, ValueError, TypeError, KeyError):
                    # An unreadable record can indicate a missing original deployment key.
                    # Preserve it for recovery while allowing other accounts to proceed.
                    db.execute("UPDATE subscriptions SET next_due=? WHERE id=?", (now + 3600, row["id"]))
                    continue
                rev = secrets.token_hex(16)
                db.execute("UPDATE subscriptions SET next_due=?,rev=? WHERE id=?",
                           (now + LEASE_SECONDS, rev, row["id"]))
                record.update(rev=rev, validity=row["validity"], uid=row["uid"], expires=row["expires"])
                records.append(record)
        return records

    def update(self, row, *, validity, uid, delay=60):
        if not valid_cursor(validity, uid):
            raise Invalid()
        with self._connection() as db:
            db.execute("""UPDATE subscriptions SET validity=?,uid=?,next_due=?,rev=? WHERE id=? AND rev=?""",
                       (validity, uid, int(self.clock()) + delay, secrets.token_hex(16), row["id"], row["rev"]))

    def defer(self, row, delay):
        with self._connection() as db:
            db.execute("UPDATE subscriptions SET next_due=?,rev=? WHERE id=? AND rev=?",
                       (int(self.clock()) + delay, secrets.token_hex(16), row["id"], row["rev"]))

    def remove(self, row):
        with self._connection() as db:
            db.execute("DELETE FROM subscriptions WHERE id=? AND rev=?", (row["id"], row["rev"]))

    def deliver(self, row):
        now = int(self.clock())
        if row["expires"] <= now:
            return 409
        sub = validate_subscription(row["subscription"], now)
        host, path = endpoint_parts(sub["endpoint"])
        body = json.dumps({"mailbox": row["mailbox"], "tag": row["tag"]}, separators=(",", ":")).encode()
        encrypted = http_ece.encrypt(body, version="aes128gcm", private_key=ec.generate_private_key(ec.SECP256R1()),
                                     dh=key_bytes(sub["keys"]["p256dh"], 65), auth_secret=key_bytes(sub["keys"]["auth"], 16))
        vapid = Vapid02(private_key=self._vapid_key(self._key()))
        headers = vapid.sign({"aud": "https://" + host, "sub": "mailto:kontakt@veyro.dk", "exp": now + 12 * 3600})
        headers.update({"Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", "TTL": "600",
                        "Urgency": "high", "Topic": b64url(hashlib.sha256(row["tag"].encode()).digest()[:24])})
        with self._connection() as db:
            current = db.execute("SELECT 1 FROM subscriptions WHERE id=? AND rev=?", (row["id"], row["rev"])).fetchone()
            if not current:
                return 409
        # Direct HTTPS POST only. Redirect targets and response bodies are never followed or logged.
        conn = http.client.HTTPSConnection(host, timeout=5)
        try:
            conn.request("POST", path, body=encrypted, headers=headers)
            return conn.getresponse().status
        except (OSError, http.client.HTTPException):
            return 0
        finally:
            conn.close()
