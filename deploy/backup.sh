#!/bin/bash
# Ежедневный бэкап БД трекера привычек
# Хранит последние 7 копий, сжимает gzip

set -e

APP_DIR="/home/dvt/DVT_habbit"
DB_PATH="$APP_DIR/.tmp/habits.db"
BACKUP_DIR="$APP_DIR/backups"
RETENTION=7

mkdir -p "$BACKUP_DIR"

# Проверка целостности БД перед бэкапом
if ! sqlite3 "$DB_PATH" "PRAGMA integrity_check;" 2>/dev/null | grep -q "^ok$"; then
    echo "[ERROR] $(date): integrity_check failed for $DB_PATH" >&2
    exit 1
fi

# Имя файла: habits-YYYY-MM-DD.sqlite.gz
BACKUP_FILE="$BACKUP_DIR/habits-$(date +%Y-%m-%d).sqlite.gz"

# Копируем и сжимаем
sqlite3 "$DB_PATH" ".backup /dev/stdout" | gzip > "$BACKUP_FILE"

# Проверяем, что бэкап не пустой
if [ ! -s "$BACKUP_FILE" ]; then
    echo "[ERROR] $(date): backup file is empty" >&2
    rm -f "$BACKUP_FILE"
    exit 1
fi

# Удаляем старые бэкапы
ls -1tr "$BACKUP_DIR"/habits-*.sqlite.gz 2>/dev/null | head -n -$RETENTION | xargs -r rm

echo "[OK] $(date): backup saved: $(basename $BACKUP_FILE) ($(du -h $BACKUP_FILE | cut -f1))"
