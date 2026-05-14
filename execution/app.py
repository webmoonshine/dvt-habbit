"""
Трекер привычек — сервер на FastAPI + JSON API
Портирован из заброшенного проекта OLD (Flask → FastAPI, синхронный SQLite3 → aiosqlite)
"""

import os
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from fastapi import FastAPI, Request, Query
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.responses import Response
from jinja2 import Environment, FileSystemLoader
from pydantic import BaseModel
import aiosqlite
import uvicorn

# ---------- Jinja2 ----------
import time
APP_START = int(time.time())
BASE_DIR = Path(__file__).parent.parent
templates_dir = BASE_DIR / "templates"
env = Environment(loader=FileSystemLoader(str(templates_dir)))

app = FastAPI(title="Трекер привычек")

# Статика (CSS, JS)
static_dir = BASE_DIR / "static"
if static_dir.exists():
    app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")

    @app.middleware("http")
    async def add_no_cache_header(request: Request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-store, must-revalidate"
        return response

DB_PATH = BASE_DIR / ".tmp" / "habits.db"

# ---------- Модели ----------
class CalendarCreate(BaseModel):
    name: str

class CalendarRename(BaseModel):
    name: str

class HabitCreate(BaseModel):
    name: str
    description: str = ""
    calendar_id: int = 1

class RecordToggle(BaseModel):
    completed: bool

class HabitRename(BaseModel):
    name: str

# ---------- Инициализация БД ----------
async def get_db():
    db = await aiosqlite.connect(str(DB_PATH))
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA foreign_keys = ON")
    return db

async def init_db():
    os.makedirs(DB_PATH.parent, exist_ok=True)
    db = await get_db()
    await db.executescript("""
        CREATE TABLE IF NOT EXISTS calendars (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS habits (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            calendar_id INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (calendar_id) REFERENCES calendars(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS habit_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            habit_id INTEGER NOT NULL,
            record_date DATE NOT NULL,
            completed INTEGER DEFAULT 0,
            FOREIGN KEY (habit_id) REFERENCES habits(id) ON DELETE CASCADE,
            UNIQUE(habit_id, record_date)
        );
    """)
    await db.commit()

    cursor = await db.execute("SELECT COUNT(*) FROM calendars")
    row = await cursor.fetchone()
    if row[0] == 0:
        await db.execute("INSERT INTO calendars (name) VALUES (?)", ("Мой календарь привычек",))
        await db.commit()
        cursor2 = await db.execute("SELECT id FROM calendars ORDER BY id DESC LIMIT 1")
        cal = await cursor2.fetchone()
        cal_id = cal["id"]
        habits = ["Зарядка", "Чтение", "Медитация", "Вода 2л"]
        for h in habits:
            await db.execute(
                "INSERT INTO habits (calendar_id, name) VALUES (?, ?)",
                (cal_id, h)
            )
        await db.commit()
    await db.close()

@app.on_event("startup")
async def startup():
    await init_db()

# ---------- Главная ----------
@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    template = env.get_template("index.html")
    html = template.render(cache_bust=APP_START)
    return Response(content=html, media_type="text/html",
                    headers={"Cache-Control": "no-store, must-revalidate"})

# ---------- API: Календари ----------
@app.get("/api/calendars")
async def get_calendars():
    db = await get_db()
    rows = await db.execute("SELECT * FROM calendars ORDER BY id")
    calendars = await rows.fetchall()
    await db.close()
    return JSONResponse([dict(c) for c in calendars])

@app.post("/api/calendars")
async def create_calendar(data: CalendarCreate):
    name = data.name.strip()
    if not name:
        return JSONResponse({"error": "Имя календаря не может быть пустым"}, status_code=400)
    db = await get_db()
    cursor = await db.execute("INSERT INTO calendars (name) VALUES (?)", (name,))
    await db.commit()
    cal_id = cursor.lastrowid
    await db.close()
    return JSONResponse({"id": cal_id, "name": name}, status_code=201)

@app.put("/api/calendars/{cal_id}")
async def rename_calendar(cal_id: int, data: CalendarRename):
    name = data.name.strip()
    if not name:
        return JSONResponse({"error": "Имя календаря не может быть пустым"}, status_code=400)
    db = await get_db()
    await db.execute("UPDATE calendars SET name = ? WHERE id = ?", (name, cal_id))
    await db.commit()
    await db.close()
    return JSONResponse({"status": "success"})

@app.delete("/api/calendars/{cal_id}")
async def delete_calendar(cal_id: int):
    db = await get_db()
    await db.execute("DELETE FROM habit_records WHERE habit_id IN (SELECT id FROM habits WHERE calendar_id = ?)", (cal_id,))
    await db.execute("DELETE FROM habits WHERE calendar_id = ?", (cal_id,))
    await db.execute("DELETE FROM calendars WHERE id = ?", (cal_id,))
    await db.commit()
    await db.close()
    return JSONResponse({"status": "success"})

# ---------- API: Привычки ----------
@app.get("/api/habits")
async def get_habits(calendar_id: int = Query(None)):
    db = await get_db()
    if calendar_id:
        rows = await db.execute(
            "SELECT * FROM habits WHERE calendar_id = ? ORDER BY id", (calendar_id,)
        )
    else:
        rows = await db.execute("SELECT * FROM habits ORDER BY id")
    habits = await rows.fetchall()
    await db.close()
    return JSONResponse([dict(h) for h in habits])

@app.post("/api/habits")
async def create_habit(data: HabitCreate):
    name = data.name.strip()
    if not name:
        return JSONResponse({"error": "Название не может быть пустым"}, status_code=400)
    db = await get_db()
    cursor = await db.execute(
        "INSERT INTO habits (calendar_id, name, description) VALUES (?, ?, ?)",
        (data.calendar_id, name, data.description)
    )
    await db.commit()
    habit_id = cursor.lastrowid
    await db.close()
    return JSONResponse({"id": habit_id, "name": name, "calendar_id": data.calendar_id}, status_code=201)

@app.delete("/api/habits/{habit_id}")
async def delete_habit(habit_id: int):
    db = await get_db()
    await db.execute("DELETE FROM habit_records WHERE habit_id = ?", (habit_id,))
    await db.execute("DELETE FROM habits WHERE id = ?", (habit_id,))
    await db.commit()
    await db.close()
    return JSONResponse({"status": "success"})

@app.put("/api/habits/{habit_id}")
async def rename_habit(habit_id: int, data: HabitRename):
    name = data.name.strip()
    if not name:
        return JSONResponse({"error": "Название не может быть пустым"}, status_code=400)
    db = await get_db()
    cursor = await db.execute("SELECT id FROM habits WHERE id = ?", (habit_id,))
    row = await cursor.fetchone()
    if not row:
        await db.close()
        return JSONResponse({"error": "Привычка не найдена"}, status_code=404)
    await db.execute("UPDATE habits SET name = ? WHERE id = ?", (name, habit_id))
    await db.commit()
    await db.close()
    return JSONResponse({"status": "success"})

# ---------- API: Записи привычек ----------
@app.get("/api/habits/{habit_id}/records")
async def get_habit_records(habit_id: int, year: int = Query(None)):
    db = await get_db()
    if year:
        rows = await db.execute(
            "SELECT * FROM habit_records WHERE habit_id = ? "
            "AND strftime('%Y', record_date) = ? AND completed = 1",
            (habit_id, str(year))
        )
    else:
        rows = await db.execute(
            "SELECT * FROM habit_records WHERE habit_id = ? AND completed = 1",
            (habit_id,)
        )
    records = await rows.fetchall()
    await db.close()
    return JSONResponse([dict(r) for r in records])

@app.put("/api/habits/{habit_id}/records/{date_str}")
async def toggle_record(habit_id: int, date_str: str, data: RecordToggle):
    db = await get_db()
    await db.execute(
        "INSERT INTO habit_records (habit_id, record_date, completed) VALUES (?, ?, ?) "
        "ON CONFLICT(habit_id, record_date) DO UPDATE SET completed = excluded.completed",
        (habit_id, date_str, 1 if data.completed else 0)
    )
    await db.commit()
    await db.close()
    return JSONResponse({"status": "success"})

# ---------- API: Массовые записи ----------
@app.get("/api/records")
async def get_records(
    dates: str = Query(None),
    year: int = Query(None),
    calendar_id: int = Query(None)
):
    db = await get_db()

    # Режим: все записи календаря за год (для отчётов)
    if calendar_id and year:
        rows = await db.execute(
            "SELECT hr.* FROM habit_records hr "
            "JOIN habits h ON hr.habit_id = h.id "
            "WHERE h.calendar_id = ? AND strftime('%Y', hr.record_date) = ?",
            (calendar_id, str(year))
        )
        records = await rows.fetchall()
        await db.close()
        return JSONResponse([dict(r) for r in records])

    # Режим: записи за конкретные даты (для таблицы)
    if not dates:
        await db.close()
        return JSONResponse([])

    date_list = dates.split(",")
    placeholders = ",".join("?" for _ in date_list)
    rows = await db.execute(
        f"SELECT * FROM habit_records WHERE record_date IN ({placeholders})",
        date_list
    )
    records = await rows.fetchall()
    await db.close()
    return JSONResponse([dict(r) for r in records])

# ---------- API: Список годов ----------
@app.get("/api/years")
async def get_years(calendar_id: int = Query(None)):
    db = await get_db()
    if calendar_id:
        rows = await db.execute(
            "SELECT DISTINCT CAST(strftime('%Y', hr.record_date) AS INTEGER) AS year "
            "FROM habit_records hr "
            "JOIN habits h ON hr.habit_id = h.id "
            "WHERE h.calendar_id = ? "
            "ORDER BY year DESC",
            (calendar_id,)
        )
    else:
        rows = await db.execute(
            "SELECT DISTINCT CAST(strftime('%Y', record_date) AS INTEGER) AS year "
            "FROM habit_records ORDER BY year DESC"
        )
    years = await rows.fetchall()
    await db.close()

    result = [row["year"] for row in years]
    if not result:
        return JSONResponse([datetime.now().year])
    return JSONResponse(result)


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8001)
