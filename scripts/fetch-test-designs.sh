#!/usr/bin/env bash
# Open-source designs from other EDA tools, for Zhinü's import tests (D0059).
# Not kept in the repo (licences vary); the tests skip without them.
#   Altium: ultimachine/Archimajor (CERN-OHL 1.2)
#   OrCAD:  Werni2A's mirrors of ROHM BD9109FVM-EVK-101 and CircuitCo BeagleBone Rev A6
#   PADS Logic and more Altium (ASCII .SchDoc, harnesses): KiCad's own QA data
#     (gitlab.com/kicad/code/kicad, qa/data/eeschema/plugins/{pads,altium}, pinned commit)
set -euo pipefail
DIR="${ZHINU_TEST_DESIGNS:-$HOME/.cache/zhinu/test-designs}"
mkdir -p "$DIR"
clone() { [ -d "$DIR/$1/.git" ] || GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 -q "$2" "$DIR/$1"; }
clone archimajor https://github.com/ultimachine/Archimajor
clone rohm-bd9109 https://github.com/Werni2A/ROHMUSDC_BD9109FVM-EVK-101
clone beaglebone-a6 https://github.com/Werni2A/CircuitCo_BeagleBone-RevA6
# The BeagleBone OrCAD files come zipped; unpack them with Python (nothing is run from them).
python3 -I -c '
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
z.extractall(sys.argv[2], members=[n for n in z.namelist() if not n.startswith("/") and ".." not in n])
' "$DIR/beaglebone-a6/BEAGLEBONE_REV A6A_ORCAD.zip" "$DIR/beaglebone-a6/unzipped"
# KiCad's QA designs: only the two folders, from a pinned commit (read only; nothing is run from them).
KICAD_QA_COMMIT=fbf29339873575d7dfc564b2184157f2799ff1fd
if [ ! -d "$DIR/kicad-qa/qa/data/eeschema/plugins/pads" ]; then
  mkdir -p "$DIR/kicad-qa"
  for p in pads altium; do
    curl -sfL "https://gitlab.com/api/v4/projects/kicad%2Fcode%2Fkicad/repository/archive.tar.gz?sha=$KICAD_QA_COMMIT&path=qa/data/eeschema/plugins/$p" \
      | tar xz --strip-components=1 -C "$DIR/kicad-qa"
  done
fi
# PADS Logic ASCII as EasyEDA Pro exports it (CP936), and the schematic PDF EasyEDA drew (batch 32 g11, D0509):
# Tomosawa/MYNOVA-SmartPower (GPL-3.0: never committed). Only these two files, a raw download (Ben pre-approved
# exactly these, 2026-12-10: "Yes, pre-approve").
# The download was raw from HEAD with no commit recorded, so the files are pinned by the sha256 of the copies the
# tests were measured on (2026-12-11, batch 32 review): each file is fetched on its own, checked, and kept only when
# it matches. If upstream changes them, the check fails loudly instead of the tests quietly reading other files.
MYNOVA=https://raw.githubusercontent.com/Tomosawa/MYNOVA-SmartPower/HEAD/Hardware
mynova_file() { # <path under Hardware/> <file name> <sha256>
  local out="$DIR/mynova-smartpower/$2"
  if [ -f "$out" ] && echo "$3  $out" | sha256sum -c --status; then return 0; fi
  mkdir -p "$DIR/mynova-smartpower"
  if ! curl -sfL "$MYNOVA/$1" -o "$out.part"; then
    echo "MYNOVA-SmartPower: couldn't download $1" >&2; rm -f "$out.part"; return 1
  fi
  if ! echo "$3  $out.part" | sha256sum -c --status; then
    echo "MYNOVA-SmartPower: $1 isn't the file the tests were measured on (sha256 differs); not kept" >&2; rm -f "$out.part"; return 1
  fi
  mv "$out.part" "$out"
}
mynova_file PADS/Schematic/Schematic.txt Schematic.txt f95b7e72661b235efe410679206cca220432825370fec314181f9e68db18c37c || true
mynova_file MYNOVA-SmartPower_Schematic.pdf MYNOVA-SmartPower_Schematic.pdf 005a8b45de17c6148e2f9971d8147877f32de24dac3ac886814779ae8bfc64c5 || true
echo "Test designs in $DIR"
