"""Publish webmail registrations in CI, or seal a Google web export locally."""
import argparse
import base64
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import re
import sys

from nacl.exceptions import CryptoError
from nacl.public import PrivateKey, PublicKey, SealedBox


HOST = "mail.veyro.dk"
WORKER = "veyro-webmail"
GOOGLE = "VEYRO_GOOGLE_WEB_OAUTH"
MICROSOFT = "VEYRO_MICROSOFT_WEB_OAUTH"
PROJECT = "carbon-mediator-516101-q2"
PURPOSE = f"veyro/production/{HOST}/{WORKER}/{GOOGLE}/sealed-box/v1"
ENVELOPE = Path(__file__).resolve().parents[1] / "ops" / "webmail-google-oauth.sealed.json"


class ConfigurationError(Exception):
    pass


def registration(name, raw):
    try:
        config = json.loads(raw)
        if name == GOOGLE:
            web = config["web"]
            client_id, secret = web["client_id"], web["client_secret"]
            callback = f"https://{HOST}/external/callback/google"
            redirects = web["redirect_uris"]
            if (not isinstance(redirects, list) or callback not in redirects
                    or not re.fullmatch(r"[0-9]+(?:-[a-zA-Z0-9-]+)?\.apps\.googleusercontent\.com", client_id)
                    or web.get("auth_uri", "https://accounts.google.com/o/oauth2/auth") not in
                    ("https://accounts.google.com/o/oauth2/auth", "https://accounts.google.com/o/oauth2/v2/auth")
                    or web.get("token_uri", "https://oauth2.googleapis.com/token") != "https://oauth2.googleapis.com/token"):
                raise ValueError
        else:
            if set(config) != {"clientId", "clientSecret"}:
                raise ValueError
            client_id, secret = config["clientId"], config["clientSecret"]
            if not re.fullmatch(r"[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}", client_id):
                raise ValueError
        if len(client_id) > 2048 or not re.fullmatch(r"[!-~]{1,2048}", secret):
            raise ValueError
    except (KeyError, TypeError, ValueError, RecursionError):
        raise ConfigurationError(f"Ugyldig OAuth-registrering i {name}.") from None
    return json.dumps({"clientId": client_id, "clientSecret": secret}, separators=(",", ":"))


def bootstrap_key(token, account):
    # RFC 5869, SHA-256, one output block for a 32-byte X25519 private key.
    prk = hmac.digest(PURPOSE.encode("ascii"), token.encode("ascii"), "sha256")
    return PrivateKey(hmac.digest(prk, b"recipient/" + account.encode("ascii") + b"\x01", "sha256"))


def small_file(path):
    with path.open("rb") as stream:
        contents = stream.read(48 * 1024 + 1)
    if len(contents) > 48 * 1024:
        raise ConfigurationError("OAuth-filen er for stor.")
    return contents


def google_bootstrap(raw):
    value = json.loads(registration(GOOGLE, raw))
    if json.loads(raw)["web"].get("project_id") != PROJECT:
        raise ConfigurationError("Google-registreringen tilhører et andet projekt.")
    return {"project_id": PROJECT, "client_id": value["clientId"], "client_secret": value["clientSecret"],
            "redirect_uris": [f"https://{HOST}/external/callback/google"]}


def seal_google(source, recipient, path):
    if not re.fullmatch(r"[a-f0-9]{64}", recipient):
        raise ConfigurationError("Angiv den offentlige modtagernøgle fra produktionskørslen.")
    if source.resolve() == path.resolve():
        raise ConfigurationError("Den forseglede fil skal have sit eget filnavn.")
    web = google_bootstrap(small_file(source))
    plain = json.dumps({"purpose": PURPOSE, "web": web}).encode()
    try:
        encrypted = SealedBox(PublicKey(bytes.fromhex(recipient))).encrypt(plain)
    except (ValueError, CryptoError):
        raise ConfigurationError("Ugyldig offentlig modtagernøgle.") from None
    envelope = {"version": 1, "recipient": recipient, "ciphertext": base64.b64encode(encrypted).decode("ascii")}
    # Never overwrite an existing reviewed envelope from a previous deployment.
    with path.open("x", encoding="ascii") as output:
        output.write(json.dumps(envelope, indent=2) + "\n")


def open_google(raw, key):
    try:
        envelope = json.loads(raw)
        if (set(envelope) != {"version", "recipient", "ciphertext"} or type(envelope["version"]) is not int
                or envelope["version"] != 1 or envelope["recipient"] != bytes(key.public_key).hex()):
            raise ValueError
        cipher = base64.b64decode(envelope["ciphertext"], validate=True)
        plain = SealedBox(key).decrypt(cipher)
        if json.loads(plain)["purpose"] != PURPOSE:
            raise ValueError
        value = registration(GOOGLE, json.dumps({"web": google_bootstrap(plain)}))
        return value, "VEYRO_GOOGLE_OAUTH_USED_" + hashlib.sha256(cipher).hexdigest()
    except (ValueError, TypeError, KeyError, RecursionError, CryptoError):
        raise ConfigurationError("Googles forseglede registrering passer ikke til denne produktion. Forsegl den igen med den aktuelle offentlige nøgle.") from None


def cloudflare(method, path, token, body=None):
    # This connection never follows redirects and doesn't read proxy URLs from the environment.
    conn = http.client.HTTPSConnection("api.cloudflare.com", timeout=20)
    try:
        content_type = "application/merge-patch+json" if method == "PATCH" else "application/json"
        conn.request(method, path, body=json.dumps(body).encode() if body is not None else None,
                     headers={"Authorization": "Bearer " + token, "Content-Type": content_type})
        response = conn.getresponse()
        if response.status != 200:
            raise ConfigurationError(f"Cloudflare afviste anmodningen (HTTP {response.status}).")
        data = json.loads(response.read(256 * 1024))
        if data.get("success") is not True:
            raise ConfigurationError("Cloudflare kunne ikke gennemføre anmodningen.")
        return data["result"]
    except (OSError, http.client.HTTPException, ValueError, TypeError, AttributeError, KeyError, RecursionError):
        raise ConfigurationError("Cloudflares API kunne ikke bekræfte anmodningen.") from None
    finally:
        conn.close()


def sync(env, path=ENVELOPE):
    secrets = {}
    for name in (GOOGLE, MICROSOFT):
        if raw := env.get(name):
            secrets[name] = {"name": name, "type": "secret_text", "text": registration(name, raw)}
    account, token = env.get("CLOUDFLARE_ACCOUNT_ID", ""), env.get("CLOUDFLARE_API_TOKEN", "")
    if not re.fullmatch(r"[a-f0-9]{32}", account) or not re.fullmatch(r"[!-~]{20,}", token):
        raise ConfigurationError("Cloudflare-kontoen eller API-tokenet mangler eller er ugyldigt.")
    base = f"/client/v4/accounts/{account}/workers"
    domains = cloudflare("GET", f"{base}/domains?hostname={HOST}&service={WORKER}", token)
    if (not isinstance(domains, list) or len(domains) != 1 or not isinstance(domains[0], dict)
            or domains[0].get("hostname") != HOST or domains[0].get("service") != WORKER
            or domains[0].get("environment") != "production" or domains[0].get("enabled") is False):
        raise ConfigurationError("Cloudflare-kontoen betjener ikke mail.veyro.dk med produktionsworkeren veyro-webmail.")
    key = bootstrap_key(token, account)
    print("VEYRO_GOOGLE_OAUTH_BOOTSTRAP_PUBLIC=" + bytes(key.public_key).hex(), flush=True)
    api = f"{base}/scripts/{WORKER}/secrets"
    if GOOGLE not in secrets and path.exists():
        bindings = cloudflare("GET", api, token)
        if not isinstance(bindings, list) or not all(isinstance(item, dict) and isinstance(item.get("name"), str) for item in bindings):
            raise ConfigurationError("Cloudflare kunne ikke bekræfte de eksisterende bindinger.")
        names = {item["name"] for item in bindings}
        if GOOGLE not in names:
            value, marker = open_google(small_file(path), key)
            if marker in names:
                raise ConfigurationError("Google-registreringen er fjernet efter første brug. Opret en ny forseglet registrering.")
            secrets[GOOGLE] = {"name": GOOGLE, "type": "secret_text", "text": value}
            secrets[marker] = {"name": marker, "type": "secret_text", "text": "used"}
    if not secrets:
        return 0
    # Merge Patch changes only supplied keys. A missing registration never becomes a null/delete.
    cloudflare("PATCH", api + "-bulk", token, {"secrets": secrets})
    bindings = cloudflare("GET", api, token)
    if not isinstance(bindings, list):
        raise ConfigurationError("Cloudflare returnerede en ugyldig liste over OAuth-bindinger.")
    present = {item.get("name") for item in bindings if isinstance(item, dict) and item.get("type") == "secret_text"}
    if not secrets.keys() <= present:
        raise ConfigurationError("Cloudflare bekræftede ikke de forventede OAuth-bindinger.")
    return sum(name in secrets for name in (GOOGLE, MICROSOFT))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    seal = parser.add_subparsers(dest="command").add_parser("seal-google", help="Forsegl Googles webregistrering lokalt.")
    seal.add_argument("--file", type=Path, required=True, help="Sti til Googles downloadede webregistrering.")
    seal.add_argument("--recipient", required=True, help="Offentlig nøgle fra produktionskørslens VEYRO_GOOGLE_OAUTH_BOOTSTRAP_PUBLIC.")
    args = parser.parse_args()
    try:
        if args.command == "seal-google":
            seal_google(args.file, args.recipient, ENVELOPE)
            print("Den forseglede Google-registrering er klar i ops/webmail-google-oauth.sealed.json.")
        else:
            if os.environ.get("GITHUB_REF") != "refs/heads/main" or os.environ.get("GITHUB_EVENT_NAME") not in {"push", "workflow_dispatch"}:
                raise ConfigurationError("Publicering kræver et produktionsdeploy fra main.")
            print(f"Opdaterede {sync(os.environ)} OAuth-registreringer for Veyro Mail.")
    except ConfigurationError as exc:
        sys.exit(str(exc))
    except FileExistsError:
        sys.exit("Der findes allerede en forseglet fil. Gennemgå den før udskiftning.")
    except OSError:
        sys.exit("OAuth-filen kunne ikke læses eller skrives.")
