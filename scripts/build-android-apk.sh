#!/usr/bin/env bash
# Builds the signed Android app (APK) from the same phone build the web uses.
#
# Needs JDK 17 (JAVA_HOME) and an Android SDK with platform 34 and build-tools
# 34.0.0 (ANDROID_HOME / ANDROID_SDK_ROOT). The signing key lives in
# android/keystore/tcglife-release.keystore; keep it, or later APKs will not
# install over an earlier one.
set -euo pipefail
cd "$(dirname "$0")/.."
export CI=1

if [ -z "${JAVA_HOME:-}" ]; then
  echo "Set JAVA_HOME to a JDK 17 install." >&2
  exit 1
fi
ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -z "$ANDROID_HOME" ]; then
  echo "Set ANDROID_HOME (or ANDROID_SDK_ROOT) to an Android SDK." >&2
  exit 1
fi
export ANDROID_HOME ANDROID_SDK_ROOT="$ANDROID_HOME"

if [ ! -f android/keystore/tcglife-release.keystore ]; then
  echo "Missing android/keystore/tcglife-release.keystore (needed to sign the APK)." >&2
  exit 1
fi

VERSION="$(node -p "require('./package.json').version")"
CODE="$(node -e "const v=require('./package.json').version.split('.').map(Number); console.log(v[0]*10000+v[1]*100+v[2])")"
node -e "const fs=require('fs');const p='android/app/build.gradle';let s=fs.readFileSync(p,'utf8');s=s.replace(/versionCode \\d+/,'versionCode ${CODE}').replace(/versionName \"[^\"]+\"/,'versionName \"${VERSION}\"');fs.writeFileSync(p,s)"

echo "==> building web + phone server"
npm run build

echo "==> syncing Capacitor Android project"
npx cap sync android

echo "==> writing Android icons and splash screens"
python scripts/make-android-assets.py

echo "==> building signed APK (version ${VERSION})"
(cd android && ./gradlew assembleRelease --no-daemon)

cp android/app/build/outputs/apk/release/app-release.apk dist/TCG-Life-Android.apk
echo "APK ready: dist/TCG-Life-Android.apk"
ls -lh dist/TCG-Life-Android.apk
