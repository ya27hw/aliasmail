#!/bin/bash
# Build on an Apple Silicon Mac. No signing identity is used for the device package.
set -euo pipefail
cd "$(dirname "$0")/../frontend"
export IPHONEOS_DEPLOYMENT_TARGET=15.0
case "${1:-simulator}" in
  simulator) target=aarch64-apple-ios-sim; sdk=iphonesimulator; platform='iOS Simulator' ;;
  device) target=aarch64-apple-ios; sdk=iphoneos; platform='iOS' ;;
  *) echo "Usage: $0 [simulator|device]" >&2; exit 2 ;;
esac
npm run build
if [ ! -f src-tauri/gen/apple/project.yml ]; then
  npm run tauri ios init -- --ci
fi
cd src-tauri
export TAURI_IOS_PROJECT_PATH="$PWD/gen/apple"
cargo build --locked --target "$target" --release --lib --features tauri/custom-protocol
# Make a separate Xcode project. Never overwrite a developer's signing settings.
stage="$PWD/target/$target/package"
mkdir -p "$stage/Externals/arm64/release" "$stage/assets"
cp "target/$target/release/libapp_lib.a" "$stage/Externals/arm64/release/libapp.a"
cp -R gen/apple/{Sources,Assets.xcassets,LaunchScreen.storyboard,simplelogin-contact-mailer_iOS} "$stage/"
# Rust was built above, so omit the generated Tauri CLI hook and its output list.
sed -e '/^    preBuildScripts:/,$d' -e '/^fileGroups:/d' gen/apple/project.yml > "$stage/project.yml"
cd "$stage"
xcodegen generate
xcodebuild -project simplelogin-contact-mailer.xcodeproj -scheme simplelogin-contact-mailer_iOS \
  -configuration release -sdk "$sdk" -destination "generic/platform=$platform" \
  -derivedDataPath "$PWD/build" ARCHS=arm64 CODE_SIGNING_ALLOWED=NO build
app="build/Build/Products/release-$sdk/AliasMail.app"
if [ "$sdk" = iphonesimulator ]; then
  codesign --force --sign - "$app"
  codesign --verify --strict "$app"
  ditto -c -k --keepParent "$app" AliasMail-simulator.zip
else
  directory=$(mktemp -d "$PWD/archive.XXXXXX")
  mkdir "$directory/Payload"
  ditto "$app" "$directory/Payload/AliasMail.app"
  (cd "$directory" && zip -qr ../AliasMail-unsigned.ipa Payload)
fi
echo "Output in $stage"
