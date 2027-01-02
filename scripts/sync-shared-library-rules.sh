#!/usr/bin/env bash
# sync-shared-library-rules.sh: copy the shared parts library's rules into Qixi, exactly (Q0057).
#
#   scripts/sync-shared-library-rules.sh [--check] [<qixi-library repo, default ~/Desktop/qixi-library>]
#
# The rules live in that repo (tools/rules.mjs), where every pull request is checked with them. Qixi checks a shared part
# with the same files before it takes one, so change them there, commit there, then run this. It copies that commit's
# rules, planted bad samples and the made-up part they change (tools/sample, the tests' good sample; never a part of the
# library, which may not be released yet), and writes SOURCE.json with the commit and checksums;
# shared-library-rules.test.ts fails if a copy was edited here. Reads the other repo only; no network.
# --check writes nothing and fails if that repo's rules have moved on since the copy: run it before a release.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
check=; if [ "${1:-}" = --check ]; then check=1; shift; fi
lib=${1:-$HOME/Desktop/qixi-library}
commit=$(git -C "$lib" rev-parse --verify 'HEAD^{commit}')
src="$here/packages/server/src/shared-library"
good="$here/fixtures/shared-library/parts"
if [ -n "$check" ]; then
  same=1
  git -C "$lib" show "$commit:tools/rules.mjs" | cmp -s - "$src/rules.mjs" || { echo "rules.mjs differs from $commit" >&2; same=; }
  git -C "$lib" show "$commit:tools/part-classes.mjs" | cmp -s - "$src/part-classes.mjs" || { echo "part-classes.mjs differs from $commit" >&2; same=; }
  git -C "$lib" show "$commit:tools/bad-samples.mjs" | cmp -s - "$here/fixtures/shared-library/bad-samples.mjs" || { echo "bad-samples.mjs differs from $commit" >&2; same=; }
  [ -n "$same" ] || { echo "run scripts/sync-shared-library-rules.sh" >&2; exit 1; }
  echo "the same as $commit"
  exit
fi
mkdir -p "$src" "$here/fixtures/shared-library"
git -C "$lib" show "$commit:tools/rules.mjs" > "$src/rules.mjs"
git -C "$lib" show "$commit:tools/part-classes.mjs" > "$src/part-classes.mjs"
git -C "$lib" show "$commit:tools/bad-samples.mjs" > "$here/fixtures/shared-library/bad-samples.mjs"
rm -rf -- "$good"
mkdir -p "$good"
git -C "$lib" archive "$commit:tools/sample" | tar -x -C "$good"
sum() { sha256sum "$1" | cut -d' ' -f1; }
cat > "$src/SOURCE.json" <<JSON
{
  "from": "qixi-library",
  "commit": "$commit",
  "licence": "CC0-1.0",
  "sha256": {
    "rules.mjs": "$(sum "$src/rules.mjs")",
    "part-classes.mjs": "$(sum "$src/part-classes.mjs")",
    "bad-samples.mjs": "$(sum "$here/fixtures/shared-library/bad-samples.mjs")"
  }
}
JSON
echo "copied the rules of $commit"
