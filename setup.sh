#!/usr/bin/env bash
# setup.sh — Export the full repo (source files) into a single text snapshot.
# Usage:   ./setup.sh [output_file]
# Default: REPO_SNAPSHOT.txt in the repo root.
# Options (env): INCLUDE_LOCKFILES=1 to include package-lock.json etc.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_FILE="${1:-$REPO_ROOT/REPO_SNAPSHOT.txt}"
INCLUDE_LOCKFILES="${INCLUDE_LOCKFILES:-0}"

# Skip binary/generated/heavy paths even if tracked by git.
EXCLUDE_PATTERNS=(
  "node_modules/" ".next/" ".git/" "out/" "build/" "dist/" "coverage/"
  ".vercel/" "Python/_cache/" "Siddhi vedios/"
  "public/videos/" "*.mp4" "*.webm" "*.mov" "*.png" "*.jpg" "*.jpeg"
  "*.gif" "*.ico" "*.woff" "*.woff2" "*.ttf" "*.eot" "*.pdf" "*.zip"
  "*.tsbuildinfo" "REPO_SNAPSHOT.txt"
)

excluded() {
  local f="$1" p
  for p in "${EXCLUDE_PATTERNS[@]}"; do
    case "$p" in
      */) [[ "$f" == *"$p"* ]] && return 0 ;;
      *)  [[ "$f" == $p ]] && return 0 ;;
    esac
  done
  if [[ "$INCLUDE_LOCKFILES" != "1" ]]; then
    case "$f" in
      *lock.json|*lock.yaml|package-lock.json|yarn.lock|pnpm-lock.yaml) return 0 ;;
    esac
  fi
  return 1
}

cd "$REPO_ROOT"

# Collect file list: prefer git (respects .gitignore + tracked files),
# fall back to find when this isn't a git repo.
FILES=()
if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  while IFS= read -r f; do
    [[ -n "$f" && -f "$f" ]] && FILES+=("$f")
  done < <(git ls-files)
else
  while IFS= read -r f; do
    f="${f#./}"
    [[ -n "$f" && -f "$f" ]] && FILES+=("$f")
  done < <(find . -type f \
    -not -path "./node_modules/*" -not -path "./.next/*" -not -path "./.git/*" \
    -not -path "./Siddhi vedios/*" -not -path "./public/videos/*" 2>/dev/null | sort)
fi

# Write atomically: build in a temp file, then move into place (idempotent).
TMP_FILE="$(mktemp "${OUT_FILE}.tmp.XXXXXX")"
trap 'rm -f "$TMP_FILE"' EXIT

{
  echo "# ============================================================"
  echo "# REPO SNAPSHOT: $(basename "$REPO_ROOT")"
  echo "# Generated: $(date '+%Y-%m-%d %H:%M:%S %z')"
  echo "# Files: ${#FILES[@]} (binaries, videos, deps, caches excluded)"
  echo "# ============================================================"
  echo

  included=0
  for f in "${FILES[@]}"; do
    if excluded "$f"; then continue; fi
    echo "# ------------------------------------------------------------"
    echo "# FILE: $f"
    echo "# ------------------------------------------------------------"
    cat -- "$f"
    echo
    included=$((included + 1))
  done

  echo "# ============================================================"
  echo "# END OF SNAPSHOT — $included files included"
  echo "# ============================================================"
} > "$TMP_FILE"

mv -f "$TMP_FILE" "$OUT_FILE"
trap - EXIT

echo "OK: snapshot written to $OUT_FILE ($included files, $(wc -c < "$OUT_FILE") bytes)"
