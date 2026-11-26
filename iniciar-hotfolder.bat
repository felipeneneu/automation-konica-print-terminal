@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "hotfolder" mkdir "hotfolder"
npx tsx src/index.ts ".\hotfolder" --watch
if errorlevel 1 pause
