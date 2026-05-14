#!/usr/bin/env python3
"""
Миграция схемы БД: добавляет таблицы users, sessions и поля user_id.
Безопасно выполняется на существующей БД — создаёт дефолтного пользователя
и привязывает к нему все существующие записи.
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

import bcrypt
import aiosqlite

BASE_DIR = Path(__file__).parent.parent
DB_PATH = BASE_DIR / ".tmp" / "habits.db"


async def migrate():
    print(f"Миграция БД: {DB_PATH}")

    if not DB_PATH.exists():
        print("БД не найдена. Приложение создаст её при первом запуске.")
        return

    db = await aiosqlite.connect(str(DB_PATH))
    db.row_factory = aiosqlite.Row

    # Проверяем текущую версию схемы
    cursor = await db.execute("PRAGMA user_version")
    row = await cursor.fetchone()
    version = row[0] if row else 0
    print(f"Текущая версия схемы: {version}")

    if version >= 1:
        print("Схема уже актуальна.")
        await db.close()
        return

    # === Миграция 1: таблицы users и sessions ===
    print("Создание таблицы users...")
    await db.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            failed_login_attempts INTEGER DEFAULT 0,
            locked_until TIMESTAMP DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            expires_at TIMESTAMP NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
    """)

    # Дефолтный пользователь
    cursor = await db.execute("SELECT COUNT(*) FROM users")
    row = await cursor.fetchone()
    if row[0] == 0:
        pw_hash = bcrypt.hashpw(b"admin", bcrypt.gensalt()).decode()
        await db.execute(
            "INSERT INTO users (id, username, password_hash) VALUES (1, ?, ?)",
            ("admin", pw_hash)
        )
        print("  Создан пользователь admin / admin")

    # Добавляем колонку user_id в calendars (если нет)
    try:
        await db.execute("ALTER TABLE calendars ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1")
        print("  Добавлена колонка calendars.user_id")
    except Exception:
        print("  calendars.user_id уже существует")

    # Добавляем колонку user_id в habits
    try:
        await db.execute("ALTER TABLE habits ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1")
        print("  Добавлена колонка habits.user_id")
    except Exception:
        print("  habits.user_id уже существует")

    # Добавляем колонку user_id в habit_records
    try:
        await db.execute("ALTER TABLE habit_records ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1")
        print("  Добавлена колонка habit_records.user_id")
    except Exception:
        print("  habit_records.user_id уже существует")

    # Добавляем внешние ключи (SQLite поддерживает только FOREIGN KEY при CREATE TABLE,
    # но они уже указаны в init_db нового app.py — для старых БД игнорируем)

    # Обновляем версию схемы
    await db.execute("PRAGMA user_version = 1")
    await db.commit()
    await db.close()

    print("\nМиграция завершена. Версия схемы: 1")
    print("Дефолтный пользователь: admin / пароль: admin")


if __name__ == "__main__":
    import asyncio
    asyncio.run(migrate())
