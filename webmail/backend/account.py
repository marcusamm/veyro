"""Mailcow self-service and provider authorization for external mailboxes."""

import base64
import html
import http.client
from http.cookies import SimpleCookie
from pathlib import Path
import time
import json
import re
import smtplib
from email.message import EmailMessage
from urllib.parse import urlencode

from flask import has_request_context, request
from imapclient.exceptions import IMAPClientError

from mailstore import HOST, MailError, connect, smtp_login, verified_tls


class ChangeUnconfirmed(MailError):
    """The mutation left the process, but its final result could not be verified."""

    def __init__(self):
        super().__init__("Forbindelsen blev afbrudt under skiftet. Prøv at logge ind med den nye adgangskode.", 503)


class Portal:
    def __init__(self):
        self.sid = ""
        self.csrf = ""

    def __enter__(self):
        return self

    def __exit__(self, *_):
        if self.sid:
            try:
                self.request("/", {"logout": "1"})
            except (OSError, http.client.HTTPException, ValueError):
                pass

    def request(self, path, form=None):
        # Mailcow binds its PHP session to the user agent captured at login.
        headers = {"Host": HOST, "User-Agent": "Veyro-Webmail/1"}
        if self.sid:
            headers["Cookie"] = "MCSESSID=" + self.sid
        body = None
        if form is not None:
            headers.update({"Content-Type": "application/x-www-form-urlencoded", "Origin": "https://" + HOST})
            body = urlencode({**form, "csrf_token": self.csrf})
        conn = http.client.HTTPSConnection(HOST, timeout=8, context=verified_tls())
        try:
            conn.request("GET" if form is None else "POST", path, body=body, headers=headers)
            response = conn.getresponse()
            for key, value in response.getheaders():
                if key.lower() == "set-cookie":
                    cookies = SimpleCookie(value)
                    if "MCSESSID" in cookies:
                        self.sid = cookies["MCSESSID"].value
            # Use only fixed local paths. Never replay a form at a redirect destination.
            location = response.getheader("Location", "")
            raw = response.read(1024 * 1024 + 1)
            if len(raw) > 1024 * 1024:
                raise ValueError("Oversized mailcow response")
            return response.status, location, raw.decode("utf-8")
        finally:
            conn.close()

    def identify(self, address, current, *, allow_password_change=True):
        status, _, page = self.request("/")
        if status != 200 or not self.sid:
            raise ValueError("Mailcow login unavailable")
        self.csrf = csrf_token(page)
        status, location, page = self.request("/", {"login_user": address, "pass_user": current})
        if status == 200 and 'document.getElementById("ConfirmTFAModal")' in page:
            raise MailError("Mailkontoen kræver totrinsbekræftelse. Kontakt mailadministratoren for hjælp til adgangskodeskift.", 403)
        if status == 200:
            raise MailError("Den nuværende adgangskode blev ikke godkendt. Brug mailkontoens egen adgangskode.", 403)
        if location.startswith("https://" + HOST + "/"):
            location = location.removeprefix("https://" + HOST)
        if status not in (302, 303) or location not in ("/user", "/SOGo/so/", "/"):
            raise ValueError("Unexpected mailcow login result")
        pending = location == "/"
        if pending and not allow_password_change:
            raise MailError("Færdiggør mailkontoens sikkerhedskontrol i Mailcow.", 403)
        status, _, page = self.request("/" if pending else "/user")
        if pending and 'changePWModal.show();' not in page:
            raise MailError("Færdiggør mailkontoens totrinsbekræftelse med mailadministratoren før adgangskodeskift.", 403)
        if pending:
            name = re.search(r"var username = '([^']+)';", page)
        else:
            name = re.search(r'<b class="username-lia">([^<]+)</b>', page)
        if status != 200 or not name or html.unescape(name[1]) != address or "var mailcow_cc_role = 'user';" not in page:
            raise ValueError("Mailbox identity was not confirmed")
        self.csrf = csrf_token(page)
        return page

    def set_recovery_address(self, address, current, recovery_address):
        fields = {"user_old_pass": current, "pw_recovery_email": recovery_address}
        status, _, body = self.request("/api/v1/edit/self", {"attr": json.dumps(fields)})
        entries = json.loads(body)
        if not isinstance(entries, list):
            raise ValueError("Unexpected mailcow response")
        if any(isinstance(item, dict) and item.get("type") == "danger" for item in entries):
            raise MailError("Mailserveren afviste ændringen. Kontrollér din adgangskode, eller kontakt administratoren.", 403)
        if status != 200 or not any(isinstance(item, dict) and item.get("type") == "success" and
                                    item.get("msg") == ["mailbox_modified", html.escape(address)] for item in entries):
            raise ValueError("Recovery address update was not confirmed")
        status, _, page = self.request("/user")
        saved = re.search(r'<input\b[^>]*\bname="pw_recovery_email"[^>]*\bvalue="([^"]*)"', page)
        if status != 200 or not saved or html.unescape(saved[1]) != recovery_address:
            raise ValueError("Recovery address readback failed")

    def policy_message(self):
        generic = "Den nye adgangskode opfylder ikke mailserverens krav."
        try:
            status, _, body = self.request("/api/v1/get/passwordpolicy")
            policy = json.loads(body)
            if status != 200 or not isinstance(policy, dict):
                return generic
            rules = []
            length = int(policy.get("length") or 0)
            if length:
                rules.append(f"mindst {length} tegn")
            for key, rule in (("chars", "et bogstav"), ("numbers", "et tal"), ("special_chars", "et specialtegn"), ("lowerupper", "både små og store bogstaver")):
                if str(policy.get(key)) == "1":
                    rules.append(rule)
            return "Adgangskoden skal indeholde " + ", ".join(rules) + "." if rules else generic
        except (OSError, http.client.HTTPException, TypeError, ValueError):
            return generic

    def change(self, address, current, new):
        self.identify(address, current)
        fields = {"user_old_pass": current, "user_new_pass": new, "user_new_pass2": new}
        try:
            status, _, body = self.request("/api/v1/edit/self", {"attr": json.dumps(fields)})
            entries = json.loads(body)
            if not isinstance(entries, list):
                raise ChangeUnconfirmed()
            for item in entries:
                if not isinstance(item, dict):
                    continue
                msg = item.get("msg")
                if item.get("type") == "danger" and msg == "password_complexity":
                    raise MailError(self.policy_message(), 422)
                if item.get("type") == "danger" and msg == "access_denied":
                    raise MailError("Mailkontoen godkendte ikke adgangskodeskiftet.", 403)
                if status == 200 and item.get("type") == "success" and msg == ["mailbox_modified", html.escape(address)]:
                    # Mailcow reports success even if its UPDATE matched no local mailbox.
                    # Confirm that the same mailbox now accepts the replacement secret.
                    confirmed = connect(address, new)
                    try:
                        confirmed.shutdown()
                    except OSError:
                        pass
                    return
            raise ChangeUnconfirmed()
        except (OSError, http.client.HTTPException, IMAPClientError, ValueError):
            raise ChangeUnconfirmed() from None


def csrf_token(page):
    match = re.search(r'''<input type="hidden" value="([A-Za-z0-9_-]{16,128})">.*?\.attr\('name', 'csrf_token'\)''', page)
    if not match:
        raise ValueError("Mailcow CSRF token unavailable")
    return match[1]


def change_password(address, current, new):
    with Portal() as portal:
        portal.change(address, current, new)


def request_reset(address):
    with Portal() as portal:
        status, _, page = portal.request("/reset-password")
        if status != 200 or not portal.sid:
            raise ValueError("Mailcow recovery form is unavailable")
        portal.csrf = csrf_token(page)
        status, location, _ = portal.request("/reset-password", {"username": address, "pw_reset_request": "1"})
        if status not in (302, 303) or location not in ("/", "https://" + HOST + "/"):
            raise ValueError("Mailcow did not acknowledge the request")


def send_recovery_code(address, password, destination, code):
    message = EmailMessage()
    message["From"] = address
    message["To"] = destination
    message["Subject"] = "Bekræft din gendannelsesmail til Veyro Mail"
    message.set_content(f"Din bekræftelseskode er {code}.\n\nIndtast koden i Veyro Mail for at knytte denne "
                        f"adresse til {address}. Koden udløber efter 10 minutter.\n\n"
                        "Hvis du ikke selv har bedt om koden, kan du se bort fra denne mail.")
    with smtplib.SMTP_SSL(HOST, port=465, context=verified_tls(), timeout=15) as smtp:
        smtp_login(smtp, address, password)
        smtp.send_message(message, from_addr=address, to_addrs=[destination])


# These hosts and scopes belong to the providers. Deployment configuration
# supplies only this web application's registration, never a request-selected URL.
WEB_PROVIDERS = {
    "google": ("accounts.google.com", "/o/oauth2/v2/auth", "oauth2.googleapis.com", "/token",
               "openid email https://mail.google.com/"),
    "microsoft": ("login.microsoftonline.com", "/common/oauth2/v2.0/authorize",
                  "login.microsoftonline.com", "/common/oauth2/v2.0/token",
                  "offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send"),
}


def edge_cookie_json(name, limit):
    """Only the authenticated Worker may construct these origin-only cookies."""
    raw = request.cookies.get(name, "") if has_request_context() else ""
    if not raw or len(raw) > limit or not re.fullmatch(r"[a-zA-Z0-9_-]+", raw):
        return {}
    try:
        data = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
        return data if isinstance(data, dict) else {}
    except (ValueError, UnicodeError, RecursionError):
        return {}


def web_registration(provider):
    if provider not in WEB_PROVIDERS:
        raise MailError("Vælg en understøttet mailudbyder.", 422)
    record = edge_cookie_json("veyro_reg_" + provider, 6500)
    try:
        if not record:
            record = json.loads(Path("/run/veyro/external-oauth.json").read_bytes())[provider]
        if all(isinstance(record[k], str) and 1 <= len(record[k]) <= 2048 for k in ("clientId", "clientSecret")):
            return record
    except (OSError, ValueError, TypeError, KeyError):
        pass
    if provider == "google":
        raise MailError("Google-login er endnu ikke aktiveret i webmailen. Du kan forbinde Gmail med en Google-appadgangskode.", 503)
    raise MailError("Outlook-login kræver, at Veyro færdiggør webmailens appregistrering hos Microsoft.", 503)


def authorization_url(provider, origin, state, challenge, address):
    reg = web_registration(provider)
    host, path, _, _, scope = WEB_PROVIDERS[provider]
    params = dict(client_id=reg["clientId"], redirect_uri=origin + "/external/callback/" + provider,
                  response_type="code", scope=scope, state=state, code_challenge_method="S256", code_challenge=challenge)
    if provider == "google":
        params.update(access_type="offline", prompt="select_account consent")
    elif address:
        params["login_hint"] = address
    return "https://" + host + path + "?" + urlencode(params)


class ProviderGrantExpired(MailError):
    """The provider permanently rejected its refresh grant."""


def _provider_json(host, path, *, form=None, authorization=None):
    headers = {"Accept": "application/json"}
    if authorization:
        headers["Authorization"] = "Bearer " + authorization
    if form is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    conn = http.client.HTTPSConnection(host, timeout=12)
    try:
        conn.request("GET" if form is None else "POST", path,
                     body=None if form is None else urlencode(form), headers=headers)
        result = conn.getresponse()
        raw = result.read(131073)
        if result.status == 400 and len(raw) <= 131072 and json.loads(raw).get("error") == "invalid_grant":
            raise ProviderGrantExpired("Udbyderen har afsluttet adgangen. Forbind kontoen igen.", 401)
        if result.status != 200 or len(raw) > 131072:
            raise ValueError()
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError()
        return data
    except (OSError, http.client.HTTPException, ValueError, AttributeError):
        raise MailError("Mailudbyderen kunne ikke fuldføre login. Prøv igen.", 502) from None
    finally:
        conn.close()


def provider_tokens(provider, grant, *, registration=None):
    reg = registration or web_registration(provider)
    _, _, host, path, _ = WEB_PROVIDERS[provider]
    data = _provider_json(host, path, form={**grant, "client_id": reg["clientId"], "client_secret": reg["clientSecret"]})
    access = data.get("access_token")
    refresh = data.get("refresh_token") or grant.get("refresh_token")
    lifetime = data.get("expires_in")
    if (str(data.get("token_type")).lower() != "bearer" or type(lifetime) is not int or lifetime < 1
            or not all(isinstance(t, str) and 1 <= len(t) <= 16384 and t.isascii()
                       and t.isprintable() and " " not in t for t in (access, refresh))):
        raise MailError("Mailudbyderen gav ikke varig adgang. Forbind kontoen igen.", 401)
    return dict(provider=provider, access=access, refresh=refresh, expires=time.time() + min(lifetime, 86400))


def google_address(token):
    profile = _provider_json("openidconnect.googleapis.com", "/v1/userinfo", authorization=token)
    if profile.get("email_verified") is not True:
        raise MailError("Google kunne ikke bekræfte mailadressen.", 403)
    return profile.get("email")
