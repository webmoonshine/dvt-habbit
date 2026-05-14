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
let currentUser = null;

const MONTH_NAMES = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн',
                     'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];

// ─── Auth ───────────────────────────────────────────────────

async function checkAuth() {
    try {
        const res = await fetch(`${API_BASE}/auth/me`);
        const data = await res.json();
        currentUser = data.user;
    } catch (e) {
        currentUser = null;
    }
    return currentUser;
}

function showAuthScreen() {
    document.getElementById('auth-screen').classList.remove('hidden');
    document.getElementById('app').classList.add('hidden');
}

function showApp() {
    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    document.getElementById('username-display').textContent = currentUser.username;
}

function showAuthError(el, msg) {
    el.textContent = msg;
    el.classList.remove('hidden');
}

async function handleLogin(username, password) {
    const errEl = document.getElementById('login-error');
    errEl.classList.add('hidden');
    try {
        const res = await fetch(`${API_BASE}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        if (res.ok) {
            currentUser = data;
            await initApp();
        } else {
            showAuthError(errEl, data.error || 'Ошибка входа');
        }
    } catch (e) {
        showAuthError(errEl, 'Ошибка соединения');
    }
}

async function handleRegister(username, password) {
    const errEl = document.getElementById('register-error');
    errEl.classList.add('hidden');
    try {
        const res = await fetch(`${API_BASE}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        if (res.ok) {
            currentUser = data;
            await initApp();
        } else {
            showAuthError(errEl, data.error || 'Ошибка регистрации');
        }
    } catch (e) {
        showAuthError(errEl, 'Ошибка соединения');
    }
}

async function handleLogout() {
    try {
        await fetch(`${API_BASE}/auth/logout`, { method: 'POST' });
    } catch (e) { /* ignore */ }
    currentUser = null;
    document.getElementById('auth-screen').classList.remove('hidden');
    document.getElementById('app').classList.add('hidden');
    document.getElementById('username-display').textContent = '';
    // Сброс состояния
    habits = [];
    records = {};
    calendars = [];
    selectedCalendarId = null;
    document.getElementById('table-body').innerHTML = '';
}

// ─── Инициализация ──────────────────────────────────────────

async function initApp() {
    showApp();
    const now = new Date();
    selectedYear = now.getFullYear();
    activeMonths = getAllMonthsWithData(selectedYear);

    await loadCalendars();
    if (calendars.length > 0) {
        selectedCalendarId = calendars[0].id;
    }
    renderCalendarSelector();

    dates = generateDates(selectedYear, activeMonths);
    await loadHabits();
    await loadRecords();
    renderTable();
    startPolling();
}

// ─── Auth: DOM events ───────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
    const user = await checkAuth();
    if (user) {
        document.getElementById('username-display').textContent = user.username;
        await initApp();
    } else {
        showAuthScreen();
    }
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    await handleLogin(username, password);
});

document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('reg-username').value.trim();
    const password = document.getElementById('reg-password').value;
    await handleRegister(username, password);
});

document.getElementById('logout-btn').addEventListener('click', handleLogout);

document.querySelectorAll('.auth-tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const target = tab.dataset.tab;
        document.getElementById('login-form').classList.toggle('hidden', target !== 'login');
        document.getElementById('register-form').classList.toggle('hidden', target !== 'register');
    });
});

// ─── Поллинг (синхронизация между устройствами) ────────────

let pollingInterval = null;
let lastRecordsSnapshot = '';

function startPolling() {
    if (pollingInterval) clearInterval(pollingInterval);
    // Проверяем записи каждые 5 секунд
    pollingInterval = setInterval(pollRecords, 5000);
}

async function pollRecords() {
    if (!dates.length) return;
    const dateList = dates.map(d => d.iso).join(',');
    try {
        const res = await fetch(`${API_BASE}/records?dates=${dateList}`);
        const data = await res.json();
        const snapshot = JSON.stringify(data);
        if (snapshot !== lastRecordsSnapshot) {
            lastRecordsSnapshot = snapshot;
            records = {};
            data.forEach(r => {
                records[`${r.habit_id}_${r.record_date}`] = r.completed;
            });
            // Обновляем только чекбоксы, без перезагрузки всей таблицы
            syncCheckboxes();
            // Обновляем проценты в шапке
            syncPercentages();
        }
    } catch (e) {
        // Тихий сбой — не мешаем пользователю
    }
}

function syncCheckboxes() {
    document.querySelectorAll('.habit-checkbox').forEach(cb => {
        const habitId = parseInt(cb.dataset.habitId);
        const date = cb.dataset.date;
        const serverValue = records[`${habitId}_${date}`] || false;
        if (cb.checked !== serverValue) {
            cb.checked = serverValue;
        }
    });
}

function syncPercentages() {
    const totalDays = dates.length;
    if (totalDays === 0) return;

    habits.forEach(h => {
        const checkedDays = dates.filter(d => records[`${h.id}_${d.iso}`]).length;
        const pct = Math.round(checkedDays / totalDays * 100);
        const btn = document.querySelector(`.pct-btn[data-id="${h.id}"]`);
        if (btn) btn.textContent = `${pct}%`;
    });
}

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

// ─── Удаление календаря ────────────────────────────────────

document.getElementById('delete-calendar-btn').addEventListener('click', async () => {
    if (!selectedCalendarId) return;
    const cal = calendars.find(c => c.id === selectedCalendarId);
    if (!cal) return;
    if (!confirm(`Удалить календарь «${cal.name}» и все его привычки?`)) return;

    try {
        await fetch(`${API_BASE}/calendars/${selectedCalendarId}`, { method: 'DELETE' });
        await loadCalendars();
        if (calendars.length > 0) {
            selectedCalendarId = calendars[0].id;
        } else {
            const res = await fetch(`${API_BASE}/calendars`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'Мой календарь' })
            });
            const newCal = await res.json();
            await loadCalendars();
            selectedCalendarId = newCal.id;
        }
        renderCalendarSelector();
        document.getElementById('calendar-select').value = selectedCalendarId;
        await onCalendarSwitch();
    } catch (error) {
        console.error('Ошибка удаления календаря:', error);
    }
});

// ─── Годы и месяцы ─────────────────────────────────────────

function getAllMonthsWithData(year) {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;

    if (year < currentYear) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

    const months = [];
    for (let m = 1; m <= currentMonth; m++) months.push(m);
    return months;
}

// ─── Загрузка данных ────────────────────────────────────────

async function loadHabits() {
    try {
        const params = selectedCalendarId ? `?calendar_id=${selectedCalendarId}` : '';
        const res = await fetch(`${API_BASE}/habits${params}`);
        habits = await res.json();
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

    // Сортируем: сегодня — первая, остальные в обратном хронологическом порядке
    result.sort((a, b) => {
        if (a.isToday) return -1;
        if (b.isToday) return 1;
        return b.iso.localeCompare(a.iso);
    });
    return result;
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
                <p>В этом календаре пока нет привычек</p>
                <div class="sub">Добавьте первую привычку, чтобы начать отслеживание</div>
                <button class="btn btn-primary empty-add-btn" onclick="openAddHabitModal()">+ Добавить привычку</button>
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
    let headHtml = `<th class="date-col-header">
        <button class="date-btn report-btn" title="Общий отчёт за год">Отчёт</button>
        <button id="add-habit-btn" class="btn btn-primary add-habit-btn" title="Добавить привычку">Добавить</button>
        <button id="rename-mode-btn" class="btn rename-btn" title="Переименовать привычку">✎</button>
        <button id="delete-mode-btn" class="btn delete-btn" title="Удалить привычки">Удалить</button>
    </th>`;
    habits.forEach(h => {
        const letters = escHtml(h.name).split('').map(ch => {
            if (ch === ' ') ch = '\u00A0';
            return `<span class="habit-letter">${ch}</span>`;
        }).join('');
        const checkedDays = dates.filter(d => records[`${h.id}_${d.iso}`]).length;
        const pct = totalDays > 0 ? Math.round(checkedDays / totalDays * 100) : 0;
        headHtml += `<th class="habit-header">
            <span class="habit-header-name">${letters}</span>
            <button class="pct-btn" data-id="${h.id}" title="График за год">${pct}%</button>
        </th>`;
    });
    headRow.innerHTML = headHtml;

    // Если в режиме удаления — восстанавливаем чекбоксы после перерисовки
    if (deleteMode) addSelectCheckboxes();

    headRow.querySelectorAll('.pct-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openReport(parseInt(e.target.dataset.id));
        });
    });

    // Кнопка общего отчёта (Дата)
    const dateBtn = headRow.querySelector('.date-btn');
    if (dateBtn) {
        dateBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openCalendarReport();
        });
    }

    // ── Группируем даты по месяцам ──
    let monthGroups = [];
    let prevKey = null;
    dates.forEach(d => {
        const key = d.iso.substring(0, 7);
        if (key !== prevKey) {
            if (!(key in monthCollapsed)) {
                monthCollapsed[key] = monthGroups.length > 0;
            }
            monthGroups.push({ key, dates: [] });
            prevKey = key;
        }
        monthGroups[monthGroups.length - 1].dates.push(d);
    });

    // ── Коллапс-бар в thead (вторая строка) ──
    const thead = document.getElementById('table-head');
    const oldBar = thead.querySelector('.collapse-bar-tr');
    if (oldBar) oldBar.remove();

    const colCount = 1 + habits.length;
    const allExpanded = monthGroups.every(g => !monthCollapsed[g.key]);

    const barTr = document.createElement('tr');
    barTr.className = 'collapse-bar-tr';
    const barTd = document.createElement('td');
    barTd.colSpan = colCount;
    barTd.className = 'collapse-bar';
    barTd.textContent = allExpanded ? '↕ Свернуть всё' : '↕ Развернуть всё';
    barTd.addEventListener('click', () => {
        const expand = !allExpanded;
        monthGroups.forEach(g => { monthCollapsed[g.key] = !expand; });
        renderTable();
    });
    barTr.appendChild(barTd);
    thead.appendChild(barTr);

    const tbody = document.getElementById('table-body');
    tbody.innerHTML = '';

    // ── Строка «Сегодня» — всегда первая, перед заголовками месяцев ──
    const todayDate = dates.find(d => d.isToday);
    if (todayDate) {
        const row = document.createElement('tr');
        row.className = 'row-today';

        const dateCell = document.createElement('td');
        dateCell.className = 'date-label-cell date-label-today';
        dateCell.textContent = todayDate.display;
        row.appendChild(dateCell);

        habits.forEach(habit => {
            const cell = document.createElement('td');
            cell.className = 'habit-check-cell';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.className = 'habit-checkbox';
            cb.dataset.habitId = habit.id;
            cb.dataset.date = todayDate.iso;
            cb.checked = records[`${habit.id}_${todayDate.iso}`] || false;
            cb.addEventListener('change', () => toggle(habit.id, todayDate.iso, cb.checked));
            cell.appendChild(cb);
            row.appendChild(cell);
        });

        tbody.appendChild(row);
    }

    // ── Строки дат с разделителями месяцев ──
    monthGroups.forEach((group, gIdx) => {
        const isCollapsed = monthCollapsed[group.key];

        // Заголовок месяца (для всех месяцев, включая текущий)
        const mTr = document.createElement('tr');
        mTr.className = 'month-header-tr';

        // Первая ячейка — название месяца + тоггл коллапса
        const mTd = document.createElement('td');
        mTd.className = 'month-header';
        mTd.dataset.month = group.key;
        mTd.textContent = `${isCollapsed ? '▸' : '▾'} ${monthName(group.key)}`;
        mTd.addEventListener('click', () => {
            monthCollapsed[group.key] = !monthCollapsed[group.key];
            renderTable();
        });
        mTr.appendChild(mTd);

        // Ячейки с процентами за месяц по каждой привычке
        const monthDates = group.dates;
        const monthTotalDays = monthDates.length;
        habits.forEach(h => {
            const mTdPct = document.createElement('td');
            mTdPct.className = 'month-header-pct';

            const checkedDays = monthDates.filter(d => records[`${h.id}_${d.iso}`]).length;
            const pct = monthTotalDays > 0 ? Math.round(checkedDays / monthTotalDays * 100) : 0;

            const pctBtn = document.createElement('button');
            pctBtn.className = 'pct-btn month-pct-btn';
            pctBtn.dataset.id = h.id;
            pctBtn.title = `${escHtml(h.name)} — ${monthName(group.key)}`;
            pctBtn.textContent = `${pct}%`;
            pctBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const [y, m] = group.key.split('-').map(Number);
                openMonthReport(parseInt(e.target.dataset.id), y, m);
            });

            mTdPct.appendChild(pctBtn);
            mTr.appendChild(mTdPct);
        });

        tbody.appendChild(mTr);

        // Строки дат
        group.dates.forEach(d => {
            if (d.isToday) return; // уже отрисована первой строкой
            const row = document.createElement('tr');
            row.className = isCollapsed ? 'date-row collapsed' : 'date-row';

            const dateCell = document.createElement('td');
            dateCell.className = 'date-label-cell';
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
    });
}

// ─── Вспомогательные ────────────────────────────────────────

const MONTH_NAMES_RU = ['Январь','Февраль','Март','Апрель','Май','Июнь',
                        'Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];

function monthName(key) {
    const [y, m] = key.split('-').map(Number);
    return `${MONTH_NAMES_RU[m - 1]} ${y}`;
}

// Состояние сворачивания месяцев
let monthCollapsed = {};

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

// ─── Режим удаления (чекбоксы) ─────────────────────────────

let deleteMode = false;
let selectedForDelete = new Set();

document.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'delete-mode-btn') toggleDeleteMode();
});
document.getElementById('cancel-delete-btn').addEventListener('click', exitDeleteMode);
document.getElementById('confirm-delete-btn').addEventListener('click', confirmDeleteSelected);

function toggleDeleteMode() {
    if (deleteMode) {
        exitDeleteMode();
    } else {
        enterDeleteMode();
    }
}

function enterDeleteMode() {
    if (habits.length === 0) return;
    deleteMode = true;
    selectedForDelete = new Set();
    document.getElementById('delete-mode-btn').classList.add('active');
    document.getElementById('delete-bar').classList.remove('hidden');
    updateDeleteCount();
    addSelectCheckboxes();
}

function exitDeleteMode() {
    deleteMode = false;
    selectedForDelete = new Set();
    document.getElementById('delete-mode-btn').classList.remove('active');
    document.getElementById('delete-bar').classList.add('hidden');
    document.getElementById('delete-count').textContent = 'Выбрано: 0';
    removeSelectCheckboxes();
}

function addSelectCheckboxes() {
    document.querySelectorAll('.habit-header').forEach(th => {
        // Уже есть — пропускаем
        if (th.querySelector('.habit-select-cb')) return;

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'habit-select-cb';
        // Ищем data-id у pct-btn внутри th
        const pctBtn = th.querySelector('.pct-btn');
        if (pctBtn) {
            cb.dataset.habitId = pctBtn.dataset.id;
        }
        cb.addEventListener('change', (e) => {
            const id = parseInt(e.target.dataset.habitId);
            if (e.target.checked) {
                selectedForDelete.add(id);
            } else {
                selectedForDelete.delete(id);
            }
            updateDeleteCount();
        });
        // Вставляем в начало th
        th.insertBefore(cb, th.firstChild);
    });
}

function removeSelectCheckboxes() {
    document.querySelectorAll('.habit-select-cb').forEach(cb => cb.remove());
}

function updateDeleteCount() {
    document.getElementById('delete-count').textContent = `Выбрано: ${selectedForDelete.size}`;
}

async function confirmDeleteSelected() {
    if (selectedForDelete.size === 0) return;
    const names = habits.filter(h => selectedForDelete.has(h.id)).map(h => h.name);
    if (!confirm(`Удалить привычки: ${names.join(', ')}?`)) return;

    // Удаляем последовательно
    for (const id of selectedForDelete) {
        try {
            await fetch(`${API_BASE}/habits/${id}`, { method: 'DELETE' });
        } catch (e) {
            console.error('Ошибка удаления:', e);
        }
    }

    exitDeleteMode();
    await refreshData();
}

// ─── Модальные окна ─────────────────────────────────────────

function closeModal() {
    document.getElementById('habit-form-modal').classList.add('hidden');
    document.getElementById('habit-form').reset();
}

function openAddHabitModal() {
    document.getElementById('habit-form-modal').classList.remove('hidden');
    document.getElementById('habit-name').focus();
}

document.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'add-habit-btn') {
        openAddHabitModal();
    }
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

// ─── Переименование привычки ───────────────────────────────

function openRenameModal() {
    const select = document.getElementById('rename-habit-select');
    select.innerHTML = habits.map(h =>
        `<option value="${h.id}">${escHtml(h.name)}</option>`
    ).join('');
    document.getElementById('rename-habit-name').value = '';
    document.getElementById('rename-modal').classList.remove('hidden');
    document.getElementById('rename-habit-name').focus();
}

function closeRenameModal() {
    document.getElementById('rename-modal').classList.add('hidden');
    document.getElementById('rename-form').reset();
}

document.getElementById('rename-modal').addEventListener('click', function(e) {
    if (e.target === this) closeRenameModal();
});

document.getElementById('rename-habit-select').addEventListener('change', function() {
    const select = this;
    const selectedId = parseInt(select.value);
    const habit = habits.find(h => h.id === selectedId);
    if (habit) {
        document.getElementById('rename-habit-name').value = habit.name;
    }
});

document.getElementById('rename-form').addEventListener('submit', async function(e) {
    e.preventDefault();
    const habitId = parseInt(document.getElementById('rename-habit-select').value);
    const name = document.getElementById('rename-habit-name').value.trim();
    if (!name || !habitId) return;

    try {
        const res = await fetch(`${API_BASE}/habits/${habitId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
        });
        if (res.ok) {
            closeRenameModal();
            await refreshData();
        } else {
            const err = await res.json();
            alert(err.error || 'Ошибка переименования');
        }
    } catch (error) {
        console.error('Ошибка переименования:', error);
        alert('Ошибка переименования');
    }
});

// Клик по кнопке переименования
document.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'rename-mode-btn') {
        openRenameModal();
    }
});

// ─── Отчёт ──────────────────────────────────────────────────

const WEEKDAY_NAMES = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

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

// ─── Отчёт за месяц ────────────────────────────────────────

async function openMonthReport(habitId, year, month) {
    const habit = habits.find(h => h.id === habitId);
    if (!habit) return;

    const monthLabel = MONTH_NAMES_RU[month - 1];
    document.getElementById('report-title').textContent = `${habit.name} — ${monthLabel} ${year}`;
    document.getElementById('report-modal').classList.remove('hidden');
    document.getElementById('report-body').innerHTML = '<div class="loading">Загрузка...</div>';

    try {
        const res = await fetch(`${API_BASE}/habits/${habitId}/records?year=${year}`);
        const data = await res.json();
        renderMonthGridReport(data, year, month);
    } catch (error) {
        document.getElementById('report-body').innerHTML = '<p class="empty-state">Ошибка загрузки</p>';
    }
}

function renderMonthGridReport(records, year, month) {
    const done = {};
    records.forEach(r => { done[r.record_date] = true; });

    const firstDay = new Date(year, month - 1, 1);
    const lastDay = new Date(year, month, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTime = today.getTime();

    // Начинаем с понедельника недели, в которую попадает первый день месяца
    const weeks = [];
    let current = new Date(firstDay);
    const dayOfWeek = (current.getDay() + 6) % 7; // Пн=0
    current.setDate(current.getDate() - dayOfWeek);

    const endDisplay = new Date(lastDay);
    // Добавляем дни после конца месяца до завершения последней недели
    const lastDayOfWeek = (lastDay.getDay() + 6) % 7;
    if (lastDayOfWeek < 6) {
        endDisplay.setDate(endDisplay.getDate() + (6 - lastDayOfWeek));
    }

    while (current <= endDisplay) {
        const week = [];
        for (let wd = 0; wd < 7; wd++) {
            const iso = formatDate(current);
            const isInMonth = current >= firstDay && current <= lastDay;
            const isFuture = current.getTime() > todayTime;
            week.push({ iso, isInMonth, isFuture, isDone: done[iso] || false });
            current.setDate(current.getDate() + 1);
        }
        weeks.push(week);
    }

    // Процент за месяц
    let totalDays = 0, doneDays = 0;
    let d = new Date(firstDay);
    while (d <= lastDay && d <= today) {
        totalDays++;
        if (done[formatDate(d)]) doneDays++;
        d.setDate(d.getDate() + 1);
    }
    const monthPct = totalDays > 0 ? Math.round(doneDays / totalDays * 100) : 0;

    const body = document.getElementById('report-body');
    let html = '<div class="report-graph">';

    // Заголовок с процентом
    html += `<div class="report-months"><span></span><span class="report-month-label">${monthPct}%</span></div>`;

    // Строки дней
    for (let wd = 0; wd < 7; wd++) {
        html += '<div class="report-row">';
        html += `<span class="report-wd-label">${WEEKDAY_NAMES[wd]}</span>`;
        weeks.forEach(week => {
            const day = week[wd];
            if (!day.isInMonth) {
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

// Закрытие отчёта по клику вне
document.getElementById('report-modal').addEventListener('click', function(e) {
    if (e.target === this) closeReportModal();
});

function renderGridReport(records, year) {
    const done = {};
    records.forEach(r => { done[r.record_date] = true; });

    const startDate = new Date(year, 0, 1);
    const endDate = new Date(year, 11, 31);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTime = today.getTime();

    const weeks = [];
    let current = new Date(startDate);
    const dayOfWeek = (current.getDay() + 6) % 7; // Пн=0
    current.setDate(current.getDate() - dayOfWeek);

    while (current <= endDate) {
        const week = [];
        for (let wd = 0; wd < 7; wd++) {
            const iso = formatDate(current);
            const isInYear = current.getFullYear() === year;
            const isFuture = current.getTime() > todayTime;
            week.push({ iso, isInYear, isFuture, isDone: done[iso] || false });
            current.setDate(current.getDate() + 1);
        }
        weeks.push(week);
    }

    const monthLabels = [];
    for (let m = 0; m < 12; m++) {
        const firstDay = new Date(year, m, 1);
        const colIndex = weeks.findIndex(w => {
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

    const body = document.getElementById('report-body');
    let html = '<div class="report-graph">';

    // Подписи месяцев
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
        const [habitsRes, recordsRes] = await Promise.all([
            fetch(`${API_BASE}/habits?calendar_id=${selectedCalendarId}`),
            fetch(`${API_BASE}/records?year=${year}&calendar_id=${selectedCalendarId}`)
        ]);
        const calHabits = await habitsRes.json();
        const allRecords = await recordsRes.json();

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

    const monthLabels = [];
    for (let m = 0; m < 12; m++) {
        const firstDay = new Date(year, m, 1);
        const colIndex = weeks.findIndex(w => {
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
