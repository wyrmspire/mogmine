#!/usr/bin/env bash
# =============================================================================
# gitrdif.sh — Diff dump since the last printcode full dump
# =============================================================================
#
# Writes gitrdif00.md … with everything changed in the local files since the
# last full dump (committed, uncommitted and new files), then runs
# ./printcode.sh so the full dumps are current and the next run starts here.
# If nothing changed, existing files are left alone.
#
# Usage:
#   ./gitrdif.sh                 # changes since last dump, then full dump
#   ./gitrdif.sh abc1234         # look back: from-ref → local files, no full dump
#   ./gitrdif.sh --from abc1234
#   ./gitrdif.sh --to def5678    # look back: baseline → that ref, no full dump
#   ./gitrdif.sh --help
#
# Side work: other worktrees and local branches whose work is not yet in this
# branch, and that changed since the from-ref, get their own section (diff from
# where they split off → their files now, uncommitted included).
# =============================================================================

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

BASELINE_FILE="$ROOT/.last-dump-commit"
OUTPUT_PREFIX="gitrdif"
MAX_LINES_PER_FILE=8000
FROM_REF=""
TO_REF=""

usage() {
  sed -n '2,17p' "$0" | sed 's/^# \?//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --from)
      [[ $# -ge 2 ]] || { echo "Error: --from needs a ref" >&2; exit 1; }
      FROM_REF="$2"
      shift 2
      ;;
    --to)
      [[ $# -ge 2 ]] || { echo "Error: --to needs a ref" >&2; exit 1; }
      TO_REF="$2"
      shift 2
      ;;
    -*)
      echo "Error: unknown option $1" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [[ -n "$FROM_REF" ]]; then
        echo "Error: unexpected argument $1" >&2
        exit 1
      fi
      FROM_REF="$1"
      shift
      ;;
  esac
done

# A look-back (explicit ref) reports only; a plain run also refreshes the dumps.
REFRESH_DUMPS=false
if [[ -z "$FROM_REF" && -z "$TO_REF" ]]; then
  REFRESH_DUMPS=true
fi

if [[ -z "$FROM_REF" ]]; then
  if [[ -f "$BASELINE_FILE" ]]; then
    FROM_REF="$(tr -d '[:space:]' < "$BASELINE_FILE")"
  else
    echo "Error: no baseline at $BASELINE_FILE" >&2
    echo "Run ./printcode.sh once (it records one), or pass a from-ref:" >&2
    echo "  ./gitrdif.sh <commit>" >&2
    exit 1
  fi
fi

if ! git rev-parse --verify "$FROM_REF^{commit}" >/dev/null 2>&1; then
  echo "Error: cannot resolve from-ref: $FROM_REF" >&2
  exit 1
fi
if [[ -n "$TO_REF" ]] && ! git rev-parse --verify "$TO_REF^{commit}" >/dev/null 2>&1; then
  echo "Error: cannot resolve to-ref: $TO_REF" >&2
  exit 1
fi

FROM_SHA="$(git rev-parse "$FROM_REF^{commit}")"
if [[ -n "$TO_REF" ]]; then
  LOG_TO="$(git rev-parse "$TO_REF^{commit}")"
  TO_TREE="$LOG_TO"
  TO_LABEL="\`$(git rev-parse --short "$LOG_TO")\` — $(git log -1 --format='%s' "$LOG_TO")"
else
  LOG_TO="$(git rev-parse HEAD)"
  TO_TREE="$(bash "$ROOT/scripts/dump-snapshot.sh")"
  TO_LABEL="local files now (HEAD \`$(git rev-parse --short HEAD)\`)"
fi
FROM_SHORT="$(git rev-parse --short "$FROM_SHA")"
RANGE="${FROM_SHA}..${LOG_TO}"

PATHS=(
  .
  ':(exclude)dump*.md'
  ':(exclude)gitrdif*.md'
  ':(exclude)MogMine*'
  ':(exclude)DESIGN-PRINCIPLES-REVIEW.md'
  ':(exclude)docs/audit-images'
  ':(exclude)docs/design'
  ':(exclude)docs/design-*'
  ':(exclude)docs/playbook-design'
  ':(exclude)node_modules'
  ':(exclude)dist'
  ':(exclude).next'
  ':(exclude)package-lock.json'
  ':(exclude)wt-*'
  # Data files, matching what printcode.sh leaves out
  ':(exclude,glob)**/data/**'
  ':(exclude,glob)**/cache/**'
  ':(exclude,glob)**/shards/**'
  ':(exclude,glob)**/results/**'
  ':(exclude,glob)**/*.parquet'
  ':(exclude,glob)**/continuous_contract.json'
  ':(exclude,glob)**/sample-bars.json'
  # Research and price exports copied from MogBridge
  ':(exclude)lib/bridge-artifacts/findings'
  ':(exclude)lib/bridge-artifacts/levelsets'
)

# ---- Side work (other worktrees / branches not yet in this branch) ----------
CUTOFF="$(git log -1 --format=%ct "$FROM_SHA")"
HEAD_SHA="$(git rev-parse HEAD)"
SIDE_TMP="$(mktemp)"
SIDE_COUNT=0

# Tree of a worktree's files right now, on a throwaway index.
snapshot_of() {
  local wt="$1" tmp idx tree
  tmp="$(mktemp -d)"
  idx="$(git -C "$wt" rev-parse --path-format=absolute --git-path index)"
  [[ -f "$idx" ]] && cp "$idx" "$tmp/index"
  GIT_INDEX_FILE="$tmp/index" git -C "$wt" add -A >/dev/null 2>&1 || true
  tree="$(GIT_INDEX_FILE="$tmp/index" git -C "$wt" write-tree)"
  rm -rf "$tmp"
  echo "$tree"
}

# 0 if the worktree has uncommitted files touched after the cutoff.
fresh_local_changes() {
  local wt="$1" f m
  while IFS= read -r -d '' f; do
    [[ -e "$wt/$f" ]] || return 0   # deleted file counts as a change
    m="$(stat -c %Y "$wt/$f" 2>/dev/null || echo 0)"
    [[ "$m" -gt "$CUTOFF" ]] && return 0
  done < <(git -C "$wt" ls-files -z -m -o -d --exclude-standard 2>/dev/null)
  return 1
}

add_side() {
  local label="$1" base="$2" to="$3" log_to="$4"
  if git diff --quiet "$base" "$to" -- "${PATHS[@]}"; then return; fi
  SIDE_COUNT=$((SIDE_COUNT + 1))
  {
    echo "### $label"
    echo
    echo "Split from this branch at \`$(git rev-parse --short "$base")\`."
    echo
    echo '```'
    if [ "$(git rev-list --count "$base..$log_to")" -gt 0 ]; then
      git log --oneline --no-decorate "$base..$log_to"
    else
      echo "(no commits — uncommitted changes only)"
    fi
    echo '```'
    echo
    echo '```'
    git diff --stat "$base" "$to" -- "${PATHS[@]}"
    echo '```'
    echo
    echo '```diff'
    git diff "$base" "$to" -- "${PATHS[@]}"
    echo '```'
    echo
  } >> "$SIDE_TMP"
}

declare -A SEEN_BRANCH=()
while IFS= read -r line; do
  case "$line" in
    "worktree "*) wt="${line#worktree }"; wt_head=""; wt_branch="" ;;
    "HEAD "*) wt_head="${line#HEAD }" ;;
    "branch "*) wt_branch="${line#branch refs/heads/}"; SEEN_BRANCH["$wt_branch"]=1 ;;
    "")
      if [[ -n "${wt:-}" && "$wt" != "$ROOT" && -d "$wt" && -n "$wt_head" ]]; then
        merged=false
        git merge-base --is-ancestor "$wt_head" "$HEAD_SHA" && merged=true
        new_commits=false
        [[ "$merged" == false && "$(git log -1 --format=%ct "$wt_head")" -gt "$CUTOFF" ]] && new_commits=true
        if [[ "$new_commits" == true ]] || fresh_local_changes "$wt"; then
          base="$(git merge-base "$HEAD_SHA" "$wt_head")"
          add_side "Worktree \`${wt/#$HOME/~}\` (${wt_branch:-detached})" "$base" "$(snapshot_of "$wt")" "$wt_head"
        fi
      fi
      wt="" ;;
  esac
done < <(git worktree list --porcelain; echo)

# Local branches with no worktree.
while IFS=' ' read -r br sha ct; do
  [[ -n "${SEEN_BRANCH[$br]:-}" ]] && continue
  [[ "$ct" -gt "$CUTOFF" ]] || continue
  git merge-base --is-ancestor "$sha" "$HEAD_SHA" && continue
  add_side "Branch \`$br\`" "$(git merge-base "$HEAD_SHA" "$sha")" "$sha" "$sha"
done < <(git for-each-ref --format='%(refname:short) %(objectname) %(committerdate:unix)' refs/heads)

if [[ "$SIDE_COUNT" -eq 0 ]] && git diff --quiet "$FROM_SHA" "$TO_TREE" -- "${PATHS[@]}"; then
  rm -f "$SIDE_TMP"
  echo "Nothing new since $FROM_SHORT. Existing dump and gitrdif files left as they are."
  exit 0
fi

TMP="$(mktemp)"
trap 'rm -f "$TMP" "$SIDE_TMP"' EXIT

{
  echo "# MogMine git diff dump"
  echo "Generated: $(date)"
  echo
  echo "## Range"
  echo
  echo "- **From (previous full dump):** \`$FROM_SHORT\`"
  echo "- **To:** $TO_LABEL"
  echo
  echo "This is a **diff dump** for chat when a prior \`dump00.md\`… set is already posted."
  echo "It covers committed, uncommitted and new files."
  echo "For a full tree dump, run \`./printcode.sh\` instead."
  echo
  echo "## Commits"
  echo
  echo '```'
  # NOTE: do not test with "git log | grep -q ." here - under pipefail,
  # grep -q closes the pipe on first match, git dies with SIGPIPE, and the
  # pipeline reports failure even when the range is full of commits (that
  # is how a 1,791-addition range once printed "(no commits in range)").
  if [ "$(git rev-list --count "$RANGE")" -gt 0 ]; then
    git log --oneline --no-decorate "$RANGE"
  else
    echo "(no commits in range)"
  fi
  echo '```'
  echo
  echo "## Diffstat"
  echo
  echo '```'
  git diff --stat "$FROM_SHA" "$TO_TREE" -- "${PATHS[@]}"
  echo '```'
  echo
  echo "## Patch"
  echo
  echo '```diff'
  git diff "$FROM_SHA" "$TO_TREE" -- "${PATHS[@]}"
  echo '```'
  echo
  echo "## Side work not yet in this branch"
  echo
  if [[ "$SIDE_COUNT" -gt 0 ]]; then
    echo "Other worktrees and branches that changed since \`$FROM_SHORT\` and are not merged here ($SIDE_COUNT)."
    echo
    cat "$SIDE_TMP"
  else
    echo "(none)"
  fi
} > "$TMP"

refresh_dumps() {
  if [[ "$REFRESH_DUMPS" == true ]]; then
    echo "Refreshing the full dump…"
    bash "$ROOT/printcode.sh"
  fi
}

# Remove old outputs
rm -f "$ROOT"/${OUTPUT_PREFIX}[0-9][0-9].md

total_lines="$(wc -l < "$TMP" | tr -d ' ')"
if [[ "$total_lines" -le "$MAX_LINES_PER_FILE" ]]; then
  mv "$TMP" "$ROOT/${OUTPUT_PREFIX}00.md"
  trap - EXIT; rm -f "$SIDE_TMP"
  echo "Wrote ${OUTPUT_PREFIX}00.md ($total_lines lines)  since $FROM_SHORT"
  refresh_dumps
  exit 0
fi

# Split into numbered parts
part=0
start=1
while [[ "$start" -le "$total_lines" ]]; do
  end=$((start + MAX_LINES_PER_FILE - 1))
  if [[ "$end" -gt "$total_lines" ]]; then
    end="$total_lines"
  fi
  outfile=$(printf '%s/%s%02d.md' "$ROOT" "$OUTPUT_PREFIX" "$part")
  {
    if [[ "$part" -gt 0 ]]; then
      echo "# MogMine git diff dump (continued $part)"
      echo "Generated: $(date)"
      echo "Since: \`$FROM_SHORT\` — continuation of ${OUTPUT_PREFIX}00.md"
      echo
    fi
    sed -n "${start},${end}p" "$TMP"
  } > "$outfile"
  echo "Wrote $(basename "$outfile") (lines $start–$end)"
  part=$((part + 1))
  start=$((end + 1))
done
echo "Done: since $FROM_SHORT → ${OUTPUT_PREFIX}00.md…"
refresh_dumps
