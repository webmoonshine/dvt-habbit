import os
from flask import Flask, render_template, request, jsonify
from flask_cors import CORS
from dotenv import load_dotenv
import sqlite3
from datetime import datetime

load_dotenv()

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

app = Flask(__name__,
    template_folder=os.path.join(BASE_DIR, 'templates'),
    static_folder=os.path.join(BASE_DIR, 'static')
)
CORS(app)

DATABASE_PATH = os.getenv('DATABASE_PATH', os.path.join(BASE_DIR, 'db/habits.db'))


def get_db_connection():
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db_connection()
    cursor = conn.cursor()

    # Таблица календарей
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS calendars (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')

    # Таблица привычек
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS habits (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            calendar_id INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            description TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (calendar_id) REFERENCES calendars (id)
        )
    ''')

    # Таблица записей
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS habit_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            habit_id INTEGER NOT NULL,
            record_date DATE NOT NULL,
            completed BOOLEAN DEFAULT FALSE,
            FOREIGN KEY (habit_id) REFERENCES habits (id),
            UNIQUE(habit_id, record_date)
        )
    ''')

    # Миграция: добавляем calendar_id если таблица habits уже была без него
    try:
        cursor.execute("SELECT calendar_id FROM habits LIMIT 1")
    except sqlite3.OperationalError:
        cursor.execute("ALTER TABLE habits ADD COLUMN calendar_id INTEGER NOT NULL DEFAULT 1")

    # Создаём календарь по умолчанию, если нет ни одного
    existing = cursor.execute("SELECT COUNT(*) FROM calendars").fetchone()[0]
    if existing == 0:
        cursor.execute("INSERT INTO calendars (name) VALUES (?)", ("Основной",))
        # Привязываем существующие привычки к нему
        cursor.execute("UPDATE habits SET calendar_id = 1 WHERE calendar_id IS NULL OR calendar_id = 0")

    conn.commit()
    conn.close()


# ───────────────────────── Главная ──────────────────────────

@app.route('/')
def index():
    return render_template('index.html')


# ───────────────────────── Календари ─────────────────────────

@app.route('/api/calendars', methods=['GET'])
def get_calendars():
    conn = get_db_connection()
    cal = conn.execute('SELECT * FROM calendars ORDER BY id').fetchall()
    conn.close()
    return jsonify([dict(c) for c in cal])


@app.route('/api/calendars', methods=['POST'])
def create_calendar():
    data = request.get_json()
    name = data.get('name', '').strip()
    if not name:
        return jsonify({'error': 'Имя календаря не может быть пустым'}), 400
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('INSERT INTO calendars (name) VALUES (?)', (name,))
    conn.commit()
    cal_id = cursor.lastrowid
    conn.close()
    return jsonify({'id': cal_id, 'name': name}), 201


@app.route('/api/calendars/<int:cal_id>', methods=['PUT'])
def rename_calendar(cal_id):
    data = request.get_json()
    name = data.get('name', '').strip()
    if not name:
        return jsonify({'error': 'Имя календаря не может быть пустым'}), 400
    conn = get_db_connection()
    conn.execute('UPDATE calendars SET name = ? WHERE id = ?', (name, cal_id))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})


@app.route('/api/calendars/<int:cal_id>', methods=['DELETE'])
def delete_calendar(cal_id):
    conn = get_db_connection()
    # Удаляем записи привычек этого календаря
    conn.execute('''
        DELETE FROM habit_records WHERE habit_id IN
        (SELECT id FROM habits WHERE calendar_id = ?)
    ''', (cal_id,))
    # Удаляем привычки календаря
    conn.execute('DELETE FROM habits WHERE calendar_id = ?', (cal_id,))
    # Удаляем сам календарь
    conn.execute('DELETE FROM calendars WHERE id = ?', (cal_id,))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})


# ───────────────────────── Привычки ─────────────────────────

@app.route('/api/habits', methods=['GET'])
def get_habits():
    calendar_id = request.args.get('calendar_id', type=int)
    conn = get_db_connection()
    if calendar_id:
        habits = conn.execute(
            'SELECT * FROM habits WHERE calendar_id = ? ORDER BY id', (calendar_id,)
        ).fetchall()
    else:
        habits = conn.execute('SELECT * FROM habits ORDER BY id').fetchall()
    conn.close()
    return jsonify([dict(h) for h in habits])


@app.route('/api/habits', methods=['POST'])
def create_habit():
    data = request.get_json()
    name = data.get('name', '').strip()
    if not name:
        return jsonify({'error': 'Название не может быть пустым'}), 400
    calendar_id = data.get('calendar_id', 1)
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        'INSERT INTO habits (calendar_id, name, description) VALUES (?, ?, ?)',
        (calendar_id, name, data.get('description', ''))
    )
    conn.commit()
    habit_id = cursor.lastrowid
    conn.close()
    return jsonify({'id': habit_id, 'name': name, 'calendar_id': calendar_id}), 201


@app.route('/api/habits/<int:habit_id>', methods=['DELETE'])
def delete_habit(habit_id):
    conn = get_db_connection()
    conn.execute('DELETE FROM habits WHERE id = ?', (habit_id,))
    conn.execute('DELETE FROM habit_records WHERE habit_id = ?', (habit_id,))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})


@app.route('/api/habits/<int:habit_id>/records', methods=['GET'])
def get_habit_records(habit_id):
    """Получить записи привычки за год (для отчёта)"""
    year = request.args.get('year', type=int)
    conn = get_db_connection()
    if year:
        records = conn.execute(
            "SELECT * FROM habit_records WHERE habit_id = ? "
            "AND strftime('%Y', record_date) = ? AND completed = 1",
            (habit_id, str(year))
        ).fetchall()
    else:
        records = conn.execute(
            "SELECT * FROM habit_records WHERE habit_id = ? AND completed = 1",
            (habit_id,)
        ).fetchall()
    conn.close()
    return jsonify([dict(r) for r in records])


@app.route('/api/habits/<int:habit_id>/records/<date_str>', methods=['PUT'])
def update_habit_record(habit_id, date_str):
    data = request.get_json()
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute('''
        INSERT INTO habit_records (habit_id, record_date, completed)
        VALUES (?, ?, ?)
        ON CONFLICT(habit_id, record_date) DO UPDATE SET
            completed = excluded.completed
    ''', (habit_id, date_str, data['completed']))
    conn.commit()
    conn.close()
    return jsonify({'status': 'success'})


@app.route('/api/records', methods=['GET'])
def get_all_records_for_dates():
    year = request.args.get('year')
    calendar_id = request.args.get('calendar_id', type=int)

    conn = get_db_connection()

    # Новый режим: все записи календаря за год
    if calendar_id and year:
        records = conn.execute(
            "SELECT hr.* FROM habit_records hr "
            "JOIN habits h ON hr.habit_id = h.id "
            "WHERE h.calendar_id = ? AND strftime('%Y', hr.record_date) = ?",
            (calendar_id, str(year))
        ).fetchall()
        conn.close()
        return jsonify([dict(r) for r in records])

    # Старый режим: записи за конкретные даты
    dates_str = request.args.get('dates', '')
    if not dates_str:
        return jsonify([])

    dates = dates_str.split(',')
    placeholders = ','.join('?' * len(dates))
    records = conn.execute(
        f'SELECT * FROM habit_records WHERE record_date IN ({placeholders})',
        dates
    ).fetchall()
    conn.close()
    return jsonify([dict(record) for record in records])


@app.route('/api/years', methods=['GET'])
def get_years():
    calendar_id = request.args.get('calendar_id', type=int)
    conn = get_db_connection()
    if calendar_id:
        years = conn.execute(
            "SELECT DISTINCT CAST(strftime('%Y', hr.record_date) AS INTEGER) AS year "
            "FROM habit_records hr "
            "JOIN habits h ON hr.habit_id = h.id "
            "WHERE h.calendar_id = ? "
            "ORDER BY year DESC", (calendar_id,)
        ).fetchall()
    else:
        years = conn.execute(
            "SELECT DISTINCT CAST(strftime('%Y', record_date) AS INTEGER) AS year "
            "FROM habit_records ORDER BY year DESC"
        ).fetchall()
    conn.close()
    if not years:
        return jsonify([datetime.now().year])
    return jsonify([row['year'] for row in years])


if __name__ == '__main__':
    init_db()
    app.run(debug=True, host='0.0.0.0', port=5000)
