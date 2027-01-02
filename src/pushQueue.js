// The queue that sends the saves of one target to the store, one at a time. Copied from the server; the function around it is shortened.
// `push(targetId, job)` is the one store call; the rest of the names stand for the server's own bookkeeping.
export const createPushQueue = ({ push, persistState = {}, strict = false, enterReadOnly = () => {} }) => {
const pushQueues = new Map();       // targetId -> { running, jobs: the sends that wait, oldest first }
const STRICT_REMOTE = { on: strict };
const pushOnce = push;

const runPushQueue = async (targetId, q) => {
    q.running = true;
    try {
        while (q.jobs.length) {
            const job = q.jobs.shift();
            let result;
            try { result = await pushOnce(targetId, job); }
            catch (e) {
                result = { ok: false, error: e.message };
                console.error(`[store sync error on ${targetId}]`, e.message);
            }
            if (targetId === 'live') {
                persistState.lastPush = {
                    at: new Date().toISOString(), ok: !!result.ok,
                    error: result.ok ? null : (result.reason || result.error || 'not pushed'),
                    target: targetId, revision: result.revision ?? persistState.remoteRevision, forced: job.force, snapshot: result.snapshot || null
                };
                if (result.ok) persistState.remoteLoaded = true;
                // Strict: a failed normal push must not leave the server writing local-only data.
                if (STRICT_REMOTE.on && !result.ok && !result.refused && !result.conflict && !job.force) {
                    persistState.pendingPush = true;
                    enterReadOnly(`strict mode: store push failed (${result.error || result.reason || 'not pushed'}); the last change is kept in the local cache and pushed on the next retry`);
                }
            }
            job.waiters.forEach(w => w(result));
        }
    } finally {
        q.running = false;
    }
};

// opts.force: a restore or a wipe. opts.whole: the text replaces the row as a whole.
// Resolves with the result of the push that carried what `data` held.
const schedulePush = (targetId, data, opts = {}) => {
    const cfg = {}, isLive = targetId === 'live';
    const countRecords = (db) => ({ total: (db.customers || []).length });
    let q = pushQueues.get(targetId);
    if (!q) { q = { running: false, jobs: [] }; pushQueues.set(targetId, q); }
    const payload = JSON.stringify(data);
    const counts = isLive ? countRecords(data) : null;
    const p = new Promise((resolve) => {
        const whole = !!(opts.force || opts.whole), last = q.jobs[q.jobs.length - 1];
        if (last && !whole) {
            // A normal save joins the last waiting send: the newest state replaces its text; force and whole stay.
            last.payload = payload;
            last.counts = counts;
            last.cfg = cfg;
            last.retryPending = last.retryPending || !!opts.retryPending;
            last.waiters.push(resolve);
        } else {
            // A restore or a whole send never takes the place of a waiting send: what that one holds is stored first.
            q.jobs.push({ payload, counts, cfg, force: !!opts.force, whole, retryPending: !!opts.retryPending, waiters: [resolve] });
        }
    });
    if (!q.running) runPushQueue(targetId, q);
    return p;
};
return { schedulePush };
};
