@echo off
setlocal
cd /d "%~dp0"
title StageTracks RU - install Russian Remote

if not exist "package.json" goto :wrongdir
where node >nul 2>nul
if errorlevel 1 goto :nonode

set "TARGET=%LOCALAPPDATA%\LibreTracks"
if not exist "%TARGET%\remote-dist" goto :notarget

echo.
echo This builds the Russian phone Remote and puts it into the installed
echo LibreTracks. Please CLOSE LibreTracks first if it is running.
echo.
pause

echo.
echo [1/3] Installing dependencies. This can take several minutes...
call npm install
if errorlevel 1 goto :fail

echo.
echo [2/3] Building the Remote...
call npm run build:remote
if errorlevel 1 goto :fail
if not exist "apps\remote\dist\index.html" goto :fail

echo.
echo [3/3] Copying files to "%TARGET%\remote-dist"
if not exist "%TARGET%\remote-dist.original" robocopy "%TARGET%\remote-dist" "%TARGET%\remote-dist.original" /E /NFL /NDL /NJH /NJS >nul
robocopy "apps\remote\dist" "%TARGET%\remote-dist" /MIR /NFL /NDL /NJH /NJS >nul
if errorlevel 8 goto :fail

echo.
echo DONE. Start LibreTracks and open the Remote page on your phone.
echo The Remote uses the language of the phone browser: Russian is chosen
echo automatically when the phone language is Russian.
echo To undo, run RESTORE_ORIGINAL_REMOTE.bat
echo.
pause
exit /b 0

:wrongdir
echo ERROR: put this file in the LibreTracks-main folder, next to package.json
pause
exit /b 1

:nonode
echo ERROR: Node.js was not found. Install it from https://nodejs.org and run again.
pause
exit /b 1

:notarget
echo ERROR: LibreTracks is not installed in "%TARGET%"
echo Install it first, or edit TARGET in this file.
pause
exit /b 1

:fail
echo.
echo ERROR: something went wrong. Copy ALL the text of this window and send it to me.
pause
exit /b 1
