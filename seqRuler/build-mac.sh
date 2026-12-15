#!/bin/sh
# Builds the Tauri app for this Mac and puts it in dist/SeqRuler.app.
# Needs Node.js, Rust and the Xcode Command Line Tools; run "npm install" once first.
set -e
cd "$(dirname "$0")"
# The signing step needs Apple's own xattr; one from Anaconda or Homebrew earlier in PATH breaks it.
PATH="/usr/bin:/bin:$PATH" npx tauri build --bundles app
rm -rf dist/SeqRuler.app
mkdir -p dist
cp -R src-tauri/target/release/bundle/macos/SeqRuler.app dist/SeqRuler.app
codesign --verify --strict dist/SeqRuler.app
echo "Built $(pwd)/dist/SeqRuler.app"
