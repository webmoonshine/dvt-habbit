---
name: Habit Tracker Project Structure
description: Основная структура проекта трекера привычек
type: project
---

# Habit Tracker Project Structure

## Architecture
**Frontend:** HTML + Vanilla JS  
**Backend:** Python (Flask/FastAPI)  
**Database:** SQLite (легкость развертывания на Debian)  
**Server:** Debian 13

## File Structure
```
x:\Projects\Habit\
├── .env                          # Переменные окружения (api keys, config)
├── .gitignore                    # Игнорируемые файлы
├── requirements.txt              # Python зависимости
├── README.md                     # Инструкция по установке
└── directives/                   # SOPs (инструкции в Markdown)
    ├── setup_debian.md           # Установка и настройка на Debian 13
    ├── scrape_habit_api.md       # API для привычек
    └── backup_schedule.md        # Расписние резервного копирования

├── execution/                    # Python скрипты (детерминировые инструменты)
    ├── app.py                    # Основной Flask/FastAPI сервер
    ├── database.py               # Работа с SQLite
    ├── api_habits.py             # API endpoints для привычек
    └── utils.py                  # Утилиты

├── static/                       # Статические файлы
    ├── css/
    │   └── style.css             # Стилизация таблицы
    └── js/
        └── main.js               # Vanilla JS логика

└── templates/                    # HTML шаблоны
    └── index.html                # Основной интерфейс - таблица привычек
```

## Интерфейс - Таблица
```
Строки: Даты (сегодня, вчера, позавчера, ...)
Столбцы: Привычки (название, checkbox/прогресс)
```

## Data Flow
1. User opens browser → loads `templates/index.html`
2. `static/js/main.js` fetches data from Python API
3. Python (`execution/app.py`) serves data from SQLite
4. User updates habit → AJAX call to API → DB update