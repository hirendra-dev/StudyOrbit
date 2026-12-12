/* ============================================================
   STUDYORBIT — APP LOGIC (Batch 3, final)
   Adds: per-subject time, task notes, export/import, Pomodoro.
   Batches 1 + 2 preserved.
   ============================================================ */

const KEYS = {
    tasks: 'studyorbit_tasks',
    hours: 'studyorbit_hours',             // daily totals (seconds)
    hoursBySubject: 'studyorbit_hours_subject', // { subject: seconds }
    subjects: 'studyorbit_subjects',
    name: 'studyorbit_name',
    sw: 'studyorbit_stopwatch',
    theme: 'studyorbit_theme',
    goal: 'studyorbit_goal',
};

const DEFAULT_SUBJECTS = ['Mathematics', 'Physics', 'English'];
const SUBJECT_CLASS = {
    Mathematics: 'math', Physics: 'physics', English: 'english',
    Chemistry: 'chemistry', Biology: 'biology',
    'Computer Science': 'computer', Other: 'other',
};
const MAX_SW_SECONDS = 12 * 3600;
const RING_CIRCUMFERENCE = 2 * Math.PI * 52;
const POMO_WORK = 25 * 60;
const POMO_BREAK = 5 * 60;

let tasks = [];
let subjects = [];
let hoursByDate = {};
let hoursBySubject = {};
let chart = null;
let subjectChart = null;
let chartRetry = null;
let chartMode = 'time';
let sw = { running: false, startTs: 0, accumulated: 0, interval: null };
let swMode = 'stopwatch';
let pomoPhase = 'work';
let pomoCycle = 0;
let pomoSavedWork = 0;
let calYear, calMonth;
let limitNotified = false;
let limitTimer = null;
let countdownTimer = null;
let pendingDelete = null;

/* ---------- storage ---------- */
function load(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
}
function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { }
}
function loadAll() {
    tasks = load(KEYS.tasks, [
        { id: 1, title: 'Finish Math Chapter 4', subject: 'Mathematics', estimatedSec: 3600, elapsedSec: 0, done: false, startedAt: null, doneAt: null, loggedSec: 0, loggedDate: null, dueAt: null, priority: 'medium', notes: '' },
        { id: 2, title: 'Read Physics Notes', subject: 'Physics', estimatedSec: 1800, elapsedSec: 0, done: false, startedAt: null, doneAt: null, loggedSec: 0, loggedDate: null, dueAt: null, priority: 'low', notes: '' },
        { id: 3, title: 'Submit English Essay', subject: 'English', estimatedSec: 2700, elapsedSec: 0, done: false, startedAt: null, doneAt: null, loggedSec: 0, loggedDate: null, dueAt: null, priority: 'high', notes: '' },
    ]);
    tasks = tasks.map(t => ({
        estimatedSec: typeof t.estimatedSec === 'number' ? t.estimatedSec : 3600,
        elapsedSec: typeof t.elapsedSec === 'number' ? t.elapsedSec : 0,
        startedAt: t.startedAt || null,
        doneAt: t.doneAt || null,
        loggedSec: typeof t.loggedSec === 'number' ? t.loggedSec : 0,
        loggedDate: t.loggedDate || null,
        dueAt: typeof t.dueAt === 'number' ? t.dueAt : null,
        priority: t.priority || 'medium',
        notes: t.notes || '',
        ...t,
    }));
    subjects = load(KEYS.subjects, DEFAULT_SUBJECTS.slice());
    hoursByDate = load(KEYS.hours, {});
    hoursBySubject = load(KEYS.hoursBySubject, {});
    const stored = load(KEYS.sw, null);
    if (stored && typeof stored === 'object') {
        sw.running = !!stored.running;
        sw.startTs = Number(stored.startTs) || 0;
        sw.accumulated = Number(stored.accumulated) || 0;
        swMode = stored.mode || 'stopwatch';
        pomoPhase = stored.phase || 'work';
        pomoCycle = Number(stored.cycle) || 0;
        pomoSavedWork = Number(stored.savedWork) || 0;
    }
}

/* ---------- dates ---------- */
function dateKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function todayKey() { return dateKey(new Date()); }
function secondsToHMS(s) {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
function secondsToHuman(s) {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m`;
    return `${s}s`;
}
function totalSeconds() {
    return Object.values(hoursByDate).reduce((a, b) => a + (Number(b) || 0), 0);
}
function formatDue(ts) {
    const d = new Date(ts);
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/* ---------- dom helper ---------- */
function $(id) { return document.getElementById(id); }

function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
        try { window.lucide.createIcons(); } catch (e) { }
    }
}

/* ---------- theme ---------- */
function applyTheme(theme) {
    if (theme === 'light') document.body.classList.add('light');
    else document.body.classList.remove('light');
    const btn = $('themeToggle');
    if (btn) btn.innerHTML = theme === 'light'
        ? '<i data-lucide="sun"></i>'
        : '<i data-lucide="moon"></i>';
    refreshIcons();
}
function toggleTheme() {
    const current = load(KEYS.theme, 'dark');
    const next = current === 'dark' ? 'light' : 'dark';
    save(KEYS.theme, next);
    applyTheme(next);
}

/* ---------- name ---------- */
function renderName() {
    const name = load(KEYS.name, 'User');
    const el = $('userName'); if (el) el.textContent = name;
    const av = $('avatar'); if (av) av.textContent = name.charAt(0).toUpperCase();
}

/* ---------- tasks ---------- */
function subjectClass(s) {
    if (SUBJECT_CLASS[s]) return SUBJECT_CLASS[s];
    const palette = ['math', 'physics', 'english', 'chemistry', 'biology', 'computer', 'other'];
    let hash = 0;
    for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0;
    return palette[Math.abs(hash) % palette.length];
}

function taskSpentSeconds(task) {
    let spent = task.elapsedSec || 0;
    if (task.startedAt) spent += (Date.now() - task.startedAt) / 1000;
    return spent;
}
function taskRemainingSeconds(task) {
    return (task.estimatedSec || 0) - taskSpentSeconds(task);
}
function dueClass(task) {
    if (!task.dueAt || task.done) return '';
    const now = Date.now();
    if (task.dueAt < now) return 'overdue';
    if (task.dueAt - now < 24 * 3600 * 1000) return 'soon';
    return '';
}

function buildTaskRow(task) {
    const label = document.createElement('label');
    label.className = 'task-item';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'task-checkbox';
    cb.checked = !!task.done;
    cb.addEventListener('change', () => toggleTask(task.id));

    const details = document.createElement('div');
    details.className = 'task-details';

    const titleRow = document.createElement('div');
    titleRow.className = 'task-title-row';

    const dot = document.createElement('span');
    dot.className = 'priority-dot ' + (task.priority || 'medium');
    titleRow.appendChild(dot);

    const h4 = document.createElement('h4');
    h4.textContent = task.title;
    titleRow.appendChild(h4);
    details.appendChild(titleRow);

    const tagWrap = document.createElement('div');
    tagWrap.className = 'task-tag-wrap';

    const tag = document.createElement('span');
    tag.className = 'task-tag ' + subjectClass(task.subject);
    tag.textContent = task.subject;
    tagWrap.appendChild(tag);

    if (task.dueAt) {
        const due = document.createElement('span');
        due.className = 'task-due ' + dueClass(task);
        due.textContent = '⏰ ' + formatDue(task.dueAt);
        tagWrap.appendChild(due);
    }

    if (!task.done) {
        const rem = taskRemainingSeconds(task);
        const pill = document.createElement('span');
        let cls = 'ok', text;
        if (rem >= 0) {
            cls = rem < 300 ? 'warn' : 'ok';
            text = `${secondsToHuman(rem)} left`;
        } else {
            cls = 'over';
            text = `${secondsToHuman(-rem)} over`;
        }
        pill.className = 'task-timeleft ' + cls;
        pill.textContent = text;
        tagWrap.appendChild(pill);
    }

    details.appendChild(tagWrap);

    if (task.notes && task.notes.trim()) {
        const notes = document.createElement('p');
        notes.className = 'task-notes';
        notes.textContent = task.notes.trim();
        details.appendChild(notes);
    }

    if (!task.done) {
        const btnWrap = document.createElement('div');
        btnWrap.className = 'task-btn-wrap';

        const isRunning = !!task.startedAt;
        const startBtn = document.createElement('button');
        startBtn.className = 'btn-start' + (isRunning ? ' running' : '');
        startBtn.type = 'button';
        startBtn.innerHTML = isRunning
            ? '<i data-lucide="pause"></i> Pause'
            : '<i data-lucide="play"></i> Start';
        startBtn.addEventListener('click', (e) => {
            e.preventDefault(); e.stopPropagation();
            if (isRunning) pauseTaskTimer(task.id);
            else startTaskTimer(task.id);
        });

        const doneBtn = document.createElement('button');
        doneBtn.className = 'btn-done';
        doneBtn.type = 'button';
        doneBtn.innerHTML = '<i data-lucide="check"></i> Done';
        doneBtn.addEventListener('click', (e) => {
            e.preventDefault(); e.stopPropagation();
            finishTaskEarly(task.id);
        });

        btnWrap.appendChild(startBtn);
        btnWrap.appendChild(doneBtn);
        details.appendChild(btnWrap);
    }

    const del = document.createElement('button');
    del.className = 'task-delete';
    del.title = 'Delete task';
    del.innerHTML = '<i data-lucide="trash-2"></i>';
    del.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        askDelete('task', task.id);
    });

    label.appendChild(cb);
    label.appendChild(details);
    label.appendChild(del);
    return label;
}

function renderDashboardTasks() {
    const list = $('dashboardTaskList');
    const empty = $('dashboardEmpty');
    if (!list || !empty) return;
    list.innerHTML = '';
    if (tasks.length === 0) { empty.hidden = false; return; }
    empty.hidden = true;
    tasks.slice(0, 4).forEach(t => list.appendChild(buildTaskRow(t)));
}

function renderFullTasks() {
    const list = $('fullTaskList');
    const empty = $('fullEmpty');
    if (!list || !empty) return;
    const search = ($('taskSearch')?.value || '').toLowerCase().trim();
    const statusSel = $('taskFilter');
    const status = statusSel ? statusSel.value : 'all';
    const prioSel = $('priorityFilter');
    const prio = prioSel ? prioSel.value : 'all';

    const now = Date.now();
    const filtered = tasks.filter(t => {
        if (search) {
            const hay = (t.title + ' ' + t.subject + ' ' + (t.notes || '')).toLowerCase();
            if (!hay.includes(search)) return false;
        }
        if (status === 'pending' && t.done) return false;
        if (status === 'done' && !t.done) return false;
        if (status === 'overdue') {
            if (t.done || !t.dueAt || t.dueAt >= now) return false;
        }
        if (prio !== 'all' && t.priority !== prio) return false;
        return true;
    });

    list.innerHTML = '';
    if (filtered.length === 0) { empty.hidden = false; return; }
    empty.hidden = true;
    filtered.forEach(t => list.appendChild(buildTaskRow(t)));
}

function renderTasks() {
    renderDashboardTasks();
    renderFullTasks();
    refreshIcons();
}

function logTaskTime(t) {
    if (t.startedAt) {
        t.elapsedSec = taskSpentSeconds(t);
        t.startedAt = null;
    }
    const secs = Math.round(t.elapsedSec || 0);
    const k = todayKey();
    if (secs > 0) {
        hoursByDate[k] = (hoursByDate[k] || 0) + secs;
        if (t.subject) {
            hoursBySubject[t.subject] = (hoursBySubject[t.subject] || 0) + secs;
        }
        save(KEYS.hours, hoursByDate);
        save(KEYS.hoursBySubject, hoursBySubject);
        t.loggedSec = secs;
        t.loggedDate = k;
    } else {
        t.loggedSec = 0;
        t.loggedDate = null;
    }
}

function toggleTask(id) {
    const t = tasks.find(x => x.id === id);
    if (!t) return;

    if (t.done) {
        if (t.loggedSec) {
            const k = t.loggedDate || todayKey();
            hoursByDate[k] = Math.max(0, (hoursByDate[k] || 0) - t.loggedSec);
            if (t.subject) {
                hoursBySubject[t.subject] = Math.max(0, (hoursBySubject[t.subject] || 0) - t.loggedSec);
            }
            save(KEYS.hours, hoursByDate);
            save(KEYS.hoursBySubject, hoursBySubject);
            t.loggedSec = 0;
            t.loggedDate = null;
        }
        t.done = false;
        t.doneAt = null;
        save(KEYS.tasks, tasks);
        renderAll();
        return;
    }

    logTaskTime(t);
    t.done = true;
    t.doneAt = Date.now();
    save(KEYS.tasks, tasks);
    renderAll();
}

function finishTaskEarly(id) {
    const t = tasks.find(x => x.id === id);
    if (!t || t.done) return;
    logTaskTime(t);
    t.done = true;
    t.doneAt = Date.now();
    save(KEYS.tasks, tasks);
    renderAll();
}

function deleteTask(id) {
    tasks = tasks.filter(t => t.id !== id);
    save(KEYS.tasks, tasks);
    renderAll();
}

function addTask(title, subjectRaw, estimatedHours, dueAt, priority, notes) {
    const titleClean = (title || '').trim();
    if (!titleClean) return;

    let subject = (subjectRaw || '').trim();
    if (!subject) subject = 'Other';

    if (!subjects.includes(subject)) {
        subjects.push(subject);
        save(KEYS.subjects, subjects);
        renderSubjects();
    }
    populateSubjectList();

    const est = Math.max(0.25, Math.min(24, Number(estimatedHours) || 1));
    tasks.push({
        id: Date.now() + Math.random(),
        title: titleClean,
        subject,
        estimatedSec: Math.round(est * 3600),
        elapsedSec: 0,
        done: false,
        startedAt: null,
        doneAt: null,
        loggedSec: 0,
        loggedDate: null,
        dueAt: dueAt || null,
        priority: priority || 'medium',
        notes: (notes || '').trim(),
    });
    save(KEYS.tasks, tasks);
    renderAll();
    startCountdown();
}

/* ---------- task timers ---------- */
function startTaskTimer(id) {
    let changed = false;
    tasks.forEach(t => {
        if (t.startedAt && t.id !== id) {
            t.elapsedSec = taskSpentSeconds(t);
            t.startedAt = null;
            changed = true;
        }
    });
    const t = tasks.find(x => x.id === id);
    if (!t || t.done) {
        if (changed) { save(KEYS.tasks, tasks); renderTasks(); }
        return;
    }
    t.startedAt = Date.now();
    save(KEYS.tasks, tasks);
    renderTasks();
    startCountdown();
}
function pauseTaskTimer(id) {
    const t = tasks.find(x => x.id === id);
    if (!t || !t.startedAt) return;
    t.elapsedSec = taskSpentSeconds(t);
    t.startedAt = null;
    save(KEYS.tasks, tasks);
    renderTasks();
}

/* ---------- stats ---------- */
function renderStats() {
    const completed = tasks.filter(t => t.done).length;
    const subjectSet = new Set(tasks.map(t => t.subject));
    if ($('statSubjects')) $('statSubjects').textContent = subjectSet.size;
    if ($('statCompleted')) $('statCompleted').textContent = completed;
    if ($('statPending')) $('statPending').textContent = tasks.length - completed;
    if ($('statHours')) $('statHours').textContent = (totalSeconds() / 3600).toFixed(1);
}

/* ---------- goal ring ---------- */
function renderGoal() {
    const goalHours = Number(load(KEYS.goal, 4)) || 4;
    const todaySecs = hoursByDate[todayKey()] || 0;
    const pct = Math.min(100, (todaySecs / (goalHours * 3600)) * 100);

    const ring = $('goalRingFg');
    if (ring) {
        const offset = RING_CIRCUMFERENCE * (1 - pct / 100);
        ring.style.strokeDashoffset = offset;
        if (pct >= 100) ring.style.stroke = 'var(--warn)';
        else if (pct >= 50) ring.style.stroke = 'var(--accent)';
        else ring.style.stroke = 'var(--danger)';
    }
    if ($('goalPercent')) $('goalPercent').textContent = Math.round(pct) + '%';
    if ($('goalText')) $('goalText').textContent = `${(todaySecs / 3600).toFixed(1)}h / ${goalHours}h`;
    const inp = $('goalInput');
    if (inp && !inp.matches(':focus')) inp.value = goalHours;
}

/* ---------- streak ---------- */
function renderStreak() {
    let streak = 0;
    const cursor = new Date();
    if (!(hoursByDate[dateKey(cursor)] > 0)) {
        cursor.setDate(cursor.getDate() - 1);
    }
    while (true) {
        const k = dateKey(cursor);
        if ((hoursByDate[k] || 0) > 0) {
            streak++;
            cursor.setDate(cursor.getDate() - 1);
        } else break;
        if (streak > 3660) break;
    }

    if ($('streakCount')) $('streakCount').textContent = streak;
    if ($('streakPlural')) $('streakPlural').textContent = streak === 1 ? '' : 's';
    if ($('streakSub')) {
        $('streakSub').textContent = streak === 0
            ? 'Log some study time to start your streak.'
            : `Keep it going — study today to extend it.`;
    }
}

/* ---------- weekly summary ---------- */
function renderWeekly() {
    const today = new Date();
    const dayOfWeek = today.getDay();
    const start = new Date(today);
    start.setDate(today.getDate() - dayOfWeek);
    start.setHours(0, 0, 0, 0);

    let weekSecs = 0, bestSecs = 0, bestDay = '—';
    for (let i = 0; i < 7; i++) {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        if (d > today) break;
        const secs = hoursByDate[dateKey(d)] || 0;
        weekSecs += secs;
        if (secs > bestSecs) {
            bestSecs = secs;
            bestDay = d.toLocaleDateString(undefined, { weekday: 'short' });
        }
    }

    const weekTaskCount = tasks.filter(t => {
        if (!t.done || !t.doneAt) return false;
        return t.doneAt >= start.getTime();
    }).length;

    const daysSoFar = dayOfWeek + 1;
    const avg = daysSoFar > 0 ? weekSecs / daysSoFar : 0;

    if ($('weekHours')) $('weekHours').textContent = (weekSecs / 3600).toFixed(1) + 'h';
    if ($('weekTasks')) $('weekTasks').textContent = weekTaskCount;
    if ($('weekBestDay')) $('weekBestDay').textContent = bestSecs > 0 ? bestDay : '—';
    if ($('weekAvg')) $('weekAvg').textContent = (avg / 3600).toFixed(1) + 'h';
    if ($('weeklyRange')) {
        $('weeklyRange').textContent =
            start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
            ' – ' + today.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    }
}

/* ---------- subjects ---------- */
function renderSubjects() {
    const grid = $('subjectGrid');
    const empty = $('subjectsEmpty');
    if (!grid || !empty) return;
    grid.innerHTML = '';
    if (subjects.length === 0) { empty.hidden = false; return; }
    empty.hidden = true;

    subjects.forEach(sub => {
        const count = tasks.filter(t => t.subject === sub).length;
        const secs = hoursBySubject[sub] || 0;
        const card = document.createElement('div');
        card.className = 'subject-card';

        const info = document.createElement('div');
        const h4 = document.createElement('h4'); h4.textContent = sub;
        const p = document.createElement('p');
        p.textContent = `${count} task${count === 1 ? '' : 's'} · ${(secs / 3600).toFixed(1)}h`;
        info.appendChild(h4); info.appendChild(p);

        const badge = document.createElement('span');
        badge.className = 'subject-count';
        badge.textContent = count;

        const del = document.createElement('button');
        del.className = 'subject-delete';
        del.title = 'Delete subject';
        del.innerHTML = '<i data-lucide="x"></i>';
        del.addEventListener('click', () => askDelete('subject', sub));

        card.appendChild(info);
        card.appendChild(badge);
        card.appendChild(del);
        grid.appendChild(card);
    });
    refreshIcons();
    renderSubjectChart();
}
function addSubject(name) {
    const clean = (name || '').trim();
    if (!clean || subjects.includes(clean)) return;
    subjects.push(clean);
    save(KEYS.subjects, subjects);
    renderSubjects(); populateSubjectList();
}
function deleteSubject(name) {
    subjects = subjects.filter(s => s !== name);
    save(KEYS.subjects, subjects);
    renderSubjects(); populateSubjectList();
}
function populateSubjectList() {
    const dl = $('subjectList');
    if (!dl) return;
    dl.innerHTML = '';
    subjects.forEach(s => {
        const o = document.createElement('option');
        o.value = s;
        dl.appendChild(o);
    });
}

/* ---------- subject chart ---------- */
function renderSubjectChart() {
    const canvas = $('subjectChart');
    if (!canvas) return;
    if (!window.Chart) {
        setTimeout(renderSubjectChart, 300);
        return;
    }
    const labels = Object.keys(hoursBySubject);
    const data = labels.map(s => (hoursBySubject[s] || 0) / 3600);
    if (labels.length === 0) {
        if (subjectChart) { subjectChart.destroy(); subjectChart = null; }
        return;
    }
    const colors = labels.map(s => {
        const cls = subjectClass(s);
        const map = {
            math: '#60a5fa', physics: '#a78bfa', english: '#34d399',
            chemistry: '#f472b6', biology: '#6ee7b7', computer: '#38bdf8', other: '#cbd5e1',
        };
        return map[cls] || '#14b8a6';
    });

    if (subjectChart) {
        subjectChart.data.labels = labels;
        subjectChart.data.datasets[0].data = data;
        subjectChart.data.datasets[0].backgroundColor = colors;
        subjectChart.update();
        return;
    }
    subjectChart = new window.Chart(canvas, {
        type: 'doughnut',
        data: {
            labels,
            datasets: [{
                data,
                backgroundColor: colors,
                borderColor: '#111a2e',
                borderWidth: 2,
            }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'right', labels: { color: '#94a3b8', padding: 12 } },
                tooltip: { callbacks: { label: ctx => `${ctx.label}: ${ctx.parsed.toFixed(2)} h` } },
            },
        },
    });
}

/* ---------- delete confirmation ---------- */
function askDelete(type, target) {
    pendingDelete = { type, target };
    const title = $('confirmTitle');
    const text = $('confirmText');
    if (title) title.textContent = type === 'task' ? 'Delete this task?' : 'Delete this subject?';
    if (text) text.textContent = type === 'task'
        ? 'The task and any logged time will be removed. This cannot be undone.'
        : 'The subject will be removed. Tasks using it will stay, but the subject card disappears.';
    const m = $('confirmModal');
    if (m) { m.hidden = false; m.style.display = 'flex'; }
}
function hideConfirm() {
    const m = $('confirmModal');
    if (m) { m.hidden = true; m.style.display = 'none'; }
    pendingDelete = null;
}
function confirmDelete() {
    if (!pendingDelete) { hideConfirm(); return; }
    if (pendingDelete.type === 'task') deleteTask(pendingDelete.target);
    else if (pendingDelete.type === 'subject') deleteSubject(pendingDelete.target);
    hideConfirm();
}

/* ---------- countdown ticker ---------- */
function startCountdown() {
    if (countdownTimer) return;
    countdownTimer = setInterval(() => {
        const anyRunning = tasks.some(t => t.startedAt && !t.done);
        if (anyRunning) renderTasks();
    }, 1000);
}

/* ---------- stopwatch / pomodoro ---------- */
function getLimitSeconds() {
    if (swMode === 'pomodoro') {
        return pomoPhase === 'work' ? POMO_WORK : POMO_BREAK;
    }
    const el = $('swLimit');
    const mins = el ? parseFloat(el.value) : 25;
    return (isNaN(mins) || mins <= 0) ? 0 : mins * 60;
}
function stopwatchElapsed() {
    if (sw.running && sw.startTs) return sw.accumulated + (Date.now() - sw.startTs) / 1000;
    return sw.accumulated;
}
function renderStopwatch() {
    const disp = $('stopwatchDisplay');
    const elapsed = stopwatchElapsed();
    if (disp) disp.textContent = secondsToHMS(elapsed);

    const s = $('startStopwatch');
    const p = $('pauseStopwatch');
    const st = $('stopStopwatch');
    if (s) s.disabled = sw.running;
    if (p) p.disabled = !sw.running;
    if (st) st.disabled = elapsed <= 0;

    // mode display
    const settings = $('pomodoroSettings');
    if (settings) {
        settings.hidden = swMode !== 'pomodoro';
        settings.classList.toggle('break', pomoPhase === 'break');
        if ($('pomoPhase')) $('pomoPhase').textContent = pomoPhase === 'work' ? 'Work' : 'Break';
        if ($('pomoCycle')) $('pomoCycle').textContent = 'Cycle ' + pomoCycle;
    }

    const limit = getLimitSeconds();
    if (sw.running && limit > 0 && !limitNotified && elapsed >= limit) {
        limitNotified = true;
        if (swMode === 'pomodoro') handlePomodoroPhaseEnd();
        else showLimitPopup(elapsed);
    }
}
function persistStopwatch() {
    save(KEYS.sw, {
        running: sw.running, startTs: sw.startTs, accumulated: sw.accumulated,
        mode: swMode, phase: pomoPhase, cycle: pomoCycle, savedWork: pomoSavedWork,
    });
}
function startStopwatch() {
    if (sw.running) return;
    sw.running = true;
    sw.startTs = Date.now();
    limitNotified = false;
    if (limitTimer) { clearTimeout(limitTimer); limitTimer = null; }
    if (sw.interval) clearInterval(sw.interval);
    sw.interval = setInterval(renderStopwatch, 250);
    persistStopwatch(); renderStopwatch();
}
function pauseStopwatch() {
    if (!sw.running) return;
    sw.accumulated += (Date.now() - sw.startTs) / 1000;
    sw.running = false;
    sw.startTs = 0;
    if (sw.interval) { clearInterval(sw.interval); sw.interval = null; }
    persistStopwatch(); renderStopwatch();
}
function stopStopwatch() {
    if (sw.running) pauseStopwatch();
    let secs = Math.round(sw.accumulated);
    if (secs > MAX_SW_SECONDS) secs = MAX_SW_SECONDS;
    if (secs > 0) {
        const k = todayKey();
        hoursByDate[k] = (hoursByDate[k] || 0) + secs;
        save(KEYS.hours, hoursByDate);

        // per-subject logging
        const subjEl = $('swSubject');
        const subject = subjEl ? subjEl.value.trim() : '';
        if (subject) {
            hoursBySubject[subject] = (hoursBySubject[subject] || 0) + secs;
            save(KEYS.hoursBySubject, hoursBySubject);
            if (!subjects.includes(subject)) {
                subjects.push(subject);
                save(KEYS.subjects, subjects);
                populateSubjectList();
                renderSubjects();
            }
        }

        // pomodoro work logging
        if (swMode === 'pomodoro' && pomoPhase === 'work') {
            pomoSavedWork += secs;
        }

        renderAll();
    }
    resetStopwatch(false);
}
function resetStopwatch(resetPomodoro = true) {
    sw = { running: false, startTs: 0, accumulated: 0, interval: null };
    limitNotified = false;
    if (limitTimer) { clearTimeout(limitTimer); limitTimer = null; }
    if (resetPomodoro) {
        // keep phase/cycle but don't reset total cycle count unless asked
    }
    persistStopwatch(); renderStopwatch();
}
function handlePomodoroPhaseEnd() {
    if (sw.running) pauseStopwatch();
    const elapsed = Math.round(sw.accumulated);
    const k = todayKey();

    if (pomoPhase === 'work') {
        if (elapsed > 0) {
            hoursByDate[k] = (hoursByDate[k] || 0) + elapsed;
            save(KEYS.hours, hoursByDate);
            const subjEl = $('swSubject');
            const subject = subjEl ? subjEl.value.trim() : '';
            if (subject) {
                hoursBySubject[subject] = (hoursBySubject[subject] || 0) + elapsed;
                save(KEYS.hoursBySubject, hoursBySubject);
            }
            pomoSavedWork += elapsed;
        }
        // prompt break
        const m = $('limitModal');
        if ($('limitTitle')) $('limitTitle').textContent = 'Work phase complete!';
        if ($('limitText')) {
            $('limitText').innerHTML = `Great work — you studied for <strong>${secondsToHMS(elapsed)}</strong>. Take a 5-minute break?`;
        }
        if ($('limitYes')) $('limitYes').textContent = 'Start break';
        if ($('limitNo')) $('limitNo').textContent = 'Skip break';
        if (m) { m.hidden = false; m.style.display = 'flex'; }
    } else {
        // break ended
        const m = $('limitModal');
        if ($('limitTitle')) $('limitTitle').textContent = 'Break complete!';
        if ($('limitText')) {
            $('limitText').innerHTML = `Break over. Ready for another 25-minute work session?`;
        }
        if ($('limitYes')) $('limitYes').textContent = 'Start work';
        if ($('limitNo')) $('limitNo').textContent = 'Stop here';
        if (m) { m.hidden = false; m.style.display = 'flex'; }
    }

    // reset accumulator; caller decides next phase
    sw.accumulated = 0;
    sw.running = false;
    sw.startTs = 0;
    if (sw.interval) { clearInterval(sw.interval); sw.interval = null; }
    limitNotified = true; // suppress re-fire until next phase
    persistStopwatch();
    renderStopwatch();
    renderAll();
}
function limitPermit() {
    hideLimitPopup();
    if (swMode === 'pomodoro') {
        // phase transition
        if (pomoPhase === 'work') {
            pomoPhase = 'break';
        } else {
            pomoPhase = 'work';
            pomoCycle++;
        }
        sw.accumulated = 0;
        sw.running = false;
        sw.startTs = 0;
        limitNotified = false;
        persistStopwatch(); renderStopwatch();
        // auto-start next phase
        startStopwatch();
    } else {
        stopStopwatch();
        limitNotified = false;
    }
}
function limitDeny() {
    hideLimitPopup();
    if (swMode === 'pomodoro') {
        // skip break / stop
        if (pomoPhase === 'work') {
            pomoPhase = 'break';
            sw.accumulated = 0;
            limitNotified = false;
            persistStopwatch(); renderStopwatch();
            startStopwatch();
        } else {
            pomoPhase = 'work';
            sw.accumulated = 0;
            limitNotified = false;
            persistStopwatch(); renderStopwatch();
            resetStopwatch();
        }
        return;
    }
    const limit = getLimitSeconds();
    const elapsed = stopwatchElapsed();
    if (limit > 0) {
        const nextThreshold = Math.ceil(elapsed / limit) * limit + limit;
        const waitMs = Math.max(1000, (nextThreshold - elapsed) * 1000);
        limitNotified = false;
        if (limitTimer) clearTimeout(limitTimer);
        limitTimer = setTimeout(() => {
            if (sw.running) renderStopwatch();
        }, waitMs);
    }
}
function showLimitPopup(elapsed) {
    const m = $('limitModal');
    const el = $('limitElapsed');
    if ($('limitTitle')) $('limitTitle').textContent = 'Session limit reached';
    if ($('limitText')) {
        $('limitText').innerHTML = `You've studied for <strong id="limitElapsed">${secondsToHMS(elapsed)}</strong>. Save this session to your log and reset the stopwatch?`;
    }
    if ($('limitYes')) $('limitYes').textContent = 'Save & Reset';
    if ($('limitNo')) $('limitNo').textContent = 'Keep counting';
    if (m) {
        m.hidden = false;
        m.style.display = 'flex';
        m.style.animation = 'none';
        void m.offsetWidth;
        m.style.animation = 'limitFlash 0.6s ease 3';
    }
}
function hideLimitPopup() {
    const m = $('limitModal');
    if (m) { m.hidden = true; m.style.display = 'none'; }
}
function restoreStopwatch() {
    if (sw.running && sw.startTs) {
        const elapsed = sw.accumulated + (Date.now() - sw.startTs) / 1000;
        if (!isFinite(elapsed) || elapsed > MAX_SW_SECONDS) {
            sw.running = false; sw.startTs = 0;
            sw.accumulated = Math.min(Math.max(sw.accumulated, 0), MAX_SW_SECONDS);
            persistStopwatch();
        } else {
            sw.interval = setInterval(renderStopwatch, 250);
        }
    }
    // sync UI mode
    const modeEl = $('swMode');
    if (modeEl) modeEl.value = swMode;
    renderStopwatch();
}

/* ---------- chart ---------- */
function last7Days() {
    const out = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        out.push(d);
    }
    return out;
}
function tasksDoneOnDate(d) {
    const k = dateKey(d);
    return tasks.filter(t => {
        if (!t.done || !t.doneAt) return false;
        return dateKey(new Date(t.doneAt)) === k;
    }).length;
}
function renderChart() {
    const canvas = $('studyChart');
    if (!canvas) return;
    if (!window.Chart) {
        if (chartRetry) clearTimeout(chartRetry);
        chartRetry = setTimeout(renderChart, 300);
        return;
    }

    const days = last7Days();
    const labels = days.map(d => d.toLocaleDateString(undefined, { weekday: 'short' }));

    let data, label, color, borderColor, ySuffix;

    if (chartMode === 'time') {
        data = days.map(d => (hoursByDate[dateKey(d)] || 0) / 3600);
        label = 'Hours studied';
        color = 'rgba(20, 184, 166, 0.7)';
        borderColor = '#14b8a6';
        ySuffix = 'h';
        const totalEl = $('chartTotal');
        if (totalEl) {
            const total = data.reduce((a, b) => a + b, 0);
            totalEl.textContent = `Total: ${total.toFixed(1)}h`;
        }
        const titleEl = $('chartTitle');
        if (titleEl) titleEl.textContent = 'Study Time (last 7 days)';
    } else {
        data = days.map(d => tasksDoneOnDate(d));
        label = 'Tasks completed';
        color = 'rgba(167, 139, 250, 0.7)';
        borderColor = '#a78bfa';
        ySuffix = '';
        const totalEl = $('chartTotal');
        if (totalEl) {
            const total = data.reduce((a, b) => a + b, 0);
            totalEl.textContent = `Total: ${total} task${total === 1 ? '' : 's'}`;
        }
        const titleEl = $('chartTitle');
        if (titleEl) titleEl.textContent = 'Tasks Completed (last 7 days)';
    }

    if (chart) {
        chart.data.labels = labels;
        chart.data.datasets[0].data = data;
        chart.data.datasets[0].label = label;
        chart.data.datasets[0].backgroundColor = color;
        chart.data.datasets[0].borderColor = borderColor;
        chart.options.scales.y.ticks.callback = v => ySuffix ? `${v}${ySuffix}` : `${v}`;
        chart.options.scales.y.ticks.stepSize = ySuffix ? undefined : 1;
        chart.options.plugins.tooltip.callbacks.label = ctx =>
            ySuffix ? `${ctx.parsed.y.toFixed(2)} ${ySuffix}` : `${ctx.parsed.y} task${ctx.parsed.y === 1 ? '' : 's'}`;
        chart.update();
        return;
    }

    chart = new window.Chart(canvas, {
        type: 'bar',
        data: {
            labels,
            datasets: [{
                label,
                data,
                backgroundColor: color,
                borderColor,
                borderWidth: 1,
                borderRadius: 6,
            }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: ctx => ySuffix
                            ? `${ctx.parsed.y.toFixed(2)} ${ySuffix}`
                            : `${ctx.parsed.y} task${ctx.parsed.y === 1 ? '' : 's'}`,
                    },
                },
            },
            scales: {
                x: { grid: { display: false }, ticks: { color: '#94a3b8' } },
                y: {
                    beginAtZero: true,
                    grid: { color: 'rgba(100,116,139,0.2)' },
                    ticks: {
                        color: '#94a3b8',
                        stepSize: ySuffix ? undefined : 1,
                        callback: v => ySuffix ? `${v}${ySuffix}` : `${v}`,
                    },
                },
            },
        },
    });
}
function setChartMode(mode) {
    chartMode = mode;
    const tTime = $('tabTime');
    const tTasks = $('tabTasks');
    if (tTime) tTime.classList.toggle('active', mode === 'time');
    if (tTasks) tTasks.classList.toggle('active', mode === 'tasks');
    renderChart();
}

/* ---------- calendar ---------- */
function renderCalendar() {
    const grid = $('calendarGrid');
    const label = $('calendarMonth');
    if (!grid || !label) return;
    const now = new Date();
    if (calYear === undefined || calMonth === undefined) {
        calYear = now.getFullYear();
        calMonth = now.getMonth();
    }
    label.textContent = new Date(calYear, calMonth).toLocaleDateString(undefined, {
        month: 'long', year: 'numeric'
    });
    const first = new Date(calYear, calMonth, 1);
    const startDay = first.getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const todayStr = todayKey();
    grid.innerHTML = '';

    for (let i = 0; i < startDay; i++) {
        const c = document.createElement('div');
        c.className = 'calendar-cell other-month';
        grid.appendChild(c);
    }
    for (let day = 1; day <= daysInMonth; day++) {
        const d = new Date(calYear, calMonth, day);
        const k = dateKey(d);
        const secs = Number(hoursByDate[k]) || 0;
        const cell = document.createElement('div');
        cell.className = 'calendar-cell'
            + (k === todayStr ? ' today' : '')
            + (secs > 0 ? ' has-hours' : '');
        const num = document.createElement('span');
        num.className = 'day-num';
        num.textContent = day;
        cell.appendChild(num);
        if (secs > 0) {
            const h = document.createElement('span');
            h.className = 'day-hours';
            h.textContent = `${(secs / 3600).toFixed(1)}h`;
            cell.appendChild(h);
        }
        grid.appendChild(cell);
    }
}

/* ---------- modals ---------- */
function openModal(id) {
    const m = $(id);
    if (!m) return;
    m.hidden = false;
    m.style.display = 'flex';
}
function closeModal(id) {
    const m = $(id);
    if (!m) return;
    m.hidden = true;
    m.style.display = 'none';
}
function bindModal(openIds, modalId, cancelId) {
    openIds.forEach(oid => {
        const b = $(oid);
        if (b) b.addEventListener('click', (e) => { e.preventDefault(); openModal(modalId); });
    });
    const cancel = $(cancelId);
    if (cancel) cancel.addEventListener('click', (e) => { e.preventDefault(); closeModal(modalId); });
    const m = $(modalId);
    if (m) m.addEventListener('click', (e) => { if (e.target === m) closeModal(modalId); });
}

/* ---------- views ---------- */
function switchView(name) {
    document.querySelectorAll('.view').forEach(v => { v.hidden = true; });
    const target = $('view-' + name);
    if (target) target.hidden = false;
    document.querySelectorAll('.sidebar-nav a').forEach(a => {
        a.classList.toggle('active', a.dataset.view === name);
    });
    if (name === 'dashboard') renderAll();
    if (name === 'subjects') { renderSubjects(); renderSubjectChart(); }
    if (name === 'tasks') renderTasks();
    if (name === 'calendar') renderCalendar();
    refreshIcons();
}

/* ---------- render everything ---------- */
function renderAll() {
    renderStats();
    renderGoal();
    renderStreak();
    renderWeekly();
    renderTasks();
    renderChart();
    renderCalendar();
    renderSubjectChart();
}

/* ---------- export / import ---------- */
function exportData() {
    const data = {
        version: 1,
        exportedAt: new Date().toISOString(),
        tasks,
        subjects,
        hoursByDate,
        hoursBySubject,
        name: load(KEYS.name, 'User'),
        theme: load(KEYS.theme, 'dark'),
        goal: load(KEYS.goal, 4),
        sw,
        swMode, pomoPhase, pomoCycle, pomoSavedWork,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `studyorbit-backup-${todayKey()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function importData(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = JSON.parse(e.target.result);
            if (!data || typeof data !== 'object') throw new Error('Invalid file');

            if (Array.isArray(data.tasks)) tasks = data.tasks;
            if (Array.isArray(data.subjects)) subjects = data.subjects;
            if (data.hoursByDate && typeof data.hoursByDate === 'object') hoursByDate = data.hoursByDate;
            if (data.hoursBySubject && typeof data.hoursBySubject === 'object') hoursBySubject = data.hoursBySubject;
            if (data.name) save(KEYS.name, data.name);
            if (data.theme) save(KEYS.theme, data.theme);
            if (data.goal) save(KEYS.goal, data.goal);

            save(KEYS.tasks, tasks);
            save(KEYS.subjects, subjects);
            save(KEYS.hours, hoursByDate);
            save(KEYS.hoursBySubject, hoursBySubject);

            applyTheme(load(KEYS.theme, 'dark'));
            renderName();
            populateSubjectList();
            renderAll();
            alert('Data imported successfully.');
        } catch (err) {
            alert('Import failed: ' + err.message);
        }
    };
    reader.readAsText(file);
}

/* ---------- init ---------- */
function init() {
    loadAll();
    applyTheme(load(KEYS.theme, 'dark'));
    renderName();
    populateSubjectList();
    renderAll();
    restoreStopwatch();
    startCountdown();
    refreshIcons();

    /* nav */
    document.querySelectorAll('.sidebar-nav a').forEach(a => {
        a.addEventListener('click', (e) => { e.preventDefault(); switchView(a.dataset.view); });
    });

    /* modals */
    bindModal(['openAddTask', 'openAddTask2'], 'taskModal', 'cancelTask');
    bindModal(['openAddSubject'], 'subjectModal', 'cancelSubject');

    /* task form */
    const taskForm = $('taskForm');
    if (taskForm) {
        taskForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const title = $('taskTitle')?.value.trim() || '';
            const subject = $('taskSubject')?.value.trim() || '';
            const hours = parseFloat($('taskHours')?.value) || 1;
            const dueVal = $('taskDue')?.value;
            const dueAt = dueVal ? new Date(dueVal).getTime() : null;
            const priority = $('taskPriority')?.value || 'medium';
            const notes = $('taskNotes')?.value || '';
            if (!title) return;
            addTask(title, subject, hours, dueAt, priority, notes);
            taskForm.reset();
            if ($('taskHours')) $('taskHours').value = '1';
            if ($('taskPriority')) $('taskPriority').value = 'medium';
            closeModal('taskModal');
            populateSubjectList();
        });
    }

    /* subject form */
    const subjectForm = $('subjectForm');
    if (subjectForm) {
        subjectForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const name = $('subjectName')?.value.trim() || '';
            if (!name) return;
            addSubject(name);
            subjectForm.reset();
            closeModal('subjectModal');
        });
    }

    /* avatar */
    const av = $('avatar');
    if (av) {
        av.addEventListener('click', () => {
            const next = prompt('What should we call you?', load(KEYS.name, 'User'));
            if (next && next.trim()) {
                save(KEYS.name, next.trim().slice(0, 30));
                renderName();
            }
        });
    }

    /* stopwatch buttons */
    const s = $('startStopwatch');
    const p = $('pauseStopwatch');
    const st = $('stopStopwatch');
    const r = $('resetStopwatch');
    if (s) s.addEventListener('click', startStopwatch);
    if (p) p.addEventListener('click', pauseStopwatch);
    if (st) st.addEventListener('click', stopStopwatch);
    if (r) r.addEventListener('click', () => { resetStopwatch(); limitNotified = false; });

    /* mode change */
    const modeEl = $('swMode');
    if (modeEl) {
        modeEl.addEventListener('change', () => {
            swMode = modeEl.value;
            if (swMode === 'pomodoro') {
                pomoPhase = 'work';
                pomoCycle = 0;
                sw.accumulated = 0;
                limitNotified = false;
            }
            persistStopwatch();
            renderStopwatch();
        });
    }

    /* limit popup */
    const yes = $('limitYes');
    const no = $('limitNo');
    if (yes) yes.addEventListener('click', limitPermit);
    if (no) no.addEventListener('click', limitDeny);

    /* chart tabs */
    if ($('tabTime')) $('tabTime').addEventListener('click', () => setChartMode('time'));
    if ($('tabTasks')) $('tabTasks').addEventListener('click', () => setChartMode('tasks'));

    /* theme toggle */
    if ($('themeToggle')) $('themeToggle').addEventListener('click', toggleTheme);

    /* delete confirm */
    if ($('confirmYes')) $('confirmYes').addEventListener('click', confirmDelete);
    if ($('confirmNo')) $('confirmNo').addEventListener('click', hideConfirm);

    /* search & filters */
    if ($('taskSearch')) $('taskSearch').addEventListener('input', renderFullTasks);
    if ($('taskFilter')) $('taskFilter').addEventListener('change', renderFullTasks);
    if ($('priorityFilter')) $('priorityFilter').addEventListener('change', renderFullTasks);

    /* goal input */
    if ($('goalInput')) {
        $('goalInput').addEventListener('change', () => {
            let v = parseFloat($('goalInput').value);
            if (isNaN(v) || v <= 0) v = 4;
            v = Math.max(0.5, Math.min(16, v));
            save(KEYS.goal, v);
            renderGoal();
        });
    }

    /* export / import */
    if ($('exportBtn')) $('exportBtn').addEventListener('click', exportData);
    if ($('importBtn')) $('importBtn').addEventListener('click', () => $('importFile').click());
    if ($('importFile')) {
        $('importFile').addEventListener('change', (e) => {
            const f = e.target.files && e.target.files[0];
            if (f) importData(f);
            e.target.value = '';
        });
    }

    /* calendar nav */
    if ($('prevMonth')) $('prevMonth').addEventListener('click', () => {
        calMonth--;
        if (calMonth < 0) { calMonth = 11; calYear--; }
        renderCalendar();
    });
    if ($('nextMonth')) $('nextMonth').addEventListener('click', () => {
        calMonth++;
        if (calMonth > 11) { calMonth = 0; calYear++; }
        renderCalendar();
    });

    /* escape closes modals */
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        ['taskModal', 'subjectModal', 'limitModal', 'confirmModal'].forEach(id => {
            const m = $(id);
            if (m && !m.hidden) { m.hidden = true; m.style.display = 'none'; }
        });
        pendingDelete = null;
    });
}

/* KICK EVERYTHING OFF */
init();