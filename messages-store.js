import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import { supabaseUrl, supabasePublishableKey } from './supabase-config.js';

const supabase = createClient(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});
const columns = 'id,name,mode,content,created_at';

function normalizeMessage(row) {
    return { ...row, id: String(row.id), timestamp: Date.parse(row.created_at) || 0 };
}

function sortMessages(messages) {
    return messages.sort((a, b) => b.timestamp - a.timestamp || b.id.length - a.id.length || b.id.localeCompare(a.id));
}

export async function submitMessage(name, content) {
    const { error } = await supabase.from('messages').insert({ name, content, mode: 'text' });
    if (error) throw error;
}

// Subscribe before loading, then reload after reconnecting to catch missed events.
export function subscribeToMessages(onMessages, onError = console.error) {
    const records = new Map();
    let stopped = false;
    let loading = false;
    let reloadRequested = false;

    function publish() {
        if (!stopped) onMessages(sortMessages([...records.values()]));
    }

    async function reload() {
        if (stopped) return;
        reloadRequested = true;
        if (loading) return;
        loading = true;

        try {
            do {
                reloadRequested = false;
                const messages = [];
                // The Data API defaults to 1,000 rows per request; page through all notes.
                for (let offset = 0; ; offset += 1000) {
                    const { data, error } = await supabase.from('messages')
                        .select(columns)
                        .order('created_at', { ascending: false })
                        .order('id', { ascending: false })
                        .range(offset, offset + 999)
                        .abortSignal(AbortSignal.timeout(15000));
                    if (error) throw error;
                    if (stopped) return;
                    messages.push(...data.map(normalizeMessage));
                    if (data.length < 1000) break;
                }

                records.clear();
                messages.forEach(message => records.set(message.id, message));
                publish();
            } while (reloadRequested && !stopped);
        } catch (error) {
            if (!stopped) onError(error);
        } finally {
            loading = false;
        }
    }

    const channel = supabase.channel('message-wall')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, payload => {
            if (stopped) return;
            if (payload.eventType === 'DELETE') {
                records.delete(String(payload.old.id));
            } else {
                const message = normalizeMessage(payload.new);
                records.set(message.id, message);
            }
            publish();
            if (loading) reloadRequested = true;
        })
        .subscribe(state => {
            if (state === 'SUBSCRIBED') void reload();
            if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
                onError(new Error('Live updates are reconnecting.'));
            }
        });

    // Keep the wall current even while a websocket connection is recovering.
    const refreshTimer = setInterval(reload, 30000);
    const onVisible = () => { if (!document.hidden) void reload(); };
    window.addEventListener('online', reload);
    document.addEventListener('visibilitychange', onVisible);
    void reload();

    return () => {
        stopped = true;
        clearInterval(refreshTimer);
        window.removeEventListener('online', reload);
        document.removeEventListener('visibilitychange', onVisible);
        void supabase.removeChannel(channel);
    };
}
