@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 灵剪 AI Demo - 独立窗口
echo 正在启动灵剪 AI 独立窗口，请稍候...
call npm run desktop
if errorlevel 1 (
  echo.
  echo 启动遇到问题，请把上方错误信息发给我。
  pause
)
