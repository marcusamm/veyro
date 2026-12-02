import base64
import binascii
import email.policy
import imaplib
import io
import ipaddress
import mimetypes
import quopri
import re
import smtplib
import socket
import ssl
import threading
import time
import unicodedata
from dataclasses import dataclass
from email.header import decode_header, make_header
from email.message import EmailMessage
from email.parser import BytesHeaderParser, BytesParser
from email.utils import formatdate, getaddresses, make_msgid, parsedate_to_datetime
from functools import lru_cache
from pathlib import Path

from imapclient import IMAPClient
from imapclient.exceptions import IMAPClientAbortError, IMAPClientError, LoginError
from PIL import Image

import mail_categories
import message_view

HOST = "post.veyro.dk"
TRUST_FILE = Path("/run/veyro/mailcow-public.pem")
PAGE = 30
MAX_ATTACHMENT = 32 * 1024 * 1024
HEADERS = ("BODY.PEEK[HEADER.FIELDS (SUBJECT FROM TO CC REPLY-TO DATE MESSAGE-ID REFERENCES CONTENT-TYPE "
           "CONTENT-TRANSFER-ENCODING " + " ".join(mail_categories.LIST_FIELDS + mail_categories.PRIORITY_FIELDS) + ")]")
FLAGS = {"inbox", "sent", "drafts", "trash", "junk", "archive", "all"}
LABEL_PREFIX = b"veyro-label-"
TASK = b"veyro-task"
MUTED = b"veyro-muted"
IMPORTANT = mail_categories.IMPORTANT
AGGREGATE_VIEWS = {"all", "starred", "important", "labels"}
CATEGORIES = mail_categories.FLAGS
MAX_FORWARD = 16 * 1024 * 1024
MAX_UPLOAD_FILES = 30
MAX_OUTGOING_BYTES = 24 * 1024 * 1024
INLINE_FORMATS = {"image/png": "PNG", "image/jpeg": "JPEG", "image/gif": "GIF", "image/webp": "WEBP"}
INLINE_COUNT = 16
INLINE_SIZE = 1024 * 1024
INLINE_TOTAL = 3 * 1024 * 1024 - 1024  # Includes headroom for data URL prefixes in a 4 MiB HTML budget.
INLINE_WIRE_SIZE = INLINE_SIZE * 3 // 2  # MIME transfer encoding and line breaks.
INLINE_WIRE_TOTAL = 5 * 1024 * 1024
INLINE_PIXELS = 16 * 1024 * 1024
IMAGE_DECODERS = threading.BoundedSemaphore(2)
MIME_NODES = 256
MIME_DEPTH = 24
MIME_HEADER_READS = 8
MIME_HEADER_BYTES = 8192


class MailError(Exception):
    def __init__(self, message, status=400):
        self.message, self.status = message, status


@lru_cache(maxsize=2)
def _tls_context(version):
    context = ssl.create_default_context()
    context.load_verify_locations(cafile=str(TRUST_FILE))
    context.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
    return context


def verified_tls():
    stat = TRUST_FILE.stat()
    return _tls_context((stat.st_ino, stat.st_mtime_ns))


def connect(email_address, password):
    client = IMAPClient(HOST, port=993, ssl_context=verified_tls(), timeout=15)
    try:
        if password.isascii():
            client.login(email_address, password)
        else:
            # IMAP LOGIN encodes commands as ASCII. SASL PLAIN carries UTF-8.
            client.plain_login(email_address, password)
        return client
    except Exception:
        client.shutdown()
        raise


@dataclass(frozen=True)
class ExternalProvider:
    imap_host: str
    smtp_host: str
    smtp_port: int
    archives_submission: bool = False


# Presets never derive a host from the supplied account address.
EXTERNAL_PROVIDERS = {
    "google": ExternalProvider("imap.gmail.com", "smtp.gmail.com", 465, True),
    # Exchange administrators can disable automatic Sent copies per mailbox.
    "microsoft": ExternalProvider("outlook.office365.com", "smtp.office365.com", 587),
    "icloud": ExternalProvider("imap.mail.me.com", "smtp.mail.me.com", 587),
    "yahoo": ExternalProvider("imap.mail.yahoo.com", "smtp.mail.yahoo.com", 465),
    "fastmail": ExternalProvider("imap.fastmail.com", "smtp.fastmail.com", 465),
    "onecom": ExternalProvider("imap.one.com", "send.one.com", 465),
}


def public_mail_hostname(value):
    if not isinstance(value, str) or not 1 <= len(value) <= 253:
        raise MailError("Angiv et offentligt værtsnavn for mailserveren.")
    try:
        host = value.encode("idna").decode("ascii").lower()
    except UnicodeError:
        raise MailError("Angiv et offentligt værtsnavn for mailserveren.") from None
    labels = host.split(".")
    if (len(host) > 253 or len(labels) < 2 or not re.fullmatch(r"[a-z]{2,63}|xn--[a-z0-9-]+", labels[-1])
            or any(not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in labels)
            or labels[-1] in {"localhost", "local", "lan", "home", "corp", "internal", "test", "example", "invalid", "onion", "arpa"}):
        raise MailError("Angiv et offentligt værtsnavn for mailserveren.")
    return host


def custom_settings(servers):
    if not isinstance(servers, dict) or set(servers) != {"imap", "smtp", "smtpPort"}:
        raise MailError("Angiv serverne til IMAP og SMTP samt SMTP-porten.")
    port = servers["smtpPort"]
    if type(port) is not int or port not in (465, 587):
        raise MailError("Vælg SMTP-port 465 eller 587.")
    return ExternalProvider(public_mail_hostname(servers["imap"]), public_mail_hostname(servers["smtp"]), port)


def external_settings(provider, address, credential, oauth, servers=None):
    if provider == "custom":
        settings = custom_settings(servers)
    elif servers is not None:
        raise MailError("Serverindstillinger kan kun angives for en brugerdefineret udbyder.")
    else:
        settings = EXTERNAL_PROVIDERS.get(provider) if isinstance(provider, str) else None
    if settings is None:
        raise MailError("Vælg en understøttet mailudbyder.")
    if oauth and provider not in {"google", "microsoft"}:
        raise MailError("Denne udbyder kræver en adgangskode til mailprogrammer.")
    if provider == "microsoft" and not oauth:
        raise MailError("Log ind med Microsoft for at forbinde postkassen.")
    if (not isinstance(address, str) or len(address) > 254 or not address.isascii()
            or not re.fullmatch(r"[a-zA-Z0-9.!#$%&'*+/=?^_{}|~-]+@[a-zA-Z0-9.-]+", address)):
        raise MailError("Skriv en gyldig mailadresse.")
    if (not isinstance(credential, str) or not 1 <= len(credential) <= 32768
            or any(ord(c) < 32 or ord(c) == 127 for c in credential)
            or (oauth and not credential.isascii())):
        raise MailError("Ugyldige loginoplysninger.")
    return settings


_IPV6_UNICAST = ipaddress.ip_network("2000::/3")
_SPECIAL_IPV6 = tuple(ipaddress.ip_network(net) for net in ("2001::/23", "2002::/16", "3fff::/20"))
_SPECIAL_IPV4 = tuple(ipaddress.ip_network(net) for net in ("192.0.0.0/24", "192.88.99.0/24", "168.63.129.16/32"))


def public_mail_socket(host, port, timeout, context=None):
    if port not in (465, 587, 993):
        raise MailError("Ugyldig port til mailserveren.")
    host = public_mail_hostname(host)
    # The final dot suppresses the resolver's local search suffixes. Validate
    # the complete answer before dialing any address, even for mixed A/AAAA.
    records = socket.getaddrinfo(host + ".", port, socket.AF_UNSPEC, socket.SOCK_STREAM, socket.IPPROTO_TCP)
    targets = []
    for family, _, _, _, sockaddr in records:
        ip = ipaddress.ip_address(sockaddr[0])
        permitted = ip.is_global and not ip.is_multicast and not ip.is_reserved
        if family == socket.AF_INET and ip.version == 4:
            permitted = permitted and not any(ip in net for net in _SPECIAL_IPV4)
        elif family == socket.AF_INET6 and ip.version == 6:
            permitted = (permitted and not ip.scope_id and ip in _IPV6_UNICAST
                         and not any(ip in net for net in _SPECIAL_IPV6))
        else:
            permitted = False
        if not permitted:
            raise MailError("Mailserveren skal have en offentlig internetadresse.")
        if (family, ip) not in targets:
            targets.append((family, ip))
    deadline = time.monotonic() + timeout
    last_error = OSError("Mailserveren kunne ikke nås.")
    for family, ip in targets[:8]:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        sock = socket.socket(family, socket.SOCK_STREAM, socket.IPPROTO_TCP)
        try:
            sock.settimeout(min(remaining, 5))
            # Canonical numeric sockaddr only. DNS is never consulted a second
            # time between examination of the records and connection.
            sock.connect((str(ip), port))
        except OSError as exc:
            sock.close()
            last_error = exc
            continue
        sock.settimeout(timeout)
        if context is None:
            return sock
        try:
            return context.wrap_socket(sock, server_hostname=host)
        except Exception:
            sock.close()
            raise
    raise last_error


class PublicIMAP4(imaplib.IMAP4_SSL):
    remaining = MAX_ATTACHMENT + 8 * 1024 * 1024
    lines_left = 10000

    def _create_socket(self, timeout):
        return public_mail_socket(self.host, self.port, timeout, self.ssl_context)

    def _new_tag(self):
        # A command can produce many untagged responses or a claimed literal
        # of arbitrary size. Allow the largest supported attachment plus framing.
        self.remaining = MAX_ATTACHMENT + 8 * 1024 * 1024
        self.lines_left = 10000
        return super()._new_tag()

    def read(self, size):
        if size > self.remaining:
            raise OSError("Mailserverens svar er for stort.")
        self.remaining -= size
        return super().read(size)

    def readline(self):
        self.lines_left -= 1
        if self.lines_left < 0:
            raise OSError("Mailserverens svar er for stort.")
        line = super().readline()
        self.remaining -= len(line)
        if self.remaining < 0:
            raise OSError("Mailserverens svar er for stort.")
        return line


class PublicIMAPClient(IMAPClient):
    def _create_IMAP4(self):
        return PublicIMAP4(self.host, self.port, ssl_context=self.ssl_context, timeout=self._timeout.connect)


class PublicSMTP(smtplib.SMTP):
    def __init__(self, host, port, timeout, context=None):
        self.implicit_tls = context
        super().__init__(host=host, port=port, timeout=timeout)

    def _get_socket(self, host, port, timeout):
        return public_mail_socket(host, port, timeout, self.implicit_tls)

    def getreply(self):
        if self.file is None:
            self.file = SMTPReplyReader(self.sock.makefile("rb"))
        self.file.remaining = 128
        return super().getreply()


class SMTPReplyReader:
    def __init__(self, stream):
        self.stream = stream

    def readline(self, limit):
        if not self.remaining:
            raise OSError("SMTP-serverens svar er for stort.")
        self.remaining -= 1
        return self.stream.readline(limit)

    def close(self):
        self.stream.close()


def external_connect(provider, address, credential, oauth=False, *, servers=None):
    settings = external_settings(provider, address, credential, oauth, servers)
    client = PublicIMAPClient(settings.imap_host, port=993, ssl=True, ssl_context=ssl.create_default_context(), timeout=15)
    try:
        if oauth:
            # Providers may send a JSON error challenge. Complete that exchange
            # with an empty response, without sending the bearer token again.
            response = f"user={address}\x01auth=Bearer {credential}\x01\x01".encode("ascii")
            client.sasl_login("XOAUTH2", lambda challenge: b"" if challenge else response)
        else:
            simple_login = credential.isascii() and re.fullmatch(r"[a-zA-Z0-9_.+@-]+", address)
            login = client.login if simple_login else client.plain_login
            local, domain = address.rsplit("@", 1)
            if provider == "icloud" and domain.lower() in {"icloud.com", "me.com", "mac.com"}:
                try:
                    login(local, credential)
                except LoginError:
                    login(address, credential)
            else:
                login(address, credential)
        return client
    except Exception:
        client.shutdown()
        raise


def folder_id(name):
    return base64.urlsafe_b64encode(name.encode()).decode().rstrip("=")


def folder_name(value):
    if not isinstance(value, str) or len(value) > 1600 or not re.fullmatch(r"[A-Za-z0-9_-]+", value):
        raise MailError("Ugyldig mappe.")
    try:
        name = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4)).decode()
    except (UnicodeError, ValueError, binascii.Error):
        raise MailError("Ugyldig mappe.") from None
    if not name or any(ord(c) < 32 for c in name) or folder_id(name) != value:
        raise MailError("Ugyldig mappe.")
    return name


def decoded(value):
    if isinstance(value, bytes):
        value = value.decode("utf-8", "replace")
    if not value:
        return ""
    try:
        return str(make_header(decode_header(str(value))))
    except (LookupError, ValueError, UnicodeError):
        return str(value)


_FOLDER_NAMES = {
    "sent": ("sent", "sent items", "sent messages", "sendt", "sendte elementer"),
    "drafts": ("drafts", "kladder"),
    "trash": ("trash", "deleted items", "deleted messages", "papirkurv", "slettet post"),
    "junk": ("junk", "junk email", "spam", "uønsket mail"),
    "archive": ("archive", "archives", "arkiv"),
}


def folder_list(client):
    result = []
    external = isinstance(client, PublicIMAPClient)
    capabilities = client.capabilities() if external else ()
    guessed_roles = []
    for flags, separator, name in client.list_folders():
        labels = {f.decode("ascii", "ignore").lower().lstrip("\\") for f in flags}
        if "noselect" in labels or "nonexistent" in labels:
            continue
        role = "inbox" if name.upper() == "INBOX" else next((r for r in FLAGS if r in labels), "other")
        entry = dict(id=folder_id(name), name=name, role=role, unread=None)
        if external:
            entry["canMove"] = b"MOVE" in capabilities
            if role == "inbox" and b"X-GM-EXT-1" in capabilities:
                entry["gmailArchive"] = True
        result.append(entry)
        if external and role == "other":
            # SPECIAL-USE is optional. Recognise common top-level system names
            # and INBOX children, while preferring the server's declared role.
            sep = separator.decode("ascii", "ignore") if isinstance(separator, bytes) else separator
            leaf = name.casefold().removeprefix("inbox" + sep) if sep else name.casefold()
            fallback = next((r for r, names in _FOLDER_NAMES.items() if leaf in names), None)
            if fallback:
                guessed_roles.append((entry, fallback))
    assigned = {entry["role"] for entry in result}
    for entry, role in guessed_roles:
        if role not in assigned:
            entry["role"] = role
            assigned.add(role)
    counted = set()
    for entry in result:
        role = entry["role"]
        if external and (role == "other" or role in counted):
            continue
        counted.add(role)
        try:
            entry["unread"] = client.folder_status(entry["name"], ["UNSEEN"]).get(b"UNSEEN", 0)
        except (IMAPClientAbortError, LoginError):
            raise
        except IMAPClientError:
            if not external:
                raise
    return result


def headers(row):
    raw = next((v for k, v in row.items() if isinstance(k, bytes) and k.startswith(b"BODY[HEADER.FIELDS")), b"")
    return BytesHeaderParser(policy=email.policy.default).parsebytes(raw or b"")


def content_id(value):
    if isinstance(value, bytes):
        try:
            value = value.decode("ascii")
        except UnicodeDecodeError:
            return ""
    if not isinstance(value, str):
        return ""
    value = value.strip()
    if value.startswith("<") and value.endswith(">"):
        value = value[1:-1]
    if not 1 <= len(value) <= 255 or not value.isascii() or not value.isprintable() or re.search(r"[\s<>]", value):
        return ""
    return value.casefold()


def mime_options(fields):
    if not isinstance(fields, (list, tuple)):
        return {}
    return {decoded(k).lower(): decoded(v) for k, v in zip(fields[::2], fields[1::2])}


@dataclass
class MimeWalk:
    nodes: int = 0
    header_reads: int = 0
    incomplete: bool = False


def read_container_ids(client, uid, paths):
    # Multipart containers have no Content-ID slot in BODYSTRUCTURE. Read just the MIME headers.
    query = [f"BODY.PEEK[{path}.MIME]<0.{MIME_HEADER_BYTES}>" for path in paths]
    try:
        row = client.fetch([uid], query).get(uid, {})
    except IMAPClientError:
        return {}
    found = {}
    for path in paths:
        section = f"BODY[{path}.MIME]".encode()
        raw = row.get(section + b"<0>", row.get(section))
        if not isinstance(raw, bytes) or len(raw) > MIME_HEADER_BYTES:
            continue
        if len(raw) == MIME_HEADER_BYTES and not re.search(rb"\r?\n\r?\n", raw):
            continue
        values = BytesHeaderParser(policy=email.policy.default).parsebytes(raw).get_all("Content-ID", [])
        if values:
            found[path] = content_id(str(values[0])) if len(values) == 1 else ""
    return found


def related_root(children, section, start, walk, resolve):
    matches, containers, readable = [], {}, []
    for index, child in enumerate(children, 1):
        if not isinstance(child, (list, tuple)) or len(child) < 2:
            continue
        if isinstance(child[0], list):
            disposition = child[3] if len(child) > 3 else None
            if isinstance(disposition, (tuple, list)) and disposition and decoded(disposition[0]).lower() == "attachment":
                continue
            path = f"{section}.{index}" if section else str(index)
            containers[path] = index
            readable.append(index)
        elif len(child) >= 7:
            if content_id(child[3]) == start:
                matches.append(index)
            if decoded(child[0]).lower() == "text":
                readable.append(index)
    known = {}
    if containers and resolve:
        paths = list(containers)[:MIME_HEADER_READS - walk.header_reads]
        if paths:
            walk.header_reads += len(paths)
            known = resolve(paths)
            matches.extend(containers[p] for p, cid in known.items() if cid == start)
    unknown = [index for path, index in containers.items() if path not in known]
    if len(matches) == 1 and (not unknown or resolve is None):
        return matches[0]
    if not matches and len(unknown) == 1 and readable == unknown:
        return unknown[0]  # One unreadable container is the only possible body among raster/resource siblings.
    walk.incomplete = True
    return None


def section_tree(body, section="", *, related=(), alternatives=(), order=(), is_body=True, enclosed=False, walk=None, resolve=None):
    """Flatten IMAP BODYSTRUCTURE without downloading attachment payloads."""
    if walk is None:
        walk = MimeWalk()
    if walk.nodes >= MIME_NODES:
        walk.incomplete = True
        return []
    walk.nodes += 1
    if len(order) >= MIME_DEPTH:
        walk.incomplete = True
        return []
    if not isinstance(body, (tuple, list)) or len(body) < 2:
        return []
    if isinstance(body[0], list):
        if len(body[0]) > MIME_NODES - walk.nodes:
            walk.incomplete = True
            return []
        subtype = decoded(body[1]).lower()
        options = mime_options(body[2] if len(body) > 2 else None)
        disposition = body[3] if len(body) > 3 else None
        if isinstance(disposition, (list, tuple)) and disposition and decoded(disposition[0]).lower() == "attachment":
            enclosed = True
        root = 1
        if subtype == "related":
            related = (*related, section or "root")
            start = content_id(options.get("start"))
            if start and is_body and not enclosed:
                root = related_root(body[0], section, start, walk, resolve)
        leaves = []
        for index, child in enumerate(body[0], 1):
            if walk.nodes >= MIME_NODES:
                walk.incomplete = True
                break
            path = f"{section}.{index}" if section else str(index)
            choice = subtype == "alternative"
            leaves.extend(section_tree(child, path, related=related, alternatives=(*alternatives, path) if choice else alternatives,
                                       order=(*order, -index if choice else index), enclosed=enclosed,
                                       is_body=is_body and (subtype != "related" or root == index), walk=walk, resolve=resolve))
        return leaves
    if len(body) < 7:
        return []
    # A message/rfc822 is one downloadable leaf. Its nested MIME structure belongs to the forwarded message.
    mime = f"{decoded(body[0])}/{decoded(body[1])}".lower()
    params = mime_options(body[2])
    filename = params.get("name", "")
    attachment = False
    inline = False
    for field in body[7:]:
        if not isinstance(field, (tuple, list)) or len(field) != 2 or not isinstance(field[0], bytes):
            continue
        if field[0].upper() not in (b"ATTACHMENT", b"INLINE"):
            continue
        attachment = field[0].upper() == b"ATTACHMENT"
        inline = field[0].upper() == b"INLINE"
        opts = field[1] or ()
        for k, v in zip(opts[::2], opts[1::2]):
            if decoded(k).lower() == "filename":
                filename = decoded(v)
    return [dict(id=section or "1", mime=mime, filename=filename, attachment=bool(enclosed or attachment or filename or mime not in {"text/plain", "text/html"}),
                 cid=content_id(body[3]), related=related, alternatives=alternatives, order=order,
                 is_body=is_body and not (enclosed or attachment) and (not filename or inline),
                 enclosed=enclosed, explicit_attachment=attachment,
                 charset=params.get("charset") or "utf-8", encoding=decoded(body[5]).lower(), size=int(body[6] or 0))]


def label_flag(value):
    if not isinstance(value, str):
        raise MailError("Vælg en etiket.")
    name = unicodedata.normalize("NFC", value.strip())
    if not name or len(name) > 40 or len(name.encode()) > 120 or not name.isprintable():
        raise MailError("Etiketten må indeholde op til 40 synlige tegn.")
    # Hex remains unambiguous when an IMAP server folds keyword case.
    return LABEL_PREFIX + name.encode().hex().encode()


def label_names(flags):
    names = set()
    for flag in flags:
        flag = flag.lower()
        if flag.startswith(LABEL_PREFIX):
            try:
                name = bytes.fromhex(flag[len(LABEL_PREFIX):].decode("ascii")).decode()
                if label_flag(name) == flag:
                    names.add(name)
            except (UnicodeError, ValueError, MailError):
                continue
    return sorted(names, key=str.casefold)


def addresses(value, seen=None):
    seen = set() if seen is None else seen
    result = []
    for _, address in getaddresses([str(value or "")]):
        if not address or not re.fullmatch(r"[^\s,;<>@]+@[^\s,;<>@]+", address) or address.casefold() in seen:
            continue
        seen.add(address.casefold())
        result.append(address)
    return result


def message_summary(row, validity, address="", parts=None, *, inbox=False, company=True):
    h = headers(row)
    date = row.get(b"INTERNALDATE")
    try:
        date = parsedate_to_datetime(str(h["Date"])) if h["Date"] else date
    except (ValueError, TypeError, OverflowError):
        pass
    preview = decoded(row.get(b"PREVIEW", b""))
    flags = {flag.lower() for flag in row.get(b"FLAGS", ())}
    senders = addresses(h.get("From"))
    own = address.casefold()
    replies = addresses(h.get("Reply-To") or h.get("From"))
    seen = {own}
    if own and any(item.casefold() == own for item in senders):
        replies = addresses(h.get("To"))
    reply_all = [item for item in replies if item.casefold() != own]
    seen.update(item.casefold() for item in reply_all)
    reply_cc = addresses(h.get("To"), seen) + addresses(h.get("Cc"), seen)
    if parts is None:
        parts = section_tree(row.get(b"BODYSTRUCTURE"), is_body=False)
    return dict(id=f"{validity}.{row[b'UID']}", subject=str(h.get("Subject", "")), **{
        "from": str(h.get("From", "")), "to": str(h.get("To", "")), "cc": str(h.get("Cc", "")),
        "replyTo": str(h.get("Reply-To") or h.get("From") or ""),
        "senderAddress": next(iter(senders), ""), "replyAddresses": replies,
        "replyAllTo": reply_all or reply_cc[:1], "replyAllCc": reply_cc if reply_all else reply_cc[1:],
        "starred": b"\\flagged" in flags, "important": company and mail_categories.important(h, flags, address),
        "labels": label_names(flags) if company else [], "task": company and TASK in flags, "muted": company and MUTED in flags,
        "category": mail_categories.effective(h, flags, address, inbox) if company else None,
        "date": date.isoformat() if date else "", "unread": b"\\seen" not in flags,
        "snippet": preview[:220], "hasAttachments": any(p["attachment"] for p in parts),
    })


def numeric_parts(value, count):
    parts = str(value or "").split(".")
    if len(parts) != count or any(not re.fullmatch(r"[0-9]{1,10}", part) or int(part) > 4294967295 for part in parts):
        raise MailError("Ugyldig meddelelse eller side.")
    return tuple(map(int, parts))


def list_messages(client, folder, cursor, query, *, sender="", label="", category="", view="",
                  address="", snoozed=None, only_snoozed=False, positions=False):
    meta = client.select_folder(folder, readonly=True)
    validity, size = meta[b"UIDVALIDITY"], meta[b"EXISTS"]
    company = not isinstance(client, PublicIMAPClient)
    result = dict(messages=[], nextCursor=None, availableLabels=label_names(meta.get(b"FLAGS", ())) if company else [])
    if view not in {"", "tasks", "muted", "snoozed", *AGGREGATE_VIEWS}:
        raise MailError("Ukendt visning.")
    if sender and (len(sender) > 254 or addresses(sender) != [sender] or not sender.isprintable()):
        raise MailError("Ugyldig afsender.")
    criteria = []
    if sender:
        criteria.extend(["FROM", sender])
    if label:
        criteria.extend(["KEYWORD", label_flag(label)])
    inbox = folder.upper() == "INBOX"
    if category:
        if category not in CATEGORIES:
            raise MailError("Vælg en gyldig fane.")
        criteria.extend(mail_categories.candidates(category, inbox))
    if view in {"tasks", "muted"}:
        criteria.extend(["KEYWORD", TASK if view == "tasks" else MUTED])
    if view == "starred":
        criteria.append("FLAGGED")
    if view == "important":
        criteria.extend(mail_categories.important_candidates(address))
    if view == "labels" and not label:
        raise MailError("Vælg en etiket.")
    if query:
        criteria.extend(["OR", "OR", "SUBJECT", query, "FROM", query, "TO", query])
    hidden = set(snoozed(validity)) if snoozed else set()
    limit_seq, upper_uid = size, 4294967296
    if cursor:
        version, seq, upper_uid = numeric_parts(cursor, 3)
        if version != validity:
            raise MailError("Mappen er ændret. Åbn den igen.", 409)
        limit_seq = min(seq, size)
    if not size or (only_snoozed and not hidden):
        return result
    fields = ["UID", "FLAGS", "INTERNALDATE", "BODYSTRUCTURE", HEADERS]
    if b"PREVIEW" in client.capabilities():
        fields.append("PREVIEW")
    def visible(row):
        uid = row[b"UID"]
        if uid >= upper_uid or ((uid in hidden) != only_snoozed):
            return False
        flags = {flag.lower() for flag in row.get(b"FLAGS", ())}
        if company and inbox and not view and MUTED in flags:
            return False
        if sender or category or view == "important":
            h = headers(row)
            if view == "important" and not mail_categories.important(h, flags, address):
                return False
            if category and mail_categories.effective(h, flags, address, inbox) != category:
                return False
            if sender and sender.casefold() not in {a.casefold() for a in addresses(h.get("From"))}:
                return False
        return True

    ordered = []
    if criteria or only_snoozed or category:
        if cursor and upper_uid <= 1:
            return result
        if cursor:
            criteria[0:0] = ["UID", f"1:{upper_uid-1}"]
        # IMAP4rev1 servers only have to accept US-ASCII. Omit CHARSET for a
        # plain external search unless the actual search term requires UTF-8.
        charset = None if not company and query.isascii() else "UTF-8"
        matches = hidden if only_snoozed and not criteria else client.search(criteria or ["ALL"], charset=charset)
        candidates = sorted((uid for uid in matches if uid < upper_uid and (uid in hidden) == only_snoozed), reverse=True)
        screen_headers = bool(category) or view == "important"
        batch_size = 128 if screen_headers else PAGE + 1
        for start in range(0, len(candidates), batch_size):
            batch = candidates[start:start + batch_size]
            if screen_headers:
                # A candidate may match multiple views. Check its headers and
                # manual overrides before fetching previews or MIME structures.
                overview = client.fetch(batch, ["FLAGS", mail_categories.FILTER_HEADERS])
                batch = [uid for uid in batch if uid in overview and visible({**overview[uid], b"UID": uid})]
            while batch and len(ordered) <= PAGE:
                fetch_now = batch[:PAGE + 1 - len(ordered)]
                batch = batch[len(fetch_now):]
                rows = client.fetch(fetch_now, fields)
                for uid in fetch_now:
                    if uid in rows:
                        rows[uid][b"UID"] = uid
                        if visible(rows[uid]):
                            ordered.append(rows[uid])
            if len(ordered) > PAGE:
                break
    else:
        client.use_uid = False
        try:
            while limit_seq and len(ordered) < PAGE + 1:
                start = max(1, limit_seq - PAGE)
                rows = client.fetch(list(range(start, limit_seq + 1)), fields)
                ordered.extend(row for _, row in sorted(rows.items(), reverse=True) if b"UID" in row and visible(row))
                limit_seq = start - 1
        finally:
            client.use_uid = True
    page = ordered[:PAGE]
    next_cursor = None
    if len(ordered) > PAGE:
        last = page[-1]
        next_cursor = f"{validity}.{max(0, last[b'SEQ'] - 1)}.{last[b'UID']}"
    messages = [message_summary(row, validity, address, inbox=inbox, company=company) for row in page]
    if positions:
        for row, item in zip(page, messages):
            item["_after"] = f"{validity}.{max(0, row[b'SEQ'] - 1)}.{row[b'UID']}"
            date = row.get(b"INTERNALDATE")
            item["_arrival"] = date.timestamp() if date else 0
    result.update(messages=messages, nextCursor=next_cursor)
    return result


def lookup(client, folder, identifier, readonly=True):
    validity, uid = numeric_parts(identifier, 2)
    meta = client.select_folder(folder, readonly=readonly)
    if validity != meta[b"UIDVALIDITY"]:
        raise MailError("Meddelelsen findes ikke længere i mappen.", 404)
    rows = client.fetch([uid], ["UID", "FLAGS", "INTERNALDATE", HEADERS, "BODYSTRUCTURE", "RFC822.SIZE"])
    if uid not in rows or b"BODYSTRUCTURE" not in rows[uid]:
        raise MailError("Meddelelsen findes ikke.", 404)
    rows[uid][b"UID"] = uid
    return validity, uid, rows[uid]


def set_flags_checked(client, uid, flags, enabled):
    operation = client.add_flags if enabled else client.remove_flags
    try:
        updated = operation([uid], flags)
    except IMAPClientError as exc:
        raise MailError("Mailserveren kunne ikke gemme ændringen. Kontrollér mappens rettigheder og etiketgrænse.", 409) from exc
    current = {flag.lower() for flag in updated.get(uid, ())}
    if uid not in updated or any((flag.lower() in current) != enabled for flag in flags):
        raise MailError("Ændringen blev ikke gemt. Opdatér mappen, og prøv igen.", 409)


def message_action(client, source, identifier, data, folders):
    action = data.get("action")
    _, uid, row = lookup(client, source, identifier, readonly=False)
    if action == "archive" and source.upper() == "INBOX" and any(f.get("gmailArchive") for f in folders):
        # Gmail archives by removing the Inbox label, preserving every other
        # label. This also works when the server does not advertise UID MOVE.
        client.remove_gmail_labels([uid], ["\\Inbox"], silent=True)
        return {"ok": True}
    if action in ("archive", "trash", "move"):
        if action == "move":
            target = folder_name(data.get("target"))
            if not any(f["name"] == target for f in folders):
                raise MailError("Mappen blev ikke fundet.", 404)
        else:
            target = next((f["name"] for f in folders if f["role"] == action), None)
            if not target:
                raise MailError("Postkassen mangler den valgte systemmappe.", 409)
        if target != source:
            if b"MOVE" not in client.capabilities():
                raise MailError("Mailserveren understøtter ikke flytning.", 409)
            client.move([uid], target)
    elif action == "category":
        category = data.get("category")
        if not isinstance(category, str) or category not in CATEGORIES:
            raise MailError("Vælg en gyldig fane.")
        current = {flag.lower() for flag in row.get(b"FLAGS", ())}
        new = CATEGORIES[category]
        if new not in current:
            set_flags_checked(client, uid, [new], True)
        old = [flag for flag in CATEGORIES.values() if flag != new and flag in current]
        if old:
            set_flags_checked(client, uid, old, False)
    elif action in ("important", "unimportant"):
        current = {flag.lower() for flag in row.get(b"FLAGS", ())}
        add, remove = ((IMPORTANT, mail_categories.UNIMPORTANT) if action == "important"
                       else (mail_categories.UNIMPORTANT, IMPORTANT))
        if add not in current:
            set_flags_checked(client, uid, [add], True)
        if remove in current:
            set_flags_checked(client, uid, [remove], False)
    elif action in ("label", "unlabel"):
        set_flags_checked(client, uid, [label_flag(data.get("label"))], action == "label")
    else:
        flags = {"read": b"\\Seen", "unread": b"\\Seen", "task": TASK, "untask": TASK, "mute": MUTED, "unmute": MUTED,
                 "star": b"\\Flagged", "unstar": b"\\Flagged"}
        if not isinstance(action, str) or action not in flags:
            raise MailError("Ukendt handling.")
        set_flags_checked(client, uid, [flags[action]], action in {"read", "task", "mute", "star"})
    return {"ok": True}


def read_part(client, uid, part, max_bytes, *, complete=False):
    section = part["id"]
    rows = client.fetch([uid], [f"BODY.PEEK[{section}]<0.{max_bytes}>"])
    data = next((v for k, v in rows.get(uid, {}).items() if isinstance(k, bytes) and k.startswith(f"BODY[{section}]".encode())), None)
    if data is None:
        raise MailError("Meddelelsesdelen blev ikke fundet.", 404)
    if complete and (not isinstance(data, bytes) or not 0 < len(data) == part["size"] <= max_bytes):
        raise MailError("Meddelelsesdelen kunne ikke læses fuldstændigt.", 422)
    if part["encoding"] == "base64":
        data = re.sub(rb"\s+", b"", data)
        try:
            data = base64.b64decode(data, validate=True) if complete else base64.b64decode(data[:len(data) - len(data) % 4])
        except binascii.Error:
            raise MailError("Meddelelsesdelen kunne ikke læses.", 422) from None
    elif part["encoding"] == "quoted-printable":
        data = quopri.decodestring(data)
    return data


def read_text_part(client, uid, part):
    if part is None:
        return "", False
    try:
        data = read_part(client, uid, part, message_view.BODY_LIMIT)
    except MailError as exc:
        # A malformed or missing MIME alternative must not hide the other body.
        if exc.status not in (404, 422):
            raise
        return "", True
    try:
        text = data.decode(part["charset"], "replace")
    except LookupError:
        text = data.decode("utf-8", "replace")
    return text, part["size"] > message_view.BODY_LIMIT


def related_images(parts, body):
    """Index CID references visible to this MIME alternative; ambiguous names have no target."""
    if not body:
        return {}
    scopes = body.get("related", ())
    branches = body.get("alternatives", ())
    matches = {}
    for part in parts:
        cid = part.get("cid")
        scope = part.get("related", ())
        if not cid or part.get("enclosed") or (bool(scope) != bool(scopes)) or scopes[:len(scope)] != scope:
            continue
        if any(branch not in branches for branch in part.get("alternatives", ())):
            continue
        if cid in matches or part.get("explicit_attachment") or part["mime"] not in INLINE_FORMATS:
            matches[cid] = None
        elif 0 < part["size"] <= INLINE_WIRE_SIZE:
            matches[cid] = part["id"]
        else:
            matches[cid] = None
    return {cid: section for cid, section in matches.items() if section}


@dataclass
class PixelBudget:
    remaining: int

    def reserve(self, width, height):
        pixels = width * height
        if not 0 < width <= 4096 or not 0 < height <= 4096 or pixels > self.remaining:
            return False
        self.remaining -= pixels
        return True


def raster_pixels(data, mime, budget):
    """Verify the claimed raster format and decode within a per-message pixel and frame budget."""
    before = budget.remaining
    try:
        expected = (INLINE_FORMATS[mime],)
        with Image.open(io.BytesIO(data), formats=expected) as image:
            if not budget.reserve(*image.size):
                return 0
            image.verify()
        # verify() checks container integrity for formats that support it. load() also validates pixel data.
        with Image.open(io.BytesIO(data), formats=expected) as image:
            for frame in range(129):
                try:
                    image.seek(frame)
                except EOFError:
                    return before - budget.remaining if frame else 0
                if frame == 128 or (frame and not budget.reserve(*image.size)):
                    return 0
                image.load()
            return 0
    except (Image.DecompressionBombError, OSError, SyntaxError, ValueError, EOFError):
        return 0


def inline_content(client, uid, parts, allowed, requested):
    if not IMAGE_DECODERS.acquire(blocking=False):
        return {}, []
    try:
        return read_inline_images(client, uid, parts, allowed, requested)
    finally:
        IMAGE_DECODERS.release()


def read_inline_images(client, uid, parts, allowed, requested):
    sources, metadata = {}, []
    indexed = {p["id"]: p for p in parts if p["id"] in allowed}
    wire_left, bytes_left = INLINE_WIRE_TOTAL, INLINE_TOTAL
    pixel_budget = PixelBudget(INLINE_PIXELS)
    for section in requested[:INLINE_COUNT]:
        if not bytes_left or not pixel_budget.remaining:
            break
        part = indexed.get(section)
        if not part or part["size"] > wire_left:
            continue
        wire_left -= part["size"]
        try:
            data = read_part(client, uid, part, part["size"], complete=True)
        except MailError as exc:
            if exc.status not in (404, 422):
                raise
            continue
        if not 0 < len(data) <= min(bytes_left, INLINE_SIZE):
            continue
        if not raster_pixels(data, part["mime"], pixel_budget):
            continue
        sources[section] = "data:" + part["mime"] + ";base64," + base64.b64encode(data).decode("ascii")
        metadata.append(dict(id=section, mime=part["mime"], size=len(data)))
        bytes_left -= len(data)
    return sources, metadata


def read_message(client, folder, identifier, *, mark_seen=True, address="", inspect_content=False, in_junk=False):
    validity, uid, row = lookup(client, folder, identifier, readonly=not mark_seen)
    walk = MimeWalk()
    parts = section_tree(row[b"BODYSTRUCTURE"], walk=walk, resolve=lambda paths: read_container_ids(client, uid, paths))
    bodies = sorted((p for p in parts if p.get("is_body", not p["attachment"])), key=lambda p: p.get("order", ()))
    plain = next((p for p in bodies if p["mime"] == "text/plain"), None)
    rich = next((p for p in bodies if p["mime"] == "text/html"), None)
    text, plain_incomplete = read_text_part(client, uid, plain)
    html, html_text, mismatch = None, "", False
    rich_incomplete = False
    cid_parts = related_images(parts, rich) if inspect_content and not walk.incomplete else {}
    if rich and (inspect_content or not text):
        raw_html, rich_incomplete = read_text_part(client, uid, rich)
        html, html_text, mismatch = message_view.html_view(raw_html, cid_parts=cid_parts)
    incomplete = plain_incomplete if text else rich_incomplete
    text = text or html_text
    if walk.incomplete or incomplete or (not text and (plain_incomplete or rich_incomplete)):
        text += "\n\n[Mailens tekst kunne ikke vises fuldstændigt.]"
    result = message_summary(row, validity, address, parts=parts, inbox=folder.upper() == "INBOX",
                             company=not isinstance(client, PublicIMAPClient))
    if inspect_content:
        verdict = message_view.assess(client, uid, row.get(b"RFC822.SIZE"), parts, text, html_text,
                                      mismatch, plain_incomplete or rich_incomplete or walk.incomplete, in_junk)
        inline, has_external = [], False
        if verdict["status"] == "dangerous":
            html = None
        if html:
            requested, has_external = message_view.image_references(html)
            if requested:
                sources, inline = inline_content(client, uid, parts, set(cid_parts.values()), requested)
                html = message_view.hydrate_inline_images(html, sources)
        result.update(security=verdict, html=html, inlineImages=inline, has_external_images=has_external)
    if mark_seen:
        client.add_flags([uid], [b"\\Seen"], silent=True)
        result["unread"] = False
    result.update(text=text, attachments=[dict(id=p["id"], name=p["filename"] or "Vedhæftet fil", size=p["size"]) for p in parts if p["attachment"]])
    return result


def attachment(client, folder, identifier, section):
    _, uid, row = lookup(client, folder, identifier)
    part = next((p for p in section_tree(row[b"BODYSTRUCTURE"], is_body=False) if p["attachment"] and p["id"] == section), None)
    if not part:
        raise MailError("Filen findes ikke.", 404)
    if part["size"] > MAX_ATTACHMENT:
        raise MailError("Filen er for stor til download i webmail.", 413)
    name = Path((part["filename"] or "vedhaeftet-fil").replace("\\", "/")).name
    name = re.sub(r"[\x00-\x1f\x7f]", "_", name)[:160] or "vedhaeftet-fil"
    return read_part(client, uid, part, MAX_ATTACHMENT), name


def smtp_login(smtp, email_address, password):
    if password.isascii():
        return smtp.login(email_address, password)
    # smtplib.auth accepts only ASCII responses. Use the RFC 4616 UTF-8
    # response on this already certificate-verified implicit TLS connection.
    smtp.ehlo_or_helo_if_needed()
    if "PLAIN" not in smtp.esmtp_features.get("auth", "").upper().split():
        raise smtplib.SMTPNotSupportedError("Mailserveren understøtter ikke AUTH PLAIN.")
    code, reply = smtp.docmd("AUTH", "PLAIN")
    if code != 334:
        raise smtplib.SMTPAuthenticationError(code, reply)
    credentials = b"\0" + email_address.encode("utf-8") + b"\0" + password.encode("utf-8")
    code, reply = smtp.docmd(base64.b64encode(credentials).decode("ascii"))
    if code != 235:
        raise smtplib.SMTPAuthenticationError(code, reply)
    return code, reply


def attachment_name(value, fallback):
    name = Path(str(value or fallback).replace("\\", "/")).name
    return re.sub(r"[\x00-\x1f\x7f]", "_", name)[:150] or fallback


def forwarded_parts(client, msg, data, remaining):
    original = data.get("forwardAttachment")
    files = data.get("forwardFiles")
    if original is None and files is None:
        return
    source = original if original is not None else files
    if not isinstance(source, dict) or (original is not None and files is not None):
        raise MailError("Vælg én mail at videresende.")
    _, uid, row = lookup(client, folder_name(source.get("folder")), source.get("id"))
    if original is not None:
        size = client.fetch([uid], ["RFC822.SIZE"]).get(uid, {}).get(b"RFC822.SIZE")
        if not isinstance(size, int) or size <= 0:
            raise MailError("Originalmailen kunne ikke hentes.", 404)
        if size > remaining:
            raise MailError("Vedhæftninger og videresendte filer må samlet fylde højst 16 MB.", 413)
        rows = client.fetch([uid], [f"BODY.PEEK[]<0.{size}>"])
        raw = rows.get(uid, {}).get(b"BODY[]<0>")
        if not isinstance(raw, bytes) or len(raw) != size:
            raise MailError("Originalmailen kunne ikke hentes fuldstændigt.", 409)
        # A binary .eml attachment preserves every original octet, including
        # signatures and attachments; parsing and serializing it can alter both.
        name = attachment_name(headers(row).get("Subject"), "Originalmail") + ".eml"
        msg.add_attachment(raw, maintype="application", subtype="octet-stream", filename=name)
        return
    walk = MimeWalk()
    parts = [p for p in section_tree(row[b"BODYSTRUCTURE"], is_body=False, walk=walk) if p["attachment"]]
    if walk.incomplete:
        raise MailError("Mailen har for mange MIME-dele til at videresende filerne samlet.", 413)
    if sum(p["size"] for p in parts) > MAX_FORWARD:
        raise MailError("De vedhæftede filer er for store til videresendelse (maks. 16 MB).", 413)
    for part in parts:
        name = attachment_name(part["filename"], "vedhaeftet-fil")
        raw = read_part(client, uid, part, max(1, part["size"]))
        remaining -= len(raw)
        if remaining < 0:
            raise MailError("Vedhæftninger og videresendte filer må samlet fylde højst 16 MB.", 413)
        mime = part["mime"] if re.fullmatch(r"[a-z0-9!#$&^_.+\-]+/[a-z0-9!#$&^_.+\-]+", part["mime"]) else "application/octet-stream"
        if mime == "message/rfc822":
            msg.add_attachment(BytesParser(policy=email.policy.SMTP).parsebytes(raw), filename=name)
        else:
            maintype, subtype = mime.split("/")
            msg.add_attachment(raw, maintype=maintype, subtype=subtype, filename=name)


def attach_uploads(msg, files):
    if not isinstance(files, list):
        raise MailError("Vedhæftninger skal være en liste.")
    if len(files) > MAX_UPLOAD_FILES:
        raise MailError("Du kan højst vedhæfte 30 filer.", 413)
    remaining = MAX_FORWARD
    for item in files:
        if not isinstance(item, dict) or set(item) != {"filename", "content"}:
            raise MailError("Ugyldig vedhæftning.")
        name, encoded = item["filename"], item["content"]
        if (not isinstance(name, str) or not name.strip() or len(name) > 255 or name in {".", ".."}
                or "/" in name or "\\" in name or any(unicodedata.category(c) in {"Cc", "Cs"} for c in name)):
            raise MailError("Vedhæftningen har et ugyldigt filnavn.")
        if not isinstance(encoded, str) or not encoded.isascii():
            raise MailError("Vedhæftningen indeholder ugyldige fildata.")
        if len(encoded) > ((remaining + 2) // 3) * 4:
            raise MailError("Vedhæftninger må samlet fylde højst 16 MB.", 413)
        try:
            raw = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error):
            raise MailError("Vedhæftningen indeholder ugyldige fildata.") from None
        # validate=True accepts nonzero padding bits and can accept excess padding.
        # Check just the final quartet to avoid duplicating a multi-megabyte string.
        if len(encoded) != ((len(raw) + 2) // 3) * 4 or (
                raw and base64.b64encode(raw[-(len(raw) % 3 or 3):]).decode("ascii") != encoded[-4:]):
            raise MailError("Vedhæftningen indeholder ugyldige fildata.")
        remaining -= len(raw)
        if remaining < 0:
            raise MailError("Vedhæftninger må samlet fylde højst 16 MB.", 413)
        mime, encoding = mimetypes.guess_type(name)
        if not mime or encoding or mime.startswith(("message/", "multipart/")):
            mime = "application/octet-stream"
        main, sub = mime.split("/", 1)
        msg.add_attachment(raw, maintype=main, subtype=sub, filename=name)
    return remaining


def prepare_message(client, email_address, data):
    to, cc, subject, text = (data.get(k, "") for k in ("to", "cc", "subject", "text"))
    if not all(isinstance(v, str) for v in (to, cc, subject, text)) or any(c in to+cc+subject for c in "\r\n\0"):
        raise MailError("Ugyldig modtager eller emne.")
    files = data.get("attachments", [])
    if (not text.strip() and not files and not data.get("forwardAttachment")) or len(subject)>500 or len(to+cc)>4000 or len(text)>500_000:
        raise MailError("Kontrollér modtager, besked og længde.")
    recipients = [a for _, a in getaddresses([to] + ([cc] if cc else []))]
    if not (1 <= len(recipients) <= 20) or any(not re.fullmatch(r'[^\s,;<>@]+@[^\s,;<>@]+', a) or not a.isascii() for a in recipients):
        raise MailError("Skriv gyldige mailadresser adskilt med komma.")
    msg = EmailMessage(policy=email.policy.SMTP)
    msg["From"], msg["To"], msg["Subject"] = email_address, to, subject
    if cc:
        msg["Cc"] = cc
    msg["Date"], msg["Message-ID"] = formatdate(localtime=False, usegmt=True), make_msgid(domain="veyro.dk")
    if data.get("replyToId"):
        _, _, row = lookup(client, folder_name(data.get("replyToFolder")), data["replyToId"])
        h = headers(row)
        ids = re.findall(r"<[^\s<>]+>", str(h.get("Message-ID") or ""))
        if ids:
            msg["In-Reply-To"] = ids[-1]
            msg["References"] = " ".join((re.findall(r"<[^\s<>]+>", str(h.get("References") or "")) + [ids[-1]])[-15:])
    msg.set_content(text)
    remaining = attach_uploads(msg, files)
    forwarded_parts(client, msg, data, remaining)
    return msg, list(dict.fromkeys(recipients))


def scan_outgoing(raw):
    if len(raw) > MAX_OUTGOING_BYTES:
        raise MailError("Mailen med vedhæftninger er for stor.", 413)
    status, reason = message_view.scan_content(lambda: raw, len(raw))
    if status != "clean":
        if reason == message_view.SCANNER_UNAVAILABLE:
            raise MailError("Filerne kunne ikke virusscannes. Prøv igen om lidt.", 503)
        raise MailError("Filerne kunne ikke godkendes ved virusscanningen.", 422)


def send_message(client, email_address, password, data, folders):
    msg, recipients = prepare_message(client, email_address, data)
    if data.get("attachments"):
        raw = msg.as_bytes()
        del msg
        scan_outgoing(raw)
        return submit_message(client, email_address, password, raw, recipients, folders)
    return submit_message(client, email_address, password, msg, recipients, folders)


def submit_message(client, email_address, password, msg, recipients, folders):
    sent = next((folder_name(f["id"]) for f in folders if f["role"] == "sent"), None)
    smtp = smtplib.SMTP_SSL(HOST, port=465, context=verified_tls(), timeout=18)
    try:
        smtp_login(smtp, email_address, password)
        refused = smtp_submit(smtp, email_address, msg, recipients)
    finally:
        smtp.close()
    return sent_result(client, sent, msg, refused)


def smtp_submit(smtp, address, msg, recipients):
    try:
        if isinstance(msg, bytes):
            return smtp.sendmail(address, recipients, msg)
        return smtp.send_message(msg, from_addr=address, to_addrs=list(dict.fromkeys(recipients)))
    except (smtplib.SMTPServerDisconnected, TimeoutError, ConnectionError) as exc:
        raise DeliveryUncertain() from exc


def sent_result(client, sent, msg, refused, *, provider_archived=False, check_message_id=None):
    result = {"sent": True, "savedCopy": provider_archived}
    if refused:
        result["refused"] = list(refused)
    if sent and not provider_archived:
        try:
            already_saved = False
            if check_message_id:
                # Some providers let each account control SMTP archiving. Check
                # recent Sent UIDs for our unique ID before adding a client copy.
                status = client.select_folder(sent, readonly=True)
                uid_next = status.get(b"UIDNEXT")
                if uid_next:
                    recent = f"{max(1, uid_next - 100)}:*"
                    already_saved = bool(client.search(["UID", recent, "HEADER", "Message-ID", check_message_id]))
            if not already_saved:
                client.append(sent, msg if isinstance(msg, bytes) else msg.as_bytes(), flags=[b"\\Seen"])
            result["savedCopy"] = True
        except Exception:
            pass  # Submission already succeeded; an automatic resend could duplicate it.
    if not result["savedCopy"]:
        result["warning"] = "Mailen blev afsendt. En kopi kunne ikke gemmes i Sendt."
    return result


def external_send(client, provider, address, credential, data, folders, oauth=False, *, servers=None):
    settings = external_settings(provider, address, credential, oauth, servers)
    msg, recipients = prepare_message(client, address, data)
    message_id = str(msg["Message-ID"])
    raw = msg.as_bytes()
    del msg
    if data.get("attachments") or data.get("forwardFiles") or data.get("forwardAttachment"):
        scan_outgoing(raw)
    elif len(raw) > MAX_OUTGOING_BYTES:
        raise MailError("Mailen er for stor.", 413)

    sent = next((folder_name(f["id"]) for f in folders if f["role"] == "sent"), None)
    host = settings.smtp_host
    if provider == "microsoft" and re.fullmatch(r"(?:outlook|hotmail|live|msn)\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})", address.rsplit("@", 1)[1].lower()):
        host = "smtp-mail.outlook.com"
    context = ssl.create_default_context()
    smtp = PublicSMTP(host, port=settings.smtp_port, timeout=18, context=context if settings.smtp_port == 465 else None)
    try:
        if settings.smtp_port == 587:
            smtp.starttls(context=context)
        if oauth:
            smtp.ehlo_or_helo_if_needed()
            if "XOAUTH2" not in smtp.esmtp_features.get("auth", "").upper().split():
                raise MailError("Mailudbyderen tillader ikke SMTP med dette login.", 403)
            response = f"user={address}\x01auth=Bearer {credential}\x01\x01"
            smtp.auth("XOAUTH2", lambda challenge=None: response if challenge is None else "")
        else:
            smtp_login(smtp, address, credential)
        refused = smtp_submit(smtp, address, raw, recipients)
    finally:
        smtp.close()
    return sent_result(client, sent, raw, refused, provider_archived=settings.archives_submission, check_message_id=message_id)


class DeliveryUncertain(MailError):
    def __init__(self):
        super().__init__("Mailserveren bekræftede ikke afsendelsen. Kontrollér Sendt, før du prøver igen.", 502)
