#!/bin/sh
# Builds chargecap for the tablet (32-bit ARM, no C library). Needs clang and
# the linker that comes with the Android SDK's build-tools.
set -e
cd "$(dirname "$0")"
LLD=$(ls "${ANDROID_HOME:-$HOME/Android/Sdk}"/build-tools/*/lld 2>/dev/null | sort | tail -n 1)
[ -x "$LLD" ] || { echo "chargecap: no lld found in the Android SDK's build-tools" >&2; exit 1; }
clang --target=armv7a-linux-gnueabi -march=armv7-a -marm -Os -ffreestanding -fno-builtin \
  -fno-stack-protector -fno-pic -Wall -Wextra -c chargecap.c -o chargecap.o
"$LLD" -flavor gnu -static -nostdlib -e _start -o chargecap chargecap.o
rm -f chargecap.o
ls -l chargecap
