<#
.SYNOPSIS
  Visual Explanation Studio - one-command setup + start (Windows).

.DESCRIPTION
  Starts the FastAPI backend (uvicorn, default :8000) and the Vite frontend
  (default :5173), waits until both answer HTTP, prints the URLs, and stops
  both on Ctrl+C. Safe to run from any working directory. Repeat runs are
  fast: dependency installs are skipped while backend\requirements.txt and
  package-lock.json are unchanged (hash stamps in backend\.venv\ and
  node_modules\). Honors VES_DB_PATH (backend SQLite location) and
  VITE_API_URL (frontend -> backend base URL) if already set.

  If script execution is blocked, either run scripts\start.bat (which passes
  -ExecutionPolicy Bypass for this one invocation) or:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start.ps1

  Linux/macOS: use scripts/start.sh instead.

.EXAMPLE
  .\scripts\start.ps1
  .\scripts\start.ps1 -SetupOnly
  .\scripts\start.ps1 -BackendPort 8001 -FrontendPort 5174 -NoOpen
#>
param(
    [switch]$SetupOnly,
    [switch]$Open,
    [switch]$NoOpen,
    [ValidateRange(1, 65535)][int]$BackendPort = 8000,
    [ValidateRange(1, 65535)][int]$FrontendPort = 5173,
    [Alias('h')][switch]$Help
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'  # Invoke-WebRequest is slow with the progress bar (PS 5.1)

if ($Help) {
    Get-Help $PSCommandPath -Detailed
    exit 0
}
if ($BackendPort -eq $FrontendPort) {
    Write-Host 'error: backend and frontend ports must differ.' -ForegroundColor Red
    exit 1
}
$BackendPortSet = $PSBoundParameters.ContainsKey('BackendPort')

function Write-Info([string]$Message) { Write-Host "==> $Message" }
function Stop-WithError([string]$Message) {
    Write-Host "error: $Message" -ForegroundColor Red
    exit 1
}

# ---------- locate repo root (works from any cwd) ----------
$Root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $Root 'package.json')) -or
    -not (Test-Path (Join-Path $Root 'backend\requirements.txt'))) {
    Stop-WithError "repository root looks wrong: $Root (expected package.json and backend\requirements.txt)"
}
$VenvDir = Join-Path $Root 'backend\.venv'
$VenvPy = Join-Path $VenvDir 'Scripts\python.exe'

# ---------- prerequisite checks ----------
# Prefer the py launcher: plain `python` may be the Microsoft Store stub.
$PythonExe = $null
$PythonPrefix = @()
foreach ($candidate in @(
        @{ Exe = 'py'; Prefix = @('-3') },
        @{ Exe = 'python'; Prefix = @() },
        @{ Exe = 'python3'; Prefix = @() })) {
    $cmd = Get-Command $candidate.Exe -ErrorAction SilentlyContinue
    if (-not $cmd) { continue }
    try {
        $versionCode = & $cmd.Source @($candidate.Prefix + @('-c', 'import sys; print(sys.version_info[0] * 100 + sys.version_info[1])')) 2>$null
        if ($LASTEXITCODE -eq 0 -and [int]$versionCode -ge 310) {
            $PythonExe = $cmd.Source
            $PythonPrefix = $candidate.Prefix
            break
        }
    } catch { continue }
}
if (-not $PythonExe) {
    Stop-WithError 'Python 3.10+ not found (the Microsoft Store "python" stub does not count). Install Python from https://www.python.org/downloads/ (tick "py launcher"), or: winget install Python.Python.3.12'
}

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
$NpmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $NpmCmd) { $NpmCmd = Get-Command npm -ErrorAction SilentlyContinue }
if (-not $NodeCmd -or -not $NpmCmd) {
    Stop-WithError 'node/npm not found. Install Node.js 18+ (includes npm) from https://nodejs.org/, or: winget install OpenJS.NodeJS.LTS'
}
$NodeMajor = 0
try { $NodeMajor = [int](& $NodeCmd.Source -p 'process.versions.node.split(".")[0]') } catch { $NodeMajor = 0 }
if ($NodeMajor -lt 18) {
    Stop-WithError "node is too old ($(& $NodeCmd.Source --version)); the frontend needs Node.js 18+. Install a current release from https://nodejs.org/."
}

# SHA-256 of the concatenated bytes of the given files (matches start.sh).
function Get-CombinedHash([string[]]$Paths) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        foreach ($path in $Paths) {
            $bytes = [System.IO.File]::ReadAllBytes($path)
            [void]$sha.TransformBlock($bytes, 0, $bytes.Length, $bytes, 0)
        }
        [void]$sha.TransformFinalBlock([byte[]]@(), 0, 0)
        return ([System.BitConverter]::ToString($sha.Hash) -replace '-', '').ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
}

function Read-Stamp([string]$Path) {
    if (Test-Path $Path) { return (Get-Content -Raw $Path).Trim() }
    return ''
}

# ---------- backend dependencies ----------
if (-not (Test-Path $VenvPy)) {
    Write-Info 'Creating Python virtual environment in backend\.venv ...'
    & $PythonExe @($PythonPrefix + @('-m', 'venv', $VenvDir))
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $VenvPy)) {
        Stop-WithError 'could not create backend\.venv - see the output above.'
    }
}

$RequirementsPath = Join-Path $Root 'backend\requirements.txt'
$ReqHash = Get-CombinedHash @($RequirementsPath)
$ReqStamp = Join-Path $VenvDir '.ves-requirements.sha256'
$BackendDepsOk = $false
if ((Read-Stamp $ReqStamp) -eq $ReqHash) {
    # try/catch: under $ErrorActionPreference='Stop', redirected native
    # stderr can surface as a terminating error in Windows PowerShell 5.1;
    # a failed import must fall through to reinstall, not abort the script.
    try {
        & $VenvPy -c 'import fastapi, uvicorn' 2>$null
        $BackendDepsOk = ($LASTEXITCODE -eq 0)
    } catch {
        $BackendDepsOk = $false
    }
}
if ($BackendDepsOk) {
    Write-Info 'Backend dependencies up to date (skipping pip install).'
} else {
    Write-Info 'Installing backend dependencies (pip install -r backend\requirements.txt) ...'
    & $VenvPy -m pip install --disable-pip-version-check -r $RequirementsPath
    if ($LASTEXITCODE -ne 0) {
        Stop-WithError 'pip install failed - see the output above. Check your network connection and re-run.'
    }
    Set-Content -Path $ReqStamp -Value $ReqHash -Encoding ascii
}

# ---------- frontend dependencies ----------
$PackageJson = Join-Path $Root 'package.json'
$PackageLock = Join-Path $Root 'package-lock.json'
$NodeModules = Join-Path $Root 'node_modules'
$LockStamp = Join-Path $NodeModules '.ves-package-lock.sha256'
$ViteJs = Join-Path $NodeModules 'vite\bin\vite.js'
$LockHash = Get-CombinedHash @($PackageJson, $PackageLock)
if ((Test-Path $NodeModules) -and (Read-Stamp $LockStamp) -eq $LockHash -and (Test-Path $ViteJs)) {
    Write-Info 'Frontend dependencies up to date (skipping npm install).'
} else {
    Write-Info 'Installing frontend dependencies (npm install) ...'
    Push-Location $Root
    try {
        & $NpmCmd.Source install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) {
            Stop-WithError 'npm install failed - see the output above. Check your network connection and re-run.'
        }
    } finally {
        Pop-Location
    }
    # package-lock.json may have been refreshed by npm; stamp what is on disk now.
    $LockHash = Get-CombinedHash @($PackageJson, $PackageLock)
    Set-Content -Path $LockStamp -Value $LockHash -Encoding ascii
}

if ($SetupOnly) {
    Write-Info 'Setup complete. Start the studio with:'
    Write-Host "    $(Join-Path $Root 'scripts\start.ps1')"
    exit 0
}

# ---------- port-in-use detection ----------
function Test-PortInUse([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $async = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne(500)) { return $false }
        $client.EndConnect($async)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

if (Test-PortInUse $BackendPort) {
    Stop-WithError "backend port $BackendPort is already in use. Stop the other process, or pick another port: .\scripts\start.ps1 -BackendPort 8001"
}
if (Test-PortInUse $FrontendPort) {
    Stop-WithError "frontend port $FrontendPort is already in use. Stop the other process, or pick another port: .\scripts\start.ps1 -FrontendPort 5174 (note the CORS caveat below)"
}
if ($FrontendPort -ne 5173 -and $FrontendPort -ne 4173) {
    Write-Host "warning: frontend port $FrontendPort is outside the backend CORS allowlist (5173, 4173);" -ForegroundColor Yellow
    Write-Host '         the app will run local-only (no library sync) on this port.' -ForegroundColor Yellow
}

# Point the frontend at the backend we are about to start. An explicit
# -BackendPort wins over a stale VITE_API_URL; otherwise honor the env.
if ($BackendPortSet -or -not $env:VITE_API_URL) {
    $env:VITE_API_URL = "http://localhost:$BackendPort"
}

# ---------- start both servers ----------
function Stop-ProcessTree($Process) {
    if ($null -eq $Process) { return }
    try {
        if (-not $Process.HasExited) {
            # /T kills the whole tree (the venv python.exe launcher spawns the
            # real interpreter as a child; Stop-Process alone would orphan it).
            $killer = Start-Process -FilePath 'taskkill.exe' `
                -ArgumentList @('/PID', "$($Process.Id)", '/T', '/F') `
                -WindowStyle Hidden -PassThru
            [void]$killer.WaitForExit(5000)
        }
    } catch { }
}

function Wait-Healthy([string]$Label, [string]$Url, $Process, [int]$TimeoutSeconds) {
    $waited = 0
    while ($waited -lt $TimeoutSeconds) {
        if ($Process.HasExited) {
            throw "$Label exited during startup (code $($Process.ExitCode)) - see its output above."
        }
        try {
            $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
            if ($response.StatusCode -lt 400) { return }
        } catch { }
        Start-Sleep -Seconds 1
        $waited++
    }
    throw "$Label did not answer at $Url within ${TimeoutSeconds}s - see its output above."
}

$BackendProc = $null
$FrontendProc = $null
$ExitCode = 0
try {
    Write-Info "Starting backend  (uvicorn on http://localhost:$BackendPort) ..."
    # VES_DB_PATH, if set, is inherited by the backend as-is.
    $BackendProc = Start-Process -FilePath $VenvPy `
        -ArgumentList @('-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', "$BackendPort") `
        -WorkingDirectory (Join-Path $Root 'backend') -NoNewWindow -PassThru

    Write-Info "Starting frontend (vite on http://localhost:$FrontendPort) ..."
    # Run vite's JS entry directly under node (not via npm.cmd) so cleanup
    # reaches the real process instead of a shim.
    $FrontendProc = Start-Process -FilePath $NodeCmd.Source `
        -ArgumentList @("`"$ViteJs`"", '--host', '127.0.0.1', '--port', "$FrontendPort", '--strictPort') `
        -WorkingDirectory $Root -NoNewWindow -PassThru

    Wait-Healthy 'backend' "http://127.0.0.1:$BackendPort/health" $BackendProc 30
    Wait-Healthy 'frontend' "http://127.0.0.1:$FrontendPort/" $FrontendProc 60

    Write-Host ''
    Write-Info 'Visual Explanation Studio is running:'
    Write-Host "    Frontend:  http://localhost:$FrontendPort"
    Write-Host "    Backend:   http://localhost:$BackendPort  (docs: /docs, health: /health)"
    Write-Host '    Press Ctrl+C to stop both.'
    Write-Host ''

    # ---------- open browser ----------
    $ShouldOpen = $false
    if ($Open) {
        $ShouldOpen = $true
    } elseif (-not $NoOpen -and [Environment]::UserInteractive) {
        try { $ShouldOpen = -not [Console]::IsOutputRedirected } catch { $ShouldOpen = $true }
    }
    if ($ShouldOpen) {
        try { Start-Process "http://localhost:$FrontendPort" } catch { }
    }

    # ---------- supervise: if either server dies, stop the other ----------
    while ($true) {
        if ($BackendProc.HasExited) {
            Write-Host "error: backend exited (code $($BackendProc.ExitCode)); stopping frontend." -ForegroundColor Red
            $ExitCode = if ($BackendProc.ExitCode -ne 0) { $BackendProc.ExitCode } else { 1 }
            break
        }
        if ($FrontendProc.HasExited) {
            Write-Host "error: frontend exited (code $($FrontendProc.ExitCode)); stopping backend." -ForegroundColor Red
            $ExitCode = if ($FrontendProc.ExitCode -ne 0) { $FrontendProc.ExitCode } else { 1 }
            break
        }
        Start-Sleep -Seconds 1
    }
} catch {
    Write-Host "error: $($_.Exception.Message)" -ForegroundColor Red
    $ExitCode = 1
} finally {
    # Runs on normal exit, on error, and on Ctrl+C (children share this
    # console and get Ctrl+C too; the tree-kill catches anything left).
    Stop-ProcessTree $FrontendProc
    Stop-ProcessTree $BackendProc
}
exit $ExitCode
