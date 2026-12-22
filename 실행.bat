@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 이상을 설치한 후 다시 실행해 주세요.
  pause
  exit /b 1
)
if not exist "data\vectors.bin" node unpack-model.mjs
if not exist "data\lexicon.json" node unpack-model.mjs
if not exist "data\vectors.bin" (
  echo 최초 모델 준비가 필요합니다. 모델준비.bat을 먼저 실행해 주세요.
  pause
  exit /b 1
)
if not exist "data\lexicon.json" (
  echo 어휘 관계 파일이 없습니다. README.md의 사전 준비 방법을 참고해 주세요.
  pause
  exit /b 1
)
node server.mjs --open
pause
