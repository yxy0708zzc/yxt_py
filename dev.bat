@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

rem 本地一键启动：MySQL + 后端(热重载) + 前端 Vite
rem 参数示例：dev.bat --backend-only / dev.bat --build / dev.bat --no-open / dev.bat --no-reload

if not exist ".venv\Scripts\python.exe" (
  echo [错误] 未找到虚拟环境 .venv，请先执行：
  echo          python -m venv .venv
  echo          .venv\Scripts\python.exe -m pip install -r requirements.txt
  echo.
  pause
  exit /b 1
)

.venv\Scripts\python.exe ops\dev.py %*
set "EXITCODE=%errorlevel%"

if not "%EXITCODE%"=="0" (
  echo.
  echo 启动失败（退出码 %EXITCODE%），请查看上面的日志。
  pause
)

exit /b %EXITCODE%
