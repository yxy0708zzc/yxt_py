@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ================================================
echo   亿心通 · 本地启动
echo ================================================
echo.

rem ---------- 0) 检查虚拟环境 ----------
if not exist ".venv\Scripts\python.exe" (
  echo [错误] 未找到 .venv
  echo        请先执行：
  echo          python -m venv .venv
  echo          .venv\Scripts\python.exe -m pip install -r requirements.txt
  echo.
  pause
  exit /b 1
)

rem ---------- 0.5) Docker 是否可用（没开就尝试拉起）----------
call :ensure_docker
if errorlevel 1 (
  echo [错误] Docker 未就绪，无法启动 MySQL
  echo        请手动打开 Docker Desktop 后重试
  echo.
  pause
  exit /b 1
)

rem ---------- 1) 数据库 ----------
docker ps --filter "name=yxt-mysql" --filter "status=running" --format "{{.Names}}" 2>nul | findstr /i "yxt-mysql" >nul 2>&1
if errorlevel 1 (
  echo [1/3] 启动 MySQL 容器...
  docker compose up -d mysql
  if errorlevel 1 (
    echo [错误] MySQL 启动失败，请查看上面的报错
    echo.
    pause
    exit /b 1
  )
) else (
  echo [1/3] MySQL 已在运行
)

rem ---------- 2) 前端产物 ----------
if not exist "frontend\dist\index.html" (
  echo [2/3] 未找到前端产物，正在构建（首次较慢）...
  pushd frontend
  call npm install --registry=https://registry.npmmirror.com
  call npm run build
  popd
) else (
  echo [2/3] 前端产物已存在（改过前端请先 npm run build）
)

rem ---------- 3) 启动后端 ----------
set "PORT=8702"
for /f "usebackq tokens=2 delims==" %%A in (`findstr /b /i "YXT_PORT=" .env 2^>nul`) do set "PORT=%%A"

echo [3/3] 启动后端...
echo.
echo    站点首页   http://localhost:!PORT!/
echo    普通登录   http://localhost:!PORT!/login
echo    管理后台   http://localhost:!PORT!/manage/login
echo.
echo    按 Ctrl+C 停止服务
echo ================================================
echo.

.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port !PORT!

echo.
echo 服务已停止。
pause
exit /b 0

rem ================================================
rem 子过程：确保 Docker 可用（未运行则尝试启动 Docker Desktop）
rem ================================================
:ensure_docker
docker info >nul 2>&1
if not errorlevel 1 exit /b 0

if not exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" exit /b 1

echo [0/3] Docker 未运行，正在启动 Docker Desktop（最多等 2 分钟）...
start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"

for /l %%i in (1,1,40) do (
  timeout /t 3 /nobreak >nul
  docker info >nul 2>&1
  if not errorlevel 1 (
    echo       Docker 已就绪
    exit /b 0
  )
)
exit /b 1
