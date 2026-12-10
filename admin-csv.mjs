const headers = ['id', 'name', 'mode', 'content', 'created_at', 'csv_escaped_fields'];
const formula = /^[\s\u0000-\u001f]*[=+@-]/u;

export function exportMessagesCsv(messages) {
    const quote = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const rows = messages.map(message => {
        const escaped = [];
        const values = headers.slice(0, -1).map(field => {
            const value = String(message[field] ?? '');
            if (formula.test(value)) { escaped.push(field); return `'${value}`; }
            return value;
        });
        return [...values, escaped.join('|')].map(quote).join(',');
    });
    return '\uFEFF' + [headers.join(','), ...rows].join('\r\n') + '\r\n';
}

export function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false, closed = false;
    text = text.replace(/^\uFEFF/, '');
    const endField = () => { row.push(field); field = ''; closed = false; };
    const endRow = () => { endField(); if (row.some(cell => cell.trim())) rows.push(row); row = []; };
    for (let index = 0; index < text.length; index++) {
        const character = text[index];
        if (quoted) {
            if (character === '"') {
                if (text[index + 1] === '"') { field += '"'; index++; }
                else { quoted = false; closed = true; }
            } else field += character;
            continue;
        }
        if (character === ',') { endField(); continue; }
        if (character === '\n' || character === '\r') {
            if (character === '\r' && text[index + 1] === '\n') index++;
            endRow(); continue;
        }
        if (closed) {
            if (character === ' ' || character === '\t') continue;
            throw new Error('Unexpected text after a closing quote.');
        }
        if (character === '"') {
            if (field) throw new Error('Quotes must enclose the entire field.');
            quoted = true;
        } else field += character;
    }
    if (quoted) throw new Error('A quoted field is missing its closing quote.');
    if (field || row.length || closed) endRow();
    return rows;
}

export function importMessagesCsv(text) {
    const rows = parseCsv(text);
    if (rows.length < 2) throw new Error('The CSV needs a header and at least one message.');
    const fields = rows.shift().map(field => field.trim().toLowerCase());
    if (new Set(fields).size !== fields.length) throw new Error('The CSV contains duplicate column names.');
    if (!fields.includes('name') || !fields.includes('content')) throw new Error('The CSV needs name and content columns.');
    if (rows.length > 5000) throw new Error('Import up to 5,000 messages at a time.');
    return rows.map((values, index) => {
        const line = index + 2;
        if (values.length !== fields.length) throw new Error(`CSV row ${line} has the wrong number of columns.`);
        const row = Object.fromEntries(fields.map((field, column) => [field, values[column]]));
        // Undo only escapes explicitly marked by our exporter, preserving the original text.
        for (const field of (row.csv_escaped_fields || '').split('|')) {
            if (headers.includes(field) && row[field]?.startsWith("'")) row[field] = row[field].slice(1);
        }
        const name = row.name.trim();
        const mode = row.mode?.trim() || 'text';
        if (!name || [...name].length > 120) throw new Error(`CSV row ${line}: names must be 1–120 characters.`);
        if (mode !== 'text' && mode !== 'draw') throw new Error(`CSV row ${line}: mode must be text or draw.`);
        if (!row.content.trim() || (mode === 'text' && [...row.content.trim()].length > 5000)) {
            throw new Error(`CSV row ${line}: messages must be 1–5,000 characters.`);
        }
        if (mode === 'draw' && (row.content.length > 2000000 || !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=\s]+$/i.test(row.content))) {
            throw new Error(`CSV row ${line}: the drawing is not valid.`);
        }
        const message = { name, mode, content: row.content };
        if (row.created_at?.trim()) {
            const date = row.created_at.trim();
            if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(date) || !Number.isFinite(Date.parse(date))) {
                throw new Error(`CSV row ${line}: created_at needs an ISO date with a timezone.`);
            }
            message.created_at = date;
        }
        return message;
    });
}
