#!/bin/sh
# Builds SeqRuler.app for Intel Macs (x86_64) in the SeqRuler folder.
# Needs the Xcode Command Line Tools:  xcode-select --install
set -e

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"
APP="$ROOT/SeqRuler.app"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$HERE/Info.plist" "$APP/Contents/Info.plist"
cp -R "$ROOT/web" "$APP/Contents/Resources/web"
swiftc -O -target x86_64-apple-macos11.0 "$HERE/main.swift" -o "$APP/Contents/MacOS/SeqRuler"
xattr -cr "$APP"
codesign --force --sign - "$APP"
echo "Built $APP"
