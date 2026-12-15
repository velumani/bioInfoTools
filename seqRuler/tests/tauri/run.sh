#!/bin/sh
# Post-check of the Tauri app: builds it with the test hooks and runs selftest.js in its own web view.
# Run from anywhere:  tests/tauri/run.sh        Exit code 0 when every check passed.
# The test build goes to src-tauri/target/selftest, apart from the normal build.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$(dirname "$HERE")")"
OUT="$(mktemp -d)"
# Git Bash on Windows: the app needs Windows paths.
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }
SEQRULER_TEST_OUT="$(native "$OUT")"
SEQRULER_TEST_SCRIPT="$(native "$HERE/selftest.js")"
SEQRULER_TEST_SAMPLES="$(native "$ROOT/tests")"
export SEQRULER_TEST_OUT SEQRULER_TEST_SCRIPT SEQRULER_TEST_SAMPLES
node -e '
  let s = "";
  for (let i = 0; i < 20000; i++) s += ">r" + i + "\r\n" + "ACGT".repeat(15) + "\r\n" + "GGCC".repeat(15) + "\r\n";
  require("fs").writeFileSync(process.argv[1], s);' "$SEQRULER_TEST_OUT/large_crlf.fasta"
cd "$ROOT/src-tauri"
cargo build --quiet --features selftest,tauri/custom-protocol --target-dir target/selftest
target/selftest/debug/seqruler &
APP=$!
for _ in $(seq ${SEQRULER_TEST_WAIT:-180}); do
  [ -f "$OUT/report.txt" ] && break
  kill -0 "$APP" 2>/dev/null || break
  sleep 1
done
kill "$APP" 2>/dev/null || true
if [ ! -f "$OUT/report.txt" ]; then
  echo "The test did not finish. Progress so far:"
  cat "$OUT/progress.txt" 2>/dev/null || echo "(the page never started the test)"
  exit 1
fi
cat "$OUT/report.txt"

# Windows and Linux pass files to open as arguments: the first goes to the first window, the second to its own.
echo
echo "## Files named when the app starts"
SEQRULER_TEST_SCRIPT="$(native "$HERE/selftest-args.js")" target/selftest/debug/seqruler \
  "$SEQRULER_TEST_SAMPLES/line-endings/samples/01_lf.fasta" "$SEQRULER_TEST_SAMPLES/file-check/samples/13_messy.fasta" &
APP=$!
for _ in $(seq 120); do
  [ -f "$OUT/args-seq-1.txt" ] && [ -f "$OUT/args-seq-2.txt" ] && break
  sleep 1
done
kill "$APP" 2>/dev/null || true
STARTED=0
if grep -q 'Opened 01_lf.fasta' "$OUT/args-seq-1.txt" && grep -q 'Opened 13_messy.fasta' "$OUT/args-seq-2.txt"; then
  echo "PASS two files named at the start open in two windows"
else
  echo "FAIL two files named at the start open in two windows"
  cat "$OUT"/args-*.txt || true
  STARTED=1
fi
tail -1 "$OUT/report.txt" | grep -q ', 0 failed$' && [ "$STARTED" = 0 ]
