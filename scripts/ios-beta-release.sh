#!/usr/bin/env bash
# The first tested device build for a source tree + build recipe remains canonical.
set -euo pipefail

ios_tree=$(git rev-parse HEAD:ios)
recipe=$(git rev-parse HEAD:.github/workflows/ios.yml)
tag="veyro-iphone-beta-$ios_tree-$recipe"
if [[ ${1:-} == tag ]]; then printf '%s\n' "$tag"; exit 0; fi

name=Veyro-Mail-iPhone.ipa
repo=${GITHUB_REPOSITORY:?}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

metadata() {
  gh release view "$tag" -R "$repo" --json isDraft,isPrerelease,tagName,targetCommitish,assets
}

check_source() {
  local ref=$1 root tree workflow
  root=$(gh api "repos/$repo/commits/$ref" --jq .commit.tree.sha)
  tree=$(gh api "repos/$repo/git/trees/$root" --jq '.tree[] | select(.path == "ios" and .type == "tree") | .sha')
  workflow=$(gh api "repos/$repo/contents/.github/workflows/ios.yml?ref=$ref" --jq .sha)
  [[ "$tree" == "$ios_tree" && "$workflow" == "$recipe" ]] || {
    echo 'The release points to different iOS sources or a different build recipe.' >&2; return 1;
  }
}

check_ipa() {
  unzip -tq "$tmp/$name" > /dev/null
  python3 - "$tmp/$name" <<'PY'
import os, plistlib, sys, zipfile
path = sys.argv[1]
if not 0 < os.path.getsize(path) <= 25 * 1024 * 1024:
    sys.exit("The IPA exceeds the Worker static asset limit or is empty.")
with zipfile.ZipFile(path) as archive:
    app = "Payload/VeyroMail.app/"
    info = plistlib.loads(archive.read(app + "Info.plist"))
    if (info.get("CFBundleIdentifier") != "dk.veyro.mail" or
        "iPhoneOS" not in info.get("CFBundleSupportedPlatforms", []) or
        info.get("CFBundleExecutable") != "VeyroMail" or
        not archive.getinfo(app + "VeyroMail").file_size or
        app + "embedded.mobileprovision" in archive.namelist()):
        sys.exit("Expected the Veyro Mail iPhone device build for personal signing.")
PY
}

verify_assets() {
  local digest
  gh release download "$tag" -R "$repo" --pattern "$name" --pattern SHA256SUMS --dir "$tmp"
  check_ipa
  (cd "$tmp" && sha256sum "$name") > "$tmp/expected"
  cmp "$tmp/expected" "$tmp/SHA256SUMS"
  digest="sha256:$(cut -d' ' -f1 "$tmp/expected")"
  jq -e --arg name "$name" --arg digest "$digest" '
    any(.assets[]; .name == $name and .state == "uploaded" and .digest == $digest)
  ' "$tmp/release.json" > /dev/null
}

case ${1:-} in
  publish)
    # This path is called only by the serialized, trusted main-branch publish job.
    if ! metadata > "$tmp/release.json"; then
      gh release create "$tag" -R "$repo" --draft --prerelease --latest=false --target "$GITHUB_SHA" \
        --title 'Veyro Mail til iPhone · beta til egen signering' \
        --notes 'Usigneret iPhone-app til egen signering og installation på enheden.'
      metadata > "$tmp/release.json"
    fi
    jq -e --arg tag "$tag" '.tagName == $tag and .isPrerelease' "$tmp/release.json" > /dev/null
    if jq -e .isDraft "$tmp/release.json" > /dev/null; then
      check_source "$(jq -er .targetCommitish "$tmp/release.json")"
      if gh api "repos/$repo/git/ref/tags/$tag" > /dev/null 2>&1; then check_source "$tag"; fi
      # Resume an interrupted draft. Never replace published or complete assets.
      for asset in "$name" SHA256SUMS; do
        if jq -e --arg asset "$asset" 'any(.assets[]; .name == $asset and .state == "starter" and .size == 0)' "$tmp/release.json" > /dev/null; then
          gh release delete-asset "$tag" "$asset" -R "$repo" --yes
        fi
      done
      if jq -e --arg name "$name" 'any(.assets[]; .name == $name and .state == "uploaded")' "$tmp/release.json" > /dev/null; then
        gh release download "$tag" -R "$repo" --pattern "$name" --dir "$tmp"
      else
        cp "${2:?Missing tested IPA}" "$tmp/$name"
        check_ipa
        gh release upload "$tag" -R "$repo" "$tmp/$name"
      fi
      if ! jq -e 'any(.assets[]; .name == "SHA256SUMS" and .state == "uploaded")' "$tmp/release.json" > /dev/null; then
        (cd "$tmp" && sha256sum "$name" > SHA256SUMS)
        gh release upload "$tag" -R "$repo" "$tmp/SHA256SUMS"
      fi
      rm -f "$tmp/$name" "$tmp/SHA256SUMS"
      metadata > "$tmp/release.json"
      verify_assets
      gh release edit "$tag" -R "$repo" --draft=false --prerelease --latest=false
    else
      check_source "$tag"
      verify_assets
    fi
    ;;
  fetch)
    for attempt in {1..56}; do
      if metadata > "$tmp/release.json" &&
         jq -e --arg tag "$tag" '.tagName == $tag and .isPrerelease and (.isDraft | not)' "$tmp/release.json" > /dev/null; then
        break
      fi
      if (( attempt == 56 )); then echo "Missing tested iPhone release $tag" >&2; exit 1; fi
      sleep 30
    done
    check_source "$tag"
    verify_assets
    install -m 0644 "$tmp/$name" "${2:?Missing web asset destination}"
    ;;
  *) echo 'Usage: ios-beta-release.sh tag | publish IPA | fetch DESTINATION' >&2; exit 2 ;;
esac
