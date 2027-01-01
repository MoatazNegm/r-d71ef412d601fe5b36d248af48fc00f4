// The logic of the customer screen's form, without the view. `alert` shows a message to the user.
const BLANK = { name: '', email: '', phone: '', address: '', contactName: '', paymentTermDays: 45, walletBalance: 0 };

const reason = (err) => (err && err.message ? err.message : String(err));

export const createCustomerForm = ({ api, alert }) => {
    const state = { list: [], form: { ...BLANK }, editing: null, visible: false };

    // One per opened form. `rev`: the recordRev of the copy whose values the form holds, not of a copy reloaded later.
    let session = {};
    let asked = 0, shown = 0; // the reply of an older load that arrives late does not replace a newer list

    const load = async () => {
        const n = ++asked;
        const data = await api.get('customers');
        if (n < shown) return;
        shown = n;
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

    // The user presses "edit" on a row of the list. Only the listed fields go into the form.
    const edit = (cust) => {
        state.form = {
            name: cust.name,
            email: cust.email,
            phone: cust.phone,
            address: cust.address,
            contactName: cust.contactName || '',
            paymentTermDays: cust.paymentTermDays || 45,
            walletBalance: cust.walletBalance || 0
        };
        state.editing = cust;
        session = { rev: cust.recordRev };
        state.visible = true;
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
            // a second press on a new form changes the record the first press created
            const target = id ?? ses.createdId;
            try {
                if (target) {
                    const { walletBalance, ...changed } = fields;
                    // the wallet balance is typed only for a new record
                    const sent = target === ses.createdId ? { ...changed, walletBalance } : changed;
                    const reply = await api.put('customers', target, { ...sent, ...(ses.rev ? { recordRev: ses.rev } : {}) });
                    ses.rev = reply?.recordRev;
                } else {
                    const reply = await api.post('customers', fields);
                    ses.createdId = reply?.id;
                    ses.rev = reply?.recordRev;
                    if (session === ses) state.editing = reply;
                }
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
        mine = run();
        ses.saving = mine;
        const done = () => { if (ses.saving === mine) ses.saving = null; };
        mine.then(done, done);
        return mine;
    };

    // Another list screen changes one figure of a row: it sends the row it shows, without the reply-only money figures.
    const margins = new Map(); // customer id -> the margin save that is not answered yet

    const saveMargin = (customer, marginPct) => {
        const { walletBalance: _wb, storedWalletBalance: _swb, ...fields } = customer;
        const body = { ...fields, minimumMarginPct: marginPct };
        const key = JSON.stringify(body);
        const before = margins.get(customer.id);
        if (before && before.key === key) return before.promise; // pressed twice
        const entry = { key };
        const run = async () => {
            if (before) {
                await before.promise;
                // the user's own margin save changed this same row: that must not refuse the next one
                if (before.to && body.recordRev === before.from) body.recordRev = before.to;
            }
            try {
                const reply = await api.put('customers', customer.id, body);
                entry.from = customer.recordRev;
                entry.to = reply?.recordRev;
                await load();
            } catch (error) {
                try { await load(); } catch { /* the refusal is what the user needs to see */ }
                alert('Update failed: ' + reason(error));
            }
        };
        margins.set(customer.id, entry);
        entry.promise = run().finally(() => { if (margins.get(customer.id) === entry) margins.delete(customer.id); });
        return entry.promise;
    };

    return { state, load, edit, submit, reset, saveMargin };
};
