#!/usr/bin/env bash
set -euo pipefail

# Reproducible TikZarium Studio QA runner for shiny239 (/ext/ruser/sandbox).
# Usage:
#   scripts/shiny239_qa.sh [--workspace DIR] [--job-id ID] [--source-sha SHA40] [--skip-xvfb]

WS="/ext/ruser/sandbox/workspace/tikzarium"
JOB_ID="tikzarium-qa-$(date +%Y%m%d-%H%M%S)"
SOURCE_SHA=""
SKIP_XVFB=0

while [ $# -gt 0 ]; do
  case "$1" in
    --workspace)
      WS="$2"
      shift 2
      ;;
    --job-id)
      JOB_ID="$2"
      shift 2
      ;;
    --source-sha)
      SOURCE_SHA="$2"
      shift 2
      ;;
    --skip-xvfb)
      SKIP_XVFB=1
      shift
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

if [ -f /ext/ruser/sandbox/env-tikzarium.sh ]; then
  # shellcheck disable=SC1091
  source /ext/ruser/sandbox/env-tikzarium.sh
elif [ -f /ext/ruser/sandbox/env.sh ]; then
  # shellcheck disable=SC1091
  source /ext/ruser/sandbox/env.sh
fi

export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"

if [ -z "$SOURCE_SHA" ]; then
  if [ -d "$WS/.git" ]; then
    SOURCE_SHA="$(git -C "$WS" rev-parse HEAD)"
  else
    echo "ERROR: --source-sha <40-hex> is required when $WS has no .git directory" >&2
    exit 2
  fi
fi

if ! echo "$SOURCE_SHA" | grep -Eq '^[0-9a-f]{40}$'; then
  echo "ERROR: invalid --source-sha '$SOURCE_SHA' (expected 40 lowercase hex chars)" >&2
  exit 2
fi

ART="/ext/ruser/sandbox/artifacts/$JOB_ID"
LOG="/ext/ruser/sandbox/logs/$JOB_ID.log"
mkdir -p "$(dirname "$LOG")"
rm -rf "$ART"
mkdir -p "$ART"
: > "$ART/exit_codes.txt"

exec > >(tee "$LOG") 2>&1

echo "JOB_ID=$JOB_ID"
echo "DATE=$(date -Iseconds)"
echo "WORKSPACE=$WS"
echo "SOURCE_SHA=$SOURCE_SHA"
echo "HOST=$(hostname) $(uname -r)"
echo "RUSTC=$(rustc -V)"
echo "CARGO=$(cargo -V)"
echo "NODE=$(node -v) NPM=$(npm -v)"
echo "XELATEX=$(xelatex --version | head -n 1)"

FAILURES=0

run_step() {
  local name="$1"
  local logfile="$2"
  shift 2
  echo ">>> STEP $name"
  set +e
  "$@" > "$ART/$logfile" 2>&1
  local rc=$?
  set -e
  echo "$name=$rc" >> "$ART/exit_codes.txt"
  echo "<<< STEP $name exit=$rc (log: $logfile)"
  if [ "$rc" -ne 0 ]; then
    FAILURES=$((FAILURES + 1))
  fi
  return 0
}

# 1. Frontend (apps/tikzarium-studio-tauri)
cd "$WS/apps/tikzarium-studio-tauri"
run_step "frontend_npm_ci" "frontend-npm-ci.log" npm ci --no-audit --no-fund
run_step "frontend_test" "frontend-test.log" npm test
run_step "frontend_lint" "frontend-lint.log" npm run lint
run_step "frontend_build" "frontend-build.log" npm run build

# 2. Shared Rust workspace (tikzarium-core, tikzarium-extensions, tikzarium-cli)
cd "$WS"
run_step "rust_shared_fmt" "rust-shared-fmt.log" cargo fmt --all -- --check
run_step "rust_shared_test" "rust-shared-test.log" cargo test --locked -p tikzarium-core -p tikzarium-extensions -p tikzarium-cli
run_step "rust_shared_clippy" "rust-shared-clippy.log" cargo clippy --locked -p tikzarium-core -p tikzarium-extensions -p tikzarium-cli --all-targets -- -D warnings

# 3. Tauri Rust host (apps/tikzarium-studio-tauri/src-tauri)
cd "$WS/apps/tikzarium-studio-tauri/src-tauri"
run_step "tauri_rust_fmt" "tauri-rust-fmt.log" cargo fmt --all -- --check
run_step "tauri_rust_test" "tauri-rust-test.log" cargo test --locked
run_step "tauri_rust_clippy" "tauri-rust-clippy.log" cargo clippy --locked --all-targets -- -D warnings
run_step "tauri_rust_build" "tauri-rust-build.log" cargo build --locked --features tauri/custom-protocol --bin tikzarium-studio-tauri

TAURI_BIN="${CARGO_TARGET_DIR:-$WS/apps/tikzarium-studio-tauri/src-tauri/target}/debug/tikzarium-studio-tauri"
if [ -x "$TAURI_BIN" ]; then
  sha256sum "$TAURI_BIN" > "$ART/binary.sha256"
  echo "TAURI_BIN=$TAURI_BIN ($(cat "$ART/binary.sha256"))"
else
  echo "ERROR: built Tauri binary not found at $TAURI_BIN" >&2
  echo "tauri_binary_missing=1" >> "$ART/exit_codes.txt"
  FAILURES=$((FAILURES + 1))
fi

# 4. Tauri Linux/Xvfb startup observation
if [ "$SKIP_XVFB" -eq 0 ] && [ -x "$TAURI_BIN" ]; then
  XDG_DIR="${SANDBOX_TMP:-/ext/ruser/sandbox/tmp}/xdg-$JOB_ID"
  rm -rf "$XDG_DIR"
  mkdir -p "$XDG_DIR"
  chmod 700 "$XDG_DIR"

  run_xvfb_startup() {
    export LIBGL_ALWAYS_SOFTWARE=1
    export WEBKIT_DISABLE_DMABUF_RENDERER=1
    export GDK_BACKEND=x11
    export XDG_RUNTIME_DIR="$XDG_DIR"
    xvfb-run -a -s '-screen 0 1366x768x24 +extension GLX +render -noreset' dbus-run-session -- bash -euo pipefail -c '
      openbox --sm-disable > "'"$ART"'/openbox.log" 2>&1 &
      wm_pid=$!
      trap "kill $wm_pid 2>/dev/null || true" EXIT
      for i in $(seq 1 50); do wmctrl -m >/dev/null 2>&1 && break; sleep 0.1; done
      python3 "'"$WS"'/scripts/qa_tauri_startup.py" \
        --app "'"$TAURI_BIN"'" \
        --out "'"$ART"'/startup" \
        --source-sha "'"$SOURCE_SHA"'"
    '
  }
  run_step "tauri_xvfb_startup" "tauri-xvfb-startup.log" run_xvfb_startup

  run_xvfb_viewports() {
    export LIBGL_ALWAYS_SOFTWARE=1
    export WEBKIT_DISABLE_DMABUF_RENDERER=1
    export GDK_BACKEND=x11
    export XDG_RUNTIME_DIR="$XDG_DIR"
    xvfb-run -a -s '-screen 0 1440x900x24 +extension GLX +render -noreset' dbus-run-session -- bash -euo pipefail -c '
      openbox --sm-disable > "'"$ART"'/openbox-viewports.log" 2>&1 &
      wm_pid=$!
      trap "kill $wm_pid 2>/dev/null || true" EXIT
      for i in $(seq 1 50); do wmctrl -m >/dev/null 2>&1 && break; sleep 0.1; done
      python3 "'"$WS"'/scripts/qa_tauri_ui_viewports.py" \
        --app "'"$TAURI_BIN"'" \
        --out "'"$ART"'/viewports" \
        --source-sha "'"$SOURCE_SHA"'" \
        --viewports "1180x680,1366x768,1024x640"
    '
  }
  run_step "tauri_xvfb_viewports" "tauri-xvfb-viewports.log" run_xvfb_viewports
  rm -rf "$XDG_DIR"
fi

# 5. TeX/CLI smoke & PDF audit
cd "$WS"
run_step "cli_doctor" "cli-doctor.log" cargo run --locked -p tikzarium-cli -- doctor
run_step "cli_build_quickstart" "cli-build-quickstart.log" cargo run --locked -p tikzarium-cli -- build examples/quickstart.tex "$ART/quickstart.pdf" --log "$ART/quickstart.tex.log"
run_step "cli_build_cyrillic" "cli-build-cyrillic.log" cargo run --locked -p tikzarium-cli -- build examples/cyrillic.tex "$ART/cyrillic.pdf" --log "$ART/cyrillic.tex.log"
run_step "cli_build_fontspec_math" "cli-build-fontspec-math.log" cargo run --locked -p tikzarium-cli -- build examples/fontspec-cyrillic-math.tex "$ART/fontspec-cyrillic-math.pdf" --log "$ART/fontspec-cyrillic-math.tex.log"

{
  for f in quickstart.pdf cyrillic.pdf fontspec-cyrillic-math.pdf; do
    if [ -f "$ART/$f" ]; then
      echo "=== PDF AUDIT: $f ==="
      echo "BYTES=$(wc -c < "$ART/$f")"
      pdfinfo "$ART/$f" || true
      echo "--- pdffonts ---"
      pdffonts "$ART/$f" || true
      echo "--- pdftotext ---"
      pdftotext "$ART/$f" - || true
    else
      echo "=== PDF MISSING: $f ==="
    fi
  done
} > "$ART/pdf-audit.log" 2>&1

# 6. Artifact integrity manifest
cd "$ART"
rm -f manifest.sha256 manifest-verify.log
find . -type f ! -name 'manifest.sha256' | sed 's|^\./||' | sort | xargs sha256sum > manifest.sha256
sha256sum -c manifest.sha256 > manifest-verify.log 2>&1

echo "=== SUMMARY EXIT CODES ==="
cat "$ART/exit_codes.txt"
echo "FAILURES=$FAILURES"

if [ "$FAILURES" -ne 0 ]; then
  exit 1
fi
