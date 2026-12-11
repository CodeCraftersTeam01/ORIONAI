# Orion AI One-Line Installer (Windows PowerShell)
# Usage:
#   irm https://raw.githubusercontent.com/CodeCraftersTeam01/ORIONAI/feat/cli-package/scripts/install.ps1 | iex

$ErrorActionPreference = "Stop"

$RepoUrl = if ($env:ORION_REPO_URL) { $env:ORION_REPO_URL } else { "https://github.com/CodeCraftersTeam01/ORIONAI.git" }
$Branch = if ($env:ORION_BRANCH) { $env:ORION_BRANCH } else { "feat/cli-package" }
$InstallDir = if ($env:ORION_INSTALL_DIR) { $env:ORION_INSTALL_DIR } else { Join-Path $env:USERPROFILE ".orion\app" }
$BinDir = Join-Path $env:USERPROFILE ".orion\bin"

Write-Host ""
Write-Host "✦ Orion AI Installer (Windows)" -ForegroundColor Cyan
Write-Host "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

foreach ($cmd in @("git", "node", "npm")) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    throw "Perintah '$cmd' tidak ditemukan. Silakan install '$cmd' terlebih dahulu."
  }
}

$NodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($NodeMajor -lt 18) {
  throw "Node.js versi >= 18 diperlukan."
}
Write-Host "✓ Node.js $(node -v) terdeteksi" -ForegroundColor Green

$BunExe = Join-Path $env:USERPROFILE ".bun\bin\bun.exe"
if (-not (Get-Command bun -ErrorAction SilentlyContinue) -and -not (Test-Path $BunExe)) {
  Write-Host "→ Menginstall runtime Bun..."
  irm https://bun.sh/install.ps1 | iex
}

$BunCmd = if (Get-Command bun -ErrorAction SilentlyContinue) { (Get-Command bun).Source } elseif (Test-Path $BunExe) { $BunExe } else { $null }
if ($BunCmd) {
  Write-Host "✓ Bun siap ($BunCmd)" -ForegroundColor Green
}

$ParentDir = Split-Path -Parent $InstallDir
if (-not (Test-Path $ParentDir)) {
  New-Item -ItemType Directory -Path $ParentDir -Force | Out-Null
}

if (Test-Path (Join-Path $InstallDir ".git")) {
  Write-Host "→ Memperbarui repository Orion AI di $InstallDir..."
  git -C $InstallDir fetch origin $Branch --depth=1
  git -C $InstallDir checkout $Branch
  git -C $InstallDir reset --hard "origin/$Branch"
} else {
  Write-Host "→ Mengunduh Orion AI ($Branch) ke $InstallDir..."
  if (Test-Path $InstallDir) { Remove-Item -Recurse -Force $InstallDir }
  git clone --depth=1 --branch $Branch $RepoUrl $InstallDir
}

Write-Host "→ Menginstall dependensi utama..."
$env:ORION_SKIP_POSTINSTALL = "1"
npm --prefix $InstallDir install --omit=dev --no-audit --no-fund
Remove-Item Env:ORION_SKIP_POSTINSTALL -ErrorAction SilentlyContinue

Write-Host "→ Membangun antarmuka Web GUI..."
npm --prefix (Join-Path $InstallDir "packages\web") install --no-audit --no-fund
npm --prefix (Join-Path $InstallDir "packages\web") run build

$EngineDir = Join-Path $InstallDir "packages\cli\engine"
if ($BunCmd -and (Test-Path (Join-Path $EngineDir "package.json"))) {
  Write-Host "→ Menyiapkan Orion AI Engine..."
  Push-Location $EngineDir
  try {
    & $BunCmd install
  } finally {
    Pop-Location
  }
}

if (-not (Test-Path $BinDir)) {
  New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
}

$OrionEntry = Join-Path $InstallDir "bin\orion.js"
$CmdWrapper = "@echo off`r`nnode `"$OrionEntry`" %*`r`n"
Set-Content -Path (Join-Path $BinDir "orion.cmd") -Value $CmdWrapper -Encoding ASCII
Set-Content -Path (Join-Path $BinDir "orion-agent.cmd") -Value $CmdWrapper -Encoding ASCII

$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $UserPath) { $UserPath = "" }
if ($UserPath -notlike "*$BinDir*") {
  $NewPath = if ($UserPath.Trim()) { "$UserPath;$BinDir" } else { $BinDir }
  [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
  $env:Path = "$env:Path;$BinDir"
}

Write-Host ""
Write-Host "✓ Orion AI berhasil diinstall!" -ForegroundColor Green
Write-Host "  Lokasi   : $InstallDir"
Write-Host "  Perintah : orion"
Write-Host ""
Write-Host "Ketik 'orion' untuk memulai! (Jika belum terbaca, buka ulang PowerShell)."
