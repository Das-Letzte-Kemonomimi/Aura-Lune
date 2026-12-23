//! Pure Windows PowerShell helper script builders and `-EncodedCommand` encoding.
//!
//! All paths and parameters are passed through environment variables so spaces, quotes,
//! brackets, Unicode, and `$` never break command parsing.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;

/// Encodes a PowerShell script as UTF-16LE Base64 for `powershell.exe -EncodedCommand`.
pub fn encode_powershell_utf16le_base64(script: &str) -> String {
    let utf16le: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    BASE64_STANDARD.encode(utf16le)
}

/// PowerShell helper for Windows NSIS updates.
///
/// Waits for `AURALUNE_UPDATE_PID` to exit, runs the installer in passive update mode with
/// auto-relaunch (`/P /UPDATE /R`; without `/R` when
/// `AURALUNE_UPDATE_SKIP_LAUNCH` is `1`, as after a quit), logs progress to `AURALUNE_UPDATE_LOG_PATH`, and deletes
/// the temporary setup executable afterwards.
pub fn build_nsis_update_script() -> &'static str {
    r#"$ErrorActionPreference = 'Stop'
$logPath = $env:AURALUNE_UPDATE_LOG_PATH
$installer = $env:AURALUNE_UPDATE_INSTALLER
$skipLaunch = $env:AURALUNE_UPDATE_SKIP_LAUNCH -eq '1'
$parentPid = 0
[void][int]::TryParse($env:AURALUNE_UPDATE_PID, [ref]$parentPid)

function Write-Log {
    param([string]$Message)
    if ([string]::IsNullOrWhiteSpace($logPath)) { return }
    try {
        $dir = Split-Path -Parent $logPath
        if ($dir -and -not (Test-Path -LiteralPath $dir)) {
            New-Item -ItemType Directory -Force -Path $dir | Out-Null
        }
        $line = "[$(Get-Date -Format 'yyyy-MM-ddTHH:mm:ss.fffZ')] [nsis] $Message"
        Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8
    } catch {}
}

function Wait-ParentExit {
    param([int]$TargetPid, [int]$TimeoutMs)
    if ($TargetPid -le 0) { return }
    $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
    while ([DateTime]::UtcNow -lt $deadline) {
        try {
            $proc = [System.Diagnostics.Process]::GetProcessById($TargetPid)
            if ($proc.HasExited) { return }
            $null = $proc.WaitForExit(200)
        } catch {
            return
        }
    }
    Write-Log "Timed out waiting for PID $TargetPid after $TimeoutMs ms; proceeding anyway."
}

Write-Log "Starting NSIS update helper (PID=$parentPid, installer='$installer')"
if ([string]::IsNullOrWhiteSpace($installer) -or -not (Test-Path -LiteralPath $installer)) {
    Write-Log "Installer file not found: '$installer'"
    exit 1
}

Wait-ParentExit -TargetPid $parentPid -TimeoutMs 60000
Start-Sleep -Milliseconds 500

try {
    $installerArgs = @('/P', '/UPDATE')
    if (-not $skipLaunch) { $installerArgs += '/R' }
    $proc = Start-Process -FilePath $installer -ArgumentList $installerArgs -Wait -PassThru
    Write-Log "NSIS installer exited with code $($proc.ExitCode)"
    $exitCode = $proc.ExitCode
} catch {
    Write-Log "Failed to launch NSIS installer: $($_.Exception.Message)"
    exit 1
} finally {
    for ($attempt = 1; $attempt -le 10; $attempt++) {
        try {
            if (Test-Path -LiteralPath $installer) {
                Remove-Item -LiteralPath $installer -Force -ErrorAction Stop
                Write-Log "Removed temporary installer '$installer'"
            }
            break
        } catch {
            if ($attempt -lt 10) {
                Start-Sleep -Milliseconds 500
            } else {
                Write-Log "Could not remove temporary installer '$installer': $($_.Exception.Message)"
            }
        }
    }
}

exit $exitCode
"#
}

/// PowerShell helper for Windows portable in-place updates.
///
/// Waits for `AURALUNE_UPDATE_PID` to exit and the executable to unlock, moves managed old
/// entries into `AURALUNE_UPDATE_BACKUP_DIR`, moves staged entries into `AURALUNE_UPDATE_EXE_DIR`,
/// preserves all user-owned files, rolls back completely on any failure, cleans up backup/stage
/// directories, and relaunches Auralune. With `AURALUNE_UPDATE_SKIP_LAUNCH` set to `1` (after a
/// quit) it starts nothing, and changes nothing if the app has been opened again.
pub fn build_portable_update_script() -> &'static str {
    r#"$ErrorActionPreference = 'Stop'
$logPath = $env:AURALUNE_UPDATE_LOG_PATH
$exeDir = $env:AURALUNE_UPDATE_EXE_DIR
$stageDir = $env:AURALUNE_UPDATE_STAGE_DIR
$backupDir = $env:AURALUNE_UPDATE_BACKUP_DIR
$exePath = $env:AURALUNE_UPDATE_EXE_PATH
$currentExe = $env:AURALUNE_UPDATE_CURRENT_EXE
$skipLaunch = $env:AURALUNE_UPDATE_SKIP_LAUNCH -eq '1'

$parentPid = 0
[void][int]::TryParse($env:AURALUNE_UPDATE_PID, [ref]$parentPid)

$maxRetries = 20
if ($env:AURALUNE_UPDATE_MAX_RETRIES) { [void][int]::TryParse($env:AURALUNE_UPDATE_MAX_RETRIES, [ref]$maxRetries) }
if ($maxRetries -lt 1) { $maxRetries = 1 }

$retryDelayMs = 250
if ($env:AURALUNE_UPDATE_RETRY_DELAY_MS) { [void][int]::TryParse($env:AURALUNE_UPDATE_RETRY_DELAY_MS, [ref]$retryDelayMs) }
if ($retryDelayMs -lt 10) { $retryDelayMs = 10 }

$unlockTimeoutMs = 15000
if ($env:AURALUNE_UPDATE_UNLOCK_TIMEOUT_MS) { [void][int]::TryParse($env:AURALUNE_UPDATE_UNLOCK_TIMEOUT_MS, [ref]$unlockTimeoutMs) }
if ($unlockTimeoutMs -lt 100) { $unlockTimeoutMs = 100 }

function Write-Log {
    param([string]$Message)
    if ([string]::IsNullOrWhiteSpace($logPath)) { return }
    try {
        $dir = Split-Path -Parent $logPath
        if ($dir -and -not (Test-Path -LiteralPath $dir)) {
            New-Item -ItemType Directory -Force -Path $dir | Out-Null
        }
        $line = "[$(Get-Date -Format 'yyyy-MM-ddTHH:mm:ss.fffZ')] [portable] $Message"
        Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8
    } catch {}
}

function Wait-ParentExit {
    param([int]$TargetPid, [int]$TimeoutMs)
    if ($TargetPid -le 0) { return }
    $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
    while ([DateTime]::UtcNow -lt $deadline) {
        try {
            $proc = [System.Diagnostics.Process]::GetProcessById($TargetPid)
            if ($proc.HasExited) { return }
            $null = $proc.WaitForExit(200)
        } catch {
            return
        }
    }
    Write-Log "Timed out waiting for PID $TargetPid after $TimeoutMs ms; proceeding anyway."
}

function Test-FileUnlocked {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $true }
    $stream = $null
    try {
        $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
        return $true
    } catch {
        return $false
    } finally {
        if ($null -ne $stream) {
            $stream.Close()
            $stream.Dispose()
        }
    }
}

function Wait-FileUnlocked {
    param([string]$Path, [int]$TimeoutMs)
    $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (Test-FileUnlocked -Path $Path) { return $true }
        Start-Sleep -Milliseconds 150
    }
    return (Test-FileUnlocked -Path $Path)
}

function Move-WithRetry {
    param([string]$Source, [string]$Destination, [int]$Attempts, [int]$DelayMs)
    $lastErr = $null
    for ($i = 1; $i -le $Attempts; $i++) {
        try {
            Move-Item -LiteralPath $Source -Destination $Destination -Force -ErrorAction Stop
            return
        } catch {
            $lastErr = $_
            if ($i -lt $Attempts) {
                Start-Sleep -Milliseconds $DelayMs
            }
        }
    }
    throw "Failed to move '$Source' to '$Destination': $($lastErr.Exception.Message)"
}

function Remove-WithRetry {
    param([string]$Path, [int]$Attempts, [int]$DelayMs)
    for ($i = 1; $i -le $Attempts; $i++) {
        try {
            if (Test-Path -LiteralPath $Path) {
                Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction Stop
            }
            return
        } catch {
            if ($i -lt $Attempts) {
                Start-Sleep -Milliseconds $DelayMs
            } else {
                Write-Log "Could not remove '$Path': $($_.Exception.Message)"
            }
        }
    }
}

function Is-SafeEntryName {
    param([string]$Name)
    if ([string]::IsNullOrWhiteSpace($Name)) { return $false }
    if ($Name -eq '.' -or $Name -eq '..') { return $false }
    if ($Name.Contains('\') -or $Name.Contains('/') -or $Name.Contains(':')) { return $false }
    return $true
}

Write-Log "Starting portable update helper (PID=$parentPid, exeDir='$exeDir', stageDir='$stageDir')"
if ([string]::IsNullOrWhiteSpace($exeDir) -or -not (Test-Path -LiteralPath $exeDir -PathType Container)) {
    Write-Log "Target directory not found: '$exeDir'"
    exit 1
}
if ([string]::IsNullOrWhiteSpace($stageDir) -or -not (Test-Path -LiteralPath $stageDir -PathType Container)) {
    Write-Log "Stage directory not found: '$stageDir'"
    exit 1
}

Wait-ParentExit -TargetPid $parentPid -TimeoutMs 60000
if (-not [string]::IsNullOrWhiteSpace($currentExe)) {
    if (-not (Wait-FileUnlocked -Path $currentExe -TimeoutMs $unlockTimeoutMs)) {
        Write-Log "Executable remained locked after $unlockTimeoutMs ms: '$currentExe'"
        # After a quit this means Auralune was opened again: do not swap the files under it.
        if ($skipLaunch) { exit 1 }
    }
}
if (-not [string]::IsNullOrWhiteSpace($exePath) -and ($exePath -ne $currentExe)) {
    if (-not (Wait-FileUnlocked -Path $exePath -TimeoutMs $unlockTimeoutMs)) {
        Write-Log "Target executable remained locked after $unlockTimeoutMs ms: '$exePath'"
    }
}

$managed = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
foreach ($name in @('auralune-desktop.exe', 'gstreamer', '.portable', 'README.txt', '.auralune-manifest.json')) {
    [void]$managed.Add($name)
}

foreach ($dll in (Get-ChildItem -LiteralPath $exeDir -File -Force)) {
    if ($dll.Extension -ieq '.dll') {
        [void]$managed.Add($dll.Name)
    }
}

$oldManifestPath = Join-Path $exeDir '.auralune-manifest.json'
if (Test-Path -LiteralPath $oldManifestPath -PathType Leaf) {
    try {
        $manifest = Get-Content -LiteralPath $oldManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($null -ne $manifest -and $null -ne $manifest.entries) {
            foreach ($entry in $manifest.entries) {
                $entryStr = [string]$entry
                if (Is-SafeEntryName -Name $entryStr) {
                    [void]$managed.Add($entryStr)
                }
            }
        }
    } catch {
        Write-Log "Ignoring unreadable previous manifest: $($_.Exception.Message)"
    }
}

foreach ($item in (Get-ChildItem -LiteralPath $stageDir -Force)) {
    if (Is-SafeEntryName -Name $item.Name) {
        [void]$managed.Add($item.Name)
    }
}

foreach ($internal in @('.auralune-update-stage', '.auralune-update-stage.tmp', '.auralune-update-backup')) {
    [void]$managed.Remove($internal)
}

$movedToBackup = New-Object 'System.Collections.Generic.List[string]'
$movedFromStage = New-Object 'System.Collections.Generic.List[string]'

try {
    if (Test-Path -LiteralPath $backupDir) {
        Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction Stop
    }
    New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

    foreach ($name in $managed) {
        $src = Join-Path $exeDir $name
        if (Test-Path -LiteralPath $src) {
            $dst = Join-Path $backupDir $name
            Move-WithRetry -Source $src -Destination $dst -Attempts $maxRetries -DelayMs $retryDelayMs
            $movedToBackup.Add($name)
        }
    }

    foreach ($item in (Get-ChildItem -LiteralPath $stageDir -Force)) {
        $dst = Join-Path $exeDir $item.Name
        Move-WithRetry -Source $item.FullName -Destination $dst -Attempts $maxRetries -DelayMs $retryDelayMs
        $movedFromStage.Add($item.Name)
    }

    if (-not (Test-Path -LiteralPath $exePath -PathType Leaf)) {
        throw "Updated executable missing after swap: '$exePath'"
    }

    $markerPath = Join-Path $exeDir '.portable'
    if (-not (Test-Path -LiteralPath $markerPath -PathType Leaf)) {
        Set-Content -LiteralPath $markerPath -Value 'portable' -Encoding ascii
    }

    Write-Log "Portable swap completed successfully ($($movedToBackup.Count) backed up, $($movedFromStage.Count) installed)."
} catch {
    Write-Log "Portable swap failed, rolling back: $($_.Exception.Message)"
    for ($i = $movedFromStage.Count - 1; $i -ge 0; $i--) {
        $name = $movedFromStage[$i]
        $inExe = Join-Path $exeDir $name
        $backStage = Join-Path $stageDir $name
        try {
            if (Test-Path -LiteralPath $inExe) {
                Move-WithRetry -Source $inExe -Destination $backStage -Attempts $maxRetries -DelayMs $retryDelayMs
            }
        } catch {
            Write-Log "Rollback failed moving '$name' back to stage: $($_.Exception.Message)"
        }
    }
    for ($i = $movedToBackup.Count - 1; $i -ge 0; $i--) {
        $name = $movedToBackup[$i]
        $inBackup = Join-Path $backupDir $name
        $backExe = Join-Path $exeDir $name
        try {
            if (Test-Path -LiteralPath $inBackup) {
                Move-WithRetry -Source $inBackup -Destination $backExe -Attempts $maxRetries -DelayMs $retryDelayMs
            }
        } catch {
            Write-Log "Rollback failed restoring '$name': $($_.Exception.Message)"
        }
    }
    if (-not $skipLaunch) {
        $relaunch = if (-not [string]::IsNullOrWhiteSpace($currentExe) -and (Test-Path -LiteralPath $currentExe -PathType Leaf)) { $currentExe } else { $exePath }
        if (-not [string]::IsNullOrWhiteSpace($relaunch) -and (Test-Path -LiteralPath $relaunch -PathType Leaf)) {
            try {
                Start-Process -FilePath $relaunch -WorkingDirectory $exeDir
                Write-Log "Relaunched previous executable after rollback: '$relaunch'"
            } catch {
                Write-Log "Failed to relaunch previous executable: $($_.Exception.Message)"
            }
        }
    }
    exit 1
}

Remove-WithRetry -Path $backupDir -Attempts 10 -DelayMs 300
Remove-WithRetry -Path $stageDir -Attempts 10 -DelayMs 300

if (-not $skipLaunch) {
    try {
        Start-Process -FilePath $exePath -WorkingDirectory $exeDir
        Write-Log "Relaunched updated executable: '$exePath'"
    } catch {
        Write-Log "Failed to relaunch updated executable: $($_.Exception.Message)"
        exit 1
    }
}

exit 0
"#
}
