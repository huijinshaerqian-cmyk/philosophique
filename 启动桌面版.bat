@echo off
cd /d "%~dp0"
if not exist "data\electron-profile" mkdir "data\electron-profile"
if not exist "data\electron-tmp" mkdir "data\electron-tmp"
set "TEMP=%~dp0data\electron-tmp"
set "TMP=%~dp0data\electron-tmp"
start "" "%~dp0node_modules\electron\dist\electron.exe" --no-sandbox "--user-data-dir=%~dp0data\electron-profile" "%~dp0."
