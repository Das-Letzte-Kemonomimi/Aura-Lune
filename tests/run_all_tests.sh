#!/usr/bin/env bash
# ==============================================================================
# Aura-Lune (Kitsune Player) — Full CI/CD Parity Test & Quality Runner
# ==============================================================================
# Mirrors all verification jobs from .github/workflows/ci.yml:
# 1. Rust Canonical Code Formatting (cargo fmt --all --check)
# 2. Frontend TypeScript & Production Vite Build (tsc -b && vite build)
# 3. Frontend Linting (oxlint) & Vitest Suite (Unit + i18n parity), in the background during stage 4
# 4. Strict Clippy Analysis (cargo clippy --workspace --all-targets --all-features -D warnings), then compiling the Rust tests
# 5. Rust Workspace Tests with GST_DEBUG=2 (cargo nextest; falls back to cargo test --test-threads=1)
# 6. Desktop Backend Smoke Integration Test (desktop_smoke_test, separate only in --fast)
# 7. Shell Script Syntax Validation (bash -n on install.sh, packaging/, tests/)
# Optional: --bundle to test full Tauri AppImage build locally (publish-dev-release parity)
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${ROOT_DIR}"

BOLD="\033[1m"
GREEN="\033[1;32m"
BLUE="\033[1;34m"
PURPLE="\033[1;35m"
CYAN="\033[1;36m"
YELLOW="\033[1;33m"
RED="\033[1;31m"
RESET="\033[0m"

RUN_BUNDLE=false
AUTO_FIX=false
FAST_MODE=false

show_help() {
    echo -e "${PURPLE}🌸 Aura-Lune — CI/CD Parity Verification Runner${RESET}"
    cat <<'EOF'

Usage:
  ./tests/run_all_tests.sh            Run full CI/CD test and quality suite
  ./tests/run_all_tests.sh --fix      Automatically format Rust code before running checks
  ./tests/run_all_tests.sh --bundle   Also test AppImage bundling (mirrors CI dev release job)
  ./tests/run_all_tests.sh --fast     Fast mode: run format, lint, typecheck, clippy (skips audio tests)
  ./tests/run_all_tests.sh --help     Show this help message

EOF
}

for arg in "$@"; do
    case "$arg" in
        --bundle|--appimage) RUN_BUNDLE=true ;;
        --fix) AUTO_FIX=true ;;
        --fast|--quick) FAST_MODE=true ;;
        --help|-h)
            show_help
            exit 0
            ;;
        *)
            echo -e "${RED}Unknown option: $arg${RESET}"
            show_help
            exit 1
            ;;
    esac
done

# Name and seconds of every finished stage, for the summary at the end.
STAGE_NAMES=()
STAGE_SECONDS=()
record_stage() {
    STAGE_NAMES+=("$1")
    STAGE_SECONDS+=("$2")
}

fail() { # message hint
    echo -e "${RED}❌ FAILED: $1${RESET}"
    echo -e "${YELLOW}👉 $2${RESET}"
    exit 1
}

run_stage() { # label name failure-message hint command...
    local label="$1" name="$2" failure="$3" hint="$4" started=$SECONDS
    shift 4
    echo -e "${BLUE}[${label}] ${name}...${RESET}"
    "$@" || fail "$failure" "$hint"
    echo -e "${GREEN}✓ ${name} passed.${RESET}"
    record_stage "$name" $((SECONDS - started))
    echo ""
}

# Stage 3 runs in the background and writes its log and duration here.
FRONTEND_DIR="$(mktemp -d)"
FRONTEND_PID=""
clean_up() {
    # The whole process group: npm starts oxlint and the Vitest workers as children.
    if [[ -n "$FRONTEND_PID" ]]; then
        kill -- "-${FRONTEND_PID}" 2>/dev/null || true
    fi
    rm -rf "$FRONTEND_DIR"
}
trap clean_up EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo -e "${PURPLE}🌸 ========================================================== 🌸${RESET}"
echo -e "${BOLD}       Aura-Lune — Full CI/CD Parity Verification Suite        ${RESET}"
echo -e "${CYAN}   Strict CI Mirror: cargo fmt • oxlint • vitest • clippy -D   ${RESET}"
echo -e "${PURPLE}🌸 ========================================================== 🌸${RESET}"
echo ""

# Drop build output that newer builds have replaced
node scripts/clean-old-builds.mjs

# Pre-flight check: Auto-format if requested
if [[ "$AUTO_FIX" == true ]]; then
    echo -e "${YELLOW}🔧 Auto-fix enabled: Formatting Rust code with 'cargo fmt --all'...${RESET}"
    cargo fmt --all
    echo ""
fi

run_stage "1/7" "Formatting (cargo fmt --all --check)" \
    "Rust code formatting mismatch detected!" "Run: cargo fmt --all to automatically fix." \
    cargo fmt --all --check

# Not in the background: it rewrites dist/, which the Tauri crate reads while it compiles.
run_stage "2/7" "TypeScript & Production Vite Build" \
    "TypeScript compilation or Vite bundling failed!" "Run: npm run build to view compiler diagnostics." \
    npm run build

# Stage 3: Frontend Linting (oxlint) & Unit/Localization Tests (Vitest)
# Runs while the Rust code compiles, and ends before the timing-sensitive audio tests start.
echo -e "${BLUE}[3/7] Starting Frontend Linting (oxlint) & Vitest Test Suite in the background...${RESET}"
echo ""
LINT_FAILED=10
VITEST_FAILED=11
set -m # Gives the background job its own process group, so clean_up can stop all of it.
(
    trap - EXIT INT TERM
    started=$SECONDS
    npm run lint || exit "$LINT_FAILED"
    npm test || exit "$VITEST_FAILED"
    echo $((SECONDS - started)) >"${FRONTEND_DIR}/seconds"
) >"${FRONTEND_DIR}/log" 2>&1 </dev/null &
FRONTEND_PID=$!
set +m

run_stage "4/7" "Rust Clippy (--all-targets -D warnings)" \
    "Clippy reported warnings under -D warnings!" "CI enforces 0 warnings across all targets and features." \
    cargo clippy --workspace --all-targets --all-features -- -D warnings

if [[ "$FAST_MODE" == false ]]; then
    export GST_DEBUG="${GST_DEBUG:-2}"
    # Same runner as CI: .config/nextest.toml keeps the tests that share the sound device or wait
    # on real timers in the `serial` group and runs the rest in parallel.
    if cargo nextest --version >/dev/null 2>&1; then
        TEST_CMD=(cargo nextest run --workspace --all-features)
        COMPILE_CMD=("${TEST_CMD[@]}" --no-run)
    else
        echo -e "${YELLOW}cargo-nextest not found (cargo install cargo-nextest --locked): falling back to single-threaded cargo test.${RESET}"
        TEST_CMD=(cargo test --workspace --all-features -- --test-threads=1)
        COMPILE_CMD=(cargo test --workspace --all-features --no-run)
    fi
    run_stage "4/7" "Compiling the Rust Tests" \
        "The Rust tests did not compile!" "Run: ${COMPILE_CMD[*]} to inspect." \
        "${COMPILE_CMD[@]}"
fi

# Stage 3, second half: collect the background result
echo -e "${BLUE}[3/7] Waiting for Frontend Linting (oxlint) & Vitest Test Suite...${RESET}"
FRONTEND_STATUS=0
wait "$FRONTEND_PID" || FRONTEND_STATUS=$?
FRONTEND_PID=""
cat "${FRONTEND_DIR}/log"
if [[ "$FRONTEND_STATUS" -eq "$LINT_FAILED" ]]; then
    fail "Frontend linter (oxlint) reported diagnostics!" "Run: npm run lint to inspect."
elif [[ "$FRONTEND_STATUS" -ne 0 ]]; then
    fail "Vitest test suite failed!" "Run: npm test to inspect failed tests."
fi
echo -e "${GREEN}✓ Frontend lint, unit tests, and i18n parity passed (100% green).${RESET}"
record_stage "Frontend Lint & Vitest Suite (in background)" "$(<"${FRONTEND_DIR}/seconds")"
echo ""

# The workspace tests include the desktop smoke test, so it only runs on its own in --fast mode.
if [[ "$FAST_MODE" == true ]]; then
    echo -e "${YELLOW}[5/7] Fast mode enabled: Skipping full audio engine test suite.${RESET}"
    echo ""
    SMOKE_CMD=(cargo test -p auralune-desktop --test desktop_smoke_test -- --nocapture)
    run_stage "6/7" "Desktop Smoke Test" \
        "Desktop smoke test failed!" "Run: ${SMOKE_CMD[*]} to debug." \
        "${SMOKE_CMD[@]}"
else
    run_stage "5/7" "Rust Workspace Tests" \
        "Cargo workspace test suite reported failures!" "Run: GST_DEBUG=2 ${TEST_CMD[*]} to debug." \
        "${TEST_CMD[@]}"
    echo -e "${GREEN}[6/7] Desktop smoke test already ran as part of stage 5.${RESET}"
    echo ""
fi

# `|| return`: errexit is off inside a command that run_stage checks.
check_shell_scripts() {
    local script
    while IFS= read -r -d '' script; do
        bash -n "$script" || return
    done < <(find install.sh packaging tests -name '*.sh' -print0)
}
run_stage "7/7" "Shell Scripts Syntax Validation" \
    "A shell script has a syntax error!" "Run: bash -n <file> to inspect." \
    check_shell_scripts

# Matches CI publish-dev-release
if [[ "$RUN_BUNDLE" == true ]]; then
    run_stage "Optional" "Tauri AppImage Packaging" \
        "Tauri AppImage packaging failed!" \
        "Check if libayatana-appindicator3-dev, librsvg2-dev, and libfuse2 are installed." \
        npm run tauri build -- --bundles appimage
fi

echo -e "${GREEN}🌸 ========================================================== 🌸${RESET}"
echo -e "${BOLD}${GREEN}  ✓ ALL CI/CD PARITY CHECKS PASSED! (${SECONDS}s)               ${RESET}"
for i in "${!STAGE_NAMES[@]}"; do
    printf "${CYAN}  %-46s [PASSED] %4ds${RESET}\n" "${STAGE_NAMES[$i]}" "${STAGE_SECONDS[$i]}"
done
if [[ "$FAST_MODE" == true ]]; then
    echo -e "${YELLOW}  Rust Workspace Tests: skipped (--fast). Run without it before you finish.${RESET}"
fi
echo -e "${BOLD}${GREEN}  The codebase is in a clean, commit-ready state.             ${RESET}"
echo -e "${GREEN}🌸 ========================================================== 🌸${RESET}"
echo ""
