#!/bin/sh
# Builds dist/Everyphoto.app: the Swift shell (app/main.swift) around the Node server, with the
# Node runtime, the native modules, the Vision helper and the face model inside it.
#
# Signs with the Developer ID Application certificate in the keychain if there is one (or the
# identity named in EVERYPHOTO_SIGN_IDENTITY), and ad hoc if not. An ad-hoc build runs on this
# machine only. scripts/notarize-app.sh takes a Developer ID build the rest of the way.
#
# Apple silicon only, as the app is. Nothing here touches build/, bin/ or a data directory.
set -eu
cd "$(dirname "$0")/.."

APP=dist/Everyphoto.app
CACHE=dist/cache
MIN_MACOS=14.0
VERSION="$(node -p "require('./package.json').version")"
NODE_VERSION="$(node -v)"

[ "$(uname -m)" = arm64 ] || { echo "The app is built on, and for, Apple silicon." >&2; exit 1; }
[ -f models/w600k_r50.onnx ] || { echo "models/w600k_r50.onnx is missing: run pnpm fetch:model" >&2; exit 1; }

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Helpers" "$APP/Contents/Resources/server/node_modules" \
	"$APP/Contents/Resources/models" "$CACHE"

echo "==> Server"
EVERYPHOTO_BUILD_OUT="$APP/Contents/Resources/server/build" pnpm exec vite build
SERVER="$APP/Contents/Resources/server"
printf '{ "name": "everyphoto-server", "version": "%s", "private": true, "type": "module" }\n' "$VERSION" > "$SERVER/package.json"

# The packages the server build leaves as imports, and what they need in turn. Each is copied
# whole, then stripped of other platforms' binaries and of sources.
package_dir() { node -p "require('path').dirname(require.resolve('$1/package.json'))"; }
SQLITE="$(package_dir better-sqlite3)"
ORT="$(package_dir onnxruntime-node)"
# pnpm puts a package's dependencies beside it.
ORT_COMMON="$(cd "$(dirname "$ORT")/onnxruntime-common" && pwd -P)"
for dir in "$SQLITE" "$ORT" "$ORT_COMMON"; do
	cp -R "$dir" "$SERVER/node_modules/$(basename "$dir")"
done
MODULES="$SERVER/node_modules"
rm -rf "$MODULES/better-sqlite3/deps" "$MODULES/better-sqlite3/src" "$MODULES/better-sqlite3/build" \
	"$MODULES/better-sqlite3/binding.gyp" "$MODULES/onnxruntime-node/script" "$MODULES"/*/node_modules
find "$MODULES/better-sqlite3/prebuilds" -type f ! -name 'darwin-arm64*' -delete
find "$MODULES/onnxruntime-node/bin" -mindepth 2 -maxdepth 2 -type d ! -name darwin -exec rm -rf {} +
find "$MODULES/onnxruntime-node/bin" -mindepth 3 -maxdepth 3 -type d ! -name arm64 -exec rm -rf {} +
# The binding links libonnxruntime.1.dylib; the copy under the full version number is the same file again.
find "$MODULES/onnxruntime-node/bin" -name 'libonnxruntime.*.*.dylib' -delete
find "$MODULES" \( -name '*.map' -o -name '*.d.ts' -o -name '*.md' \) -type f -delete

echo "==> Node $NODE_VERSION"
# The official build, whatever this machine's own node is: one from Homebrew, say, depends on
# libraries outside itself.
NODE_TAR="node-$NODE_VERSION-darwin-arm64.tar.xz"
if [ ! -x "$CACHE/node-$NODE_VERSION" ]; then
	tmp="$(mktemp -d)"
	trap 'rm -rf "$tmp"' EXIT
	curl -fL --progress-bar -o "$tmp/$NODE_TAR" "https://nodejs.org/dist/$NODE_VERSION/$NODE_TAR"
	curl -fsSL -o "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
	(cd "$tmp" && grep " $NODE_TAR\$" SHASUMS256.txt | shasum -a 256 -c -)
	tar -xJf "$tmp/$NODE_TAR" -C "$tmp" "node-$NODE_VERSION-darwin-arm64/bin/node"
	mv "$tmp/node-$NODE_VERSION-darwin-arm64/bin/node" "$CACHE/node-$NODE_VERSION"
fi
cp "$CACHE/node-$NODE_VERSION" "$APP/Contents/Helpers/node"

echo "==> Vision helper, shell, icon"
swiftc -O -swift-version 5 -target "arm64-apple-macos$MIN_MACOS" helper/main.swift -o "$APP/Contents/Helpers/everyphoto-vision"
swiftc -O -swift-version 5 -target "arm64-apple-macos$MIN_MACOS" app/main.swift -o "$APP/Contents/MacOS/Everyphoto"
swiftc -swift-version 5 app/icon.swift -o "$CACHE/icon"
rm -rf "$CACHE/AppIcon.iconset"
"$CACHE/icon" "$CACHE/AppIcon.iconset"
iconutil -c icns "$CACHE/AppIcon.iconset" -o "$APP/Contents/Resources/AppIcon.icns"

cp models/w600k_r50.onnx "$APP/Contents/Resources/models/"
cp app/Info.plist "$APP/Contents/Info.plist"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$APP/Contents/Info.plist"
plutil -replace CFBundleVersion -string "$VERSION" "$APP/Contents/Info.plist"
plutil -replace LSMinimumSystemVersion -string "$MIN_MACOS" "$APP/Contents/Info.plist"

echo "==> Signing"
IDENTITY="${EVERYPHOTO_SIGN_IDENTITY:-$(security find-identity -v -p codesigning | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)}"
if [ -n "$IDENTITY" ]; then
	echo "    $IDENTITY"
	# The hardened runtime and a timestamp are what notarization asks for.
	set -- --force --sign "$IDENTITY" --options runtime --timestamp
else
	echo "    ad hoc: no Developer ID Application certificate found"
	IDENTITY=-
	set -- --force --sign -
fi
# From the inside out: the native modules and their libraries, the two helpers, then the bundle.
find "$SERVER" -type f \( -name '*.node' -o -name '*.dylib' \) -exec codesign "$@" {} +
codesign "$@" --entitlements app/node.entitlements "$APP/Contents/Helpers/node"
codesign "$@" "$APP/Contents/Helpers/everyphoto-vision"
codesign "$@" "$APP"
codesign --verify --deep --strict "$APP"

echo "==> Checking that the bundled Node loads the native modules"
(cd "$SERVER" && ../../Helpers/node -e "
	const { createRequire } = require('module');
	const load = createRequire(process.cwd() + '/build/index.js');
	new (load('better-sqlite3'))(':memory:').close();
	load('onnxruntime-node');
")

du -sh "$APP" | awk '{ print "==> " $2 " (" $1 ")" }'
