#!/usr/bin/env bash
# Build separately from the public APK so local signing never conflicts with upgrades.
set -euo pipefail
cd "$(dirname "$0")/../frontend"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export NDK_HOME="${NDK_HOME:-$ANDROID_HOME/ndk/28.2.13676358}"
toolchain="$NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
export AR="$toolchain/llvm-ar" RANLIB="$toolchain/llvm-ranlib"
export ORG_GRADLE_PROJECT_aliasMailFold=true
npm run tauri android build -- --ci --apk --target aarch64 --split-per-abi
