#!/usr/bin/env bash
# Builds dist/eagle-telegram-sorter.zip (only what the plugin needs to run) and
# dist/sample-telegram-export.zip (made-up posts, for trying the plugin).
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf dist
mkdir -p dist/eagle-telegram-sorter dist/sample-telegram-export
cp -r manifest.json index.html style.css logo.png LICENSE js dist/eagle-telegram-sorter/
cp -r test/sample-media/. dist/sample-telegram-export/
cp test/sample-export.json dist/sample-telegram-export/result.json
cd dist
zip -qr eagle-telegram-sorter.zip eagle-telegram-sorter
zip -qr sample-telegram-export.zip sample-telegram-export
