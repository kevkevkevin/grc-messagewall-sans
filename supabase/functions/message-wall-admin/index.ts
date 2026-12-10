import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
};
const maxBodyBytes = 8 * 1024 * 1024;

class HttpError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}

function json(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

async function sha256(value) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function samePasskey(received, expected) {
    const [a, b] = await Promise.all([sha256(received), sha256(expected)]);
    let difference = 0;
    for (let index = 0; index < a.length; index++) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
    return difference === 0;
}

async function readBody(request) {
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
        throw new HttpError(415, 'Send a JSON request.');
    }
    if (Number(request.headers.get('content-length')) > maxBodyBytes) throw new HttpError(413, 'The file is too large.');
    const reader = request.body?.getReader();
    if (!reader) throw new HttpError(400, 'The request is empty.');
    const chunks = [];
    let length = 0;
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > maxBodyBytes) {
            await reader.cancel();
            throw new HttpError(413, 'The file is too large.');
        }
        chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    chunks.forEach(chunk => { bytes.set(chunk, offset); offset += chunk.length; });
    try {
        const body = JSON.parse(new TextDecoder().decode(bytes));
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
        return body;
    } catch { throw new HttpError(400, 'The request is not valid JSON.'); }
}

function backendClient() {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
    const key = keys.default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const url = Deno.env.get('SUPABASE_URL');
    if (!key || !url) throw new HttpError(503, 'Admin access is not configured yet.');
    return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

async function requireSession(request, database) {
    const token = request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!token) throw new HttpError(401, 'Please sign in to continue.');
    const tokenHash = await sha256(token);
    const { data, error } = await database.from('wall_admin_sessions')
        .select('token_hash,expires_at').eq('token_hash', tokenHash).gt('expires_at', new Date().toISOString()).maybeSingle();
    if (error) throw error;
    if (!data || Date.parse(data.expires_at) <= Date.now()) throw new HttpError(401, 'Your session has expired. Please sign in again.');
    return tokenHash;
}

function validateMessage(row, index) {
    const label = `Message ${index + 1}`;
    if (!row || typeof row.name !== 'string' || typeof row.content !== 'string') throw new HttpError(400, `${label} needs a name and message.`);
    const name = row.name.trim();
    const mode = row.mode || 'text';
    if (!name || [...name].length > 120) throw new HttpError(400, `${label}: names must be 1–120 characters.`);
    if (mode !== 'text' && mode !== 'draw') throw new HttpError(400, `${label}: unsupported message type.`);
    if (!row.content.trim() || (mode === 'text' && [...row.content.trim()].length > 5000)) {
        throw new HttpError(400, `${label}: messages must be 1–5,000 characters.`);
    }
    if (mode === 'draw' && (row.content.length > 2000000 || !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=\s]+$/i.test(row.content))) {
        throw new HttpError(400, `${label}: the drawing is not valid.`);
    }
    const message = { name, mode, content: row.content };
    if (row.created_at) {
        if (typeof row.created_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(row.created_at)
            || !Number.isFinite(Date.parse(row.created_at))) throw new HttpError(400, `${label}: use an ISO date with a timezone.`);
        message.created_at = row.created_at;
    }
    return message;
}

export async function handleAdminRequest(request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    try {
        const body = await readBody(request);
        const passkey = Deno.env.get('SANS_ADMIN_PASSKEY');
        if (!passkey) throw new HttpError(503, 'Admin access is not configured yet.');
        const database = backendClient();

        if (body.action === 'login') {
            if (typeof body.passkey !== 'string' || body.passkey.length > 128 || !body.passkey) {
                throw new HttpError(401, 'Incorrect admin passkey.');
            }
            const { data: allowed, error: limitError } = await database.rpc('consume_wall_admin_login');
            if (limitError) throw limitError;
            if (!allowed) throw new HttpError(429, 'Too many sign-in attempts. Please wait one minute and try again.');
            if (!await samePasskey(body.passkey, passkey)) throw new HttpError(401, 'Incorrect admin passkey.');
            const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
            const expiresAt = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString();
            const { error } = await database.from('wall_admin_sessions').insert({ token_hash: await sha256(token), expires_at: expiresAt });
            if (error) throw error;
            // Expired session cleanup never touches guest messages.
            await database.from('wall_admin_sessions').delete().lt('expires_at', new Date().toISOString());
            return json({ token, expiresAt });
        }

        const tokenHash = await requireSession(request, database);
        if (body.action === 'logout') {
            const { error } = await database.from('wall_admin_sessions').delete().eq('token_hash', tokenHash);
            if (error) throw error;
            return json({ success: true });
        }

        if (body.action === 'list') {
            const offset = body.offset ?? 0;
            if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000000) throw new HttpError(400, 'Invalid page.');
            const { data, error } = await database.from('messages').select('id,name,mode,content,created_at')
                .order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 499);
            if (error) throw error;
            return json({ messages: data, hasMore: data.length === 500 });
        }

        if (body.action === 'delete') {
            const id = String(body.id ?? '');
            if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) throw new HttpError(400, 'Invalid message.');
            const { data, error } = await database.from('messages').delete().eq('id', id).select('id');
            if (error) throw error;
            if (!data.length) throw new HttpError(404, 'This message has already been deleted.');
            return json({ deletedId: String(data[0].id) });
        }

        if (body.action === 'import') {
            if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 5000) {
                throw new HttpError(400, 'Import between 1 and 5,000 messages at a time.');
            }
            const messages = body.messages.map(validateMessage);
            // One insert is atomic: invalid rows cannot leave a partial import.
            const { data, error } = await database.from('messages').insert(messages).select('id');
            if (error) throw error;
            return json({ imported: data.length });
        }

        throw new HttpError(400, 'Unknown action.');
    } catch (error) {
        if (error instanceof HttpError) return json({ error: error.message }, error.status);
        console.error('Admin request failed:', error?.code || error?.name || 'unknown');
        return json({ error: 'The request could not be completed. Please try again.' }, 500);
    }
}

Deno.serve(handleAdminRequest);
