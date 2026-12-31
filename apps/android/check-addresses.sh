#!/usr/bin/env bash
# What the app takes for a server's address, an invitation and the way back from signing in (Address.java), in this
# computer's own Java (11 or later): no phone, no Android.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); java=${JAVA_HOME:+$JAVA_HOME/bin/}java
out=$(mktemp -d); trap 'rm -rf -- "$out"' EXIT
"$java" -m jdk.compiler/com.sun.tools.javac.Main -d "$out" "$here/app/src/main/java/app/qixi/mobile/Address.java" "$here/checks/app/qixi/mobile/AddressCheck.java"
"$java" -cp "$out" app.qixi.mobile.AddressCheck
