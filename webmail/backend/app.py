import base64
import hmac
import hashlib
import http.client
import io
import ipaddress
import json
import logging
import os
import re
import secrets
import smtplib
import threading
import time
from collections import deque
from contextlib import ExitStack, contextmanager
from pathlib import Path
from queue import Full, Queue

from cryptography.fernet import Fernet
from flask import Flask, g, has_request_context, jsonify, redirect, request, send_file
from imapclient.exceptions import IMAPClientAbortError, LoginError
import pymysql
from werkzeug.exceptions import HTTPException

import account
import ai_connector
import company_organizer
import mailstore
import mail_views
import mail_push_dispatch
import web_push
import org_admin_client
import remembered_sessions
import snooze
import mail_labels
import team
from mailstore import MailError

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 256 * 1024
LARGE_OUTGOING = threading.BoundedSemaphore(1)
ORIGIN = os.environ["WEBMAIL_ORIGIN"]
STAFF = {address.strip().lower() for address in os.environ["WEBMAIL_STAFF"].split(",") if address.strip()}
ORGANIZATION_ADMIN = "marcus@veyro.dk"
# Serialize competing operations on the same mailbox without retaining every
# address supplied to the public login endpoint. Python's string hash is salted.
ACCOUNT_LOCKS = tuple(threading.Lock() for _ in range(128))
RECOVERY_REQUESTS = Queue(maxsize=16)
RECOVERY_KEY = secrets.token_bytes(32)
COOKIE = "__Host-veyro_session"
KEY = Fernet(Fernet.generate_key())
REMEMBERED = remembered_sessions.Store()
PUSH = web_push.Store()
SCHEDULED = company_organizer.Schedule()
SESSIONS = {}
EXTERNAL_COOKIE = "__Host-veyro_external"
OAUTH_COOKIE = "__Host-veyro_oauth"
EXTERNAL_SESSIONS = {}
EXTERNAL_STORE = remembered_sessions.Store("/var/lib/veyro-webmail/external-sessions.sqlite3", secret_limit=48000)
OAUTH_ATTEMPTS = {}
LIMITS = {}
DELIVERIES = {}
TABLE = threading.Lock()
# Serializes durable writes with cache admission. Never acquire a session lock
# while holding this lock; mailbox operations use account -> session -> state.
SESSION_STATE = threading.Lock()
IDLE = 1800
LIFETIME = 8 * 3600
log = logging.getLogger("gunicorn.error")


class Session:
    def __init__(self, address, password, client, generation, *, csrf=None, remembered_until=None):
        self.email = address
        self.secret = KEY.encrypt(password.encode())
        self.csrf = csrf or secrets.token_urlsafe(32)
        self.remembered_until = remembered_until
        self.created = self.touched = self.connected = time.monotonic()
        self.client = client
        self.lock = threading.Lock()
        self.folders = None
        self.folder_time = 0
        self.view_pages = {}
        self.generation = generation
        self.recovery = None
        self.admin_verified_at = None

    def close(self):
        if self.client:
            try:
                self.client.shutdown()
            except OSError:
                pass
        self.client = None

    def password(self):
        return KEY.decrypt(self.secret).decode()

    def expired(self, now):
        if self.remembered_until is not None:
            return time.time() >= self.remembered_until
        return now - self.touched >= IDLE or now - self.created >= LIFETIME

    def imap(self):
        if self.client and time.monotonic() - self.connected > 180:
            self.close()
        if self.client is None:
            self.client = mailstore.connect(self.email, self.password())
            self.connected = time.monotonic()
        return self.client

    def cached_folders(self, client):
        if self.folders is None or time.monotonic() - self.folder_time > 12:
            self.folders = mailstore.folder_list(client)
            self.folder_time = time.monotonic()
        return self.folders


def purge():
    now = time.monotonic()
    with SESSION_STATE, TABLE:
        # Remembered logins may rehydrate later; idle IMAP connections/passwords
        # still leave RAM. Their fixed durable expiry is never extended here.
        for proof in [key for key, value in OAUTH_ATTEMPTS.items() if value["until"] <= now]:
            del OAUTH_ATTEMPTS[proof]
        old = [(registry, k, s) for registry in (SESSIONS, EXTERNAL_SESSIONS) for k, s in registry.items()
               if now-s.touched >= IDLE or s.expired(now)]
        for registry, k, s in old:
            if s.lock.acquire(blocking=False):
                try:
                    registry.pop(k, None)
                    s.close()
                    s.secret = b""
                finally:
                    s.lock.release()
        for k in list(LIMITS):
            if now - LIMITS[k][-1] >= 3600:
                del LIMITS[k]
        for k, entry in list(DELIVERIES.items()):
            if now - entry["at"] >= 3600:
                del DELIVERIES[k]


def janitor():
    while True:
        time.sleep(60)
        purge()
        try:
            REMEMBERED.purge()
            EXTERNAL_STORE.purge()
        except remembered_sessions.Unavailable:
            log.error("Remembered session cleanup unavailable")


threading.Thread(target=janitor, daemon=True).start()


def throttle(key, maximum, seconds):
    now = time.monotonic()
    with TABLE:
        if key not in LIMITS and len(LIMITS) >= 4096:
            raise MailError("For mange forsøg. Prøv igen senere.", 429)
        recent = LIMITS.setdefault(key, deque())
        while recent and now-recent[0] >= seconds:
            recent.popleft()
        if len(recent) >= maximum:
            raise MailError("For mange forsøg. Prøv igen senere.", 429)
        recent.append(now)


def safe_equal(a, b):
    if not isinstance(a, str) or not isinstance(b, str):
        return False
    try:
        return hmac.compare_digest(a.encode(), b.encode())
    except UnicodeEncodeError:
        return False


def account_lock(address):
    return ACCOUNT_LOCKS[hash(address) % len(ACCOUNT_LOCKS)]


def credential_version(address):
    # The dedicated SQL user has SELECT on one restricted generation view only.
    try:
        config = json.loads(Path("/run/veyro/credential-version.json").read_text())
        if config["host"] != "127.0.0.1":
            raise ValueError("Expected loopback database")
        with pymysql.connect(host=config["host"], port=int(config["port"]), user=config["user"],
                             password=config["password"], database=config["database"],
                             connect_timeout=3, read_timeout=3, write_timeout=3) as db:
            with db.cursor() as cursor:
                cursor.execute("SELECT username, version FROM veyro_webmail_credential_version WHERE username=%s", (address,))
                row = cursor.fetchone()
        # SQL collation alone is insufficient to bind an authenticated IMAP name.
        if row is None or row[0] != address:
            return None
        if not isinstance(row[1], str) or not re.fullmatch(r"[0-9a-fA-F]{64}", row[1]):
            raise ValueError("Invalid credential version")
        return row[1]
    except (pymysql.MySQLError, OSError, ValueError, KeyError, TypeError):
        raise MailError("Mailserveren kunne ikke kontrollere din konto. Prøv igen.", 503) from None


@app.before_request
def gateway():
    # Keep the ordinary request limit for routes that do not accept file uploads.
    if request.method == "POST":
        if request.path == "/api/team/files":
            request.max_content_length = team.UPLOAD_LIMIT
        elif request.path in {"/api/send", "/api/scheduled"}:
            request.max_content_length = mailstore.MAX_OUTGOING_BYTES
    token = Path("/run/veyro/origin-token").read_text().strip()
    if len(token) < 48 or not safe_equal(request.headers.get("X-Veyro-Origin-Token"), token):
        raise MailError("Adgang afvist.", 403)
    try:
        g.ip = str(ipaddress.ip_address(request.headers.get("X-Veyro-Client-IP", "")))
    except ValueError:
        raise MailError("Adgang afvist.", 403) from None
    if request.path in {"/api/ai/protocol/register", "/api/ai/protocol/token",
                        "/api/ai/protocol/revoke", "/api/ai/protocol/mcp"}:
        # The origin proxy strips public Authorization. The Worker alone supplies
        # this header after checking the protocol endpoint and credential type.
        credential = request.headers.get("X-Veyro-AI-Authorization")
        if credential:
            request.environ["HTTP_AUTHORIZATION"] = credential
        return
    if request.method == "POST":
        if request.headers.get("Origin") != ORIGIN:
            raise MailError("Adgang afvist.", 403)
        if not request.is_json:
            raise MailError("Der kræves JSON.", 415)
    if request.path.startswith("/api/external/") or (request.path == "/api/send" and
            request.headers.get("X-Veyro-Mail-External") == "1"):
        slot = request.headers.get("X-Veyro-Mail-Slot", "")
        if not re.fullmatch(r"[a-f0-9]{32}", slot):
            raise MailError("Ugyldig kontoforbindelse.", 400)
        g.external_slot = slot
        if request.path not in {"/api/external/providers", "/api/external/login", "/api/external/oauth/start",
                                "/api/external/oauth/callback/google", "/api/external/oauth/callback/microsoft"}:
            g.sid = request.cookies.get(EXTERNAL_COOKIE, "")
            g.session = external_authenticated(g.sid, slot)
        return
    if request.path in {"/api/login", "/api/recovery/request"}:
        return
    sid = request.cookies.get(COOKIE, "")
    g.session = authenticated_session(sid)
    g.sid = sid


def authenticated_session(sid, *, background=False):
    with TABLE:
        candidate = SESSIONS.get(sid)
    stored = REMEMBERED.get(sid) if candidate is None else None
    if candidate is None and stored is None:
        raise MailError("Log ind for at fortsætte.", 401)
    address = candidate.email if candidate else stored["email"]
    retired = None
    try:
        # Password/reset/admin mutations hold this same mailbox lock. A durable
        # row read before acquiring it is only a hint, and is checked again below.
        with account_lock(address):
            generation = credential_version(address)
            with SESSION_STATE:
                with TABLE:
                    current = SESSIONS.get(sid)
                stored = REMEMBERED.get(sid) if current is None or current.remembered_until is not None else None
                now = time.monotonic()
                if current and (current.expired(now) or (current.remembered_until is not None and stored is None)):
                    with TABLE:
                        retired = SESSIONS.pop(sid, None)
                    current = None
                if current is None and stored is None:
                    raise MailError("Log ind for at fortsætte.", 401)
                csrf = current.csrf if current else stored["csrf"]
                if not background and request.method == "POST" and not safe_equal(request.headers.get("X-CSRF-Token"), csrf):
                    raise MailError("Sikkerhedskontrollen mislykkedes.", 403)
                expected = current.generation if current else stored["generation"]
                if not generation or generation != expected:
                    try:
                        REMEMBERED.delete_account(address)
                    finally:
                        with TABLE:
                            retired = SESSIONS.pop(sid, None) or retired
                    raise MailError("Adgangen er ændret. Log ind igen.", 401)
                if current is None:
                    current = Session(address, stored["password"], None, generation,
                                      csrf=stored["csrf"], remembered_until=stored["expires"])
                    if background:
                        current.touched = now - IDLE
                    with TABLE:
                        if len(SESSIONS) >= 128:
                            raise MailError("For mange aktive sessioner. Prøv igen senere.", 503)
                        SESSIONS[sid] = current
                if not background:
                    current.touched = now
                return current
    finally:
        if retired:
            with retired.lock:
                retired.close()
                retired.secret = b""
                retired.recovery = None


revoke_ai_for_mailbox = ai_connector.install(app, credential_version, throttle, KEY)
team.install(app, throttle)


@app.after_request
def privacy(response):
    response.headers["Cache-Control"] = "no-store, private"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Content-Type-Options"] = "nosniff"
    if request.path == "/api/session":
        revision = os.environ.get("VEYRO_MAIL_RELEASE", "")
        if re.fullmatch(r"[a-f0-9]{40}", revision):
            response.headers["X-Veyro-Mail-Revision"] = revision
    return response


@app.errorhandler(MailError)
def handled(exc):
    return jsonify(error=exc.message), exc.status


@app.errorhandler(remembered_sessions.Unavailable)
def remembered_unavailable(exc):
    return jsonify(error="Vedvarende login er midlertidigt utilgængeligt. Prøv igen senere."), 503


@app.errorhandler(remembered_sessions.Full)
def remembered_full(exc):
    return jsonify(error="For mange gemte login. Log ud på en anden enhed, eller log ind uden at forblive logget ind."), 503


@app.errorhandler(HTTPException)
def http_error(exc):
    return jsonify(error="Forespørgslen kunne ikke behandles."), exc.code


@app.errorhandler(Exception)
def unexpected(exc):
    # Provider and parsing exceptions can contain message text or account data.
    log.error("Mail request failed (%s)", type(exc).__name__)
    return jsonify(error="Mailserveren kunne ikke besvare forespørgslen."), 502


def reserve_large_outgoing():
    if not g.get("large_outgoing"):
        if not LARGE_OUTGOING.acquire(timeout=0.25):
            raise MailError("En stor mail behandles allerede. Prøv igen om lidt.", 503)
        g.large_outgoing = True


def payload(*, outgoing=False):
    if outgoing and (request.content_length is None or request.content_length > app.config["MAX_CONTENT_LENGTH"]):
        # Reserve memory before parsing a large JSON body.
        reserve_large_outgoing()
    data = request.get_json(silent=True, cache=not outgoing)
    if not isinstance(data, dict):
        raise MailError("Ugyldige data.")
    if outgoing and "attachmentSubmission" in data:
        # Previous origins reject this envelope: it has no top-level recipient
        # or scheduled message and therefore cannot deliver a stripped message.
        if set(data) != {"attachmentSubmission"} or not isinstance(data["attachmentSubmission"], dict):
            raise MailError("Ugyldig afsendelse med vedhæftede filer.")
        data = data["attachmentSubmission"]
    if outgoing:
        message = data.get("message") if request.path == "/api/scheduled" else data
        if isinstance(message, dict) and (message.get("forwardAttachment") or message.get("forwardFiles")):
            # A small JSON reference can still expand to a large message from IMAP.
            reserve_large_outgoing()
    return data


@app.teardown_request
def release_outgoing(_error):
    if g.pop("large_outgoing", False):
        LARGE_OUTGOING.release()


def administration_scope(address):
    if address == ORGANIZATION_ADMIN:
        return "platform", None
    result = org_admin_client.call("/access", {}, actor=address)
    if result.get("role") == "organization" and result.get("domain") == address.rpartition("@")[2]:
        return "organization", result["domain"]
    return "none", None


def public_session(s):
    try:
        role, domain = administration_scope(s.email)
    except MailError:
        # A provisioning outage must not prevent employees from using their mail.
        role, domain = "none", None
    return dict(email=s.email, csrfToken=s.csrf, capabilities={"sendAttachments": True}, canManageLabels=True, canManageRecovery=s.email in STAFF,
                canManageOrganizations=role != "none", administrationRole=role, administrationDomain=domain)


def recovery_address(value):
    if not isinstance(value, str):
        raise MailError("Skriv en gyldig mailadresse.", 422)
    value = value.strip()
    local, separator, domain = value.rpartition("@")
    atom = r"[A-Za-z0-9!#$%&'*+/=?^_\x60{|}~-]+"
    label = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
    if (not separator or len(value) > 254 or len(local) > 64 or
            not re.fullmatch(atom + r"(?:\." + atom + ")*", local) or
            not re.fullmatch(label + r"(?:\." + label + ")+", domain)):
        raise MailError("Skriv en gyldig mailadresse.", 422)
    return local + "@" + domain.lower()


def dispatch_resets():
    while True:
        address = RECOVERY_REQUESTS.get()
        try:
            account.request_reset(address)
        except Exception as exc:
            log.error("Mailcow recovery request unavailable (%s)", type(exc).__name__)
        finally:
            RECOVERY_REQUESTS.task_done()


threading.Thread(target=dispatch_resets, daemon=True).start()


@app.post("/api/recovery/request")
def request_recovery():
    throttle(("recovery-request-ip", g.ip), 10, 900)
    data = payload()
    if set(data) != {"email"}:
        raise MailError("Skriv din Veyro-mailadresse.")
    address = recovery_address(data["email"]).lower()
    if address in STAFF:
        # The public reply must also be identical when an address has no recovery
        # address or its per-account limit has been reached. SMTP runs off-request.
        try:
            throttle(("recovery-request", address), 3, 900)
            RECOVERY_REQUESTS.put_nowait(address)
        except (MailError, Full):
            pass
    return jsonify(ok=True), 202


@contextmanager
def enrollment(data):
    session = g.session
    if session.email not in STAFF:
        raise MailError("Kontakt din mailadministrator om gendannelse af kontoen.", 403)
    destination = recovery_address(data.get("email"))
    if destination.rpartition("@")[2] in {address.rpartition("@")[2] for address in STAFF}:
        raise MailError("Brug en ekstern mailadresse, som du også kan åbne uden adgang til Veyro Mail.", 422)
    password = data.get("currentPassword")
    if not isinstance(password, str) or not 1 <= len(password) <= 1024 or any(c in password for c in "\0\r\n"):
        raise MailError("Indtast din nuværende adgangskode.", 403)
    try:
        password.encode("utf-8")
    except UnicodeEncodeError:
        raise MailError("Adgangskoden kunne ikke læses.", 422) from None
    with account_lock(session.email), session.lock:
        with TABLE:
            if SESSIONS.get(g.sid) is not session:
                raise MailError("Log ind igen.", 401)
        if not safe_equal(password, session.password()):
            raise MailError("Den nuværende adgangskode er forkert.", 403)
        yield session, destination, password


def recovery_digest(sid, destination, code):
    return hmac.digest(RECOVERY_KEY, "\0".join((sid, destination, code)).encode(), "sha256")


def clear_enrollments(address):
    # Called under this account's lock, which also protects its pending proofs.
    with TABLE:
        for session in SESSIONS.values():
            if session.email == address:
                session.recovery = None


@app.post("/api/recovery/enroll/start")
def start_recovery_enrollment():
    throttle(("recovery-start", g.session.email), 5, 900)
    throttle(("recovery-start-ip", g.ip), 10, 900)
    data = payload()
    if set(data) != {"email", "currentPassword"}:
        raise MailError("Skriv din eksterne mailadresse og nuværende adgangskode.")
    with enrollment(data) as (session, destination, password):
        with account.Portal() as portal:
            page = portal.identify(session.email, password)
            if 'href="#pwRecoveryEmailModal"' not in page:
                raise MailError("Gendannelsesmail er ikke tilgængelig for denne konto. Kontakt administratoren.", 403)
        code = secrets.token_hex(6).upper()
        try:
            account.send_recovery_code(session.email, password, destination, code)
        except (OSError, smtplib.SMTPException):
            raise MailError("Bekræftelsesmailen kunne ikke afsendes. Kontrollér adressen, og prøv igen.", 502) from None
        clear_enrollments(session.email)
        session.recovery = {"digest": recovery_digest(g.sid, destination, code),
                            "expires": time.monotonic() + 600, "attempts": 5}
    return jsonify(ok=True)


@app.post("/api/recovery/enroll/confirm")
def confirm_recovery_enrollment():
    throttle(("recovery-confirm-ip", g.ip), 24, 900)
    throttle(("recovery-confirm", g.session.email), 15, 900)
    data = payload()
    if set(data) != {"email", "currentPassword", "code"} or not isinstance(data.get("code"), str):
        raise MailError("Skriv bekræftelseskoden fra din mail.")
    code = re.sub(r"[\s-]", "", data["code"]).upper()
    with enrollment(data) as (session, destination, password):
        challenge = session.recovery
        if not challenge or challenge["expires"] <= time.monotonic():
            session.recovery = None
            raise MailError("Koden er udløbet, eller der er ingen aktiv kode. Bed om en ny.", 422)
        challenge["attempts"] -= 1
        if not re.fullmatch(r"[0-9A-F]{12}", code) or not hmac.compare_digest(
                challenge["digest"], recovery_digest(g.sid, destination, code)):
            if not challenge["attempts"]:
                session.recovery = None
            raise MailError("Koden er forkert. Kontrollér koden, eller bed om en ny.", 422)
        # Consume the proof even if Mailcow commits the change and the response is lost.
        session.recovery = None
        with account.Portal() as portal:
            portal.identify(session.email, password)
            portal.set_recovery_address(session.email, password, destination)
        clear_enrollments(session.email)
    return jsonify(ok=True)


@app.post("/api/login")
def login():
    throttle(("ip", g.ip), 12, 300)
    data = payload()
    remember = data.get("rememberMe", False)
    if type(remember) is not bool:
        raise MailError("Vælg, om du vil forblive logget ind.", 422)
    address, password = data.get("email"), data.get("password")
    if not isinstance(address, str) or not isinstance(password, str):
        raise MailError("Mailadresse eller adgangskode er forkert.", 401)
    if not 1 <= len(password) <= 1024 or any(c in password for c in "\0\r\n"):
        raise MailError("Mailadresse eller adgangskode er forkert.", 401)
    try:
        address = recovery_address(address).lower()
        password.encode("utf-8")
    except (MailError, UnicodeEncodeError):
        raise MailError("Mailadresse eller adgangskode er forkert.", 401) from None
    # Bound the login-specific limiter even when many nonexistent names are tried.
    throttle(("mailbox", hash(address) % 1024), 15, 300)
    # Serialize primary credential changes with admission of IMAP-backed sessions.
    with account_lock(address):
        return start_session(address, password, remember=remember)


def start_session(address, password, *, remember=False):
    generation = credential_version(address)
    # Dovecot performs the same credential check for every valid mailbox name.
    # IMAP acceptance alone does not grant webmail or allow skipping native MFA.
    try:
        client = mailstore.connect(address, password)
    except LoginError:
        raise MailError("Mailadresse eller adgangskode er forkert.", 401) from None
    try:
        if not generation:
            raise MailError("Mailadresse eller adgangskode er forkert.", 401)
        if generation != credential_version(address):
            raise MailError("Adgangskoden er ændret. Log ind igen.", 401)
    except Exception:
        client.shutdown()
        raise
    current = Session(address, password, client, generation)
    sid = secrets.token_urlsafe(36)
    purge()
    old_sid = request.cookies.get(COOKIE, "")
    try:
        with SESSION_STATE:
            with TABLE:
                if len(SESSIONS) >= 128 and old_sid not in SESSIONS:
                    raise MailError("For mange aktive sessioner. Prøv igen senere.", 503)
            if remember:
                current.remembered_until = REMEMBERED.put(sid, email=address, password=password,
                    csrf=current.csrf, generation=generation, replaces=old_sid)
            else:
                REMEMBERED.delete(old_sid)
            with TABLE:
                old = SESSIONS.pop(old_sid, None)
                SESSIONS[sid] = current
    except Exception:
        current.close()
        current.secret = b""
        raise
    if old:
        with old.lock:
            old.close()
            old.secret = b""
    forget_push_session(old_sid)
    response = jsonify(public_session(current))
    response.set_cookie(COOKIE, sid, secure=True, httponly=True, samesite="Lax", path="/",
                        max_age=remembered_sessions.LIFETIME if remember else None)
    return response


@app.post("/api/password")
def password_change():
    data = payload()
    current, new = data.get("currentPassword"), data.get("newPassword")
    if set(data) != {"currentPassword", "newPassword"} or not isinstance(current, str) or not isinstance(new, str):
        raise MailError("Indtast den nuværende og den nye adgangskode.")
    if not current or len(current) > 1024 or any(c in current for c in "\0\r\n"):
        raise MailError("Den nuværende adgangskode er forkert.", 403)
    try:
        length = len(new.encode("utf-8"))
        current.encode("utf-8")
    except UnicodeEncodeError:
        raise MailError("Adgangskoden indeholder et ugyldigt tegn.", 422) from None
    if not length or length > 72:
        raise MailError("Den nye adgangskode skal udfyldes og må højst fylde 72 byte. Æ, ø og å fylder to byte hver.", 422)
    if new == "0" or re.match(r"^\{[A-Za-z0-9-]+\}", new) or any(c in new for c in "\0\r\n"):
        raise MailError("Vælg en anden adgangskode. Formatet understøttes ikke.", 422)
    if safe_equal(current, new):
        raise MailError("Vælg en anden adgangskode end den nuværende.", 422)
    session = g.session
    throttle(("change-account", session.email), 6, 300)
    throttle(("change-ip", g.ip), 12, 300)
    failure = None
    with account_lock(session.email):
        revoked = []
        try:
            with session.lock:
                with TABLE:
                    if SESSIONS.get(g.sid) is not session:
                        raise MailError("Log ind igen.", 401)
                if not safe_equal(current, session.password()):
                    raise MailError("Den nuværende adgangskode er forkert. Log ind med mailkontoens egen adgangskode for at skifte den.", 403)
                try:
                    account.change_password(session.email, current, new)
                except account.ChangeUnconfirmed as exc:
                    failure = exc
                # Detach while holding this session's operation lock, so an
                # already queued mailbox operation cannot reuse the old login.
                with SESSION_STATE:
                    try:
                        REMEMBERED.delete_account(session.email)
                    finally:
                        with TABLE:
                            revoked = [SESSIONS.pop(k) for k, s in list(SESSIONS.items()) if s.email == session.email]
        finally:
            for other in revoked:
                with other.lock:
                    other.close()
                    other.secret = b""
                    other.recovery = None
    response = jsonify(error=failure.message, loginRequired=True) if failure else jsonify(ok=True)
    if failure:
        response.status_code = failure.status
    response.delete_cookie(COOKIE, path="/", secure=True, httponly=True, samesite="Lax")
    return response


@app.get("/api/session")
def session():
    return jsonify(public_session(g.session))


@contextmanager
def organization_access(*fields, platform_only=False):
    current = g.session
    role, domain = administration_scope(current.email)
    if role == "none" or (platform_only and role != "platform"):
        raise MailError("Du har ikke adgang til mailadministrationen.", 403)
    write = request.method == "POST"
    if write:
        throttle(("organization-write", current.email), 30, 300)
        data = payload().copy()
        supplied = data.pop("currentPassword", None)
        if request.args or set(data) != set(fields):
            raise MailError("Ugyldige felter til mailadministration.", 422)
    else:
        data = request.args.to_dict()
        if set(data) != set(fields) or any(len(request.args.getlist(k)) != 1 for k in data):
            raise MailError("Ugyldige felter til mailadministration.", 422)
    if role == "organization" and "domain" in data and data["domain"] != domain:
        raise MailError("Du kan kun administrere din egen virksomhed.", 403)
    if "active" in data:
        if type(data["active"]) is not bool:
            raise MailError("Vælg en gyldig postkassestatus.", 422)
        if data["active"] and role == "organization":
            raise MailError("Kun Veyro kan genaktivere en postkasse.", 403)
    if "admin" in data and type(data["admin"]) is not bool:
        raise MailError("Vælg en gyldig administratorrolle.", 422)
    addresses = [current.email]
    if "email" in data:
        address = recovery_address(data["email"]).lower()
        if address in (current.email, ORGANIZATION_ADMIN) or address.rpartition("@")[2] != data["domain"]:
            raise MailError("Denne postkasse kan ikke ændres her.", 422)
        data["email"] = address
        addresses.append(address)
    with ExitStack() as locks:
        # All targeted operations use the same ordering, including colliding lock stripes.
        for index in sorted({hash(address) % len(ACCOUNT_LOCKS) for address in addresses}):
            locks.enter_context(ACCOUNT_LOCKS[index])
        locks.enter_context(current.lock)
        with TABLE:
            if SESSIONS.get(g.sid) is not current or not current.secret:
                raise MailError("Log ind igen.", 401)
        password = current.password()
        if write and not safe_equal(supplied, password):
            throttle(("organization-password", current.email), 6, 300)
            raise MailError("Indtast din egen nuværende adgangskode for at godkende ændringen.", 403)
        if write or current.admin_verified_at is None or time.monotonic() - current.admin_verified_at > 300:
            throttle(("organization-native", current.email), 45, 300)
            # Staff can use an IMAP app password for ordinary mail. Administration
            # requires the primary credential, with the native security checks complete.
            try:
                with account.Portal() as portal:
                    portal.identify(current.email, password, allow_password_change=False)
            except MailError:
                raise MailError("Log ind med mailkontoens egen adgangskode, og fuldfør Mailcows sikkerhedskontrol for at administrere.", 403) from None
            except (OSError, ValueError, http.client.HTTPException):
                raise MailError("Mailserveren kunne ikke bekræfte din administratoradgang. Prøv igen.", 503) from None
            current.admin_verified_at = time.monotonic()
        yield data


def public_mailbox(record):
    return dict(email=record["address"], name=record["name"], active=record["active"],
                quotaMiB=record["quotaMiB"], protected=record["protected"],
                organizationAdmin=record["organizationAdmin"])


def broker(path, data):
    return org_admin_client.call(path, data, actor=g.session.email)


def update_mailbox(path, data):
    record = broker(path, data).get("mailbox")
    if not isinstance(record, dict) or record.get("address") != data["email"]:
        raise MailError("Kontrollér postkassen, før du prøver igen.", 503)
    return record


@app.get("/api/admin/organizations")
def admin_organizations():
    with organization_access():
        return jsonify(organizations=broker("/organizations/list", {})["organizations"])


@app.post("/api/admin/organizations")
def admin_organization_create():
    with organization_access("domain", "name", platform_only=True) as data:
        try:
            record = broker("/organizations/create", data)["organization"]
        except org_admin_client.DomainProofRequired as exc:
            return jsonify(error=exc.message, dnsChallenge=exc.challenge), 409
        log.info("Mail administration: organization provisioned by %s: %s", g.session.email, record["domain"])
        return jsonify(organization=record)


@app.get("/api/admin/mailboxes")
def admin_mailboxes():
    with organization_access("domain") as data:
        records = broker("/mailboxes/list", data)["mailboxes"]
        return jsonify(mailboxes=[public_mailbox(row) for row in records])


@app.get("/api/admin/dns")
def admin_domain_dns():
    with organization_access("domain", platform_only=True) as data:
        return jsonify(dns=broker("/organizations/dns", data)["dns"])


@app.post("/api/admin/mailboxes")
def admin_mailbox_create():
    with organization_access("domain", "localPart", "name", "password") as data:
        record = broker("/mailboxes/create", data)["mailbox"]
        log.info("Mail administration: mailbox provisioned by %s: %s", g.session.email, record["address"])
        return jsonify(mailbox=public_mailbox(record))


@app.post("/api/admin/mailboxes/status")
def admin_mailbox_status():
    with organization_access("domain", "email", "active") as data:
        address = data["email"]
        previous = credential_version(address) if not data["active"] else None
        try:
            record = update_mailbox("/mailboxes/status", data)
            if record.get("active") is not data["active"]:
                raise MailError("Kontrollér postkassens status før du prøver igen.", 503)
        except MailError as exc:
            if exc.status == 503 and previous is not None and credential_version(address) != previous:
                retire_mailbox_access(address)
            raise
        else:
            if not record["active"]:
                retire_mailbox_access(address)
        log.info("Mail administration: status set by %s: %s active=%s", g.session.email, address, record["active"])
        return jsonify(mailbox=public_mailbox(record))


@app.post("/api/admin/mailboxes/password")
def admin_mailbox_password():
    with organization_access("domain", "email", "newPassword") as data:
        address = data["email"]
        previous = credential_version(address)
        try:
            record = update_mailbox("/mailboxes/password", {"domain": data["domain"], "email": address,
                                                            "password": data["newPassword"]})
        except MailError as exc:
            # If Mailcow committed the password before a response was lost, retire
            # access just as on success. Never log out an unauthorized target.
            if exc.status == 503 and previous is not None and credential_version(address) != previous:
                retire_mailbox_access(address)
            raise
        retire_mailbox_access(address)
        log.info("Mail administration: password reset by %s: %s", g.session.email, address)
        return jsonify(mailbox=public_mailbox(record))


@app.post("/api/admin/mailboxes/role")
def admin_mailbox_role():
    with organization_access("domain", "email", "admin", platform_only=True) as data:
        # A role change need not alter Mailcow's credential generation. Durable
        # revocation must succeed BEFORE granting/removing access, including when
        # the broker commits a change but its response is subsequently lost.
        close_mailbox_sessions(data["email"])
        try:
            record = update_mailbox("/mailboxes/role", data)
            if record.get("organizationAdmin") is not data["admin"]:
                raise MailError("Kontrollér administratorrollen, før du prøver igen.", 503)
        except MailError as exc:
            # A grant may already have committed before a timeout. Require a fresh
            # sign-in even then, so an older session cannot inherit the new role.
            if exc.status == 503:
                close_mailbox_sessions(data["email"])
            raise
        close_mailbox_sessions(data["email"])
        log.info("Mail administration: organization admin set by %s: %s admin=%s",
                 g.session.email, data["email"], data["admin"])
        return jsonify(mailbox=public_mailbox(record))


def close_mailbox_sessions(address):
    retired = []
    try:
        with SESSION_STATE:
            try:
                REMEMBERED.delete_account(address)
            finally:
                with TABLE:
                    retired = [SESSIONS.pop(k) for k, s in list(SESSIONS.items()) if s.email == address]
    finally:
        for other in retired:
            with other.lock:
                other.close()
                other.secret = b""
                other.recovery = None


def retire_mailbox_access(address):
    close_mailbox_sessions(address)
    revoke_ai_for_mailbox(address)


@app.post("/api/logout")
def logout():
    try:
        with account_lock(g.session.email), SESSION_STATE:
            try:
                REMEMBERED.delete(g.sid)
            finally:
                with TABLE:
                    SESSIONS.pop(g.sid, None)
    finally:
        with g.session.lock:
            g.session.close()
            g.session.secret = b""
            g.session.recovery = None
    forget_push_session(g.sid)
    response = jsonify(ok=True)
    response.delete_cookie(COOKIE, path="/", secure=True, httponly=True, samesite="Lax")
    return response


def operation(fn, retry=True):
    return session_operation(g.session, g.sid, bool(g.get("external_slot")), fn, retry=retry)


def session_operation(current, sid, external, fn, *, retry=True, background=False):
    registry, store = (EXTERNAL_SESSIONS, EXTERNAL_STORE) if external else (SESSIONS, REMEMBERED)
    if not current.lock.acquire(timeout=0.1 if background else 15):
        raise MailError("Postkassen er optaget. Prøv igen.", 503)
    try:
        with TABLE:
            if background and registry.get(sid) is not current:
                # The idle-cache janitor may have detached a valid remembered
                # login after authentication. Resolve its durable state next poll.
                raise MailError("Kontoforbindelsen er ændret.", 409)
            if registry.get(sid) is not current or not current.secret or current.expired(time.monotonic()):
                raise MailError("Log ind igen.", 401)
        for attempt in range(2):
            try:
                return fn(current.imap())
            except (LoginError, account.ProviderGrantExpired):
                current.close()
                with SESSION_STATE:
                    try:
                        store.delete(sid)
                    finally:
                        with TABLE:
                            registry.pop(sid, None)
                        current.secret = b""
                raise MailError("Log ind igen.", 401) from None
            except (IMAPClientAbortError, OSError):
                current.close()
                if attempt or not retry:
                    raise
    finally:
        current.lock.release()


def folder():
    return mailstore.folder_name(request.args.get("folder"))


@app.get("/api/external/folders")
@app.get("/api/folders")
def folders():
    return jsonify(folders=operation(g.session.cached_folders))


@app.route("/api/labels", methods=["GET", "POST"])
def labels():
    address = g.session.email
    data = payload() if request.method == "POST" else None
    with account_lock(address):
        def run(client):
            if data and data.get("operation") in ("rename", "delete"):
                g.session.folder_time = 0
            folders = g.session.cached_folders(client)
            return (mail_labels.discover(address, client, folders) if data is None
                    else mail_labels.manage(address, data, client, folders))
        return jsonify(operation(run, retry=data is None))


@app.get("/api/external/messages")
@app.get("/api/messages")
def messages():
    q = request.args.get("q", "").strip()
    if len(q) > 180 or any(ord(c)<32 for c in q):
        raise MailError("Ugyldig søgning.")
    source = folder()
    view = request.args.get("view", "")
    if g.get("external_slot"):
        return jsonify(operation(lambda c: mailstore.list_messages(c, source, request.args.get("cursor"), q,
                                                                   address=g.session.email)))
    if view in mailstore.AGGREGATE_VIEWS:
        return jsonify(operation(lambda c: mail_views.list_page(
            c, g.session, view, request.args.get("cursor"), q, request.args.get("label", ""),
            request.args.get("sender", ""))))
    return jsonify(operation(lambda c: mailstore.list_messages(
        c, source, request.args.get("cursor"), q, address=g.session.email,
        sender=request.args.get("sender", ""), label=request.args.get("label", ""),
        category=request.args.get("category", ""), view=view, only_snoozed=view == "snoozed",
        snoozed=(lambda validity: snooze.active(g.session.email, validity)) if source.upper() == "INBOX" else None,
    )))


@app.get("/api/external/messages/<identifier>")
@app.get("/api/messages/<identifier>")
def message(identifier):
    def read(c):
        source = folder()
        # Use Dovecot's special-use folder, including localized names.
        folders = g.session.folders if g.session.folders is not None else g.session.cached_folders(c)
        in_junk = any(f["name"] == source and f["role"] == "junk" for f in folders)
        result = mailstore.read_message(c, source, identifier, address=g.session.email, inspect_content=True, in_junk=in_junk)
        g.session.folder_time = 0
        return result
    return jsonify(operation(read))


@app.post("/api/external/messages/<identifier>/action")
@app.post("/api/messages/<identifier>/action")
def message_action(identifier):
    data = payload()
    if g.get("external_slot") and data.get("action") not in ("read", "unread", "star", "unstar", "move", "archive", "trash"):
        raise MailError("Denne handling understøttes ikke af den eksterne konto.", 422)
    def apply(c):
        folders = g.session.cached_folders(c) if data.get("action") in ("archive", "trash", "move") else ()
        result = mailstore.message_action(c, folder(), identifier, data, folders)
        g.session.folder_time = 0
        return result
    if data.get("action") in ("label", "unlabel"):
        with account_lock(g.session.email):
            return jsonify(mail_labels.record_message_label(
                g.session.email, data.get("label"), lambda: operation(apply, retry=False)))
    if data.get("action") in ("archive", "trash", "move", "category", "important", "unimportant"):
        # Concurrent overrides must replace each other's flags in order.
        # A move into a folder already visited by a concurrent rename/delete
        # could otherwise leave the old label on the moved message.
        with account_lock(g.session.email):
            return jsonify(operation(apply, retry=False))
    return jsonify(operation(apply, retry=False))


@app.get("/api/external/messages/<identifier>/attachments/<part>")
@app.get("/api/messages/<identifier>/attachments/<part>")
def attachment(identifier, part):
    blob, name = operation(lambda c: mailstore.attachment(c, folder(), identifier, part))
    response = send_file(io.BytesIO(blob), mimetype="application/octet-stream", as_attachment=True, download_name=name, etag=False)
    response.headers["Content-Security-Policy"] = "sandbox"
    return response


@app.post("/api/messages/<identifier>/snooze")
def snooze_message(identifier):
    if folder() != "INBOX":
        raise MailError("Du kan udsætte mails fra indbakken.")
    data = payload()
    if "until" not in data:
        raise MailError("Vælg hvornår mailen skal vises igen.")
    wake_at = snooze.wake_time(data["until"])

    def update(client):
        validity, uid, _ = mailstore.lookup(client, "INBOX", identifier)
        snooze.save(g.session.email, validity, uid, wake_at)
    operation(update)
    return jsonify(ok=True)


@app.get("/api/scheduled")
def list_scheduled():
    return jsonify(items=SCHEDULED.listing(g.session.email,g.session.generation))


@app.post("/api/scheduled")
def add_scheduled():
    body = payload(outgoing=True)
    data = body.get("message")
    throttle(("schedule", g.session.email), 40, 3600)
    def add(client):
        s = g.session
        return SCHEDULED.add(s.email, s.generation, s.password(), request.headers.get("Idempotency-Key"),
                             body.get("at"), data, lambda: mailstore.prepare_message(client, s.email, data))
    return jsonify(operation(add, retry=False))


@app.post("/api/scheduled/<uuid:identifier>/cancel")
def cancel_scheduled(identifier):
    SCHEDULED.cancel(g.session.email,g.session.generation,str(identifier))
    return jsonify(cancelled=True)


@app.get("/api/subscriptions")
def list_subscriptions():
    return jsonify(operation(lambda c: company_organizer.subscriptions(c, request.args.get("cursor"))))


def submit_scheduled(head, raw):
    address = head["address"]
    with account_lock(address):
        if credential_version(address) != head["generation"]:
            return "access-changed"
        client = mailstore.connect(address, head["password"])
        try:
            date = mailstore.formatdate(localtime=False, usegmt=True)
            if head.get("uploadedFiles"):
                # The queue stores our own SMTP serialization. Replace its Date
                # field without parsing and re-encoding large MIME attachments.
                boundary = raw.index(b"\r\n\r\n")
                stamp = re.compile(rb"^Date: [^\r\n]+", re.MULTILINE).search(raw, 0, boundary)
                if stamp is None:
                    raise MailError("Den planlagte mail mangler dato.")
                view = memoryview(raw)
                msg = b"".join((view[:stamp.start()], b"Date: " + date.encode("ascii"), view[stamp.end():]))
            else:
                msg = mailstore.BytesParser(policy=mailstore.email.policy.SMTP).parsebytes(raw)
                msg.replace_header("Date", date)
            folders = mailstore.folder_list(client)
            try:
                result = mailstore.submit_message(client, address, head["password"], msg, head["recipients"], folders)
            except mailstore.DeliveryUncertain:
                return "unknown"
            if result.get("refused"):
                return "partial"
            return "sent" if result["savedCopy"] else "no-copy"
        finally:
            try:
                client.shutdown()
            except OSError:
                pass


def scheduled_dispatcher():
    while True:
        try:
            # Decrypting and parsing a queued MIME message needs the same memory
            # headroom as an interactive attachment upload on the mail guest.
            with LARGE_OUTGOING:
                delivered = SCHEDULED.deliver_one(submit_scheduled)
            if delivered:
                continue
        except Exception:
            # The per-mail status is visible to its owner. Never log a MIME body,
            # SMTP credentials, or unsubscribe tokens.
            log.error("Scheduled mail processing unavailable")
        time.sleep(10)


threading.Thread(target=scheduled_dispatcher, daemon=True).start()


@app.post("/api/send")
def send():
    data = payload(outgoing=True)
    supplied = request.headers.get("Idempotency-Key")
    cache_key = None
    if supplied:
        if not re.fullmatch(r"[A-Za-z0-9_-]{16,100}", supplied):
            raise MailError("Ugyldig afsendelsesnøgle.")
        cache_key = (g.get("external_slot"), g.session.email, supplied)
        digest = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).digest()
        with TABLE:
            old = DELIVERIES.get(cache_key)
            if old:
                if old["digest"] != digest:
                    raise MailError("Afsendelsesnøglen er allerede brugt til en anden besked.", 409)
                if old.get("uncertain"):
                    raise mailstore.DeliveryUncertain()
                if "result" in old:
                    return jsonify(old["result"])
                raise MailError("Beskeden er ved at blive afsendt.", 409)
            if len(DELIVERIES) >= 1024:
                raise MailError("Prøv igen senere.", 503)
            DELIVERIES[cache_key] = {"digest": digest, "at": time.monotonic()}
    def deliver(c):
        try:
            folders = g.session.cached_folders(c)
            if g.get("external_slot"):
                cred = g.session.credential()
                result = mailstore.external_send(c, cred["provider"], g.session.email,
                    cred.get("access") or cred.get("password"), data, folders, oauth="access" in cred, servers=cred.get("servers"))
            else:
                result = mailstore.send_message(c, g.session.email, g.session.password(), data, folders)
        except smtplib.SMTPRecipientsRefused:
            raise MailError("Mailserveren afviste modtagerne.", 422) from None
        except smtplib.SMTPAuthenticationError:
            raise MailError("Postkassen har ikke tilladelse til SMTP med denne adgangskode.", 403) from None
        g.session.folder_time = 0
        return result
    try:
        throttle(("send", bool(g.get("external_slot")), g.session.email), 40, 3600)
        result = operation(deliver, retry=False)
    except mailstore.DeliveryUncertain:
        if cache_key:
            with TABLE:
                DELIVERIES[cache_key]["uncertain"] = True
        raise
    except Exception:
        if cache_key:
            with TABLE:
                DELIVERIES.pop(cache_key, None)
        raise
    if cache_key:
        with TABLE:
            DELIVERIES[cache_key]["result"] = result
    return jsonify(result)


class ExternalSession(Session):
    """Provider credentials can open a mailbox only through the external endpoints."""

    def __init__(self, sid, address, credential, client, slot, **kwargs):
        self.sid = sid
        self.slot = slot
        self.refresh_pending = False
        super().__init__(address, json.dumps(credential), client, hashlib.sha256(slot.encode()).hexdigest(), **kwargs)

    def remember_push_registration(self):
        # The Worker can supply OAuth client configuration only during requests.
        # Keep it with the already-encrypted refresh grant until this login ends.
        cred = json.loads(self.password())
        if "refresh" not in cred:
            return
        registration = account.web_registration(cred["provider"])
        if registration == cred.get("pushRegistration"):
            return
        cred["pushRegistration"] = registration
        value = json.dumps(cred)
        if self.remembered_until and not EXTERNAL_STORE.replace_secret(self.sid, value):
            raise account.ProviderGrantExpired("Log ind igen.", 401)
        self.secret = KEY.encrypt(value.encode())
        self.refresh_pending = False

    def credential(self):
        cred = json.loads(self.password())
        if "refresh" in cred and not self.refresh_pending and time.time() + 90 >= cred["expires"]:
            push_registration = cred.get("pushRegistration")
            if push_registration and has_request_context():
                push_registration = account.web_registration(cred["provider"])
            cred = account.provider_tokens(cred["provider"], {"grant_type": "refresh_token", "refresh_token": cred["refresh"]},
                                           registration=push_registration)
            if push_registration:
                cred["pushRegistration"] = push_registration
            self.secret = KEY.encrypt(json.dumps(cred).encode())
            self.refresh_pending = bool(self.remembered_until)
        if self.refresh_pending:
            if not EXTERNAL_STORE.replace_secret(self.sid, self.password()):
                raise account.ProviderGrantExpired("Log ind igen.", 401)
            self.refresh_pending = False
        return cred

    def imap(self):
        if self.client and time.monotonic() - self.connected > 180:
            self.close()
        if self.client is None:
            cred = self.credential()
            self.client = mailstore.external_connect(cred["provider"], self.email,
                cred.get("access") or cred.get("password"), oauth="access" in cred, servers=cred.get("servers"))
            self.connected = time.monotonic()
        return self.client


def external_profile(current):
    return dict(email=current.email, csrfToken=current.csrf, external=True,
                capabilities={"sendAttachments": True}, administrationRole="none",
                canManageOrganizations=False, canManageRecovery=False, canManageLabels=False)


def external_authenticated(sid, slot, *, background=False):
    with SESSION_STATE:
        with TABLE:
            current = EXTERNAL_SESSIONS.get(sid)
        stored = EXTERNAL_STORE.get(sid) if current is None or current.remembered_until else None
        now = time.monotonic()
        if current:
            if current.slot != slot or current.expired(now) or (current.remembered_until and stored is None):
                raise MailError("Log ind for at fortsætte.", 401)
        elif not stored or not safe_equal(stored["generation"], hashlib.sha256(slot.encode()).hexdigest()):
            raise MailError("Log ind for at fortsætte.", 401)
        csrf = current.csrf if current else stored["csrf"]
        if not background and request.method == "POST" and not safe_equal(request.headers.get("X-CSRF-Token"), csrf):
            raise MailError("Sikkerhedskontrollen mislykkedes.", 403)
        if current is None:
            current = ExternalSession(sid, stored["email"], json.loads(stored["password"]), None, slot,
                                      csrf=csrf, remembered_until=stored["expires"])
            if background:
                current.touched = now - IDLE
            with TABLE:
                if len(EXTERNAL_SESSIONS) >= 96:
                    raise MailError("For mange åbne postkasser. Prøv igen senere.", 503)
                EXTERNAL_SESSIONS[sid] = current
        if not background:
            current.touched = now
        return current


def external_remember(data):
    remember = data.get("remember", False)
    if type(remember) is not bool:
        raise MailError("Vælg, om du vil forblive logget ind.", 422)
    return remember


def replacement_external_sid():
    candidate = request.cookies.get(EXTERNAL_COOKIE, "")
    if not remembered_sessions.TOKEN.fullmatch(candidate):
        return ""
    # Only the previous session from this slot is eligible for revocation.
    with TABLE:
        current = EXTERNAL_SESSIONS.get(candidate)
    if current:
        return candidate if current.slot == g.external_slot else ""
    stored = EXTERNAL_STORE.get(candidate)
    digest = hashlib.sha256(g.external_slot.encode()).hexdigest()
    return candidate if stored and safe_equal(stored["generation"], digest) else ""


def open_external(address, cred, remember, old_sid, *, callback=False):
    address = recovery_address(address).lower()
    try:
        client = mailstore.external_connect(cred["provider"], address, cred.get("access") or cred.get("password"),
                                            oauth="access" in cred, servers=cred.get("servers"))
    except LoginError:
        raise MailError("Mailudbyderen afviste login. Kontrollér adressen og appadgangskoden.", 401) from None
    sid = secrets.token_urlsafe(36)
    current = ExternalSession(sid, address, cred, client, g.external_slot)
    try:
        purge()
        with SESSION_STATE:
            with TABLE:
                if len(EXTERNAL_SESSIONS) >= 96 and old_sid not in EXTERNAL_SESSIONS:
                    raise MailError("For mange åbne postkasser. Prøv igen senere.", 503)
            if remember:
                current.remembered_until = EXTERNAL_STORE.put(sid, email=address, password=current.password(),
                    csrf=current.csrf, generation=current.generation, replaces=old_sid)
            else:
                EXTERNAL_STORE.delete(old_sid)
            with TABLE:
                old = EXTERNAL_SESSIONS.pop(old_sid, None)
                EXTERNAL_SESSIONS[sid] = current
    except Exception:
        current.close()
        raise
    if old:
        with old.lock:
            old.close()
            old.secret = b""
    forget_push_session(old_sid)
    response = redirect("/e/" + g.external_slot + "/", 303) if callback else jsonify(external_profile(current))
    response.set_cookie(EXTERNAL_COOKIE, sid, secure=True, httponly=True, samesite="Lax", path="/",
                        max_age=remembered_sessions.LIFETIME if remember else None)
    return response


@app.post("/api/external/login")
def external_login():
    throttle(("external-login", g.ip), 12, 300)
    data = payload()
    remember = external_remember(data)
    address = recovery_address(data.get("address"))
    password, provider = data.get("password"), data.get("provider")
    if provider not in ("google", "yahoo", "icloud", "fastmail", "onecom", "custom"):
        raise MailError("Vælg en udbyder, der understøtter login med adgangskode.", 422)
    if not isinstance(password, str) or not 1 <= len(password) <= 1024 or any(c in password for c in "\0\r\n"):
        raise MailError("Skriv en gyldig adgangskode.", 422)
    throttle(("external-box", provider, hash(address.lower()) % 1024), 15, 300)
    cred = dict(provider=provider, password=password)
    if provider == "custom":
        servers = data.get("servers")
        if not isinstance(servers, dict) or set(servers) != {"imap", "smtp", "smtpPort"}:
            raise MailError("Angiv begge servernavne og en gyldig SMTP-port.", 422)
        cred["servers"] = servers
    return open_external(address, cred, remember, replacement_external_sid())


@app.get("/api/external/session")
def external_session_info():
    return jsonify(external_profile(g.session))


@app.post("/api/external/logout")
def external_logout():
    try:
        with SESSION_STATE:
            try:
                EXTERNAL_STORE.delete(g.sid)
            finally:
                with TABLE:
                    EXTERNAL_SESSIONS.pop(g.sid, None)
    finally:
        with g.session.lock:
            g.session.close()
            g.session.secret = b""
    forget_push_session(g.sid)
    response = jsonify(ok=True)
    response.delete_cookie(EXTERNAL_COOKIE, secure=True, httponly=True, samesite="Lax", path="/")
    return response


@app.get("/api/external/providers")
def external_providers():
    enabled = {}
    for provider in account.WEB_PROVIDERS:
        try:
            account.web_registration(provider)
            enabled[provider] = True
        except MailError:
            enabled[provider] = False
    return jsonify(enabled)


@app.post("/api/external/oauth/start")
def external_authorize():
    throttle(("external-oauth", g.ip), 18, 300)
    data = payload()
    provider = data.get("provider")
    if provider not in ("google", "microsoft"):
        raise MailError("Ukendt mailudbyder.", 422)
    remember = external_remember(data)
    address = recovery_address(data.get("address")) if provider == "microsoft" else None
    verifier, proof = secrets.token_urlsafe(48), secrets.token_urlsafe(32)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    state = g.external_slot + "." + secrets.token_urlsafe(32)
    url = account.authorization_url(provider, ORIGIN, state, challenge, address)
    old_sid = replacement_external_sid()
    with TABLE:
        if len(OAUTH_ATTEMPTS) >= 256:
            raise MailError("For mange loginforsøg. Prøv igen om lidt.", 503)
        OAUTH_ATTEMPTS[proof] = dict(provider=provider, address=address, slot=g.external_slot, state=state,
            verifier=verifier, remember=remember, old_sid=old_sid, until=time.monotonic() + 600)
    response = jsonify(url=url)
    response.set_cookie(OAUTH_COOKIE, proof, max_age=600, secure=True, httponly=True, samesite="Lax", path="/")
    return response


@app.get("/api/external/oauth/callback/<provider>")
def external_callback(provider):
    callback = account.edge_cookie_json("veyro_callback", 7600)
    proof = request.cookies.get(OAUTH_COOKIE, "")
    with TABLE:
        attempt = OAUTH_ATTEMPTS.get(proof)
        if (not attempt or attempt["until"] <= time.monotonic() or attempt["provider"] != provider
                or attempt["slot"] != g.external_slot or not safe_equal(attempt["state"], callback.get("state"))):
            raise MailError("Loginforsøget er udløbet. Åbn webmailen og prøv igen.", 400)
        del OAUTH_ATTEMPTS[proof]
    try:
        code = callback.get("code", "")
        if callback.get("error") or not 1 <= len(code) <= 8192:
            raise MailError("Login blev afbrudt.", 401)
        cred = account.provider_tokens(provider, dict(grant_type="authorization_code", code=code,
            redirect_uri=ORIGIN + "/external/callback/" + provider, code_verifier=attempt["verifier"]))
        address = account.google_address(cred["access"]) if provider == "google" else attempt["address"]
        response = open_external(address, cred, attempt["remember"], attempt["old_sid"], callback=True)
    except (MailError, OSError, remembered_sessions.Unavailable, remembered_sessions.Full):
        response = redirect("/e/" + g.external_slot + "/?error=oauth", 303)
    response.delete_cookie(OAUTH_COOKIE, secure=True, httponly=True, samesite="Lax", path="/")
    return response


def forget_push_session(sid):
    if not sid:
        return
    try:
        PUSH.forget_session(sid)
    except web_push.Unavailable:
        # Revocation of the mail session is authoritative even if push storage
        # is offline. The dispatcher removes the stale binding before delivery.
        log.warning("Web Push session cleanup unavailable")


@app.errorhandler(web_push.Unavailable)
@app.errorhandler(web_push.Full)
def push_unavailable(_error):
    return jsonify(error="Mailnotifikationer er midlertidigt utilgængelige. Prøv igen senere."), 503


@app.errorhandler(web_push.Invalid)
def push_invalid(_error):
    return jsonify(error="Denne notifikationsforbindelse er ugyldig. Aktivér notifikationer igen."), 422


@app.get("/api/push")
@app.get("/api/external/push")
def push_key():
    return jsonify(publicKey=PUSH.public_key())


def push_mailbox(data):
    path = request.headers.get("X-Veyro-Push-Mailbox", "")
    external = g.get("external_slot")
    valid = path == "/e/" + external + "/" if external else bool(re.fullmatch(r"/(?:u/[0-9a-f]{32}/)?", path))
    if not valid or data.get("mailbox") != path:
        raise MailError("Ugyldig postkasse.", 400)
    return path


@app.post("/api/push/status")
@app.post("/api/external/push/status")
def push_status():
    data = payload()
    mailbox = push_mailbox(data)
    return jsonify(subscribed=PUSH.enabled(sid=g.sid, mailbox=mailbox, endpoint=data.get("endpoint")))


@app.post("/api/push/subscribe")
@app.post("/api/external/push/subscribe")
def push_subscribe():
    data = payload()
    mailbox = push_mailbox(data)
    current = g.session
    throttle(("push-subscribe", g.sid), 30, 300)

    def register(client):
        validity, uid = mail_push_dispatch.baseline(client)
        if g.get("external_slot"):
            current.remember_push_registration()
        # The idle timeout is evaluated against genuine foreground activity on
        # every poll. The absolute expiry bounds storage even after a restart.
        expires = current.remembered_until or int(time.time() + current.created + LIFETIME - time.monotonic())
        PUSH.subscribe(sid=g.sid, mailbox=mailbox, email=current.email, subscription=data.get("subscription"),
                       validity=validity, uid=uid, expires=expires)

    operation(register)
    return jsonify(subscribed=True)


@app.post("/api/push/unsubscribe")
@app.post("/api/external/push/unsubscribe")
def push_unsubscribe():
    data = payload()
    mailbox = push_mailbox(data)
    # Serialize with an in-flight delivery for this login.
    with g.session.lock:
        PUSH.unsubscribe(sid=g.sid, mailbox=mailbox, endpoint=data.get("endpoint"))
    return jsonify(subscribed=False)


def poll_push(row):
    external = row["mailbox"].startswith("/e/")
    sid = row["sid"]
    registry = EXTERNAL_SESSIONS if external else SESSIONS
    current = None
    try:
        current = (external_authenticated(sid, row["mailbox"].split("/")[2], background=True) if external
                   else authenticated_session(sid, background=True))
        if current.email != row["email"]:
            PUSH.remove(row)
            return

        def still_active():
            with TABLE:
                return registry.get(sid) is current and bool(current.secret) and not current.expired(time.monotonic())

        session_operation(current, sid, external, lambda c: mail_push_dispatch.check(c, row, PUSH, still_active),
                          retry=False, background=True)
    except MailError as exc:
        if exc.status == 401:
            PUSH.remove(row)
        else:
            PUSH.defer(row, 60)
    except Exception as exc:
        # IMAP exceptions can include a server response. Keep credentials,
        # device endpoints, and mailbox metadata out of logs.
        log.warning("Web Push mailbox check failed (%s)", type(exc).__name__)
        PUSH.defer(row, 60)
    finally:
        if current and current.remembered_until and time.monotonic() - current.touched >= IDLE:
            # A remembered account opened solely for this check must not fill
            # the foreground session cache. Recheck after a concurrent login.
            with current.lock:
                with SESSION_STATE, TABLE:
                    detached = registry.get(sid) is current and time.monotonic() - current.touched >= IDLE
                    if detached:
                        registry.pop(sid)
                if detached:
                    current.close()
                    current.secret = b""


def dispatch_push():
    while True:
        try:
            rows = PUSH.due(limit=1)
            if rows:
                poll_push(rows[0])
                continue
        except Exception as exc:
            log.warning("Web Push queue unavailable (%s)", type(exc).__name__)
        time.sleep(5)


# Claim one row at a time; a slow mail provider cannot consume request threads.
for _ in range(2):
    threading.Thread(target=dispatch_push, daemon=True).start()
