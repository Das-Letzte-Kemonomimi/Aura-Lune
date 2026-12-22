param(
    [Parameter(Mandatory = $true)]
    [string]$ExePath,
    [Parameter(Mandatory = $true)]
    [string]$GstDir,
    [Parameter(Mandatory = $true)]
    [string]$OutDir,
    [Parameter(Mandatory = $true)]
    [string]$Version
)

$ErrorActionPreference = "Stop"

if ($Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$') {
    throw "Invalid version: $Version"
}
if (-not (Test-Path $ExePath)) {
    throw "Executable not found: $ExePath"
}
if (-not (Test-Path $GstDir)) {
    throw "Staged GStreamer directory not found: $GstDir"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$ZipName = "Auralune_${Version}_x64-portable.zip"
$ZipPath = Join-Path (Resolve-Path $OutDir).Path $ZipName
$StageRoot = Join-Path ([System.IO.Path]::GetTempPath()) "auralune-portable-$Version"

if (Test-Path $StageRoot) {
    Remove-Item -Recurse -Force $StageRoot
}
New-Item -ItemType Directory -Force -Path $StageRoot | Out-Null

try {
    Copy-Item $ExePath -Destination (Join-Path $StageRoot "auralune-desktop.exe") -Force
    $GstBin = Join-Path $GstDir "bin"
    if (Test-Path $GstBin) {
        Get-ChildItem $GstBin -Filter "*.dll" | ForEach-Object {
            Copy-Item $_.FullName -Destination $StageRoot -Force
        }
    }
    $OutGst = Join-Path $StageRoot "gstreamer"
    New-Item -ItemType Directory -Force -Path $OutGst | Out-Null
    foreach ($sub in @("lib", "libexec")) {
        $src = Join-Path $GstDir $sub
        if (Test-Path $src) {
            Copy-Item $src -Destination (Join-Path $OutGst $sub) -Recurse -Force
        }
    }
    Set-Content -Path (Join-Path $StageRoot ".portable") -Value "portable" -Encoding ascii
    @"
Auralune $Version (Windows x64 Portable)
========================================
Run auralune-desktop.exe to launch Auralune with its bundled GStreamer runtime.
Keep the DLLs and gstreamer\ folder next to auralune-desktop.exe.
The .portable marker disables in-app NSIS updates; replace this folder to upgrade.
"@ | Set-Content -Path (Join-Path $StageRoot "README.txt") -Encoding utf8

    if (Test-Path $ZipPath) {
        Remove-Item -Force $ZipPath
    }
    Compress-Archive -Path (Join-Path $StageRoot "*") -DestinationPath $ZipPath -CompressionLevel Optimal
} finally {
    if (Test-Path $StageRoot) {
        Remove-Item -Recurse -Force $StageRoot
    }
}

Write-Host "Built Windows portable archive: $ZipPath"
