#!/usr/bin/env bash
set -euo pipefail

# Build with the standalone Android SDK tools. No Gradle or Maven resolution.
project="$(cd "$(dirname "$0")/../.." && pwd)"
source_dir="$project/android/chest-viewer"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
platform="${ANDROID_PLATFORM_JAR:-$sdk/platforms/android-35/android.jar}"
tools="${ANDROID_BUILD_TOOLS_DIR:-$sdk/build-tools/35.0.0}"
: "${JAVA_HOME:?Set JAVA_HOME to a JDK 17 installation}"
export PATH="$JAVA_HOME/bin:$PATH"

for binary in aapt d8 zipalign apksigner; do
  [[ -x "$tools/$binary" ]] || { echo "Missing Android build tool: $tools/$binary" >&2; exit 1; }
done
[[ -f "$platform" ]] || { echo "Missing Android platform: $platform" >&2; exit 1; }
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/classes" "$tmp/assets" "$tmp/dex" "$project/dist"

# Keep the playable game and viewer on the same asset tree. The demo builder
# replaces only the spectator page with one that also loads the offline turns.
cp -R "$project/web/." "$tmp/assets/"
node "$project/tools/chest_demo.mjs" "$tmp/assets"
for asset in index.html app.mjs voice.mjs chest/index.html chest/viewer.js chest/chest.css chest/demo-state.js effects.js effects.css mark.svg art/arena.webp; do
  [[ -s "$tmp/assets/$asset" ]] || { echo "Missing demo asset: $asset" >&2; exit 1; }
done
javac --release 8 -encoding UTF-8 -classpath "$platform" -d "$tmp/classes" \
  "$source_dir"/src/org/echowilds/chest/*.java
jar cf "$tmp/classes.jar" -C "$tmp/classes" .
"$tools/d8" --release --min-api 26 --lib "$platform" --output "$tmp/dex" "$tmp/classes.jar"
"$tools/aapt" package -f -M "$source_dir/AndroidManifest.xml" -S "$source_dir/res" \
  -A "$tmp/assets" -I "$platform" -F "$tmp/base.apk"
(cd "$tmp/dex" && zip -q "$tmp/base.apk" classes.dex)
"$tools/zipalign" -f 4 "$tmp/base.apk" "$tmp/aligned.apk"

# This APK is solely for internal testing. Use the standard local Android debug
# identity so rebuilding on the same machine can update the same installation.
keystore="${ANDROID_DEBUG_KEYSTORE:-$HOME/.android/debug.keystore}"
if [[ ! -f "$keystore" ]]; then
  mkdir -p "$(dirname "$keystore")"
  keytool -genkeypair -keystore "$keystore" -storepass android -keypass android \
    -alias androiddebugkey -dname 'CN=Android Debug,O=Android,C=US' \
    -keyalg RSA -keysize 2048 -validity 10000
fi
"$tools/apksigner" sign --ks "$keystore" --ks-key-alias androiddebugkey --ks-pass pass:android \
  --key-pass pass:android --v4-signing-enabled false --out "$tmp/signed.apk" "$tmp/aligned.apk"
"$tools/apksigner" verify --verbose "$tmp/signed.apk"
"$tools/zipalign" -c 4 "$tmp/signed.apk"
cp "$tmp/signed.apk" "$project/dist/echo-wilds-chest-debug.apk"
echo "$project/dist/echo-wilds-chest-debug.apk"
