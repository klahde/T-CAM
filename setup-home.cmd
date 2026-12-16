@echo off
REM Double-click this file once to set TrailCam up on a new computer.
REM It runs Setup-Home.ps1, which asks before it installs anything.
REM -ExecutionPolicy Bypass applies to this one run only.
if not exist "%~dp0Setup-Home.ps1" (
  echo.
  echo   This has to be unzipped first. Right-click the zip file, choose
  echo   Extract All, then double-click setup-home in the new folder.
  echo.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Setup-Home.ps1" %*
echo.
pause
