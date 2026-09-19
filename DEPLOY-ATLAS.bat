@echo off
setlocal
cd /d "%~dp0"
title ATLAS TOOLS - Deploy Vercel

echo ========================================
echo       ATLAS TOOLS - DEPLOY VERCEL
echo ========================================
echo.

echo [1/3] Verificando login da Vercel...
call npx.cmd vercel@latest whoami >nul 2>nul
if errorlevel 1 (
  echo Voce ainda nao esta logado na Vercel.
  call npx.cmd vercel@latest login
  if errorlevel 1 goto :erro
)

echo.
echo [2/3] Verificando vinculo com o projeto...
if not exist ".vercel\project.json" (
  echo Esta pasta ainda nao esta vinculada. Selecione o projeto atlas-tools quando a Vercel perguntar.
  call npx.cmd vercel@latest link
  if errorlevel 1 goto :erro
) else (
  echo Projeto Vercel ja vinculado.
)

echo.
echo [3/3] Enviando nova versao para PRODUCAO...
call npx.cmd vercel@latest --prod
if errorlevel 1 goto :erro

echo.
echo ========================================
echo DEPLOY FINALIZADO.
echo Abra o link exibido acima para testar.
echo ========================================
pause
exit /b 0

:erro
echo.
echo ========================================
echo O DEPLOY FALHOU.
echo Leia o erro acima e me envie um print.
echo ========================================
pause
exit /b 1
