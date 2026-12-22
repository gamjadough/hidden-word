@echo off
chcp 65001 >nul
cd /d "%~dp0"
node prepare-model.mjs
if not exist "data\lexicon.json" echo 어휘 관계 사전은 README.md의 방법으로 별도 준비해 주세요.
pause
