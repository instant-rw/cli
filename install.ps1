# Installs the Instant CLI: irm https://instant.rw/install.ps1 | iex
# Optional: $env:INSTANT_VERSION = "0.1.0" (default: latest)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$repo = "instant-rw/cli"
$installDir = Join-Path $env:USERPROFILE ".instant\bin"

if (-not [Environment]::Is64BitOperatingSystem) { throw "Instant needs a 64-bit version of Windows. With Node 20+ you can run: npm i -g instant-cloud" }
if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { Write-Host "Windows on ARM runs the x64 build through emulation." }

$asset = "instant-windows-x64.zip"
if ($env:INSTANT_VERSION) { $base = "https://github.com/$repo/releases/download/v$($env:INSTANT_VERSION.TrimStart('v'))" }
else { $base = "https://github.com/$repo/releases/latest/download" }

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("instant-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  Write-Host "Downloading $asset..."
  Invoke-WebRequest "$base/$asset" -OutFile (Join-Path $tmp $asset)
  Invoke-WebRequest "$base/checksums.txt" -OutFile (Join-Path $tmp "checksums.txt")

  $line = Get-Content (Join-Path $tmp "checksums.txt") | Where-Object { $_ -match "\s$([regex]::Escape($asset))$" } | Select-Object -First 1
  if (-not $line) { throw "No checksum listed for $asset" }
  $expected = ($line -split "\s+")[0].ToLower()
  $actual = (Get-FileHash (Join-Path $tmp $asset) -Algorithm SHA256).Hash.ToLower()
  if ($expected -ne $actual) { throw "Checksum mismatch for $asset, nothing was installed" }

  Expand-Archive -Path (Join-Path $tmp $asset) -DestinationPath $tmp -Force
  New-Item -ItemType Directory -Path $installDir -Force | Out-Null
  $target = Join-Path $installDir "instant.exe"
  if (Test-Path $target) { Move-Item $target "$target.old" -Force -ErrorAction SilentlyContinue }
  Move-Item (Join-Path $tmp "instant.exe") $target -Force
  Write-Host "Installed instant $(& $target --version) to $target"

  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (($userPath -split ";") -notcontains $installDir) {
    [Environment]::SetEnvironmentVariable("Path", "$installDir;$userPath", "User")
    Write-Host "Added $installDir to your PATH. Open a new terminal to use it."
  }
  Write-Host "Next: instant login"
}
finally {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
