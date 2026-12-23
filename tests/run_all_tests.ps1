<#
.SYNOPSIS
    Full CI-parity test and quality runner for Windows, the counterpart of run_all_tests.sh.

.DESCRIPTION
    Stops at the first failing stage, with exit code 1:
      1. Rust formatting             cargo fmt --all --check
      2. Frontend lint and tests     oxlint, Vitest (unit tests and i18n parity)
      3. Frontend production build   tsc -b && vite build
      4. Clippy                      cargo clippy --workspace --all-targets --all-features -D warnings
      5. Rust workspace tests        cargo nextest (falls back to cargo test --test-threads=1)
      6. Desktop smoke test          on its own only with -Fast; stage 5 includes it otherwise
      7. Script syntax               bash -n (Git Bash) and the PowerShell parser

    GStreamer and the vcpkg libraries are found the way the CI job sets them up. A git worktree
    without its own vcpkg_installed uses the one of the main checkout. Audio tests run without a
    sound device, as on CI; set AURALUNE_HEADLESS_AUDIO=0 to play through the real one.

    Works in Windows PowerShell 5.1 and PowerShell 7. Keep this file ASCII: 5.1 reads a file
    without a byte order mark in the system code page.

.PARAMETER Fix
    Format the Rust code before the checks.
.PARAMETER Fast
    Skip the Rust workspace tests and run only the desktop smoke test.
.PARAMETER Bundle
    Also build the NSIS installer and verify it, like the release job.
.PARAMETER Help
    Show the usage.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File tests\run_all_tests.ps1 -Fix
#>
param(
    [switch]$Fix,
    [switch]$Fast,
    [switch]$Bundle,
    [switch]$Help,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Rest
)

$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

function Show-Usage {
    Write-Host "Aura-Lune - CI-parity verification for Windows" -ForegroundColor Magenta
    Write-Host ""
    Write-Host "  .\tests\run_all_tests.ps1           Run the full suite"
    Write-Host "  .\tests\run_all_tests.ps1 -Fix      Format the Rust code first"
    Write-Host "  .\tests\run_all_tests.ps1 -Fast     Skip the Rust workspace tests (audio), keep the smoke test"
    Write-Host "  .\tests\run_all_tests.ps1 -Bundle   Also build and verify the NSIS installer"
    Write-Host "  .\tests\run_all_tests.ps1 -Help     Show this message"
    Write-Host ""
    Write-Host "The bash spellings (--fix, --fast, --bundle, --help) work too."
}

# The flags of run_all_tests.sh, so both scripts take the same arguments.
foreach ($arg in $Rest) {
    switch ($arg) {
        "--fix" { $Fix = $true }
        { $_ -in "--fast", "--quick" } { $Fast = $true }
        "--bundle" { $Bundle = $true }
        { $_ -in "--help", "-h" } { $Help = $true }
        default {
            Write-Host "Unknown option: $arg" -ForegroundColor Red
            Show-Usage
            exit 1
        }
    }
}
if ($Help) {
    Show-Usage
    exit 0
}

$Results = New-Object System.Collections.ArrayList

function Invoke-Checked {
    <# Runs a program and throws when it fails: PowerShell itself ignores exit codes. #>
    param([string]$Program, [string[]]$Arguments, [string]$Hint)
    # With Stop, redirecting this script's output would turn the first stderr line into an error.
    $ErrorActionPreference = "Continue"
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) {
        $message = "'$Program $($Arguments -join ' ')' failed with exit code $LASTEXITCODE."
        if ($Hint) { $message += "`n   $Hint" }
        throw $message
    }
}

function Invoke-Stage {
    param([string]$Label, [string]$Name, [scriptblock]$Body)
    Write-Host "[$Label] $Name..." -ForegroundColor Blue
    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    & $Body
    $seconds = [int]$watch.Elapsed.TotalSeconds
    [void]$Results.Add([pscustomobject]@{ Name = $Name; State = "PASSED"; Note = "${seconds}s" })
    Write-Host "OK: $Name (${seconds}s)" -ForegroundColor Green
    Write-Host ""
}

function Skip-Stage {
    param([string]$Label, [string]$Name, [string]$Reason)
    Write-Host "[$Label] $Name skipped: $Reason" -ForegroundColor Yellow
    Write-Host ""
    [void]$Results.Add([pscustomobject]@{ Name = $Name; State = "SKIPPED"; Note = $Reason })
}

function Get-MainCheckout {
    <# Folder of the main checkout, which differs from $RootDir inside a git worktree. #>
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return $null }
    $commonDir = & git -C $RootDir rev-parse --path-format=absolute --git-common-dir
    if ($LASTEXITCODE -ne 0 -or -not $commonDir) { return $null }
    return Split-Path -Parent $commonDir
}

function Find-VcpkgInstalled {
    <# First vcpkg_installed folder that holds both DSP libraries. #>
    param([string]$Triplet)
    $candidates = @($env:VCPKG_INSTALLED_DIR, (Join-Path $RootDir "vcpkg_installed"))
    $main = Get-MainCheckout
    if ($main) { $candidates += Join-Path $main "vcpkg_installed" }
    if ($env:VCPKG_ROOT) { $candidates += Join-Path $env:VCPKG_ROOT "installed" }
    foreach ($dir in $candidates) {
        if (-not $dir) { continue }
        $include = Join-Path $dir "$Triplet\include"
        if ((Test-Path (Join-Path $include "soundtouch\SoundTouch.h")) -and (Test-Path (Join-Path $include "rubberband"))) {
            return (Resolve-Path $dir).Path
        }
    }
    return $null
}

function Find-GitBash {
    <# Git's own bash. A plain "bash" is often the WSL launcher in System32. #>
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return $null }
    $dir = & git --exec-path
    while ($dir) {
        $bash = Join-Path $dir "bin\bash.exe"
        if ((Test-Path $bash) -and (Test-Path (Join-Path $dir "cmd\git.exe"))) { return $bash }
        $dir = Split-Path -Parent $dir
    }
    return $null
}

function Initialize-BuildEnvironment {
    foreach ($tool in "cargo", "node", "npm.cmd") {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
            throw "'$tool' was not found on PATH. See the Windows section of DEVELOPMENT.md."
        }
    }
    if (-not (Test-Path (Join-Path $RootDir "node_modules"))) {
        throw "Frontend dependencies are missing. Run: npm install"
    }

    $gst = $env:GSTREAMER_1_0_ROOT_MSVC_X86_64
    if (-not $gst) { $gst = "C:\gstreamer\1.0\msvc_x86_64" }
    $pkgConfig = Join-Path $gst "lib\pkgconfig"
    if (-not (Test-Path (Join-Path $pkgConfig "gstreamer-1.0.pc"))) {
        throw "The GStreamer MSVC development files were not found in $gst. Run packaging\windows\install-gstreamer.ps1 as administrator, or set GSTREAMER_1_0_ROOT_MSVC_X86_64."
    }

    if (-not $env:VCPKG_DEFAULT_TRIPLET) { $env:VCPKG_DEFAULT_TRIPLET = "x64-windows" }
    if (-not $env:VCPKGRS_TRIPLET) { $env:VCPKGRS_TRIPLET = $env:VCPKG_DEFAULT_TRIPLET }
    $vcpkg = Find-VcpkgInstalled $env:VCPKGRS_TRIPLET
    if (-not $vcpkg) {
        throw "Rubber Band and SoundTouch were not found. Run: & `"`$env:VCPKG_ROOT\vcpkg.exe`" install --triplet $env:VCPKGRS_TRIPLET"
    }

    $env:GSTREAMER_1_0_ROOT_MSVC_X86_64 = $gst
    $env:VCPKG_INSTALLED_DIR = $vcpkg
    $env:PKG_CONFIG_PATH = (@($pkgConfig, $env:PKG_CONFIG_PATH) | Where-Object { $_ }) -join ";"
    $env:PATH = "$(Join-Path $gst 'bin');$(Join-Path $vcpkg "$env:VCPKGRS_TRIPLET\bin");$env:PATH"
    if (-not $env:GST_DEBUG) { $env:GST_DEBUG = "2" }
    if (-not $env:AURALUNE_HEADLESS_AUDIO) { $env:AURALUNE_HEADLESS_AUDIO = "1" }

    Write-Host "GStreamer: $gst"
    Write-Host "vcpkg:     $vcpkg"
    Write-Host ""
}

function Test-ScriptSyntax {
    $bash = Find-GitBash
    if (-not $bash) { throw "Git Bash was not found, so the shell scripts cannot be checked. Install Git for Windows." }
    $shellScripts = @(Get-Item (Join-Path $RootDir "install.sh")) +
        @(Get-ChildItem (Join-Path $RootDir "packaging"), (Join-Path $RootDir "tests") -Recurse -Filter "*.sh")
    foreach ($script in $shellScripts) {
        Invoke-Checked $bash @("-n", $script.FullName)
    }

    $psScripts = @(Get-ChildItem (Join-Path $RootDir "packaging"), (Join-Path $RootDir "tests") -Recurse -Filter "*.ps1")
    foreach ($script in $psScripts) {
        $tokens = $null
        $errors = $null
        [void][System.Management.Automation.Language.Parser]::ParseFile($script.FullName, [ref]$tokens, [ref]$errors)
        if ($errors.Count -gt 0) {
            throw "$($script.FullName):$($errors[0].Extent.StartLineNumber): $($errors[0].Message)"
        }
    }
    Write-Host "$($shellScripts.Count) shell and $($psScripts.Count) PowerShell scripts parsed."
}

function Build-Installer {
    $gstDir = Join-Path $RootDir "src-tauri\resources\gstreamer"
    & (Join-Path $RootDir "packaging\windows\stage-deps.ps1") -GstRoot $env:GSTREAMER_1_0_ROOT_MSVC_X86_64 `
        -VcpkgBin (Join-Path $env:VCPKG_INSTALLED_DIR "$env:VCPKGRS_TRIPLET\bin") -OutDir $gstDir

    # A file, because Windows PowerShell drops the quotes of inline JSON. Same content as the release job.
    $config = Join-Path ([System.IO.Path]::GetTempPath()) "auralune-bundle-$PID.json"
    $json = '{"bundle":{"resources":{"resources/gstreamer/bin/*.dll":"./","resources/gstreamer/lib":"gstreamer/lib","resources/gstreamer/libexec":"gstreamer/libexec"}}}'
    [System.IO.File]::WriteAllText($config, $json)
    try {
        Invoke-Checked "npm.cmd" @("run", "tauri", "build", "--", "--bundles", "nsis", "--config", $config)
    }
    finally {
        Remove-Item $config -Force -ErrorAction SilentlyContinue
    }
    & (Join-Path $RootDir "packaging\windows\verify-bundle.ps1") -ExePath (Join-Path $RootDir "target\release\auralune-desktop.exe") -GstDir $gstDir
}

# Changes to $env: outlive a script in the calling terminal, so they are undone at the end.
$changedVariables = "PATH", "PKG_CONFIG_PATH", "GSTREAMER_1_0_ROOT_MSVC_X86_64", "VCPKG_INSTALLED_DIR",
    "VCPKG_DEFAULT_TRIPLET", "VCPKGRS_TRIPLET", "GST_DEBUG", "AURALUNE_HEADLESS_AUDIO"
$savedEnvironment = @{}
foreach ($name in $changedVariables) { $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name) }

$total = [System.Diagnostics.Stopwatch]::StartNew()
$exitCode = 0
Push-Location $RootDir
try {
    Write-Host "=== Aura-Lune - CI-parity verification for Windows ===" -ForegroundColor Magenta
    Initialize-BuildEnvironment
    # Drop build output that newer builds have replaced
    & node scripts/clean-old-builds.mjs

    if ($Fix) {
        Write-Host "Formatting the Rust code (cargo fmt --all)..." -ForegroundColor Yellow
        Invoke-Checked "cargo" @("fmt", "--all")
        Write-Host ""
    }

    Invoke-Stage "1/7" "Rust formatting" {
        Invoke-Checked "cargo" @("fmt", "--all", "--check") "Run: cargo fmt --all"
    }
    # npm.cmd, not npm: that is npm.ps1 here, which an execution policy can block.
    Invoke-Stage "2/7" "Frontend lint and tests" {
        Invoke-Checked "npm.cmd" @("run", "lint") "Run: npm run lint"
        Invoke-Checked "npm.cmd" @("test") "Run: npm test"
    }
    Invoke-Stage "3/7" "Frontend type check and production build" {
        Invoke-Checked "npm.cmd" @("run", "build") "Run: npm run build"
    }
    Invoke-Stage "4/7" "Rust Clippy" {
        Invoke-Checked "cargo" @("clippy", "--workspace", "--all-targets", "--all-features", "--", "-D", "warnings") "CI allows no warnings."
    }

    if ($Fast) {
        Skip-Stage "5/7" "Rust workspace tests" "fast mode"
        Invoke-Stage "6/7" "Desktop smoke test" {
            Invoke-Checked "cargo" @("test", "-p", "auralune-desktop", "--test", "desktop_smoke_test", "--", "--nocapture")
        }
    }
    else {
        Invoke-Stage "5/7" "Rust workspace tests" {
            # .config/nextest.toml runs the engine tests one at a time, or a few at once without a sound device.
            $nextestProfile = if ($env:AURALUNE_HEADLESS_AUDIO -eq "1") { "windows-headless" } else { "default" }
            if (Get-Command cargo-nextest -ErrorAction SilentlyContinue) {
                Invoke-Checked "cargo" @("nextest", "run", "--workspace", "--all-features", "--profile", $nextestProfile)
            }
            else {
                Write-Host "cargo-nextest not found (cargo install cargo-nextest --locked): using single-threaded cargo test." -ForegroundColor Yellow
                Invoke-Checked "cargo" @("test", "--workspace", "--all-features", "--", "--test-threads=1")
            }
        }
        [void]$Results.Add([pscustomobject]@{ Name = "Desktop smoke test"; State = "PASSED"; Note = "part of the workspace tests" })
        Write-Host "[6/7] Desktop smoke test already ran as part of stage 5." -ForegroundColor Green
        Write-Host ""
    }

    Invoke-Stage "7/7" "Script syntax" { Test-ScriptSyntax }

    if ($Bundle) {
        Invoke-Stage "extra" "NSIS installer" { Build-Installer }
    }
}
catch {
    $exitCode = 1
    Write-Host ""
    Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
}
finally {
    Pop-Location
    foreach ($name in $changedVariables) { [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name]) }
}

Write-Host ""
foreach ($result in $Results) {
    $color = if ($result.State -eq "PASSED") { "Cyan" } else { "Yellow" }
    Write-Host ("  {0,-42} [{1}]  {2}" -f $result.Name, $result.State, $result.Note) -ForegroundColor $color
}
$seconds = [int]$total.Elapsed.TotalSeconds
if ($exitCode -ne 0) {
    Write-Host "=== Checks failed after ${seconds}s ===" -ForegroundColor Red
}
elseif ($Fast) {
    Write-Host "=== Fast checks passed (${seconds}s). Run without -Fast before you finish. ===" -ForegroundColor Green
}
else {
    Write-Host "=== All checks passed (${seconds}s) ===" -ForegroundColor Green
}
exit $exitCode
