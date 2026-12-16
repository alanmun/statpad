#!/usr/bin/env bash
set -euo pipefail

# User-level Google Cloud CLI: unpacked to ~/.local/share/google-cloud-sdk, with
# gcloud linked into ~/.local/bin (already on PATH). No sudo, no shell profile
# edits, usage reporting off.
# Only needed once, to create the Google project (see README.md).
# To remove: delete ~/.local/share/google-cloud-sdk, ~/.local/bin/gcloud and
# ~/.config/gcloud (the last one holds the sign-in).

SDK_DIR="$HOME/.local/share/google-cloud-sdk"
URL="https://dl.google.com/dl/cloudsdk/channels/rapid/downloads/google-cloud-cli-linux-x86_64.tar.gz"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

if [ ! -x "$SDK_DIR/bin/gcloud" ]; then
  echo "google-cloud-cli: installing to $SDK_DIR"
  curl -fsSL -o "$tmp/gcloud.tar.gz" "$URL"
  mkdir -p "$SDK_DIR"
  tar -xzf "$tmp/gcloud.tar.gz" -C "$SDK_DIR" --strip-components=1
fi

mkdir -p "$HOME/.local/bin"
ln -sfn "$SDK_DIR/bin/gcloud" "$HOME/.local/bin/gcloud"
"$SDK_DIR/bin/gcloud" config set disable_usage_reporting true >/dev/null 2>&1
echo "google-cloud-cli: $("$SDK_DIR/bin/gcloud" version 2>/dev/null | head -1)"
