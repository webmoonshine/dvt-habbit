@echo off
cd /d x:\Projects\Habit

echo [1/4] Создание виртуального окружения...
python -m venv venv --always-copy

echo [2/4] Активация окружения...
call venv\Scripts\activate.bat

echo [3/4] Установка зависимостей...
pip install -r requirements.txt

echo [4/4] Запуск сервера...
python execution\app.py

pause