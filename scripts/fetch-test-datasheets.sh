#!/usr/bin/env bash
# Real makers' datasheets for the datasheet-first tests (batch 11 item 2, D0238, D0242).
# Not kept in the repo (makers' copyright); the tests skip without them. The list, sizes and
# sha256 hashes are in fixtures/datasheets/real/entries.json; a file whose hash differs (the
# maker published a new revision under the same address) is kept aside, not used.
# Ben approved fetching them (2026-11-26).
set -euo pipefail
DIR="${ZHINU_TEST_DATASHEETS:-$HOME/.cache/zhinu/test-datasheets}"
ENTRIES="$(dirname "$0")/../fixtures/datasheets/real/entries.json"
mkdir -p "$DIR"
node -e 'for (const p of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).parts) console.log(p.file, p.url, p.sha256)' "$ENTRIES" |
while read -r file url sha; do
  if [ -f "$DIR/$file" ] && echo "$sha  $DIR/$file" | sha256sum -c --quiet 2>/dev/null; then continue; fi
  curl -sfL --max-time 120 -A "Mozilla/5.0 (X11; Linux x86_64)" -o "$DIR/$file.part" "$url"
  [ "$(head -c 5 "$DIR/$file.part")" = "%PDF-" ] || { echo "$url didn't return a PDF; skipped" >&2; rm -f "$DIR/$file.part"; continue; }
  if echo "$sha  $DIR/$file.part" | sha256sum -c --quiet 2>/dev/null; then mv "$DIR/$file.part" "$DIR/$file"
  else mv "$DIR/$file.part" "$DIR/$file.new-revision"; echo "$file: a different PDF than the tests expect (a new revision?): kept as $file.new-revision" >&2; fi
done
echo "Test datasheets in $DIR"
