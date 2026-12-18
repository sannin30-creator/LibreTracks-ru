@echo off
setlocal
title StageTracks RU - restore original Remote
set "TARGET=%LOCALAPPDATA%\LibreTracks"
if not exist "%TARGET%\remote-dist.original" goto :nobackup
echo Please CLOSE LibreTracks first if it is running.
pause
robocopy "%TARGET%\remote-dist.original" "%TARGET%\remote-dist" /MIR /NFL /NDL /NJH /NJS >nul
if errorlevel 8 goto :fail
echo DONE. The original Remote is back.
pause
exit /b 0

:nobackup
echo No backup found in "%TARGET%\remote-dist.original"
pause
exit /b 1

:fail
echo ERROR while restoring.
pause
exit /b 1
