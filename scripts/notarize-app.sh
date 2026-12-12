#!/bin/sh
# Notarizes dist/Everyphoto.app (from scripts/build-app.sh, signed with a Developer ID) and makes
# dist/Everyphoto-<version>.dmg from it, notarized as well.
#
# Needs notarytool credentials in the keychain, stored once with
#   xcrun notarytool store-credentials everyphoto-notary --apple-id <id> --team-id <team> --password <app-specific password>
# EVERYPHOTO_NOTARY_PROFILE names another profile.
set -eu
cd "$(dirname "$0")/.."

APP=dist/Everyphoto.app
PROFILE="${EVERYPHOTO_NOTARY_PROFILE:-everyphoto-notary}"
VERSION="$(plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist")"
DMG="dist/Everyphoto-$VERSION.dmg"
IDENTITY="$(codesign -dvv "$APP" 2>&1 | sed -n 's/^Authority=\(Developer ID Application: .*\)/\1/p')"
[ -n "$IDENTITY" ] || { echo "$APP isn't signed with a Developer ID Application certificate." >&2; exit 1; }

echo "==> Notarizing the app"
ditto -c -k --keepParent "$APP" dist/Everyphoto.zip
xcrun notarytool submit dist/Everyphoto.zip --keychain-profile "$PROFILE" --wait
rm dist/Everyphoto.zip
xcrun stapler staple "$APP"

echo "==> Disk image"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
ditto "$APP" "$stage/Everyphoto.app"
ln -s /Applications "$stage/Applications"
rm -f "$DMG"
hdiutil create -volname Everyphoto -srcfolder "$stage" -format UDZO -ov "$DMG"
codesign --sign "$IDENTITY" --timestamp "$DMG"
xcrun notarytool submit "$DMG" --keychain-profile "$PROFILE" --wait
xcrun stapler staple "$DMG"
spctl --assess --type open --context context:primary-signature -v "$DMG"
echo "==> $DMG"
