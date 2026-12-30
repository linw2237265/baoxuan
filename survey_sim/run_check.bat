@echo off
chcp 65001 >nul
cd /d "%~dp0"
py -c "import openpyxl, xlrd" 2>nul || py -m pip install openpyxl xlrd
py import_check.py %*
pause
