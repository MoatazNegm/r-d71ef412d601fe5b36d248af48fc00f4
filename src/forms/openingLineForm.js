// The logic of the "edit one opening line of stock" form, without the view.
export const createOpeningLineForm = ({ api, isAr = false }) => {
    const state = { data: null, editing: null, error: '', notice: '' };
    const errText = (e) => (isAr && e && e.errorAr) ? e.errorAr : ((e && e.message) || String(e));

    const load = async () => {
        try { state.data = await api.get('inventory/opening-balance'); } catch (e) { state.data = null; state.error = errText(e); }
    };

    const edit = (l) => {
        state.error = ''; state.notice = '';
        state.editing = { id: l.id, description: l.description, cost: String(l.cost), price: String(l.price), quantity: String(l.quantity), supplierId: l.supplierId || '' };
    };

    const cancel = () => { state.editing = null; };

    const save = async () => {
        const editing = state.editing;
        if (!editing) return;
        state.error = '';
        try {
            await api.put('inventory/opening-balance', editing.id, { description: editing.description, cost: editing.cost, price: editing.price, quantity: editing.quantity, ...(editing.supplierId ? { supplierId: editing.supplierId } : {}) });
            state.editing = null; state.notice = 'Opening line changed.';
            await load();
        } catch (e) { state.error = errText(e); }
    };

    return { state, load, edit, cancel, save };
};
