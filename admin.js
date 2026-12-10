import { supabaseUrl, supabasePublishableKey } from './supabase-config.js';
import { exportMessagesCsv, importMessagesCsv } from './admin-csv.mjs';

const byId = id => document.getElementById(id);
const sessionKey = 'sans-wall-admin-session';
const pageSize = 50;
const timeZone = 'Asia/Riyadh';
const dateFormat = new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short' });
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
let session = null, messages = [], filtered = [], page = 1, generation = 0;
let loading = false, mutation = false, pendingDelete = null, importRows = [], fileGeneration = 0;

function notice(message) { byId('dashboardStatus').textContent = message; byId('dashboardStatus').hidden = !message; }
function errorAt(id, message = '') { byId(id).textContent = message; byId(id).hidden = !message; }
function formatTime(value) { const date = new Date(value); return Number.isFinite(date.getTime()) ? dateFormat.format(date) : 'Unknown time'; }
function saveSession() { try { if (session) sessionStorage.setItem(sessionKey, JSON.stringify(session)); else sessionStorage.removeItem(sessionKey); } catch {} }

function lock(message = '') {
    generation++;
    fileGeneration++;
    loading = false;
    session = null;
    saveSession();
    messages = []; filtered = []; importRows = []; pendingDelete = null;
    byId('messageRows').replaceChildren();
    byId('importSamples').replaceChildren();
    byId('dashboard').hidden = true;
    byId('loginSection').hidden = false;
    byId('logoutButton').hidden = true;
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    errorAt('loginError', message);
    byId('adminPasskey').focus();
}

async function api(action, parameters = {}) {
    let response;
    try {
        response = await fetch(`${supabaseUrl}/functions/v1/message-wall-admin`, {
            method: 'POST', headers: {
                'Content-Type': 'application/json', apikey: supabasePublishableKey,
                ...(session ? { Authorization: `Bearer ${session.token}` } : {})
            }, body: JSON.stringify({ ...parameters, action }), signal: AbortSignal.timeout(30000)
        });
    } catch { throw new Error('Could not reach the admin service. Check the connection and try again.'); }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
        if (response.status === 401 && action !== 'login') lock('Your session has expired. Please sign in again.');
        const error = new Error(body.error || 'The request could not be completed. Please try again.');
        error.status = response.status;
        throw error;
    }
    return body;
}

function openDashboard() {
    byId('loginSection').hidden = true;
    byId('dashboard').hidden = false;
    byId('logoutButton').hidden = false;
    byId('adminPasskey').value = '';
    void loadMessages();
}

byId('loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    const button = byId('loginButton');
    if (button.disabled) return;
    errorAt('loginError');
    button.disabled = true; button.textContent = 'Signing in…';
    try {
        session = await api('login', { passkey: byId('adminPasskey').value });
        saveSession();
        openDashboard();
    } catch (error) { errorAt('loginError', error.message); }
    finally { button.disabled = false; button.textContent = 'Unlock dashboard →'; }
});

byId('logoutButton').addEventListener('click', async () => {
    byId('logoutButton').disabled = true;
    try { await api('logout'); } catch (error) { console.error('Sign out:', error.message); }
    finally { lock(); byId('logoutButton').disabled = false; }
});

async function loadMessages(force = false) {
    if (!session || mutation || (loading && !force)) return;
    loading = true;
    const current = ++generation;
    byId('refreshButton').disabled = true;
    byId('messagesTable').setAttribute('aria-busy', 'true');
    try {
        const rows = [];
        for (let offset = 0; ; offset += 500) {
            const result = await api('list', { offset });
            if (current !== generation || !session) return;
            rows.push(...result.messages.map(message => ({ ...message, id: String(message.id) })));
            if (!result.hasMore) break;
        }
        messages = [...new Map(rows.map(message => [message.id, message])).values()];
        applySearch();
    } catch (error) { if (session) notice(error.message); }
    finally {
        if (current === generation) {
            loading = false;
            byId('refreshButton').disabled = false;
            byId('messagesTable').setAttribute('aria-busy', 'false');
        }
    }
}

function applySearch() {
    const query = byId('messageSearch').value.trim().toLocaleLowerCase();
    filtered = messages.filter(message => `${message.name}\n${message.content}\n${message.id}\n${formatTime(message.created_at)}`.toLocaleLowerCase().includes(query));
    page = Math.max(1, Math.min(page, Math.ceil(filtered.length / pageSize)));
    byId('totalCount').textContent = messages.length.toLocaleString();
    const today = dayFormat.format(new Date());
    byId('todayCount').textContent = messages.filter(message => dayFormat.format(new Date(message.created_at)) === today).length.toLocaleString();
    byId('filteredCount').textContent = filtered.length.toLocaleString();
    byId('exportButton').disabled = filtered.length === 0;
    byId('exportButton').textContent = query ? '↓ Export filtered CSV' : '↓ Export CSV';
    renderTable();
}

function renderTable() {
    const fragment = document.createDocumentFragment();
    const start = (page - 1) * pageSize;
    filtered.slice(start, start + pageSize).forEach(message => {
        const row = document.createElement('tr');
        const guest = document.createElement('td');
        const guestName = document.createElement('bdi');
        guestName.textContent = message.name;
        const id = document.createElement('span'); id.className = 'message-id'; id.textContent = `#${message.id}`;
        guest.append(guestName, id);
        const content = document.createElement('td');
        if (message.mode === 'draw' && /^data:image\/(png|jpeg|webp);base64,/i.test(message.content)) {
            const image = document.createElement('img'); image.src = message.content; image.alt = `Drawing by ${message.name}`; image.className = 'message-drawing'; image.loading = 'lazy'; content.append(image);
        } else {
            const text = document.createElement('span'); text.className = 'message-text'; text.dir = 'auto';
            text.textContent = message.content.length > 260 ? message.content.slice(0, 260) + '…' : message.content;
            content.append(text);
            if (message.content.length > 260) {
                const details = document.createElement('details'); details.className = 'message-details';
                const summary = document.createElement('summary'); summary.textContent = 'Read full message';
                const full = document.createElement('span'); full.className = 'message-text'; full.dir = 'auto'; full.textContent = message.content;
                details.append(summary, full); content.append(details);
            }
        }
        const date = document.createElement('td');
        const time = document.createElement('time'); time.dateTime = message.created_at; time.textContent = formatTime(message.created_at); date.append(time);
        const actions = document.createElement('td');
        const remove = document.createElement('button'); remove.className = 'admin-button small danger'; remove.type = 'button'; remove.textContent = 'Delete'; remove.setAttribute('aria-label', `Delete message from ${message.name}`);
        remove.addEventListener('click', () => {
            if (mutation) return;
            pendingDelete = message;
            errorAt('deleteError');
            byId('deletePreview').textContent = `${message.name}\n${message.mode === 'draw' ? '[Drawing]' : message.content}`;
            byId('deleteDialog').showModal();
        });
        actions.append(remove); row.append(guest, content, date, actions); fragment.append(row);
    });
    byId('messageRows').replaceChildren(fragment);
    byId('emptyMessages').hidden = filtered.length > 0;
    byId('emptyMessages').textContent = messages.length ? 'No messages match your search.' : 'No messages yet. New guest notes will appear here.';
    byId('pageSummary').textContent = filtered.length ? `${start + 1}–${Math.min(start + pageSize, filtered.length)} of ${filtered.length.toLocaleString()} messages` : '0 messages';
    byId('previousPage').disabled = page <= 1;
    byId('nextPage').disabled = start + pageSize >= filtered.length;
}

byId('messageSearch').addEventListener('input', () => { page = 1; applySearch(); });
byId('previousPage').addEventListener('click', () => { page--; renderTable(); });
byId('nextPage').addEventListener('click', () => { page++; renderTable(); });
byId('refreshButton').addEventListener('click', () => { notice(''); void loadMessages(); });
byId('cancelDelete').addEventListener('click', () => byId('deleteDialog').close());
byId('confirmDelete').addEventListener('click', async () => {
    if (!pendingDelete || mutation) return;
    mutation = true; generation++;
    const message = pendingDelete;
    byId('confirmDelete').disabled = true; byId('cancelDelete').disabled = true;
    errorAt('deleteError');
    try {
        await api('delete', { id: message.id });
        messages = messages.filter(row => row.id !== message.id);
        applySearch(); byId('deleteDialog').close(); pendingDelete = null;
        notice('Message deleted. The card has been removed from the wall.');
    } catch (error) { errorAt('deleteError', error.message); }
    finally { mutation = false; byId('confirmDelete').disabled = false; byId('cancelDelete').disabled = false; }
    await loadMessages(true);
});

byId('exportButton').addEventListener('click', () => {
    if (!filtered.length) return;
    const url = URL.createObjectURL(new Blob([exportMessagesCsv(filtered)], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a'); link.href = url; link.download = `sans-messages-${dayFormat.format(new Date())}.csv`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notice(`Exported ${filtered.length.toLocaleString()} messages.`);
});

byId('importButton').addEventListener('click', () => {
    if (mutation) return;
    fileGeneration++; importRows = [];
    byId('csvFile').value = ''; byId('importPreview').hidden = true; byId('confirmImport').disabled = true;
    byId('importSamples').replaceChildren(); errorAt('importError'); byId('importDialog').showModal();
});
byId('cancelImport').addEventListener('click', () => { fileGeneration++; byId('importDialog').close(); });
byId('csvFile').addEventListener('change', async () => {
    const current = ++fileGeneration;
    importRows = []; byId('confirmImport').disabled = true; byId('importPreview').hidden = true;
    errorAt('importError');
    const file = byId('csvFile').files[0];
    if (!file) return;
    try {
        if (file.size > 5 * 1024 * 1024) throw new Error('Choose a CSV smaller than 5 MB.');
        const rows = importMessagesCsv(await file.text());
        if (current !== fileGeneration) return;
        importRows = rows;
        byId('importSummary').textContent = `${rows.length.toLocaleString()} messages ready to import. Preview of the first ${Math.min(5, rows.length)}:`;
        const samples = rows.slice(0, 5).map(message => {
            const card = document.createElement('article'); const name = document.createElement('strong'); const content = document.createElement('p');
            name.textContent = message.name; content.textContent = message.mode === 'draw' ? '[Drawing]' : message.content.slice(0, 200);
            card.append(name, content); return card;
        });
        byId('importSamples').replaceChildren(...samples); byId('importPreview').hidden = false; byId('confirmImport').disabled = false;
    } catch (error) { if (current === fileGeneration) errorAt('importError', error.message); }
});
byId('confirmImport').addEventListener('click', async () => {
    if (!importRows.length || mutation) return;
    mutation = true; generation++;
    byId('confirmImport').disabled = true; byId('cancelImport').disabled = true; byId('csvFile').disabled = true;
    byId('confirmImport').textContent = 'Importing…'; errorAt('importError');
    try {
        const result = await api('import', { messages: importRows });
        byId('importDialog').close(); importRows = [];
        notice(`Imported ${result.imported.toLocaleString()} messages. New cards are now on the wall.`);
    } catch (error) { errorAt('importError', error.message); }
    finally {
        mutation = false;
        byId('confirmImport').disabled = importRows.length === 0; byId('cancelImport').disabled = false; byId('csvFile').disabled = false;
        byId('confirmImport').textContent = 'Import messages';
    }
    await loadMessages(true);
});

document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('cancel', event => { if (mutation) event.preventDefault(); }));
document.addEventListener('visibilitychange', () => { if (!document.hidden && session) void loadMessages(); });
setInterval(() => {
    if (session && Date.parse(session.expiresAt) <= Date.now()) lock('Your session has expired. Please sign in again.');
    else if (!document.hidden && session) void loadMessages();
}, 30000);
try {
    const saved = JSON.parse(sessionStorage.getItem(sessionKey) || 'null');
    if (saved && /^[a-f0-9]{64}$/.test(saved.token) && Date.parse(saved.expiresAt) > Date.now()) session = saved;
} catch {}
if (session) openDashboard(); else lock();
