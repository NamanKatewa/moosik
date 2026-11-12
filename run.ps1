# moosik Unified High-Performance Launcher
param(
    [switch]$NoBrowser,
    [switch]$Interactive
)

if ($Interactive) {
    $host.UI.RawUI.WindowTitle = "moosik"
    Clear-Host
    Write-Host "======================================================================" -ForegroundColor Magenta
    Write-Host "                 MOOSIK - MUSIC COMPANION & TELEMETRY                " -ForegroundColor Cyan
    Write-Host "======================================================================" -ForegroundColor Magenta
    Write-Host ""
}

# Browser Locator (Zen Browser or System Default)
function Find-PreferredBrowser {
    $regPaths = @(
        "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\zen.exe",
        "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\zen.exe"
    )
    foreach ($regPath in $regPaths) {
        try {
            $val = (Get-ItemProperty -Path $regPath -ErrorAction SilentlyContinue).'(default)'
            if ($val -and (Test-Path $val)) {
                return $val
            }
        } catch {}
    }

    $candidates = @(
        "C:\Program Files\Zen Browser\zen.exe",
        "$env:ProgramFiles\Zen Browser\zen.exe",
        "${env:ProgramFiles(x86)}\Zen Browser\zen.exe",
        "$env:LOCALAPPDATA\Zen Browser\zen.exe",
        "$env:LOCALAPPDATA\Programs\zen\zen.exe",
        "$env:LOCALAPPDATA\Programs\Zen Browser\zen.exe",
        "$env:APPDATA\Zen Browser\zen.exe"
    )
    foreach ($cand in $candidates) {
        if ($cand -and (Test-Path $cand)) {
            return $cand
        }
    }

    try {
        $cmd = Get-Command zen -ErrorAction SilentlyContinue
        if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) {
            return $cmd.Source
        }
    } catch {}

    return $null
}

function Open-MoosikBrowser {
    param([string]$Url = "http://localhost:3000")

    $zenExe = Find-PreferredBrowser

    if ($zenExe) {
        if ($Interactive) {
            Write-Host "  Opening in Zen Browser ($zenExe)..." -ForegroundColor Cyan
        }
        Start-Process -FilePath $zenExe -ArgumentList @("-new-window", $Url)
    } else {
        if ($Interactive) {
            Write-Host "  Opening in default browser..." -ForegroundColor Yellow
        }
        Start-Process $Url
    }
}

# 1. Clean up any stale instances on ports 8000 and 3000
if ($Interactive) {
    Write-Host "[1/4] Checking ports 8000 & 3000..." -ForegroundColor Yellow
}
& "$PSScriptRoot\stop.ps1" -Quiet | Out-Null

# 2. Launch FastAPI Backend (Port 8000)
if ($Interactive) {
    Write-Host "[2/4] Starting FastAPI backend on port 8000..." -ForegroundColor Yellow
}
$pyExe = "$PSScriptRoot\backend\.venv\Scripts\python.exe"
$backendProc = Start-Process $pyExe `
    -ArgumentList "-m uvicorn --app-dir `"$PSScriptRoot\backend`" app.main:app --host 127.0.0.1 --port 8000" `
    -WorkingDirectory "$PSScriptRoot\backend" `
    -WindowStyle Hidden `
    -PassThru

# 3. Launch Next.js Frontend (Port 3000)
if ($Interactive) {
    Write-Host "[3/4] Starting Next.js frontend on port 3000..." -ForegroundColor Yellow
}
$frontendProc = Start-Process "cmd.exe" `
    -ArgumentList "/c npm run start" `
    -WorkingDirectory "$PSScriptRoot\frontend" `
    -WindowStyle Hidden `
    -PassThru

# 4. Wait for services to report ready
if ($Interactive) {
    Write-Host "[4/4] Waiting for moosik to be ready..." -NoNewline -ForegroundColor Yellow
}

$backendReady = $false
$frontendReady = $false
$maxAttempts = 40
$attempt = 0

while (($attempt -lt $maxAttempts) -and ((-not $backendReady) -or (-not $frontendReady))) {
    if (-not $backendReady) {
        try {
            $resp = Invoke-RestMethod -Uri "http://127.0.0.1:8000/" -TimeoutSec 1 -ErrorAction SilentlyContinue
            if ($resp -and $resp.status -eq 'online') { $backendReady = $true }
        } catch {}
    }

    if (-not $frontendReady) {
        try {
            $testConn = Get-NetTCPConnection -LocalPort 3000 -ErrorAction SilentlyContinue
            if ($testConn) { $frontendReady = $true }
        } catch {}
    }

    if ((-not $backendReady) -or (-not $frontendReady)) {
        Start-Sleep -Milliseconds 300
        $attempt++
        if ($Interactive) {
            Write-Host "." -NoNewline -ForegroundColor Yellow
        }
    }
}

if ($Interactive) {
    Write-Host ""
    Write-Host ""
}

if ($backendReady -and $frontendReady) {
    if ($Interactive) {
        Write-Host "======================================================================" -ForegroundColor Green
        Write-Host "                          MOOSIK IS READY                             " -ForegroundColor Green
        Write-Host "======================================================================" -ForegroundColor Green
        Write-Host "  Web Dashboard:  http://localhost:3000" -ForegroundColor White
        Write-Host "  API Backend:    http://127.0.0.1:8000" -ForegroundColor White
        Write-Host "  AI Engine:      agy.exe (antigravity local CLI)" -ForegroundColor White
        Write-Host "----------------------------------------------------------------------" -ForegroundColor Gray
        Write-Host "  To stop: Run StopMoosik.cmd or use 'Stop moosik' shortcut." -ForegroundColor Gray
        Write-Host "======================================================================" -ForegroundColor Gray
    }

    if (-not $NoBrowser) {
        Open-MoosikBrowser -Url "http://localhost:3000"
    }
} else {
    if ($Interactive) {
        Write-Host "[Warning] Services took longer than expected to report ready." -ForegroundColor Yellow
    }
    if (-not $NoBrowser) {
        Open-MoosikBrowser -Url "http://localhost:3000"
    }
}

# Optional interactive monitor loop
if ($Interactive) {
    Write-Host "`nInteractive mode active. Press 'Q' or Ctrl+C to quit." -ForegroundColor Cyan
    try {
        while ($true) {
            try {
                if ([System.Console]::KeyAvailable) {
                    $key = [System.Console]::ReadKey($true)
                    if ($key.Key -eq [System.ConsoleKey]::Q -or $key.Key -eq [System.ConsoleKey]::Escape) {
                        break
                    }
                }
            } catch {}

            Start-Sleep -Milliseconds 1000
        }
    } finally {
        Write-Host "`nShutting down moosik..." -ForegroundColor Cyan
        & "$PSScriptRoot\stop.ps1" -Quiet | Out-Null
        Write-Host "moosik stopped cleanly." -ForegroundColor Green
        Start-Sleep -Milliseconds 500
    }
}

# Background supervisor loop when run non-interactively (e.g. Start Menu / Moosik.vbs)
if (-not $Interactive) {
    while ($true) {
        if ($backendProc.HasExited -or $frontendProc.HasExited) {
            break
        }
        Start-Sleep -Seconds 2
    }
}
