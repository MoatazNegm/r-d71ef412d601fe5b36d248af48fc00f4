// The logic of the supplier screen's form, without the view. `alert` shows a message to the user.
const BLANK = { name: '', email: '', phone: '', address: '', contactName: '' };

export const createSupplierForm = ({ api, alert }) => {
    const state = { list: [], form: { ...BLANK }, editing: null, visible: false, uploadMessage: null };

    const load = async () => {
        const data = await api.get('suppliers');
        state.list = data;
        if (state.editing) {
            const updated = data.find(x => x.id === state.editing.id);
            if (updated) state.editing = updated;
        }
    };

    const reset = () => {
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
        state.visible = true;
    };

    const submit = async () => {
        if (!state.form.name) return;
        if (state.editing) {
            await api.put('suppliers', state.editing.id, state.form);
        } else {
            await api.post('suppliers', state.form);
        }
        await load();
        reset();
    };

    // "Add part" on the price list tab of the open form. The form stays open.
    const addPart = async (part) => {
        if (!state.editing) return;
        try {
            await api.post(`suppliers/${encodeURIComponent(state.editing.id)}/parts`, part);
            await load();
        } catch (err) {
            alert(err.message || 'Failed to add part.');
        }
    };

    // A price list file uploaded on the same tab: the whole record is sent back with the new list. The form stays open.
    const uploadPriceList = async (priceList) => {
        if (!state.editing) return;
        try {
            await api.put('suppliers', state.editing.id, { ...state.editing, priceList });
            await load();
            state.uploadMessage = { type: 'success', text: 'Bulk upload successful.' };
        } catch (error) {
            state.uploadMessage = { type: 'error', text: 'Bulk upload failed. Please use a valid Excel file (.xlsx).' };
        }
    };

    return { state, load, edit, submit, reset, addPart, uploadPriceList };
};
