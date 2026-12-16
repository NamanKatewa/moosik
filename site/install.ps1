$ErrorActionPreference = "Stop"

$Repo = "NamanKatewa/moosik"
$ApiUrl = "https://api.github.com/repos/$Repo/releases/latest"

Write-Host "Fetching latest moosik release..." -ForegroundColor Cyan
$Release = Invoke-RestMethod -Uri $ApiUrl -Headers @{ "User-Agent" = "moosik-installer" }
$Asset = $Release.assets | Where-Object { $_.name -eq "moosik-Setup.exe" } | Select-Object -First 1

if (-not $Asset) {
  throw "Could not find moosik-Setup.exe in the latest release."
}

$TempExe = Join-Path $env:TEMP "moosik-Setup.exe"
Write-Host "Downloading $($Asset.name) ($($Release.tag_name))..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $TempExe

Write-Host "Launching installer..." -ForegroundColor Green
Start-Process -FilePath $TempExe -Wait
Write-Host "moosik installed!" -ForegroundColor Green
