@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Lyrics sync - 1 export

where node >nul 2>nul
if errorlevel 1 goto :nonode
if not exist "tools\lyrics-sync.mjs" goto :wrongdir

if "%~1"=="" goto :usage
echo.
echo Exporting lyrics of: %~1
node tools\lyrics-sync.mjs export "%~1" --out "%~dp1lyrics-sync"
if errorlevel 1 goto :fail
echo.
echo DONE. See the folder "lyrics-sync" next to your project file.
pause
exit /b 0

:usage
echo USAGE: drag your project file (.ltsession) onto this BAT file.
pause
exit /b 1

:nonode
echo ERROR: Node.js not found. Install it from https://nodejs.org
pause
exit /b 1

:wrongdir
echo ERROR: put this BAT in the LibreTracks-main folder next to the "tools" folder.
pause
exit /b 1

:fail
echo ERROR: something went wrong. Copy ALL the text of this window and send it to me.
pause
exit /b 1
