#!/usr/bin/env bash
# Sign the ARM64 variant with a local PKCS12 key, never the public release identity.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
apk="$root/frontend/src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release-unsigned.apk"
tools="${ANDROID_HOME:-$HOME/Android/Sdk}/build-tools/37.0.0"
keys="${FOLD_SIGNING_DIR:-$HOME/.local/share/aliasmail-fold-signing}"
out="${1:-AliasMail-Fold-arm64.apk}"
badging=$("$tools/aapt2" dump badging "$apk")
grep -qF "package: name='com.simplelogin.contactmailer.fold'" <<<"$badging"
grep -qxF "native-code: 'arm64-v8a'" <<<"$badging"
"$tools/zipalign" -c -P 16 4 "$apk"
"$tools/apksigner" sign --ks "$keys/release.p12" --ks-key-alias fold \
  --ks-pass "file:$keys/password" --v4-signing-enabled false --out "$out" "$apk"
"$tools/apksigner" verify --verbose --print-certs "$out"
"$tools/zipalign" -c -P 16 4 "$out"
sha256sum "$out"
