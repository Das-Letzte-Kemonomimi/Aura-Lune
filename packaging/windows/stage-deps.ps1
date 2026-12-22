param(
    [string]$GstRoot = $env:GSTREAMER_1_0_ROOT_MSVC_X86_64,
    [string]$VcpkgBin = (Join-Path $PSScriptRoot "..\..\vcpkg_installed\x64-windows\bin"),
    [string]$OutDir = (Join-Path $PSScriptRoot "..\..\src-tauri\resources\gstreamer")
)

$ErrorActionPreference = "Stop"

if (-not $GstRoot -or -not (Test-Path $GstRoot)) {
    throw "GStreamer MSVC root not found. Pass -GstRoot or set GSTREAMER_1_0_ROOT_MSVC_X86_64."
}

$GstBin = Join-Path $GstRoot "bin"
$GstPlugins = Join-Path $GstRoot "lib\gstreamer-1.0"
$GstScanner = Join-Path $GstRoot "libexec\gstreamer-1.0\gst-plugin-scanner.exe"

$OutBin = Join-Path $OutDir "bin"
$OutPlugins = Join-Path $OutDir "lib\gstreamer-1.0"
$OutLibexec = Join-Path $OutDir "libexec\gstreamer-1.0"

if (Test-Path $OutDir) {
    Remove-Item -Recurse -Force $OutDir
}
New-Item -ItemType Directory -Force -Path $OutBin, $OutPlugins, $OutLibexec | Out-Null

$RequiredPlugins = @(
    "gstcoreelements.dll",
    "gstplayback.dll",
    "gsttypefindfunctions.dll",
    "gstaudioconvert.dll",
    "gstaudioresample.dll",
    "gstaudiomixer.dll",
    "gstaudioparsers.dll",
    "gstvolume.dll",
    "gstequalizer.dll",
    "gstspectrum.dll",
    "gstreplaygain.dll",
    "gstaudiofx.dll",
    "gstwasapi2.dll",
    "gstwasapi.dll",
    "gstautodetect.dll",
    "gstflac.dll",
    "gstmpg123.dll",
    "gstogg.dll",
    "gstvorbis.dll",
    "gstopus.dll",
    "gstopusparse.dll",
    "gstwavparse.dll",
    "gstaiff.dll",
    "gstwavpack.dll",
    "gstasf.dll",
    "gstmatroska.dll",
    "gstisomp4.dll",
    "gstid3demux.dll",
    "gstapetag.dll",
    "gstlibav.dll",
    "gstwavenc.dll",
    "gstlame.dll",
    "gstapp.dll",
    "gstgio.dll",
    "gsticydemux.dll",
    "gstsoup.dll"
)

$OptionalPlugins = @(
    "gstfaad.dll",
    "gstfreeverb.dll",
    "gstbs2b.dll",
    "gstcurl.dll"
)

$MissingRequired = @()
foreach ($plugin in $RequiredPlugins) {
    $src = Join-Path $GstPlugins $plugin
    if (Test-Path $src) {
        Copy-Item $src -Destination $OutPlugins -Force
    } else {
        $MissingRequired += $plugin
    }
}
if ($MissingRequired.Count -gt 0) {
    throw "Missing required GStreamer plugins in ${GstPlugins}: $($MissingRequired -join ', ')"
}

foreach ($plugin in $OptionalPlugins) {
    $src = Join-Path $GstPlugins $plugin
    if (Test-Path $src) {
        Copy-Item $src -Destination $OutPlugins -Force
    }
}

if (Test-Path $GstScanner) {
    Copy-Item $GstScanner -Destination $OutLibexec -Force
} else {
    throw "Missing gst-plugin-scanner.exe at $GstScanner"
}

$InspectExe = Join-Path $GstBin "gst-inspect-1.0.exe"
if (Test-Path $InspectExe) {
    Copy-Item $InspectExe -Destination $OutBin -Force
}

# Stage GStreamer runtime DLLs from bin\ (using dumpbin /dependents when available to minimize size).
$Dumpbin = Get-Command "dumpbin.exe" -ErrorAction SilentlyContinue
if ($Dumpbin) {
    $Queue = New-Object System.Collections.Generic.Queue[string]
    $Visited = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)

    Get-ChildItem $OutPlugins -Filter "*.dll" | ForEach-Object { $Queue.Enqueue($_.FullName) }
    Get-ChildItem $OutLibexec -Filter "*.exe" | ForEach-Object { $Queue.Enqueue($_.FullName) }
    if (Test-Path (Join-Path $OutBin "gst-inspect-1.0.exe")) {
        $Queue.Enqueue((Join-Path $OutBin "gst-inspect-1.0.exe"))
    }

    while ($Queue.Count -gt 0) {
        $file = $Queue.Dequeue()
        $out = & $Dumpbin.Source /nologo /dependents $file 2>$null
        foreach ($line in $out) {
            if ($line -match '^\s+([A-Za-z0-9_.\-+]+\.dll)\s*$') {
                $dll = $Matches[1]
                if ($Visited.Add($dll)) {
                    $candidate = Join-Path $GstBin $dll
                    if (Test-Path $candidate) {
                        $dest = Join-Path $OutBin $dll
                        Copy-Item $candidate -Destination $dest -Force
                        $Queue.Enqueue($dest)
                    }
                }
            }
        }
    }
} else {
    Write-Warning "dumpbin.exe not found; copying all runtime DLLs from $GstBin"
    Copy-Item (Join-Path $GstBin "*.dll") -Destination $OutBin -Force
}

# Stage VC++ runtime DLLs when present alongside GStreamer or System32.
foreach ($crt in @("vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll")) {
    $dest = Join-Path $OutBin $crt
    if (-not (Test-Path $dest)) {
        $sysCandidate = Join-Path "$env:SystemRoot\System32" $crt
        if (Test-Path $sysCandidate) {
            Copy-Item $sysCandidate -Destination $dest -Force
        }
    }
}

# Stage vcpkg dynamic DSP runtime DLLs (Rubber Band, SoundTouch, and transitive deps).
if ($VcpkgBin -and (Test-Path $VcpkgBin)) {
    Get-ChildItem $VcpkgBin -Filter "*.dll" | ForEach-Object {
        Copy-Item $_.FullName -Destination $OutBin -Force
    }
}

$pluginCount = (Get-ChildItem $OutPlugins -Filter "*.dll").Count
$dllCount = (Get-ChildItem $OutBin -Filter "*.dll").Count
Write-Host "Staged GStreamer runtime: $dllCount runtime DLLs, $pluginCount plugins -> $OutDir"
