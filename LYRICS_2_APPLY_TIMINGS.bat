@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Lyrics sync - 2 apply timings

where node >nul 2>nul
if errorlevel 1 goto :nonode
if not exist "tools\lyrics-sync.mjs" goto :wrongdir

if "%~2"=="" goto :usage
echo.
echo Project : %~1
echo Timings : %~2
node tools\lyrics-sync.mjs apply "%~1" "%~2"
if errorlevel 1 goto :fail
echo.
echo DONE. A new project file "...sinhronizirovano" was written next to the original.
echo Open the NEW file in LibreTracks and check the lines marked with low confidence in the CSV report.
pause
exit /b 0

:usage
echo USAGE: select TWO files and drag them together onto this BAT file:
echo   1. your project (.ltsession)
echo   2. the timings file (.json from WhisperX, .lrc, .srt, or Audacity labels .txt)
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
