@echo off
setlocal
cd /d "%~dp0"
title Preparar DashUSS para desarrollo
where node >nul 2>&1
if errorlevel 1 (
  echo Instala Node.js 22 o superior y vuelve a ejecutar este archivo.
  pause
  exit /b 1
)
call npm ci
if errorlevel 1 goto error
call npm run prepare:python
if errorlevel 1 goto error
echo.
echo Listo. Ejecuta npm start para abrir DashUSS.
pause
exit /b 0
:error
echo No se pudo preparar DashUSS. Revisa el error anterior.
pause
exit /b 1
