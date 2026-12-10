import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

const csvSource = readFileSync(join(process.cwd(), 'admin-csv.mjs'), 'utf8');
const edgeSource = readFileSync(join(process.cwd(), 'supabase/functions/message-wall-admin/index.ts'), 'utf8');
const csvModule = new SourceTextModule(csvSource);
await csvModule.link(() => { throw new Error('Unexpected CSV dependency'); });
await csvModule.evaluate();
const { exportMessagesCsv, importMessagesCsv } = csvModule.namespace;
const plain = value => JSON.parse(JSON.stringify(value));

async function backend(options = {}) {
    const state = { sessions: new Map(), messages: options.messages || [{ id: 42, name: 'Guest', content: 'Keep this message safe.', mode: 'text', created_at: '2026-12-09T10:00:00Z' }], writes: [], rateAllowed: options.rateAllowed ?? true };
    const environment = { SUPABASE_URL: 'https://unit-test.invalid', SUPABASE_SECRET_KEYS: '{"default":"server-test-only"}', SANS_ADMIN_PASSKEY: 'test-passphrase', ...options.env };
    const database = {
        rpc: async () => ({ data: state.rateAllowed, error: null }),
        from(table) {
            const filters = [];
            let operation = 'select', values, range, single = false;
            const builder = {
                select() { return builder; },
                insert(value) { operation = 'insert'; values = value; return builder; },
                delete() { operation = 'delete'; return builder; },
                eq(key, value) { filters.push(row => String(row[key]) === String(value)); return builder; },
                gt(key, value) { filters.push(row => Date.parse(row[key]) > Date.parse(value)); return builder; },
                lt(key, value) { filters.push(row => Date.parse(row[key]) < Date.parse(value)); return builder; },
                order() { return builder; },
                range(start, end) { range = [start, end]; return builder; },
                maybeSingle() { single = true; return builder; },
                then(resolve, reject) {
                    return Promise.resolve().then(() => {
                        const matches = row => filters.every(filter => filter(row));
                        let data = [];
                        if (operation !== 'select') state.writes.push({ table, operation, values: values ? plain(values) : undefined });
                        if (table === 'wall_admin_sessions') {
                            if (operation === 'insert') state.sessions.set(values.token_hash, { ...values });
                            else if (operation === 'delete') {
                                for (const [id, row] of state.sessions) if (matches(row)) state.sessions.delete(id);
                            } else data = [...state.sessions.values()].filter(matches);
                        } else if (table === 'messages') {
                            if (operation === 'insert') {
                                const rows = Array.isArray(values) ? values : [values];
                                data = rows.map((row, index) => ({ ...row, id: 1000 + index }));
                                state.messages.push(...data);
                            } else if (operation === 'delete') {
                                data = state.messages.filter(matches);
                                state.messages = state.messages.filter(row => !matches(row));
                            } else {
                                data = state.messages.filter(matches);
                                if (range) data = data.slice(range[0], range[1] + 1);
                            }
                        }
                        return { data: single ? data[0] || null : data, error: null };
                    }).then(resolve, reject);
                }
            };
            return builder;
        }
    };
    const context = createContext({ Response, Request, TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto, console: { error() {} }, Deno: { env: { get: key => environment[key] }, serve() {} } });
    const module = new SourceTextModule(edgeSource, { context });
    const sdk = new SyntheticModule(['createClient'], function() { this.setExport('createClient', () => database); }, { context });
    await module.link(specifier => { assert.equal(specifier, 'npm:@supabase/supabase-js@2.120.0'); return sdk; });
    await module.evaluate();
    const request = async (action, parameters = {}, token, extraHeaders = {}) => {
        const response = await module.namespace.handleAdminRequest(new Request('https://unit-test.invalid/admin', {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extraHeaders },
            body: JSON.stringify({ ...parameters, action })
        }));
        return { status: response.status, body: await response.json() };
    };
    const login = async () => {
        const result = await request('login', { passkey: 'test-passphrase' });
        assert.equal(result.status, 200);
        return result.body.token;
    };
    return { state, request, login };
}

test('CSV round-trip preserves Arabic, quoted multiline text, and timestamp precision', () => {
    const rows = [{ id: 5, name: 'كيفن, "ضيف"', mode: 'text', content: 'Line one\n"Line two", together.', created_at: '2026-12-09T11:19:54.04743+00:00' }];
    const result = plain(importMessagesCsv(exportMessagesCsv(rows)));
    const { id, ...original } = rows[0];
    assert.deepEqual(result, [original]);
});

test('CSV protects spreadsheets without changing formula-like message text on import', () => {
    const rows = ['=HYPERLINK("x")', '+1', '-a note', '@text', '\t=1+1', "'=already quoted"].map((content, index) => ({ id: index + 1, name: '-Guest', mode: 'text', content }));
    const csv = exportMessagesCsv(rows);
    assert.ok(csv.includes("'=HYPERLINK"));
    assert.deepEqual(plain(importMessagesCsv(csv)).map(row => row.content), rows.map(row => row.content));
    assert.equal(importMessagesCsv(csv)[0].name, '-Guest');
});

test('CSV rejects malformed quotes, missing columns, invalid dates, and mismatched cells', () => {
    for (const input of ['name,content\nA,"Unclosed', 'name,name\nA,B', 'name,content\nA,B,C', 'name,content,created_at\nA,B,yesterday', 'name,content\nA,']) {
        assert.throws(() => importMessagesCsv(input));
    }
});

test('admin fails closed when no server passkey is configured', async () => {
    const app = await backend({ env: { SANS_ADMIN_PASSKEY: '' } });
    assert.equal((await app.request('login', { passkey: 'anything' })).status, 503);
    assert.equal(app.state.writes.length, 0);
});

test('incorrect and rate-limited passkeys cannot create a session', async () => {
    const app = await backend();
    assert.equal((await app.request('login', { passkey: 'incorrect' })).status, 401);
    assert.equal(app.state.sessions.size, 0);
    app.state.rateAllowed = false;
    assert.equal((await app.request('login', { passkey: 'test-passphrase' })).status, 429);
    assert.equal(app.state.sessions.size, 0);
});

test('missing, forged, and expired sessions cannot delete a message', async () => {
    const app = await backend();
    assert.equal((await app.request('delete', { id: 42 })).status, 401);
    assert.equal((await app.request('delete', { id: 42 }, 'a'.repeat(64))).status, 401);
    const token = await app.login();
    for (const row of app.state.sessions.values()) row.expires_at = '2000-01-01T00:00:00Z';
    assert.equal((await app.request('delete', { id: 42 }, token)).status, 401);
    assert.equal(app.state.messages.length, 1);
});

test('authorized deletion is scoped to the selected message ID', async () => {
    const app = await backend({ messages: [{ id: 42 }, { id: 43 }] });
    const token = await app.login();
    const response = await app.request('delete', { id: '42' }, token);
    assert.equal(response.status, 200);
    assert.equal(response.body.deletedId, '42');
    assert.deepEqual(app.state.messages.map(row => row.id), [43]);
    assert.equal((await app.request('delete', { id: '43 OR 1=1' }, token)).status, 400);
    assert.deepEqual(app.state.messages.map(row => row.id), [43]);
});

test('admin listing pages beyond the first 500 messages', async () => {
    const app = await backend({ messages: Array.from({ length: 501 }, (_, id) => ({ id })) });
    const token = await app.login();
    const first = await app.request('list', { offset: 0 }, token);
    const second = await app.request('list', { offset: 500 }, token);
    assert.equal(first.body.messages.length, 500);
    assert.equal(first.body.hasMore, true);
    assert.equal(second.body.messages.length, 1);
    assert.equal(second.body.hasMore, false);
});

test('imports require authorization and validate every row before writing', async () => {
    const app = await backend();
    const rows = [{ name: 'Guest', content: 'A valid message.' }];
    assert.equal((await app.request('import', { messages: rows })).status, 401);
    const token = await app.login();
    const before = app.state.messages.length;
    assert.equal((await app.request('import', { messages: [...rows, { name: '', content: 'Invalid' }] }, token)).status, 400);
    assert.equal(app.state.messages.length, before);
    const response = await app.request('import', { messages: [{ ...rows[0], id: 42, unexpected: 'ignored', created_at: '2026-12-09T11:19:54.04743Z' }] }, token);
    assert.equal(response.status, 200);
    const written = app.state.writes.find(write => write.table === 'messages').values[0];
    assert.equal(written.id, undefined);
    assert.equal(written.unexpected, undefined);
    assert.equal(written.created_at, '2026-12-09T11:19:54.04743Z');
});

test('logout revokes the server session and oversized requests are rejected', async () => {
    const app = await backend();
    const token = await app.login();
    assert.match(token, /^[a-f0-9]{64}$/);
    assert.notEqual([...app.state.sessions.keys()][0], token);
    assert.equal((await app.request('logout', {}, token)).status, 200);
    assert.equal((await app.request('list', {}, token)).status, 401);
    assert.equal((await app.request('login', { passkey: 'test-passphrase' }, null, { 'Content-Length': String(9 * 1024 * 1024) })).status, 413);
});
