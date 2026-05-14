# Habit Tracker

Трекер привычек на Python + HTML + Vanilla JS

## Установка на Debian 13

```bash
# Обновление системы
sudo apt update && sudo apt upgrade -y

# Установка Python и зависимостей
sudo apt install python3 python3-pip python3-venv -y

# Клонирование репозитория
cd x:/Projects/Habit

# Создание виртуального окружения
python3 -m venv venv
source venv/bin/activate

# Установка зависимостей
pip install -r requirements.txt

# Запуск сервера
python execution/app.py
```

## Доступ
Откройте браузер: `http://localhost:5000`