#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
signing_dir="${VEYRO_ANDROID_SIGNING_DIR:-$HOME/Library/Application Support/Veyro Release/Android}"
sdk_tools="$ANDROID_HOME/build-tools/36.0.0"
out="build/outputs/apk/release"
apk="$out/veyro-mail-android-beta.apk"
web_assets="../webmail/assets"

./gradlew --console=plain assembleRelease
"$sdk_tools/apksigner" sign --ks "$signing_dir/beta-signing.p12" --ks-key-alias veyro-mail-beta \
    --ks-pass "file:$signing_dir/beta-signing.password" --v4-signing-enabled false \
    --out "$apk" "$out/VeyroMail-release-unsigned.apk"
"$sdk_tools/zipalign" -c 4 "$apk"
"$sdk_tools/apksigner" verify --verbose --print-certs "$apk" > "$out/verification.txt"

# Verify the signer is trusted by this domain before replacing the downloadable beta.
python3 - "$out/verification.txt" "$web_assets/android-assetlinks.json" <<'PY'
import json
from pathlib import Path
import re
import sys

report = Path(sys.argv[1]).read_text()
signer = re.search(r'^Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})$', report, re.M)
statements = json.loads(Path(sys.argv[2]).read_text())
trusted = [fingerprint.replace(':', '').lower()
           for statement in statements
           if 'delegate_permission/common.handle_all_urls' in statement['relation']
           and statement['target'].get('package_name') == 'dk.veyro.mail'
           for fingerprint in statement['target']['sha256_cert_fingerprints']]
if not signer or signer.group(1) not in trusted:
    sys.exit('APK signing certificate differs from the mail domain association.')
PY
install -m 644 "$apk" "$web_assets/.veyro-mail-android-beta.apk.tmp"
mv "$web_assets/.veyro-mail-android-beta.apk.tmp" "$web_assets/veyro-mail-android-beta.apk"
cat "$out/verification.txt"
