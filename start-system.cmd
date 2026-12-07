@echo off
rem ---------------------------------------------------------------------------
rem  IMS - start the whole system in FAST (production) mode.
rem
rem    start-system.cmd            start backend + web (builds the web once if needed)
rem    start-system.cmd --build    rebuild backend jar and web app first (after code changes)
rem
rem  Why not "npm run dev": dev mode compiles every page on its first visit. On this
rem  machine that is seconds per page and minutes for /operations (map libraries).
rem  A production build compiles everything once; pages then load in milliseconds.
rem  Use "npm run dev" only while editing web code.
rem ---------------------------------------------------------------------------
setlocal
cd /d "%~dp0web"

if /i "%~1"=="--build" (
  echo ==^> rebuilding backend jar
  pushd "%~dp0backend"
  call mvnw.cmd -q -DskipTests package || (popd & echo backend build failed & exit /b 1)
  popd
  echo ==^> rebuilding web app
  call npm run build || (echo web build failed & exit /b 1)
  set IMS_RESTART_BACKEND=1
) else if not exist ".next\BUILD_ID" (
  echo ==^> no web build yet - building once (a few minutes^)
  call npm run build || (echo web build failed & exit /b 1)
)

rem "npm start" first makes sure the backend on :8080 is up (scripts/ensure-backend.js),
rem then serves the built web app on http://localhost:3000
call npm start
