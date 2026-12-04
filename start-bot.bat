@echo off
title Bot Keuangan WA
cd /d "%~dp0"

if not exist node_modules (
  echo Menginstall paket pertama kali, tunggu sebentar...
  call npm install
)

rem Buka halaman status setelah bot sempat menyala
start "" cmd /c "timeout /t 6 >nul & start http://localhost:3000"

:loop
echo.
echo === Bot Keuangan WA berjalan. Tutup jendela ini untuk mematikan bot. ===
node src/index.js
echo.
echo Bot berhenti. Menyalakan ulang dalam 5 detik...
timeout /t 5 >nul
goto loop
