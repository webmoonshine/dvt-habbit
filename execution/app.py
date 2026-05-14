"""
Трекер привычек — сервер на FastAPI + JSON API
Многопользовательский режим с HTTP-only cookie-аутентификацией
"""

import os
import sys
import time
import secrets
import logging
import logging.handlers
from datetime import datetime, timedelta
from pathlib import Path
from collections import defaultdict

sys.path.insert(0, str(Path(__file__).parent.parent))

from fastapi import FastAPI, Request, Query, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from jinja2 import Environment, FileSystemLoader
from pydantic import BaseModel
import aiosqlite
import uvicorn
import bcrypt

APP_START = int(time.time())
BASE_DIR = Path(__file__).parent.parent
templates_dir = BASE_DIR / "templates"
env = Environment(loader=FileSystemLoader(str(templates_dir)))

DB_PATH = BASE_DIR / ".tmp" / "habits.db"

# ─── Логирование ────────────────────────────────────────────
LOG_DIR = BASE_DIR / ".tmp" / "logs"
LOG_DIR.mkdir(parents=True, exist_ok=True)

logger = logging.getLogger("habbit")
logger.setLevel(logging.INFO)
fh = logging.handlers.RotatingFileHandler(
    str(LOG_DIR / "app.log"), maxBytes=5_000_000, backupCount=3, encoding="utf-8"
)
fh.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s"))
logger.addHandler(fh)

# ─── FastAPI ─────────────────────────────────────────────────
app = FastAPI(title="Трекер привычек")

static_dir = BASE_DIR / "static"
if static_dir.exists():
    app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")

# ─── CORS ────────────────────────────────────────────────────
CORS_ORIGIN = os.getenv("CORS_ORIGIN", "")
origins = [CORS_ORIGIN] if CORS_ORIGIN else []
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Security Headers ────────────────────────────────────────
@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store, must-revalidate"
    return response

# ─── Rate Limiting (in-memory) ───────────────────────────────
login_attempts: dict = defaultdict(list)

def check_login_rate_limit(ip: str) -> bool:
    now = time.time()
    window = 60
    max_attempts = 20
    attempts = [t for t in login_attempts[ip] if now - t < window]
    login_attempts[ip] = attempts
    if len(attempts) >= max_attempts:
        return False
    login_attempts[ip].append(now)
    return True

# ─── Модели ─────────────────────────────────────────────────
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

class RegisterRequest(BaseModel):
    username: str
    password: str

class LoginRequest(BaseModel):
    username: str
    password: str

# ─── Инициализация БД ───────────────────────────────────────
async def get_db():
    db = await aiosqlite.connect(str(DB_PATH))
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA foreign_keys = ON")
    await db.execute("PRAGMA journal_mode = WAL")
    return db

async def init_db():
    os.makedirs(DB_PATH.parent, exist_ok=True)
    db = await get_db()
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

        CREATE TABLE IF NOT EXISTS calendars (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS habits (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL DEFAULT 1,
            calendar_id INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (calendar_id) REFERENCES calendars(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS habit_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL DEFAULT 1,
            habit_id INTEGER NOT NULL,
            record_date DATE NOT NULL,
            completed INTEGER DEFAULT 0,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (habit_id) REFERENCES habits(id) ON DELETE CASCADE,
            UNIQUE(habit_id, record_date)
        );
    """)

    # ─── Миграция существующей БД: добавляем колонки user_id ──
    for table, col in [("calendars", "user_id"), ("habits", "user_id"), ("habit_records", "user_id")]:
        try:
            await db.execute(f"ALTER TABLE {table} ADD COLUMN {col} INTEGER NOT NULL DEFAULT 1")
            logger.info(f"Migrated: added {col} to {table}")
        except Exception:
            pass  # колонка уже существует

    cursor = await db.execute("SELECT COUNT(*) FROM users")
    row = await cursor.fetchone()
    if row[0] == 0:
        pw_hash = bcrypt.hashpw(b"admin", bcrypt.gensalt()).decode()
        await db.execute(
            "INSERT INTO users (id, username, password_hash) VALUES (1, ?, ?)",
            ("admin", pw_hash)
        )
        await db.commit()
        logger.info("Created default user: admin / admin")

    cursor = await db.execute("SELECT COUNT(*) FROM calendars")
    row = await cursor.fetchone()
    if row[0] == 0:
        await db.execute(
            "INSERT INTO calendars (id, user_id, name) VALUES (1, 1, 'Мой календарь привычек')"
        )
        await db.commit()

    await db.close()

@app.on_event("startup")
async def startup():
    await init_db()
    logger.info("Application started")

# ─── Healthcheck ─────────────────────────────────────────────
@app.get("/health")
async def health():
    status = "ok"
    try:
        db = await get_db()
        await db.execute("SELECT 1")
        await db.close()
    except Exception as e:
        status = f"db_error: {e}"
        return JSONResponse({"status": status}, status_code=503)
    return JSONResponse({
        "status": status,
        "uptime": int(time.time()) - APP_START
    })

# ─── Auth Helpers ────────────────────────────────────────────
COOKIE_NAME = "session"
SESSION_TTL_HOURS = 168  # 7 дней

async def create_session(user_id: int) -> str:
    session_id = secrets.token_hex(32)
    expires_at = datetime.utcnow() + timedelta(hours=SESSION_TTL_HOURS)
    db = await get_db()
    await db.execute(
        "INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
        (session_id, user_id, expires_at.isoformat())
    )
    await db.commit()
    await db.close()
    return session_id

async def get_user_from_session(session_id: str):
    db = await get_db()
    cursor = await db.execute(
        "SELECT u.id, u.username FROM sessions s "
        "JOIN users u ON s.user_id = u.id "
        "WHERE s.id = ? AND s.expires_at > datetime('now')",
        (session_id,)
    )
    row = await cursor.fetchone()
    await db.close()
    if row:
        return {"id": row["id"], "username": row["username"]}
    return None

async def delete_session(session_id: str):
    db = await get_db()
    await db.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
    await db.commit()
    await db.close()

async def cleanup_expired_sessions():
    db = await get_db()
    await db.execute("DELETE FROM sessions WHERE expires_at <= datetime('now')")
    await db.commit()
    await db.close()

# ─── Auth Middleware ─────────────────────────────────────────
async def get_current_user(request: Request):
    session_id = request.cookies.get(COOKIE_NAME)
    if not session_id:
        return None
    return await get_user_from_session(session_id)

def require_auth(user):
    if not user:
        raise HTTPException(status_code=401, detail="Не авторизован")
    return user

# ─── API: Auth ───────────────────────────────────────────────
@app.post("/api/auth/register")
async def register(data: RegisterRequest):
    username = data.username.strip()
    password = data.password.strip()

    if not username or len(username) < 3:
        return JSONResponse({"error": "Имя пользователя — минимум 3 символа"}, status_code=400)
    if not password or len(password) < 4:
        return JSONResponse({"error": "Пароль — минимум 4 символа"}, status_code=400)

    db = await get_db()
    cursor = await db.execute("SELECT id FROM users WHERE username = ?", (username,))
    if await cursor.fetchone():
        await db.close()
        return JSONResponse({"error": "Пользователь уже существует"}, status_code=409)

    pw_hash = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
    await db.execute(
        "INSERT INTO users (username, password_hash) VALUES (?, ?)",
        (username, pw_hash)
    )
    await db.commit()

    cursor = await db.execute("SELECT id FROM users WHERE username = ?", (username,))
    user_row = await cursor.fetchone()
    session_id = await create_session(user_row["id"])
    await db.close()

    response = JSONResponse({"status": "ok", "username": username})
    response.set_cookie(
        key=COOKIE_NAME, value=session_id,
        httponly=True, secure=False, samesite="lax",
        max_age=SESSION_TTL_HOURS * 3600, path="/"
    )
    logger.info(f"User registered: {username}")
    return response

@app.post("/api/auth/login")
async def login(data: LoginRequest, request: Request):
    username = data.username.strip()
    password = data.password.strip()

    ip = request.client.host if request.client else "unknown"
    if not check_login_rate_limit(ip):
        return JSONResponse(
            {"error": "Слишком много попыток. Попробуйте через минуту."},
            status_code=429
        )

    db = await get_db()
    cursor = await db.execute(
        "SELECT id, username, password_hash, failed_login_attempts, locked_until "
        "FROM users WHERE username = ?",
        (username,)
    )
    user = await cursor.fetchone()

    if not user:
        await db.close()
        return JSONResponse({"error": "Неверное имя пользователя или пароль"}, status_code=401)

    if user["locked_until"]:
        try:
            locked_until = datetime.fromisoformat(user["locked_until"])
            if locked_until > datetime.utcnow():
                await db.close()
                return JSONResponse(
                    {"error": "Аккаунт заблокирован на 15 минут"}, status_code=423
                )
        except ValueError:
            pass

    if not bcrypt.checkpw(password.encode(), user["password_hash"].encode()):
        attempts = user["failed_login_attempts"] + 1
        if attempts >= 5:
            locked_until = (datetime.utcnow() + timedelta(minutes=15)).isoformat()
            await db.execute(
                "UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?",
                (attempts, locked_until, user["id"])
            )
            logger.warning(f"User {username} locked for 15 min")
        else:
            await db.execute(
                "UPDATE users SET failed_login_attempts = ? WHERE id = ?",
                (attempts, user["id"])
            )
        await db.commit()
        await db.close()
        return JSONResponse({"error": "Неверное имя пользователя или пароль"}, status_code=401)

    await db.execute(
        "UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?",
        (user["id"],)
    )
    await db.commit()

    session_id = await create_session(user["id"])
    await db.close()
    await cleanup_expired_sessions()

    response = JSONResponse({"status": "ok", "username": user["username"]})
    response.set_cookie(
        key=COOKIE_NAME, value=session_id,
        httponly=True, secure=False, samesite="lax",
        max_age=SESSION_TTL_HOURS * 3600, path="/"
    )
    logger.info(f"User logged in: {username}")
    return response

@app.post("/api/auth/logout")
async def logout(request: Request):
    session_id = request.cookies.get(COOKIE_NAME)
    if session_id:
        await delete_session(session_id)
    response = JSONResponse({"status": "ok"})
    response.delete_cookie(key=COOKIE_NAME, path="/")
    return response

@app.get("/api/auth/me")
async def me(request: Request):
    user = await get_current_user(request)
    if not user:
        return JSONResponse({"user": None})
    return JSONResponse({"user": user})

# ─── Главная ─────────────────────────────────────────────────
@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    template = env.get_template("index.html")
    html = template.render(cache_bust=APP_START)
    return Response(
        content=html, media_type="text/html",
        headers={"Cache-Control": "no-store, must-revalidate"}
    )

# ─── API: Календари ──────────────────────────────────────────
@app.get("/api/calendars")
async def get_calendars(request: Request):
    user = await get_current_user(request)
    if not user:
        return JSONResponse([])
    db = await get_db()
    rows = await db.execute(
        "SELECT * FROM calendars WHERE user_id = ? ORDER BY id",
        (user["id"],)
    )
    calendars = await rows.fetchall()
    await db.close()
    return JSONResponse([dict(c) for c in calendars])

@app.post("/api/calendars")
async def create_calendar(data: CalendarCreate, request: Request):
    user = await get_current_user(request)
    require_auth(user)
    name = data.name.strip()
    if not name:
        return JSONResponse({"error": "Имя календаря не может быть пустым"}, status_code=400)
    db = await get_db()
    cursor = await db.execute(
        "INSERT INTO calendars (user_id, name) VALUES (?, ?)",
        (user["id"], name)
    )
    await db.commit()
    cal_id = cursor.lastrowid
    await db.close()
    return JSONResponse({"id": cal_id, "name": name}, status_code=201)

@app.put("/api/calendars/{cal_id}")
async def rename_calendar(cal_id: int, data: CalendarRename, request: Request):
    user = await get_current_user(request)
    require_auth(user)
    name = data.name.strip()
    if not name:
        return JSONResponse({"error": "Имя календаря не может быть пустым"}, status_code=400)
    db = await get_db()
    await db.execute(
        "UPDATE calendars SET name = ? WHERE id = ? AND user_id = ?",
        (name, cal_id, user["id"])
    )
    await db.commit()
    await db.close()
    return JSONResponse({"status": "success"})

@app.delete("/api/calendars/{cal_id}")
async def delete_calendar(cal_id: int, request: Request):
    user = await get_current_user(request)
    require_auth(user)
    db = await get_db()
    await db.execute(
        "DELETE FROM habit_records WHERE habit_id IN "
        "(SELECT id FROM habits WHERE calendar_id = ? AND user_id = ?)",
        (cal_id, user["id"])
    )
    await db.execute(
        "DELETE FROM habits WHERE calendar_id = ? AND user_id = ?",
        (cal_id, user["id"])
    )
    await db.execute(
        "DELETE FROM calendars WHERE id = ? AND user_id = ?",
        (cal_id, user["id"])
    )
    await db.commit()
    await db.close()
    return JSONResponse({"status": "success"})

# ─── API: Привычки ───────────────────────────────────────────
@app.get("/api/habits")
async def get_habits(request: Request, calendar_id: int = Query(None)):
    user = await get_current_user(request)
    if not user:
        return JSONResponse([])
    db = await get_db()
    if calendar_id:
        rows = await db.execute(
            "SELECT * FROM habits WHERE user_id = ? AND calendar_id = ? ORDER BY id",
            (user["id"], calendar_id)
        )
    else:
        rows = await db.execute(
            "SELECT * FROM habits WHERE user_id = ? ORDER BY id",
            (user["id"],)
        )
    habits = await rows.fetchall()
    await db.close()
    return JSONResponse([dict(h) for h in habits])

@app.post("/api/habits")
async def create_habit(data: HabitCreate, request: Request):
    user = await get_current_user(request)
    require_auth(user)
    name = data.name.strip()
    if not name:
        return JSONResponse({"error": "Название не может быть пустым"}, status_code=400)
    db = await get_db()
    cursor = await db.execute(
        "INSERT INTO habits (user_id, calendar_id, name, description) VALUES (?, ?, ?, ?)",
        (user["id"], data.calendar_id, name, data.description)
    )
    await db.commit()
    habit_id = cursor.lastrowid
    await db.close()
    return JSONResponse({
        "id": habit_id, "name": name, "calendar_id": data.calendar_id
    }, status_code=201)

@app.delete("/api/habits/{habit_id}")
async def delete_habit(habit_id: int, request: Request):
    user = await get_current_user(request)
    require_auth(user)
    db = await get_db()
    await db.execute(
        "DELETE FROM habit_records WHERE habit_id = ? AND user_id = ?",
        (habit_id, user["id"])
    )
    await db.execute(
        "DELETE FROM habits WHERE id = ? AND user_id = ?",
        (habit_id, user["id"])
    )
    await db.commit()
    await db.close()
    return JSONResponse({"status": "success"})

@app.put("/api/habits/{habit_id}")
async def rename_habit(habit_id: int, data: HabitRename, request: Request):
    user = await get_current_user(request)
    require_auth(user)
    name = data.name.strip()
    if not name:
        return JSONResponse({"error": "Название не может быть пустым"}, status_code=400)
    db = await get_db()
    await db.execute(
        "UPDATE habits SET name = ? WHERE id = ? AND user_id = ?",
        (name, habit_id, user["id"])
    )
    await db.commit()
    await db.close()
    return JSONResponse({"status": "success"})

# ─── API: Записи привычек ────────────────────────────────────
@app.get("/api/habits/{habit_id}/records")
async def get_habit_records(habit_id: int, request: Request, year: int = Query(None)):
    user = await get_current_user(request)
    if not user:
        return JSONResponse([])
    db = await get_db()
    if year:
        rows = await db.execute(
            "SELECT * FROM habit_records WHERE habit_id = ? AND user_id = ? "
            "AND strftime('%Y', record_date) = ? AND completed = 1",
            (habit_id, user["id"], str(year))
        )
    else:
        rows = await db.execute(
            "SELECT * FROM habit_records WHERE habit_id = ? AND user_id = ? AND completed = 1",
            (habit_id, user["id"])
        )
    records = await rows.fetchall()
    await db.close()
    return JSONResponse([dict(r) for r in records])

@app.put("/api/habits/{habit_id}/records/{date_str}")
async def toggle_record(habit_id: int, date_str: str, data: RecordToggle, request: Request):
    user = await get_current_user(request)
    require_auth(user)
    db = await get_db()
    await db.execute(
        "INSERT INTO habit_records (user_id, habit_id, record_date, completed) "
        "VALUES (?, ?, ?, ?) "
        "ON CONFLICT(habit_id, record_date) DO UPDATE SET completed = excluded.completed",
        (user["id"], habit_id, date_str, 1 if data.completed else 0)
    )
    await db.commit()
    await db.close()
    return JSONResponse({"status": "success"})

# ─── API: Массовые записи ────────────────────────────────────
@app.get("/api/records")
async def get_records(
    request: Request,
    dates: str = Query(None),
    year: int = Query(None),
    calendar_id: int = Query(None)
):
    user = await get_current_user(request)
    if not user:
        return JSONResponse([])

    db = await get_db()

    if calendar_id and year:
        rows = await db.execute(
            "SELECT hr.* FROM habit_records hr "
            "JOIN habits h ON hr.habit_id = h.id "
            "WHERE h.calendar_id = ? AND h.user_id = ? "
            "AND strftime('%Y', hr.record_date) = ?",
            (calendar_id, user["id"], str(year))
        )
        records = await rows.fetchall()
        await db.close()
        return JSONResponse([dict(r) for r in records])

    if not dates:
        await db.close()
        return JSONResponse([])

    date_list = dates.split(",")
    placeholders = ",".join("?" for _ in date_list)
    rows = await db.execute(
        f"SELECT hr.* FROM habit_records hr "
        f"JOIN habits h ON hr.habit_id = h.id "
        f"WHERE hr.record_date IN ({placeholders}) AND h.user_id = ?",
        [*date_list, user["id"]]
    )
    records = await rows.fetchall()
    await db.close()
    return JSONResponse([dict(r) for r in records])

# ─── API: Список годов ───────────────────────────────────────
@app.get("/api/years")
async def get_years(request: Request, calendar_id: int = Query(None)):
    user = await get_current_user(request)
    if not user:
        return JSONResponse([])
    db = await get_db()
    if calendar_id:
        rows = await db.execute(
            "SELECT DISTINCT CAST(strftime('%Y', hr.record_date) AS INTEGER) AS year "
            "FROM habit_records hr "
            "JOIN habits h ON hr.habit_id = h.id "
            "WHERE h.calendar_id = ? AND h.user_id = ? "
            "ORDER BY year DESC",
            (calendar_id, user["id"])
        )
    else:
        rows = await db.execute(
            "SELECT DISTINCT CAST(strftime('%Y', hr.record_date) AS INTEGER) AS year "
            "FROM habit_records hr "
            "JOIN habits h ON hr.habit_id = h.id "
            "WHERE h.user_id = ? "
            "ORDER BY year DESC",
            (user["id"],)
        )
    years = await rows.fetchall()
    await db.close()
    result = [row["year"] for row in years]
    if not result:
        return JSONResponse([datetime.now().year])
    return JSONResponse(result)


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8001, log_level="warning")
