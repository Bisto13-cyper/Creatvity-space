@echo off
rem Visual Explanation Studio - one-command setup + start (Windows).
rem Thin wrapper around start.ps1 so double-clicking / cmd.exe works even
rem when PowerShell script execution is restricted. All options are the
rem PowerShell ones, e.g.:  scripts\start.bat -SetupOnly
rem                         scripts\start.bat -BackendPort 8001 -NoOpen
setlocal

where powershell >nul 2>nul
if errorlevel 1 (
    echo error: powershell.exe not found. Install PowerShell from https://aka.ms/powershell and re-run.
    exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
exit /b %ERRORLEVEL%
