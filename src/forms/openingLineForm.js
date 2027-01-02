// The logic of the "edit one opening line of stock" form, without the view.
const sentFields = (e) => ({ description: e.description, cost: e.cost, price: e.price, quantity: e.quantity, ...(e.supplierId ? { supplierId: e.supplierId } : {}) });

export const createOpeningLineForm = ({ api, isAr = false }) => {
    const state = { data: null, editing: null, error: '', notice: '' };
    const errText = (e) => (isAr && e && e.errorAr) ? e.errorAr : ((e && e.message) || String(e));

    // One per opened form. `rev`: the recordRev of the line whose values the form holds, not of one reloaded later.
    let session = {};
    let asked = 0, shown = 0; // the reply of an older load that arrives late does not replace a newer list

    const fetchLines = async () => {
        const n = ++asked;
        let data;
        try { data = await api.get('inventory/opening-balance'); } catch (e) { if (n < shown) return; throw e; }
        if (n < shown) return;
        shown = n;
        state.data = data;
    };

    const load = async () => {
        try { await fetchLines(); } catch (e) { state.data = null; state.error = errText(e); }
    };

    const edit = (l) => {
        state.error = ''; state.notice = '';
        state.editing = { id: l.id, description: l.description, cost: String(l.cost), price: String(l.price), quantity: String(l.quantity), supplierId: l.supplierId || '' };
        session = { rev: l.recordRev };
    };

    const cancel = () => { state.editing = null; session = {}; };

    const save = async () => {
        const editing = state.editing;
        if (!editing) return;
        const ses = session, fields = sentFields(editing);
        const key = JSON.stringify(fields);
        const before = ses.saving;
        if (before && ses.key === key) return before; // pressed twice
        let mine;
        const run = async () => {
            if (before) await before.catch(() => {});
            state.error = '';
            try {
                const reply = await api.put('inventory/opening-balance', editing.id, { ...fields, ...(ses.rev ? { recordRev: ses.rev } : {}) });
                ses.rev = reply?.line?.recordRev;
            } catch (e) {
                // the typed values stay; the list is read again so that "edit" gives the current line
                try { await fetchLines(); } catch { /* the refusal below is what the user needs to see */ }
                state.error = errText(e);
                return;
            }
            // a late reply leaves another form alone; values typed or saved since stay in this one
            if (session === ses && ses.saving === mine && state.editing && JSON.stringify(sentFields(state.editing)) === key) state.editing = null;
            state.notice = 'Opening line changed.';
            await load();
        };
        ses.key = key;
        mine = run();
        ses.saving = mine;
        const done = () => { if (ses.saving === mine) ses.saving = null; };
        mine.then(done, done);
        return mine;
    };

    return { state, load, edit, cancel, save };
};
