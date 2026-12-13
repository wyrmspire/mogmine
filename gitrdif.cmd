@echo off
rem Runs gitrdif.sh with Git Bash (PortableGit if present, else Git for Windows). Writes gitrdif00.md... in the repo root.
set "GITBASH=%LOCALAPPDATA%\PortableGit\bin\bash.exe"
if not exist "%GITBASH%" set "GITBASH=%ProgramFiles%\Git\bin\bash.exe"
"%GITBASH%" "%~dp0gitrdif.sh" %*
