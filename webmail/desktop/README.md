# Veyro Mail desktop

Veyro Mail `0.1.0-beta.9` is an Electron desktop app for macOS and Windows. It ships its own mailbox, calendar and team interface, a compact account rail, keyboard shortcuts, independent account sessions, native attachment saving and an IMAP/SMTP client for other providers.

## Account support

- **Veyro company accounts** use the packaged interface for mail, calendar, chat and intranet. Sign-in, sending, fetching new mail, downloading attachments, calendar data and team access require the Veyro services. Chat and intranet require company membership. The administration and AI pages remain hosted.
- **Other IMAP/SMTP services:** choose the separate provider setup; iCloud/Yahoo presets keep server details out of the normal form, and custom server settings are available explicitly. Password/app-password support depends on provider policy. TLS certificate verification is mandatory; port 143/587 uses required STARTTLS. The native client supports folders, paginated server search, message reading, compose/reply/forward, attachments, read/star/archive/trash, and encrypted local drafts.
- **Gmail:** choose **Log ind med Google** on the welcome screen or account dialog. There are no email/name/server fields in this flow: verified Google userinfo supplies the local profile, and existing Gmail is connected after IMAP/SMTP verification. Cancellation creates no empty account; an existing Google subject reconnects its account and preserves drafts. Explicitly configured local installers contain Veyro's registered Google Desktop OAuth client, currently in **External / Testing** status. Browser login is beta access for explicitly added Google test users; Google production verification is not complete. Ordinary source/CI builds deliberately contain no Google registration and leave browser login unavailable.
- **Outlook / Microsoft 365:** requires the implemented browser OAuth flow and a registered Microsoft public-client app. The supplied build leaves this connection button disabled. Tenant policy must also permit IMAP and authenticated SMTP. An ordinary password is not presented as a workaround.

This is not a promise that every mail service can connect: providers without supported IMAP/SMTP access, POP-only services, provider-specific bridges and tenant policies may need separate support. No provider credentials or OAuth registrations have been invented. On 2026-11-28, the configured macOS arm64 beta completed real Google consent, verified-profile creation/reuse, Gmail folder loading and the first inbox page. Quitting and reopening restored the saved connection without another Google login. No message body was opened and no mail was sent during this check; next-page navigation, access-token refresh/expiry and delivery were not live-tested.

Native rich mail uses sanitized HTML in an opaque sandboxed frame, preserving supported passive typography, tables and inline raster images. Remote images require an explicit choice for each message. Only the sanitized message's exact HTTPS image URLs are admitted; redirects outside that list remain blocked. A plain-text view is available. Scripts, forms, embeds and external stylesheets/fonts never run. Attachments are saved through a native dialog and never opened automatically.

The native reader prepares the message bodies for the rows visible in the message list. Scrolling updates the selection, including partially visible rows. Prepared bodies are held in bounded, account-scoped memory. A background read leaves the message unread and external images disabled. The current message stays on screen until the next one is ready.

## Sidebar and message labels

For a connected Gmail account, the sidebar opens the provider's folders and categories. Choose **Etiketter** on a message to apply or remove several labels. **Administrer etiketter** in the sidebar supports creating, renaming and deleting custom labels. Removing a label keeps the message and its other labels. **Planlagt** and **Administrer abonnementer** open the selected account in Gmail when those views are available only on the web. The arrow marks a browser link. Hidden Gmail system folders also have browser shortcuts when IMAP cannot supply their contents.

For other IMAP providers, folders that advertise writable custom keywords support applying and removing labels on a message. The folder filter finds matching messages in the selected folder. The native client uses the same keyword encoding as Veyro's company webmail.

## Run and test

Use Node 22 or newer and npm in this directory. Electron `45.5.0` and electron-builder `26.18.0` are pinned; install from the committed lockfile.

```sh
npm ci
npm test
npm run test:smoke
npm start
```

`npm test` covers transport validation, MIME, pagination and UID handling, send outcomes, credential storage, URL policy and OAuth PKCE/callback/refresh rules and verified Google identity matching. `npm run test:smoke` starts real Electron with a synthetic local HTTP mail server and temporary user data, checking renderer sandboxing, account isolation, trusted IPC, link handling, downloads, navigation, offline/retry, encrypted drafts, opaque email frames and account removal. It also covers Google availability, a fresh empty welcome, no-fields setup, double-click prevention, cancellation during provider login/verification/secure writes, duplicate-profile draft preservation, and wrong-account reconnect rejection with a synthetic OAuth/connector dependency available only to the unpackaged harness. It never logs into a real mailbox or sends real mail. The deliberate offline case prints an expected `ERR_EMPTY_RESPONSE` warning.

The test-origin override exists only in an explicitly invoked, unpackaged test harness with `VEYRO_DESKTOP_TEST=1`. The packaged app ignores that setting and cannot accept a development origin through command-line arguments. Test scripts are excluded from installer archives.

## Build installers

On macOS, build one architecture at a time if disk space is limited:

```sh
npx electron-builder --mac dmg --arm64 --publish never
npx electron-builder --mac dmg --x64 --publish never
npm run build:win
npm run checksums
```

The convenience command `npm run build:mac` builds both Mac architectures.

For the approved Google beta installers, use the **explicit configured build** commands instead. They read the ignored local registration and copy it into the packaged app as `resources/oauth-config.runtime.json`, without editing the source template or Git index:

```sh
npm run build:configured -- --mac --arm64
npm run build:configured -- --mac --x64
npm run build:configured -- --win --x64
npm run checksums
```

The default registration path is `oauth-config.local.json` in this directory; `VEYRO_OAUTH_CONFIG_FILE` can explicitly select a different local file. The script refuses a missing/invalid registration and always uses `--publish never`. Ordinary builds do not implicitly discover the local registration. Configured and ordinary builds use the same output filenames, so publish only the intended, verified artifact set and its matching checksums.

| Platform | Installer |
| --- | --- |
| Apple Silicon Mac | `dist/Veyro-Mail-0.1.0-beta.9-mac-arm64.dmg` |
| Intel Mac | `dist/Veyro-Mail-0.1.0-beta.9-mac-x64.dmg` |
| Windows x64 | `dist/Veyro-Mail-0.1.0-beta.9-win-x64.exe` |
| Integrity checks | `dist/SHA256SUMS.txt` |

Mac installers contain a drag-to-Applications app. The Windows installer uses NSIS, offers an installation directory, and installs per user. Uninstallation deliberately retains user data; use **Fjern fra computeren** in the app to remove a saved account and its local data.

`.github/workflows/mail-desktop.yml` tests and builds on native `macos-15` (arm64), `macos-15-intel` (x64), and `windows-2022` (x64) runners. It also installs and launches the Windows artifact in the disposable runner, and verifies each Mac bundle's ad-hoc signature. A pull request touching the desktop directory or a manual workflow dispatch produces downloadable workflow artifacts and SHA256 files. It has read-only repository permissions and **does not publish a release or deploy production**. GitHub runner labels were checked against the [current runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).

Cross-building Windows on a Mac is best effort; native Windows CI remains the authoritative build and installation environment. See [electron-builder's multi-platform guidance](https://www.electron.build/docs/features/multi-platform-build/). Allow several GB of free disk space for Electron caches, staged apps and installers.

## Signing and public distribution

These are beta artifacts. The Mac app has an **ad-hoc signature**, which is not an Apple Developer ID publisher signature, and is **not notarized**. The Windows EXE has **no Authenticode publisher signature**. Gatekeeper or SmartScreen may prevent or warn about installation. No signing identity, certificate, Apple account, private key or timestamp service credentials are included.

Before unrestricted public distribution, obtain the owner's Developer ID Application certificate and Apple notarization credentials, replace `build.mac.identity: "-"` and `notarize: false` with the real signed/notarized configuration, and configure Windows signing with the owner's certificate or trusted signing service. Keep signing secrets in a protected CI environment, never in this repository. Validate the signed app/installer and notarization ticket on clean target machines before publishing. See [macOS build options](https://www.electron.build/docs/mac/) and [code signing](https://www.electronjs.org/docs/latest/tutorial/code-signing).

The installed app checks Veyro’s HTTPS update feed. Under **Indstillinger → Appopdateringer**, users can check for a newer version and choose **Opdater**. The app verifies the Ed25519 signature on the manifest and the size and SHA-256 digest of its own platform installer. macOS and Windows keep their normal permissions and publisher checks. Versions before beta.6 need one installation of the updater-enabled build.

### Publish an update

From the release Mac, bump the version in this directory (including `package-lock.json`), review the diff and run the release command. For example, the version following beta.9 is:

```sh
npm version 0.1.0-beta.10 --no-git-tag-version --ignore-scripts
npm run release:desktop
```

The command tests the app, builds all three configured installers, checks both Mac bundles, signs the release manifest, and publishes the complete set to `post.veyro.dk`. The origin keeps the old feed live until it has verified every file. The desktop app discovers the update on its next check. CI tests this protocol with disposable signing keys and synthetic files.

The release Mac uses its private Ed25519 key at `~/Library/Application Support/Veyro Release/desktop-update-signing.pem` and a separate publisher credential alongside it at `desktop-publisher-token`. Keep a protected backup of the signing key. The public key ships in the app. A replacement publisher token can be installed without changing the signing key.

If an upload stops, **reuse the same signed files** and resume from `webmail/desktop`:

```sh
python3 ../origin/transfer/signed_transfer.py publish "$HOME/Library/Application Support/Veyro Release/desktop-publisher-token" dist
```

To publish three existing, verified configured installers for the current package version, run `npm run release:sign` and then the upload command. Keep each published version immutable. Rebuilds with different bytes need a new version number. The [origin setup](../origin/transfer/README.md) describes first installation and recovery.

## Google and Microsoft OAuth registration

`oauth-config.json` is an empty, committable template. The actual Google Desktop registration is stored only in the ignored `oauth-config.local.json` (owner-readable) or an explicitly selected local file; do not commit it, force-add it, or bypass repository secret rules. The configured-build script includes it as a runtime resource in the approved native installer. That public desktop registration is intentionally distributable; it contains no user's password, access token or refresh token. Google remains in **External / Testing**, with production verification outstanding. The Microsoft client ID intentionally remains empty because no Microsoft app registration is available; Outlook login stays disabled and is not replaced with password login.

For a configured development run or native smoke test, explicitly select the local file:

```sh
VEYRO_OAUTH_CONFIG_FILE=./oauth-config.local.json npm start
VEYRO_OAUTH_CONFIG_FILE=./oauth-config.local.json npm run test:smoke
```

The packaged app loads only its optional `resources/oauth-config.runtime.json`; the development file-path override is not used by packaged apps. These direct process variables are also available for controlled development configuration:

```text
VEYRO_GOOGLE_CLIENT_ID
VEYRO_GOOGLE_CLIENT_SECRET       # only when issued for a Google Desktop client
VEYRO_MICROSOFT_CLIENT_ID
```

Endpoints, scopes and redirect paths are fixed in `oauth.cjs`; renderer input cannot supply an authorization/token endpoint. Never put a confidential web-server client secret into a distributable app. A Google desktop-client secret, when issued, is a public-client credential and cannot be treated as confidential inside a desktop package. Keep its actual value out of logs, screenshots and Git even though it must accompany the configured native client.

**Google:** create an OAuth client of type **Desktop app**, configure the consent screen, approved users/testing status and scopes `openid email profile https://mail.google.com/`. Google's console displays the identity scopes as `openid`, `userinfo.email` and `userinfo.profile`. The app uses a random port on `http://127.0.0.1:<port>/oauth/callback`, an external system browser, S256 PKCE, state validation and offline access. Gmail's full mail scope may require provider verification/security assessment before broad use. Follow [Google's desktop OAuth documentation](https://developers.google.com/identity/protocols/oauth2/native-app) and [Gmail OAuth scopes](https://developers.google.com/workspace/gmail/api/auth/scopes).

**Current Google beta limits:** only the configured test users can authorize the external Testing app, with up to 100 listed test users. Gmail authorization/refresh tokens issued in this testing state expire after seven days, so testers must reconnect. See [Google's testing-audience rules](https://support.google.com/cloud/answer/15549945) and [refresh-token expiration](https://developers.google.com/identity/protocols/oauth2#expiration). The full-mail IMAP scope is restricted, and its production approval is unresolved. This client moves messages to Trash; it does not offer immediate permanent deletion, and no deletion feature has been added to satisfy a verification requirement. A public Gmail rollout requires a separately reviewed provider-verification or narrower-scope integration plan.

**Microsoft:** register a **Mobile and desktop applications / public client** app. Choose the intended account audience (organizational accounts and personal Microsoft accounts if both are supported). Register `http://localhost/oauth/callback`; Microsoft ignores the ephemeral port for localhost matching. Enable the required delegated permissions `https://outlook.office.com/IMAP.AccessAsUser.All`, `https://outlook.office.com/SMTP.Send`, and `offline_access`. Administrative consent and mailbox/tenant SMTP AUTH policy may be required. The app binds its callback listener to IPv4 loopback and verifies the exact Host, callback path and state. Follow [Microsoft's IMAP/SMTP OAuth guide](https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth) and [localhost redirect rules](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url#localhost-exceptions).

Google authorization needs no typed identity. The app fetches `https://openidconnect.googleapis.com/v1/userinfo` using the access token, requires `email_verified: true` and a valid stable `sub`, and derives email/name from that response. It does not decode or trust unvalidated ID-token claims or load the profile picture. The stable subject identifies an existing Google profile; a legacy connection can be migrated only when its mailbox and fixed Gmail server settings match. The token must pass verification against Google's fixed IMAP/SMTP hosts before a profile is saved. Microsoft still needs a typed mailbox hint if a registration is supplied. See [Google's UserInfo reference](https://developers.google.com/identity/openid-connect/reference). Refresh tokens and access tokens stay in the OS-encrypted vault; only provider availability and public account settings reach the renderer. OAuth tests use synthetic callbacks and token responses. Real Google consent, verified identity, folder/first-page loading and restart persistence passed on the configured arm64 beta. Refresh-token rotation/expiry and mail delivery still need deliberate live validation; Microsoft has not been registered or live-tested.

## Working offline with a company account

Choose **Forbliv logget ind** and open the mailbox online at least once. After a successful device registration the desktop app keeps folder and label data, up to 12 first pages of unfiltered folders, up to 50 opened messages (500 KiB each) and one text draft per mailbox. IndexedDB stores encrypted records using a non-exportable AES-GCM key per mailbox slot. Anyone with access to the unlocked desktop profile may read those copies in the app. A session-only sign-in does not enable this cache. Logging out, removing the account or receiving a definitive session denial clears the local copy.

**Fortsæt kladde** reopens the draft. Select local files again after restarting. The app never queues an offline send. Use **Synkroniser** when the connection returns and explicitly press **Send mail**. The app also checks for reconnection when the network returns. Use Cmd+N or Ctrl+N to compose and Cmd+F or Ctrl+F to search the current folder online.

## Security and local data

- Every Veyro account has a unique persistent Chromium partition. Adding a second account never copies another account's cookies or local storage.
- Each company session serves a fixed set of files from `app.asar` at the existing mailbox origin. This preserves the session and device key. The company renderer uses sandboxing and context isolation with Node integration disabled and no preload or desktop bridge. The authenticated API remains on `https://mail.veyro.dk`.
- The local shell and native mail client use different `veyro://` origins and fixed packaged resources. IPC checks the exact document, WebContents and main frame; a sender cannot choose a different account's identity.
- Native account credentials, OAuth tokens and drafts use Electron's asynchronous OS-backed `safeStorage`; unsupported/plaintext storage backends are refused. Metadata in `accounts.json` contains only IDs, labels and account kind. This protects data at rest, not against someone already controlling the logged-in OS user.
- Changing an endpoint or username requires a new password; a blank password only reuses an existing credential for the exact previous host, port, TLS mode and username.
- The confirmed remove operation rejects new account IPC, cancels pending OAuth/downloads, drains existing operations, closes the renderer, and clears cookies, storage, cache, HTTP authentication data and the encrypted vault. Server mail is untouched.
- Remote-image consent is account/message bound, expires, and is cleared on a new message. Network headers omit Cookie, Authorization, Referer and Origin; image responses cannot set cookies.
- External HTTP(S)/mailto links require native confirmation. File, script, data and arbitrary OS protocols are rejected. Permission requests and webview creation are denied.
- Packaged Electron fuses disable RunAsNode, Node option/inspector environment entry points and non-ASAR application loading; cookie encryption and ASAR integrity validation are enabled.

User data normally lives under `~/Library/Application Support/Veyro Mail` on macOS and `%APPDATA%\Veyro Mail` on Windows. Do not copy credentials between operating-system users: the vault depends on the originating OS user's encryption keys.

The shell follows [Electron's security recommendations](https://www.electronjs.org/docs/latest/tutorial/security) and uses [WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view). Keep the pinned runtime/dependencies current and rerun the native smoke/security suite when updating Electron.

The logo and Manrope font were copied from the existing Veyro webmail assets. The font's OFL license is included in `assets/Manrope-OFL.txt`.
