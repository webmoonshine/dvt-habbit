// Конфигурация API
const API_BASE = '/api';

// Состояние приложения
let habits = [];
let records = {};
let dates = [];
let calendars = [];
let selectedCalendarId = null;
let selectedYear = null;
let activeMonths = [];
let years = [];
// Сохраняет выбор года/месяцев для каждого календаря
let calendarSettings = {};

// Загружаем настройки календарей из localStorage
function loadSettings() {
    try {
        const raw = localStorage.getItem('habitCalendarSettings');
        if (raw) calendarSettings = JSON.parse(raw);
    } catch (e) { /* ignore corrupt data */ }
}

// Сохраняем настройки календарей в localStorage
function saveSettings() {
    try {
        localStorage.setItem('habitCalendarSettings', JSON.stringify(calendarSettings));
    } catch (e) { /* storage full или отключён */ }
}

const MONTH_NAMES = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн',
                     'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];

// ─── Инициализация ──────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
    loadSettings();

    await loadCalendars();
    if (calendars.length > 0) {
        selectedCalendarId = calendars[0].id;
    }
    renderCalendarSelector();

    // Восстанавливаем сохранённые настройки для первого календаря
    const saved = selectedCalendarId ? calendarSettings[selectedCalendarId] : null;
    if (saved && saved.year) {
        selectedYear = saved.year;
        activeMonths = saved.months.filter(m => m >= 1 && m <= 12);
    }

    await loadYears();
    if (!selectedYear || !years.includes(selectedYear)) {
        if (years.length > 0) {
            selectedYear = years[0];
            activeMonths = getAllMonthsWithData(selectedYear);
        } else {
            selectedYear = null;
            activeMonths = [];
        }
    }

    renderYearMonthControls();
    dates = generateDates(selectedYear, activeMonths);
    await loadHabits();
    await loadRecords();
    renderTable();

    // Сохраняем начальные настройки
    if (selectedCalendarId) {
        calendarSettings[selectedCalendarId] = {
            year: selectedYear,
            months: [...activeMonths]
        };
        saveSettings();
    }
});

// ─── Календари ──────────────────────────────────────────────

async function loadCalendars() {
    try {
        const res = await fetch(`${API_BASE}/calendars`);
        calendars = await res.json();
    } catch (error) {
        console.error('Ошибка загрузки календарей:', error);
    }
}

function renderCalendarSelector() {
    const select = document.getElementById('calendar-select');
    select.innerHTML = calendars.map(c =>
        `<option value="${c.id}" ${c.id === selectedCalendarId ? 'selected' : ''}>${c.name}</option>`
    ).join('');

    select.addEventListener('change', (e) => {
        const prevId = selectedCalendarId;
        selectedCalendarId = parseInt(e.target.value);
        onCalendarSwitch(prevId);
    });

    // Кнопка нового календаря
    document.getElementById('add-calendar-btn').addEventListener('click', () => {
        document.getElementById('calendar-form-modal').classList.remove('hidden');
        document.getElementById('calendar-name').focus();
    });
}

async function onCalendarSwitch(prevId) {
    // Сохраняем настройки предыдущего календаря
    if (prevId) {
        calendarSettings[prevId] = {
            year: selectedYear,
            months: [...activeMonths]
        };
        saveSettings();
    }

    // Загружаем года для нового календаря
    await loadYears();
    const saved = calendarSettings[selectedCalendarId];

    if (saved && saved.year && years.includes(saved.year)) {
        // Восстанавливаем сохранённые настройки
        selectedYear = saved.year;
        activeMonths = saved.months.filter(m => m >= 1 && m <= 12);
    } else if (years.length > 0) {
        // Первый раз — все месяца по умолчанию
        selectedYear = years[0];
        activeMonths = getAllMonthsWithData(selectedYear);
        calendarSettings[selectedCalendarId] = {
            year: selectedYear,
            months: [...activeMonths]
        };
        saveSettings();
    } else {
        selectedYear = null;
        activeMonths = [];
    }

    renderYearMonthControls();
    dates = generateDates(selectedYear, activeMonths);
    await loadHabits();
    await loadRecords();
    renderTable();
}

async function createCalendar(name) {
    try {
        const res = await fetch(`${API_BASE}/calendars`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
        });
        if (res.ok) {
            const cal = await res.json();
            const prevId = selectedCalendarId;
            await loadCalendars();
            selectedCalendarId = cal.id;
            renderCalendarSelector();
            document.getElementById('calendar-select').value = cal.id;
            await onCalendarSwitch(prevId);
            return true;
        }
    } catch (error) {
        console.error('Ошибка создания календаря:', error);
    }
    return false;
}

function closeCalendarModal() {
    document.getElementById('calendar-form-modal').classList.add('hidden');
    document.getElementById('calendar-form').reset();
}

// ─── Годы и месяцы ─────────────────────────────────────────

async function loadYears() {
    try {
        const params = selectedCalendarId ? `?calendar_id=${selectedCalendarId}` : '';
        const res = await fetch(`${API_BASE}/years${params}`);
        years = await res.json();
    } catch (error) {
        console.error('Ошибка загрузки годов:', error);
        const now = new Date();
        years = [now.getFullYear()];
    }
}

function getAllMonthsWithData(year) {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;

    if (year < currentYear) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

    const months = [];
    for (let m = 1; m <= currentMonth; m++) months.push(m);
    return months;
}

function renderYearMonthControls() {
    // Селект года
    const yearSelect = document.getElementById('year-select');
    yearSelect.innerHTML = years.map(y =>
        `<option value="${y}" ${y === selectedYear ? 'selected' : ''}>${y}</option>`
    ).join('');

    yearSelect.addEventListener('change', (e) => {
        selectedYear = parseInt(e.target.value);
        activeMonths = getAllMonthsWithData(selectedYear);
        renderMonthSelector();
        refreshData();
    });

    renderMonthSelector();
}

function monthLabel(months) {
    if (months.length === 12) return '12 мес.';
    if (months.length === 1) return MONTH_NAMES[months[0] - 1];
    const sorted = [...months].sort((a, b) => a - b);
    const names = sorted.map(m => MONTH_NAMES[m - 1]);
    return names.join(', ');
}

function renderMonthSelector() {
    const container = document.getElementById('month-select-container');
    const label = monthLabel(activeMonths);

    container.innerHTML = `
        <button class="month-select-trigger">
            <span class="month-select-label">${label}</span>
            <span class="arrow">▾</span>
        </button>
        <div class="month-select-dropdown">
            ${MONTH_NAMES.map((name, i) => {
                const m = i + 1;
                const checked = activeMonths.includes(m) ? 'checked' : '';
                return `<label class="month-option">
                    <input type="checkbox" value="${m}" ${checked}>
                    <span>${name}</span>
                </label>`;
            }).join('')}
        </div>
    `;

    const trigger = container.querySelector('.month-select-trigger');
    const dropdown = container.querySelector('.month-select-dropdown');

    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        container.classList.toggle('open');
    });

    dropdown.querySelectorAll('input[type="checkbox"]').forEach(cb => {
        cb.addEventListener('change', (e) => {
            const month = parseInt(e.target.value);
            if (e.target.checked) {
                if (!activeMonths.includes(month)) activeMonths.push(month);
            } else {
                activeMonths = activeMonths.filter(m => m !== month);
            }

            if (activeMonths.length === 0) {
                activeMonths = [month];
                e.target.checked = true;
                return;
            }

            container.querySelector('.month-select-label').textContent = monthLabel(activeMonths);
            refreshData();
        });
    });

    document.addEventListener('click', function closeDropdown(e) {
        if (!container.contains(e.target)) {
            container.classList.remove('open');
            document.removeEventListener('click', closeDropdown);
        }
    });
}

// ─── Загрузка данных ────────────────────────────────────────

async function loadHabits() {
    try {
        const params = selectedCalendarId ? `?calendar_id=${selectedCalendarId}` : '';
        const res = await fetch(`${API_BASE}/habits${params}`);
        habits = await res.json();
        document.getElementById('habit-count').textContent = habits.length;
    } catch (error) {
        console.error('Ошибка загрузки привычек:', error);
    }
}

async function loadRecords() {
    const dateList = dates.map(d => d.iso).join(',');
    if (!dateList) { records = {}; return; }
    try {
        const res = await fetch(`${API_BASE}/records?dates=${dateList}`);
        const data = await res.json();
        records = {};
        data.forEach(r => {
            records[`${r.habit_id}_${r.record_date}`] = r.completed;
        });
    } catch (error) {
        console.error('Ошибка загрузки записей:', error);
    }
}

async function refreshData() {
    dates = generateDates(selectedYear, activeMonths);
    await loadHabits();
    await loadRecords();
    renderTable();
    // Сохраняем выбор для текущего календаря
    if (selectedCalendarId) {
        calendarSettings[selectedCalendarId] = {
            year: selectedYear,
            months: [...activeMonths]
        };
        saveSettings();
    }
}

// ─── Генерация дат ──────────────────────────────────────────

function generateDates(year, months) {
    const result = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTime = today.getTime();

    if (!year || !months || months.length === 0) return result;

    months.sort((a, b) => a - b);

    months.forEach(month => {
        const firstDay = new Date(year, month - 1, 1);
        firstDay.setHours(0, 0, 0, 0);
        const lastDay = new Date(year, month, 0);
        lastDay.setHours(0, 0, 0, 0);

        let current = new Date(firstDay);
        const maxTime = Math.min(lastDay.getTime(), todayTime);

        while (current.getTime() <= maxTime) {
            const isToday = current.getTime() === todayTime;
            result.push({
                iso: formatDate(current),
                display: isToday ? 'Сегодня' : formatDisplayDate(current),
                isToday
            });
            current.setDate(current.getDate() + 1);
        }
    });

    return result.reverse(); // сегодня — первая строка таблицы
}

function formatDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function formatDisplayDate(date) {
    const day = date.getDate();
    const month = date.toLocaleString('ru-RU', { month: 'short' });
    const weekday = date.toLocaleString('ru-RU', { weekday: 'short' });
    return `${day} ${month}, ${weekday}`;
}

// ─── Таблица ────────────────────────────────────────────────

function renderTable() {
    const wrapper = document.getElementById('habits-table-wrapper');
    const loading = document.getElementById('loading');

    if (habits.length === 0) {
        loading.innerHTML = `
            <div class="empty-state">
                <p>Пока нет ни одной привычки</p>
                <div class="sub">Нажмите «+», чтобы добавить</div>
            </div>
        `;
        loading.classList.remove('hidden');
        wrapper.classList.add('hidden');
        return;
    }

    if (dates.length === 0) {
        loading.innerHTML = `
            <div class="empty-state">
                <p>Нет данных за выбранный период</p>
            </div>
        `;
        loading.classList.remove('hidden');
        wrapper.classList.add('hidden');
        return;
    }

    loading.classList.add('hidden');
    wrapper.classList.remove('hidden');

    const headRow = document.querySelector('#table-head tr');
    const totalDays = dates.length;
    let headHtml = '<th class="date-col-header"><span class="date-header-text">Дата</span><button class="report-all-btn" title="Общий отчёт за год">📊</button></th>';
    habits.forEach(h => {
        const letters = escHtml(h.name).split('').map(ch => `<span class="habit-letter">${ch}</span>`).join('');
        const checkedDays = dates.filter(d => records[`${h.id}_${d.iso}`]).length;
        const pct = totalDays > 0 ? Math.round(checkedDays / totalDays * 100) : 0;
        headHtml += `<th class="habit-header">
            <span class="habit-header-name">${letters}</span>
            <span class="habit-pct">${pct}%</span>
            <button class="report-btn" data-id="${h.id}" title="Календарь года">📊</button>
            <button class="delete-header-btn" data-id="${h.id}" title="Удалить привычку">✕</button>
        </th>`;
    });
    headRow.innerHTML = headHtml;

    headRow.querySelectorAll('.delete-header-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            deleteHabit(parseInt(e.target.dataset.id));
        });
    });

    headRow.querySelectorAll('.report-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openReport(parseInt(e.target.dataset.id));
        });
    });

    // Кнопка общего отчёта
    const reportAllBtn = headRow.querySelector('.report-all-btn');
    if (reportAllBtn) {
        reportAllBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openCalendarReport();
        });
    }

    const tbody = document.getElementById('table-body');
    tbody.innerHTML = '';

    dates.forEach(d => {
        const row = document.createElement('tr');
        if (d.isToday) row.className = 'row-today';

        const dateCell = document.createElement('td');
        dateCell.className = 'date-label-cell';
        if (d.isToday) dateCell.classList.add('date-label-today');
        dateCell.textContent = d.display;
        row.appendChild(dateCell);

        habits.forEach(habit => {
            const cell = document.createElement('td');
            cell.className = 'habit-check-cell';

            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.className = 'habit-checkbox';
            cb.dataset.habitId = habit.id;
            cb.dataset.date = d.iso;
            cb.checked = records[`${habit.id}_${d.iso}`] || false;

            cb.addEventListener('change', () => toggle(habit.id, d.iso, cb.checked));

            cell.appendChild(cb);
            row.appendChild(cell);
        });

        tbody.appendChild(row);
    });
}

// ─── Действия с записями ────────────────────────────────────

async function toggle(habitId, date, completed) {
    records[`${habitId}_${date}`] = completed;

    try {
        await fetch(`${API_BASE}/habits/${habitId}/records/${date}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ completed })
        });
    } catch (error) {
        records[`${habitId}_${date}`] = !completed;
        console.error('Ошибка обновления:', error);
    }
}

async function deleteHabit(habitId) {
    if (!confirm('Удалить привычку и всю её историю?')) return;

    try {
        const res = await fetch(`${API_BASE}/habits/${habitId}`, { method: 'DELETE' });
        if (res.ok) {
            habits = habits.filter(h => h.id !== habitId);
            await loadRecords();
            renderTable();
        }
    } catch (error) {
        console.error('Ошибка удаления:', error);
    }
}

async function createHabit(name, description) {
    try {
        const res = await fetch(`${API_BASE}/habits`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, description, calendar_id: selectedCalendarId })
        });
        if (res.ok) {
            await refreshData();
            return true;
        }
    } catch (error) {
        console.error('Ошибка создания:', error);
    }
    return false;
}

// ─── Модальные окна ─────────────────────────────────────────

function closeModal() {
    document.getElementById('habit-form-modal').classList.add('hidden');
    document.getElementById('habit-form').reset();
}

document.getElementById('add-habit-btn').addEventListener('click', () => {
    document.getElementById('habit-form-modal').classList.remove('hidden');
    document.getElementById('habit-name').focus();
});

document.getElementById('habit-form-modal').addEventListener('click', function(e) {
    if (e.target === this) closeModal();
});

document.getElementById('habit-form').addEventListener('submit', async function(e) {
    e.preventDefault();
    const name = document.getElementById('habit-name').value.trim();
    const desc = document.getElementById('habit-description').value.trim();
    if (!name) return;

    const ok = await createHabit(name, desc);
    if (ok) closeModal();
});

// Календарь
document.getElementById('calendar-form-modal').addEventListener('click', function(e) {
    if (e.target === this) closeCalendarModal();
});

document.getElementById('calendar-form').addEventListener('submit', async function(e) {
    e.preventDefault();
    const name = document.getElementById('calendar-name').value.trim();
    if (!name) return;

    const ok = await createCalendar(name);
    if (ok) closeCalendarModal();
});

// ─── Отчёт ──────────────────────────────────────────────────

const WEEKDAY_NAMES = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTH_NAMES_FULL = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
                          'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

async function openReport(habitId) {
    const year = selectedYear || new Date().getFullYear();
    const habit = habits.find(h => h.id === habitId);
    if (!habit) return;

    document.getElementById('report-title').textContent = `${habit.name} — ${year}`;
    document.getElementById('report-modal').classList.remove('hidden');
    document.getElementById('report-body').innerHTML = '<div class="loading">Загрузка...</div>';

    try {
        const res = await fetch(`${API_BASE}/habits/${habitId}/records?year=${year}`);
        const data = await res.json();
        renderGridReport(data, year);
    } catch (error) {
        document.getElementById('report-body').innerHTML = '<p class="empty-state">Ошибка загрузки</p>';
    }
}

function closeReportModal() {
    document.getElementById('report-modal').classList.add('hidden');
    document.getElementById('report-body').innerHTML = '';
}

// Закрытие отчёта по клику вне
document.getElementById('report-modal').addEventListener('click', function(e) {
    if (e.target === this) closeReportModal();
});

function renderGridReport(records, year) {
    // GitHub-style календарь: строки = Пн-Вс, столбцы = недели года
    // Строим хеш: record_date → true (быстрое обращение)
    const done = {};
    records.forEach(r => { done[r.record_date] = true; });

    // Все дни года
    const startDate = new Date(year, 0, 1);
    const endDate = new Date(year, 11, 31);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTime = today.getTime();

    // Группируем дни по неделям для GitHub-style графа
    // columns = недели, rows = дни недели (Пн=0, ..., Вс=6)
    const weeks = [];
    let current = new Date(startDate);
    // Сдвигаем к понедельнику первой недели, чтобы граф начинался с Пн
    const dayOfWeek = (current.getDay() + 6) % 7; // Пн=0
    current.setDate(current.getDate() - dayOfWeek);

    while (current <= endDate) {
        const week = [];
        for (let wd = 0; wd < 7; wd++) {
            const iso = formatDate(current);
            const isInYear = current.getFullYear() === year;
            const isFuture = current.getTime() > todayTime;
            const isDone = done[iso] || false;
            week.push({
                iso,
                date: new Date(current),
                isInYear,
                isFuture,
                isDone
            });
            current.setDate(current.getDate() + 1);
        }
        weeks.push(week);
    }

    // Подписи месяцев (первая неделя каждого месяца)
    const monthLabels = [];
    for (let m = 0; m < 12; m++) {
        const firstDay = new Date(year, m, 1);
        const colIndex = weeks.findIndex(w => {
            const monDate = w[0].date;
            return monDate <= firstDay && firstDay <= w[6].date;
        });
        if (colIndex !== -1) {
            monthLabels.push({ col: colIndex, m: m + 1, label: MONTH_NAMES[m] });
        }
    }

    // Считаем процент для каждого месяца
    function monthPct(month) {
        const firstDay = new Date(year, month - 1, 1);
        const lastDay = new Date(year, month, 0);
        let total = 0, doneCount = 0;
        let d = new Date(firstDay);
        while (d <= lastDay && d <= today) {
            total++;
            if (done[formatDate(d)]) doneCount++;
            d.setDate(d.getDate() + 1);
        }
        return total > 0 ? Math.round(doneCount / total * 100) : 0;
    }

    const body = document.getElementById('report-body');
    let html = '<div class="report-graph">';

    // Подписи месяцев с процентами
    html += '<div class="report-months">';
    html += '<span></span>';
    let lastCol = -1;
    monthLabels.forEach(({ col, m, label }) => {
        if (col <= lastCol) return;
        const offset = (col - lastCol - 1) * 14;
        const pct = monthPct(m);
        html += `<span class="report-month-label" style="margin-left:${Math.max(offset, 0)}px">${label} — ${pct}%</span>`;
        lastCol = col;
    });
    html += '</div>';

    // Строки: Пн ... Вс
    for (let wd = 0; wd < 7; wd++) {
        html += '<div class="report-row">';
        html += `<span class="report-wd-label">${WEEKDAY_NAMES[wd]}</span>`;
        weeks.forEach(week => {
            const day = week[wd];
            if (!day.isInYear) {
                html += '<span class="report-day outside"></span>';
                return;
            }
            const cls = day.isDone ? 'done' : (day.isFuture ? 'future' : 'missed');
            html += `<span class="report-day ${cls}" title="${day.iso}"></span>`;
        });
        html += '</div>';
    }

    html += '</div>';
    body.innerHTML = html;
}

// ─── Общий отчёт по календарю ──────────────────────────────

async function openCalendarReport() {
    const year = selectedYear || new Date().getFullYear();
    if (!selectedCalendarId) return;

    document.getElementById('report-title').textContent = `Общий отчёт — ${year}`;
    document.getElementById('report-modal').classList.remove('hidden');
    document.getElementById('report-body').innerHTML = '<div class="loading">Загрузка...</div>';

    try {
        // Загружаем привычки и записи календаря за год
        const [habitsRes, recordsRes] = await Promise.all([
            fetch(`${API_BASE}/habits?calendar_id=${selectedCalendarId}`),
            fetch(`${API_BASE}/records?year=${year}&calendar_id=${selectedCalendarId}`)
        ]);
        const calHabits = await habitsRes.json();
        const allRecords = await recordsRes.json();

        // Группируем записи по habit_id
        const recordsByHabit = {};
        allRecords.forEach(r => {
            if (!recordsByHabit[r.habit_id]) recordsByHabit[r.habit_id] = [];
            recordsByHabit[r.habit_id].push(r);
        });

        renderCalendarReport(calHabits, recordsByHabit, year);
    } catch (error) {
        document.getElementById('report-body').innerHTML = '<p class="empty-state">Ошибка загрузки</p>';
    }
}

function buildGridHtml(done, year) {
    // Строит HTML календарной сетки для одного набора записей
    const startDate = new Date(year, 0, 1);
    const endDate = new Date(year, 11, 31);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTime = today.getTime();

    const weeks = [];
    let current = new Date(startDate);
    current.setDate(current.getDate() - ((current.getDay() + 6) % 7));

    while (current <= endDate) {
        const week = [];
        for (let wd = 0; wd < 7; wd++) {
            const iso = formatDate(current);
            week.push({
                iso,
                isInYear: current.getFullYear() === year,
                isFuture: current.getTime() > todayTime,
                isDone: done[iso] || false
            });
            current.setDate(current.getDate() + 1);
        }
        weeks.push(week);
    }

    // Подписи месяцев
    const monthLabels = [];
    for (let m = 0; m < 12; m++) {
        const firstDay = new Date(year, m, 1);
        const colIndex = weeks.findIndex(w => {
            // Первый день недели (Пн)
            const monDate = new Date(w[0].iso + 'T00:00:00');
            return monDate <= firstDay && firstDay <= new Date(w[6].iso + 'T00:00:00');
        });
        if (colIndex !== -1) {
            monthLabels.push({ col: colIndex, m: m + 1, label: MONTH_NAMES[m] });
        }
    }

    function monthPct(month) {
        const firstDay = new Date(year, month - 1, 1);
        const lastDay = new Date(year, month, 0);
        let total = 0, doneCount = 0;
        let d = new Date(firstDay);
        while (d <= lastDay && d <= today) {
            total++;
            if (done[formatDate(d)]) doneCount++;
            d.setDate(d.getDate() + 1);
        }
        return total > 0 ? Math.round(doneCount / total * 100) : 0;
    }

    let html = '<div class="report-graph">';

    // Месяцы
    html += '<div class="report-months">';
    html += '<span></span>';
    let lastCol = -1;
    monthLabels.forEach(({ col, m, label }) => {
        if (col <= lastCol) return;
        const offset = (col - lastCol - 1) * 14;
        const pct = monthPct(m);
        html += `<span class="report-month-label" style="margin-left:${Math.max(offset, 0)}px">${label} — ${pct}%</span>`;
        lastCol = col;
    });
    html += '</div>';

    // Строки дней
    for (let wd = 0; wd < 7; wd++) {
        html += '<div class="report-row">';
        html += `<span class="report-wd-label">${WEEKDAY_NAMES[wd]}</span>`;
        weeks.forEach(week => {
            const day = week[wd];
            if (!day.isInYear) {
                html += '<span class="report-day outside"></span>';
                return;
            }
            const cls = day.isDone ? 'done' : (day.isFuture ? 'future' : 'missed');
            html += `<span class="report-day ${cls}" title="${day.iso}"></span>`;
        });
        html += '</div>';
    }

    html += '</div>';
    return html;
}

function renderCalendarReport(calHabits, recordsByHabit, year) {
    const body = document.getElementById('report-body');
    let html = '<div class="calendar-report">';

    calHabits.forEach(h => {
        const done = {};
        (recordsByHabit[h.id] || []).forEach(r => { done[r.record_date] = true; });

        html += `<div class="cal-report-habit">
            <h3 class="cal-report-title">${escHtml(h.name)}</h3>
            ${buildGridHtml(done, year)}
        </div>`;
    });

    if (calHabits.length === 0) {
        html = '<p class="empty-state">Нет привычек в этом календаре</p>';
    }

    html += '</div>';
    body.innerHTML = html;
}

// ─── Утилиты ────────────────────────────────────────────────

function escHtml(text) {
    const d = document.createElement('div');
    d.textContent = text;
    return d.innerHTML;
}
