@echo off
chcp 65001 >nul
cd /d "%~dp0"
npx tsx src/index.ts %*
if errorlevel 1 pause
