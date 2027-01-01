// The logic of the supplier screen's form, without the view. `alert` shows a message to the user.
const BLANK = { name: '', email: '', phone: '', address: '', contactName: '' };

const formFields = (record) => Object.fromEntries(Object.keys(BLANK).map(k => [k, record?.[k] || '']));
const sameFields = (record, opened) => Object.keys(BLANK).every(k => (record?.[k] || '') === opened?.[k]);
const reason = (err) => (err && err.message ? err.message : String(err));

// Sends with each copy in turn while the server says that copy is not the stored record (it then stores nothing).
const sendFitting = async (copies, send) => {
    for (let i = 0; ; i++) {
        try { return await send(copies[i]); }
        catch (err) { if (err?.code !== 'STALE_COPY' || i >= copies.length - 1) throw err; }
    }
};

export const createSupplierForm = ({ api, alert }) => {
    const state = { list: [], form: { ...BLANK }, editing: null, visible: false, uploadMessage: null };

    // One per opened form. `rev` and `base`: the recordRev and the form fields of the copy the user opened.
    // A reply never writes into another form: what the user's own changes made is kept apart, in `own`.
    let session = {};
    const own = new Map();    // supplier id -> { record, by, asked }: the record right after the user's last own change
    const queues = new Map(); // supplier id -> the end of the user's own changes that are not answered yet
    let asked = 0, shown = 0; // the reply of an older load that arrives late does not replace a newer list
    const loadOf = new WeakMap(); // row -> the number of the load that gave it

    const changed = (id, record, by) => own.set(id, { record, by, asked });
    // A copy asked for after the reply to the user's own change already holds that change: for it the record after the
    // change is an old copy, never to be sent instead.
    const mayLack = (loaded, last) => !(loaded > last.asked);

    const load = async () => {
        const n = ++asked;
        const data = await api.get('suppliers');
        if (n < shown) return;
        shown = n;
        for (const row of data || []) loadOf.set(row, n);
        state.list = data;
        if (state.editing) {
            const updated = data.find(x => x.id === state.editing.id);
            if (updated) state.editing = updated;
        }
    };

    const reset = () => {
        session = {};
        state.form = { ...BLANK };
        state.editing = null;
        state.visible = false;
    };

    const edit = (supp) => {
        state.form = {
            name: supp.name,
            email: supp.email,
            phone: supp.phone,
            address: supp.address,
            contactName: supp.contactName || ''
        };
        state.editing = supp;
        if (!loadOf.has(supp)) loadOf.set(supp, shown);
        session = { rev: supp.recordRev, base: formFields(supp), loaded: loadOf.get(supp) };
        state.visible = true;
    };

    // The user's own changes of one supplier are sent one after the other.
    const waitFor = (id, result) => {
        const tail = result.then(() => {}, () => {});
        queues.set(id, tail);
        tail.then(() => { if (queues.get(id) === tail) queues.delete(id); });
        return result;
    };
    const queued = (id, run) => {
        const before = queues.get(id);
        return waitFor(id, before ? before.then(run) : run());
    };

    // The revisions a save of this form may be sent with: the opened copy's, and the one after the user's own last change
    // when this form made that change or was opened from a copy that may lack it, and the change left every field of the
    // form as the form holds it (else somebody else changed one: refused).
    const revisions = (ses, id) => {
        const last = own.get(id);
        if (!last || !sameFields(last.record, ses.base)) return [ses.rev];
        if (last.by !== ses && !mayLack(ses.loaded, last)) return [ses.rev];
        const revs = last.by === ses ? [last.record.recordRev, ses.rev] : [ses.rev, last.record.recordRev];
        return [...new Set(revs)];
    };

    const submit = async () => {
        if (!state.form.name) return;
        const ses = session, id = state.editing?.id, fields = { ...state.form };
        const key = JSON.stringify(fields);
        const before = ses.saving;
        if (before && ses.key === key) return before; // pressed twice
        let mine;
        const run = async () => {
            if (before) await before.catch(() => {});
            if (!id) await ses.ahead;
            // a second press on a new form changes the record the first press created
            const target = id ?? ses.createdId;
            try {
                let reply;
                if (target) {
                    reply = await sendFitting(revisions(ses, target), (rev) => api.put('suppliers', target, { ...fields, ...(rev ? { recordRev: rev } : {}) }));
                    changed(target, reply, ses);
                } else {
                    reply = await api.post('suppliers', fields);
                    ses.createdId = reply?.id;
                    if (ses.createdId && ses.saving !== mine) {
                        // later presses wait for this one: what the user now does to the new record comes after them,
                        // and they come after what was already done to it from the list
                        ses.ahead = queues.get(ses.createdId);
                        waitFor(ses.createdId, ses.saving);
                    }
                    if (session === ses) state.editing = reply;
                }
                // from now on the form holds the values it sent
                ses.rev = reply?.recordRev;
                ses.base = formFields(reply);
            } catch (err) {
                // the typed values stay; the list is read again so that "edit" gives the current record
                try { await load(); } catch { /* the refusal is what the user needs to see */ }
                alert('Save failed: ' + reason(err));
                return;
            }
            await load();
            // a late reply leaves another form alone; values typed or saved since stay in this one
            if (session === ses && ses.saving === mine && JSON.stringify(state.form) === key) reset();
        };
        ses.key = key;
        mine = id ? queued(id, run) : run();
        ses.saving = mine;
        const done = () => { if (ses.saving === mine) ses.saving = null; };
        mine.then(done, done);
        return mine;
    };

    // "Add part" on the price list tab of the open form. The form stays open.
    const addPart = async (part) => {
        if (!state.editing) return;
        const ses = session, id = state.editing.id;
        await queued(id, async () => {
            try {
                const record = await api.post(`suppliers/${encodeURIComponent(id)}/parts`, part);
                changed(id, record, ses);
                await load();
            } catch (err) {
                alert(err.message || 'Failed to add part.');
            }
        });
    };

    // A price list file uploaded on the same tab: the whole record is sent back with the new list. The form stays open.
    const uploadPriceList = async (priceList) => {
        if (!state.editing) return;
        const ses = session, opened = state.editing, id = opened.id;
        await queued(id, async () => {
            try {
                // each copy goes with its own recordRev: the one on the screen, else the one after the user's last change
                // when the one on the screen may lack that change
                const copy = session === ses && state.editing ? state.editing : opened;
                const last = own.get(id);
                const copies = last && mayLack(loadOf.get(copy), last) ? [copy, last.record] : [copy];
                const record = await sendFitting(copies, (c) => api.put('suppliers', id, { ...c, priceList }));
                changed(id, record, ses);
                await load();
                state.uploadMessage = { type: 'success', text: 'Bulk upload successful.' };
            } catch (error) {
                try { await load(); } catch { /* the refusal is what the user needs to see */ }
                state.uploadMessage = { type: 'error', text: reason(error) };
            }
        });
    };

    return { state, load, edit, submit, reset, addPart, uploadPriceList };
};
