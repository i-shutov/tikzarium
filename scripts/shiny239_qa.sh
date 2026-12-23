#!/usr/bin/env bash
set -euo pipefail

# Reproducible TikZarium Studio QA runner for shiny239 (/ext/ruser/sandbox).
# Usage:
#   scripts/shiny239_qa.sh [--workspace DIR] [--job-id ID] [--source-sha SHA40]
#                          [--mode full|frontend|rust-shared|tauri]
#                          [--force-npm-ci] [--reuse-dist] [--skip-xvfb]

WS="/ext/ruser/sandbox/workspace/tikzarium"
JOB_ID="tikzarium-qa-$(date +%Y%m%d-%H%M%S)"
SOURCE_SHA=""
MODE="full"
FORCE_NPM_CI=0
REUSE_DIST=0
SKIP_XVFB=0

require_arg() {
  if [ "$1" -lt 2 ]; then
    echo "ERROR: option '$2' requires a value" >&2
    exit 2
  fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --workspace)
      require_arg $# "$1"
      WS="$2"
      shift 2
      ;;
    --job-id)
      require_arg $# "$1"
      JOB_ID="$2"
      shift 2
      ;;
    --source-sha)
      require_arg $# "$1"
      SOURCE_SHA="$2"
      shift 2
      ;;
    --mode)
      require_arg $# "$1"
      MODE="$2"
      shift 2
      ;;
    --force-npm-ci)
      FORCE_NPM_CI=1
      shift
      ;;
    --reuse-dist)
      REUSE_DIST=1
      shift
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

case "$MODE" in
  full|frontend|rust-shared|tauri) ;;
  *)
    echo "ERROR: invalid --mode '$MODE' (expected full|frontend|rust-shared|tauri)" >&2
    exit 2
    ;;
esac

if [ -f /ext/ruser/sandbox/env-tikzarium.sh ]; then
  # shellcheck disable=SC1091
  source /ext/ruser/sandbox/env-tikzarium.sh
elif [ -f /ext/ruser/sandbox/env.sh ]; then
  # shellcheck disable=SC1091
  source /ext/ruser/sandbox/env.sh
fi

export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
export CARGO_INCREMENTAL="${CARGO_INCREMENTAL:-0}"
export CARGO_PROFILE_DEV_DEBUG="${CARGO_PROFILE_DEV_DEBUG:-0}"
export CARGO_PROFILE_TEST_DEBUG="${CARGO_PROFILE_TEST_DEBUG:-0}"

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
echo "MODE=$MODE"
echo "WORKSPACE=$WS"
echo "SOURCE_SHA=$SOURCE_SHA"
echo "CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-<default>}"
echo "CARGO_INCREMENTAL=$CARGO_INCREMENTAL CARGO_PROFILE_DEV_DEBUG=$CARGO_PROFILE_DEV_DEBUG CARGO_PROFILE_TEST_DEBUG=$CARGO_PROFILE_TEST_DEBUG CARGO_BUILD_JOBS=$CARGO_BUILD_JOBS"
echo "HOST=$(hostname) $(uname -r)"
echo "RUSTC=$(rustc -V)"
echo "CARGO=$(cargo -V)"
echo "NODE=$(node -v) NPM=$(npm -v)"
echo "XELATEX=$(xelatex --version | head -n 1)"

FAILURES=0
LAST_STEP_RC=0

run_step() {
  local name="$1"
  local logfile="$2"
  shift 2
  echo ">>> STEP $name"
  set +e
  "$@" > "$ART/$logfile" 2>&1
  local rc=$?
  set -e
  LAST_STEP_RC=$rc
  echo "$name=$rc" >> "$ART/exit_codes.txt"
  echo "<<< STEP $name exit=$rc (log: $logfile)"
  if [ "$rc" -ne 0 ]; then
    FAILURES=$((FAILURES + 1))
  fi
  return 0
}

smart_npm_ci() (
  set -euo pipefail
  local lock_sha
  lock_sha="$(sha256sum package-lock.json | awk '{print $1}')"
  test -n "$lock_sha"
  if [ "$FORCE_NPM_CI" -eq 0 ] \
    && [ -f node_modules/.package-lock.sha256 ] \
    && [ "$(cat node_modules/.package-lock.sha256)" = "$lock_sha" ] \
    && [ -x node_modules/.bin/tsx ] \
    && [ -x node_modules/.bin/tsc ] \
    && [ -x node_modules/.bin/vite ]; then
    echo "SKIP_NPM_CI: node_modules matches package-lock.json ($lock_sha)"
    exit 0
  fi
  npm ci --no-audit --no-fund
  printf '%s\n' "$lock_sha" > node_modules/.package-lock.sha256
)

# 1. Frontend (apps/tikzarium-studio-tauri)
if [ "$MODE" = "full" ] || [ "$MODE" = "frontend" ]; then
  cd "$WS/apps/tikzarium-studio-tauri"
  run_step "frontend_npm_ci" "frontend-npm-ci.log" smart_npm_ci
  run_step "frontend_test" "frontend-test.log" npm test
  run_step "frontend_lint" "frontend-lint.log" npm run lint
  run_step "frontend_build" "frontend-build.log" npm run build
  FRONTEND_BUILD_RC=$LAST_STEP_RC
  if [ "$FRONTEND_BUILD_RC" -eq 0 ] \
    && [ -x /ext/ruser/sandbox/tools/py-playwright/bin/python ] \
    && [ -f "$WS/scripts/qa_tauri_playwright_smoke.py" ]; then
    run_playwright_smoke() {
      export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/ext/ruser/sandbox/cache/ms-playwright}"
      /ext/ruser/sandbox/tools/py-playwright/bin/python "$WS/scripts/qa_tauri_playwright_smoke.py" \
        --app-dir "$WS/apps/tikzarium-studio-tauri"
    }
    run_step "frontend_playwright_smoke" "frontend-playwright-smoke.log" run_playwright_smoke
  fi
elif [ "$MODE" = "tauri" ]; then
  if [ "$REUSE_DIST" -eq 1 ] && [ -f "$WS/apps/tikzarium-studio-tauri/dist/index.html" ]; then
    echo "REUSE_DIST: using existing $WS/apps/tikzarium-studio-tauri/dist/index.html"
  else
    cd "$WS/apps/tikzarium-studio-tauri"
    run_step "frontend_npm_ci" "frontend-npm-ci.log" smart_npm_ci
    run_step "frontend_build" "frontend-build.log" npm run build
  fi
fi

# 2. Shared Rust workspace (tikzarium-core, tikzarium-extensions, tikzarium-cli)
if [ "$MODE" = "full" ] || [ "$MODE" = "rust-shared" ]; then
  cd "$WS"
  run_step "rust_shared_fmt" "rust-shared-fmt.log" cargo fmt --all -- --check
  run_step "rust_shared_test" "rust-shared-test.log" cargo test --locked -p tikzarium-core -p tikzarium-extensions -p tikzarium-cli
  run_step "rust_shared_clippy" "rust-shared-clippy.log" cargo clippy --locked -p tikzarium-core -p tikzarium-extensions -p tikzarium-cli --all-targets -- -D warnings
fi

# 3. Tauri Rust host (apps/tikzarium-studio-tauri/src-tauri)
TAURI_BIN="${CARGO_TARGET_DIR:-$WS/apps/tikzarium-studio-tauri/src-tauri/target}/debug/tikzarium-studio-tauri"
if [ "$MODE" = "full" ] || [ "$MODE" = "tauri" ]; then
  cd "$WS/apps/tikzarium-studio-tauri/src-tauri"
  run_step "tauri_rust_fmt" "tauri-rust-fmt.log" cargo fmt --all -- --check
  run_step "tauri_rust_test" "tauri-rust-test.log" cargo test --locked
  run_step "tauri_rust_clippy" "tauri-rust-clippy.log" cargo clippy --locked --all-targets -- -D warnings
  run_step "tauri_rust_build" "tauri-rust-build.log" cargo build --locked --features tauri/custom-protocol --bin tikzarium-studio-tauri
  TAURI_BUILD_RC=$LAST_STEP_RC

  if [ "$TAURI_BUILD_RC" -eq 0 ] && [ -x "$TAURI_BIN" ]; then
    sha256sum "$TAURI_BIN" > "$ART/binary.sha256"
    echo "TAURI_BIN=$TAURI_BIN ($(cat "$ART/binary.sha256"))"
  elif [ "$TAURI_BUILD_RC" -eq 0 ]; then
    echo "ERROR: built Tauri binary not found at $TAURI_BIN" >&2
    echo "tauri_binary_missing=1" >> "$ART/exit_codes.txt"
    FAILURES=$((FAILURES + 1))
  else
    echo "SKIP_XVFB: tauri_rust_build failed (rc=$TAURI_BUILD_RC); refusing stale binary" >&2
  fi

  # 4. Tauri Linux/Xvfb startup observation
  if [ "$SKIP_XVFB" -eq 0 ] && [ "$TAURI_BUILD_RC" -eq 0 ] && [ -x "$TAURI_BIN" ]; then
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
fi

# 5. TeX/CLI smoke & PDF audit (build CLI once, invoke binary directly only if build succeeded)
if [ "$MODE" = "full" ] || [ "$MODE" = "rust-shared" ]; then
  cd "$WS"
  CLI_BIN="${CARGO_TARGET_DIR:-$WS/target}/debug/tikzarium-cli"
  run_step "cli_build_bin" "cli-build-bin.log" cargo build --locked -p tikzarium-cli --bin tikzarium-cli
  CLI_BUILD_RC=$LAST_STEP_RC
  if [ "$CLI_BUILD_RC" -eq 0 ] && [ -x "$CLI_BIN" ]; then
    run_step "cli_doctor" "cli-doctor.log" "$CLI_BIN" doctor
    run_step "cli_build_quickstart" "cli-build-quickstart.log" "$CLI_BIN" build examples/quickstart.tex "$ART/quickstart.pdf" --log "$ART/quickstart.tex.log"
    run_step "cli_build_cyrillic" "cli-build-cyrillic.log" "$CLI_BIN" build examples/cyrillic.tex "$ART/cyrillic.pdf" --log "$ART/cyrillic.tex.log"
    run_step "cli_build_fontspec_math" "cli-build-fontspec-math.log" "$CLI_BIN" build examples/fontspec-cyrillic-math.tex "$ART/fontspec-cyrillic-math.pdf" --log "$ART/fontspec-cyrillic-math.tex.log"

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
  elif [ "$CLI_BUILD_RC" -eq 0 ]; then
    echo "ERROR: built CLI binary not found at $CLI_BIN" >&2
    echo "cli_binary_missing=1" >> "$ART/exit_codes.txt"
    FAILURES=$((FAILURES + 1))
  else
    echo "SKIP_CLI_SMOKE: cli_build_bin failed (rc=$CLI_BUILD_RC); refusing stale binary" >&2
  fi
fi

# 5b. Automatic Cargo target GC for persistent CARGO_TARGET_DIR
if [ "$MODE" != "frontend" ] && [ -n "${CARGO_TARGET_DIR:-}" ] && [ -d "$CARGO_TARGET_DIR" ]; then
  run_step "cargo_target_gc" "cargo-target-gc.log" \
    python3 "$WS/scripts/tools/prune_cargo_target.py" \
      --target-dir "$CARGO_TARGET_DIR" \
      --keep 2 \
      --purge-incremental
fi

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
