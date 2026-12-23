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
The .portable marker enables in-app portable updates (replacing this folder in place).
"@ | Set-Content -Path (Join-Path $StageRoot "README.txt") -Encoding utf8

    if (Test-Path $ZipPath) {
        Remove-Item -Force $ZipPath
    }
    Compress-Archive -Path (Join-Path $StageRoot "*") -DestinationPath $ZipPath -CompressionLevel Optimal

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        $entryNames = @($zip.Entries | ForEach-Object { $_.FullName -replace '\\', '/' })
        if ($entryNames -notcontains "auralune-desktop.exe") {
            throw "Portable archive verification failed: missing auralune-desktop.exe in $ZipPath"
        }
        if ($entryNames -notcontains ".portable") {
            throw "Portable archive verification failed: missing .portable marker in $ZipPath"
        }
        $hasPlugin = $entryNames | Where-Object { $_ -match '^gstreamer/lib/gstreamer-1\.0/[^/]+\.dll$' } | Select-Object -First 1
        if (-not $hasPlugin) {
            throw "Portable archive verification failed: missing gstreamer/lib/gstreamer-1.0/*.dll in $ZipPath"
        }
    } finally {
        $zip.Dispose()
    }
} finally {
    if (Test-Path $StageRoot) {
        Remove-Item -Recurse -Force $StageRoot
    }
}

Write-Host "Built Windows portable archive: $ZipPath"
