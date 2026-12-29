#!/usr/bin/env bash
# Compiles the test sketches in this folder to .hex with the Arduino AVR core that the Arduino IDE installed
# (1.8.6, avr-gcc 7.3.0), read only; every object goes to a temporary folder. The .hex files are committed, so the tests
# need no compiler. The flags are platform.txt's for an Uno (boards.txt: uno).
#   fixtures/firmware/build.sh [sketch …]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
pk="${ARDUINO_PACKAGES:-$HOME/.arduino15/packages/arduino}"
bin="$pk/tools/avr-gcc/7.3.0-atmel3.6.1-arduino7/bin"
avr="$pk/hardware/avr/1.8.6"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
common=(-Os -w -ffunction-sections -fdata-sections -flto -mmcu=atmega328p -DF_CPU=16000000L -DARDUINO=10819 -DARDUINO_AVR_UNO -DARDUINO_ARCH_AVR -I"$avr/cores/arduino" -I"$avr/variants/standard")
cxx=(-std=gnu++11 -fpermissive -fno-exceptions -fno-threadsafe-statics -Wno-error=narrowing)
mkdir "$work/core"
for f in "$avr"/cores/arduino/*.c; do "$bin/avr-gcc" -c "${common[@]}" -std=gnu11 -fno-fat-lto-objects "$f" -o "$work/core/$(basename "$f").o"; done
for f in "$avr"/cores/arduino/*.cpp; do "$bin/avr-g++" -c "${common[@]}" "${cxx[@]}" "$f" -o "$work/core/$(basename "$f").o"; done
for f in "$avr"/cores/arduino/*.S; do "$bin/avr-gcc" -c -x assembler-with-cpp "${common[@]}" "$f" -o "$work/core/$(basename "$f").o"; done
"$bin/avr-gcc-ar" rcs "$work/core.a" "$work"/core/*.o
if [ $# -eq 0 ]; then set -- "$here"/*.ino; fi
for s in "$@"; do
  n="$(basename "$s" .ino)"
  # Arduino's Servo library isn't part of the core, and a .hex with it would carry its LGPL code: Qixi builds that one.
  if grep -q '#include <Servo.h>' "$here/$n.ino"; then echo "$n: uses the Servo library, not built here"; continue; fi
  # For an Arduino Nano: Qixi builds this one, with the Nano's flags.
  if [ "$n" = nano-knob ]; then continue; fi
  # build-elf.ts makes these, with the .elf that belongs to each.
  case "$n" in servo-tone|lcd|lcd-i2c|oled|i2c-edges|i2c-reset|thermostat) continue ;; esac
  { echo '#include <Arduino.h>'; cat "$here/$n.ino"; } > "$work/$n.cpp"
  "$bin/avr-g++" -c "${common[@]}" "${cxx[@]}" "$work/$n.cpp" -o "$work/$n.o"
  "$bin/avr-gcc" -Os -w -flto -fuse-linker-plugin -Wl,--gc-sections -mmcu=atmega328p -o "$work/$n.elf" "$work/$n.o" "$work/core.a" -lm
  "$bin/avr-objcopy" -O ihex -R .eeprom "$work/$n.elf" "$here/$n.hex"
  "$bin/avr-size" "$work/$n.elf" | tail -1
done
