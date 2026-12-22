param(
    [Parameter(Mandatory = $true)]
    [string]$ExePath,
    [string]$GstDir = (Join-Path $PSScriptRoot "..\..\src-tauri\resources\gstreamer")
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $ExePath)) {
    throw "Executable not found: $ExePath"
}

$bytes = [System.IO.File]::ReadAllBytes($ExePath)
if ($bytes.Length -lt 2 -or $bytes[0] -ne 0x4D -or $bytes[1] -ne 0x5A) {
    throw "Not a valid PE executable (missing MZ header): $ExePath"
}

$GstBin = (Resolve-Path (Join-Path $GstDir "bin")).Path
$GstPlugins = (Resolve-Path (Join-Path $GstDir "lib\gstreamer-1.0")).Path
$GstScanner = (Resolve-Path (Join-Path $GstDir "libexec\gstreamer-1.0\gst-plugin-scanner.exe")).Path

foreach ($required in @("gstcoreelements.dll", "gstwasapi2.dll", "gstaudioconvert.dll", "gstaudiomixer.dll", "gstaudioparsers.dll", "gstflac.dll")) {
    $pluginPath = Join-Path $GstPlugins $required
    if (-not (Test-Path $pluginPath)) {
        throw "Missing required staged GStreamer plugin: $pluginPath"
    }
}

$InspectExe = Join-Path $GstBin "gst-inspect-1.0.exe"
if (-not (Test-Path $InspectExe)) {
    throw "Missing gst-inspect-1.0.exe in staged GStreamer bin directory: $GstBin"
}

# Strip PATH down to System32 + staged GStreamer bin to simulate a clean Windows VM.
$oldPath = $env:PATH
$oldSysPath = $env:GST_PLUGIN_SYSTEM_PATH_1_0
$oldPluginPath = $env:GST_PLUGIN_PATH_1_0
$oldScanner = $env:GST_PLUGIN_SCANNER_1_0
$oldRegistry = $env:GST_REGISTRY_1_0

$tmpReg = Join-Path ([System.IO.Path]::GetTempPath()) "auralune-verify-gst-reg.bin"
try {
    $env:PATH = "$GstBin;$env:SystemRoot\System32"
    $env:GST_PLUGIN_SYSTEM_PATH_1_0 = $GstPlugins
    $env:GST_PLUGIN_PATH_1_0 = $GstPlugins
    $env:GST_PLUGIN_SCANNER_1_0 = $GstScanner
    $env:GST_REGISTRY_1_0 = $tmpReg

    $RequiredElements = @(
        # Core & pipeline join
        "queue", "capsfilter", "identity", "concat", "audiomixer", "uridecodebin", "decodebin",
        # Audio output & conversion
        "wasapi2sink", "audioconvert", "audioresample", "volume",
        # DSP & analysis
        "equalizer-10bands", "equalizer-nbands", "audiodynamic", "spectrum",
        "rgvolume", "rglimiter", "rganalysis", "appsink",
        # Decoders / parsers / encoders
        "flacdec", "flacenc", "opusdec", "opusenc", "oggmux",
        "mpg123audiodec", "mpegaudioparse", "aacparse",
        "wavparse", "wavenc", "aiffparse", "wavpackdec"
    )
    foreach ($element in $RequiredElements) {
        $null = & $InspectExe $element 2>&1
        if ($LASTEXITCODE -ne 0) {
            throw "Staged GStreamer failed to load required element '$element' under stripped PATH"
        }
    }
} finally {
    $env:PATH = $oldPath
    $env:GST_PLUGIN_SYSTEM_PATH_1_0 = $oldSysPath
    $env:GST_PLUGIN_PATH_1_0 = $oldPluginPath
    $env:GST_PLUGIN_SCANNER_1_0 = $oldScanner
    $env:GST_REGISTRY_1_0 = $oldRegistry
    if (Test-Path $tmpReg) {
        Remove-Item -Force $tmpReg
    }
}

Write-Host "Verified Windows bundle payload and staged GStreamer plugins: $ExePath"
