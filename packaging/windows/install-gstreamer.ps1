# Installs the GStreamer MSVC runtime and development files that Aura-Lune is built against.
# Used by CI. Run it from an elevated PowerShell to set up a development machine.
# To move to another release, change the version and the checksum together; the checksum is
# published next to the installer as <installer>.sha256sum.
param(
    [string]$Version = "1.28.10",
    [string]$Sha256 = "7c43ad886d746267f818e84aeaddafca1f7d41099a35ef0762b7bef181d3df11",
    [string]$InstallDir = "C:\gstreamer\1.0\msvc_x86_64"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue" # The progress bar slows large downloads down a lot.

$name = "gstreamer-1.0-msvc-x86_64-$Version.exe"
$installer = Join-Path ([System.IO.Path]::GetTempPath()) $name
$log = "$installer.log"

try {
    Invoke-WebRequest -UseBasicParsing -Uri "https://gstreamer.freedesktop.org/data/pkg/windows/$Version/msvc/$name" -OutFile $installer
    $actual = (Get-FileHash $installer -Algorithm SHA256).Hash
    if ($actual -ne $Sha256) {
        throw "Checksum mismatch for ${name}: expected $Sha256, got $actual"
    }

    # An Inno Setup installer since 1.28. The "devel" type is the runtime plus headers and
    # import libraries. Its default folder is under Program Files, so the folder is always given.
    $setup = Start-Process $installer -Wait -PassThru -ArgumentList @(
        "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-", "/ALLUSERS",
        "/TYPE=devel", "/DIR=`"$InstallDir`"", "/LOG=`"$log`""
    )
    if ($setup.ExitCode -ne 0) {
        if (Test-Path $log) { Get-Content $log -Tail 40 }
        throw "The GStreamer installer failed with exit code $($setup.ExitCode)"
    }
} finally {
    Remove-Item -Force -ErrorAction SilentlyContinue $installer
}

foreach ($file in "bin\gstreamer-1.0-0.dll", "lib\pkgconfig\gstreamer-1.0.pc", "libexec\gstreamer-1.0\gst-plugin-scanner.exe") {
    if (-not (Test-Path (Join-Path $InstallDir $file))) {
        throw "GStreamer was installed, but $file is missing in $InstallDir"
    }
}

Write-Host "Installed GStreamer $Version to $InstallDir"
