# Stop moosik Services
param([switch]$Quiet)

if (-not $Quiet) {
    Write-Host "Stopping moosik services..." -ForegroundColor Cyan
}

$currentPid = $PID

# Kill process on port 8000 (FastAPI Backend)
try {
    $conns8000 = Get-NetTCPConnection -LocalPort 8000 -ErrorAction SilentlyContinue
    if ($conns8000) {
        $pids = $conns8000 | Select-Object -ExpandProperty OwningProcess -Unique
        foreach ($p in $pids) {
            if ($p -gt 4 -and $p -ne $currentPid) {
                Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
            }
        }
    }
} catch {}

# Kill process on port 3000 (Next.js Frontend)
try {
    $conns3000 = Get-NetTCPConnection -LocalPort 3000 -ErrorAction SilentlyContinue
    if ($conns3000) {
        $pids = $conns3000 | Select-Object -ExpandProperty OwningProcess -Unique
        foreach ($p in $pids) {
            if ($p -gt 4 -and $p -ne $currentPid) {
                Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
            }
        }
    }
} catch {}

# Kill any python/uvicorn process running from D:\tools\moosik
try {
    Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" -ErrorAction SilentlyContinue | Where-Object {
        $_.ProcessId -ne $currentPid -and $_.CommandLine -and ($_.CommandLine -like "*moosik*" -or $_.CommandLine -like "*8000*")
    } | ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
} catch {}

# Kill any node process running moosik frontend
try {
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue | Where-Object {
        $_.ProcessId -ne $currentPid -and $_.CommandLine -and ($_.CommandLine -like "*moosik*" -or $_.CommandLine -like "*3000*")
    } | ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
} catch {}

# Kill any background supervisor powershell running run.ps1
try {
    Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue | Where-Object {
        $_.ProcessId -ne $currentPid -and $_.CommandLine -and $_.CommandLine -like "*run.ps1*"
    } | ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
} catch {}

if (-not $Quiet) {
    Write-Host "moosik stopped cleanly." -ForegroundColor Green
}
