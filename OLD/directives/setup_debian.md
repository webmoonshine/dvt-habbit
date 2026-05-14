# Установка Habit Tracker на Debian 13

## Цели
- Развернуть трекер привычек на Debian 13
- Настроить Python окружение
- Запустить сервер Flask

## Требования
- Debian 13
- Python 3.10+

## Процесс установки

### 1. Установка Python и зависимостей

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install python3 python3-pip python3-venv python3-dev -y
```

### 2. Клонирование и настройка

```bash
git clone <repo-url> /opt/habit-tracker
cd /opt/habit-tracker
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

### 3. Запуск

```bash
python execution/app.py
```

Сервер доступен на `http://0.0.0.0:5000`

## Запуск как systemd-сервис

```bash
sudo nano /etc/systemd/system/habit-tracker.service
```

```
[Unit]
Description=Habit Tracker
After=network.target

[Service]
User=www-data
WorkingDirectory=/opt/habit-tracker
ExecStart=/opt/habit-tracker/venv/bin/python /opt/habit-tracker/execution/app.py
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now habit-tracker
```

## Проверка

```bash
curl http://localhost:5000
# Должен вернуть HTML страницу
```

## Сброс БД

```bash
rm db/habits.db
python execution/app.py
```

## Возможные проблемы

### Порт занят

```bash
sudo lsof -i :5000
# или
sudo kill $(sudo lsof -t -i:5000)
```

### Ошибка Flask при запуске

Убедитесь, что находитесь в виртуальном окружении:
```bash
source venv/bin/activate
which python  # должен показывать /opt/habit-tracker/venv/bin/python
```