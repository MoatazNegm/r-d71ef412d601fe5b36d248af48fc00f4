// The logic of the customer screen's form, without the view. `alert` shows a message to the user.
const BLANK = { name: '', email: '', phone: '', address: '', contactName: '', paymentTermDays: 45, walletBalance: 0 };

export const createCustomerForm = ({ api, alert }) => {
    const state = { list: [], form: { ...BLANK }, editing: null, visible: false };

    const load = async () => {
        const data = await api.get('customers');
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
        state.visible = true;
    };

    const submit = async () => {
        if (!state.form.name) return;
        try {
            if (state.editing?.id) {
                const { walletBalance: _wb, ...fields } = state.form;
                await api.put('customers', state.editing.id, fields);
            } else {
                await api.post('customers', state.form);
            }
        } catch (err) {
            alert('Save failed: ' + (err && err.message ? err.message : String(err)));
            return;
        }
        await load();
        reset();
    };

    // Another list screen changes one figure of a row: it sends the row it shows, without the reply-only money figures.
    const saveMargin = async (customer, marginPct) => {
        const { walletBalance: _wb, storedWalletBalance: _swb, ...fields } = customer;
        try {
            await api.put('customers', customer.id, { ...fields, minimumMarginPct: marginPct });
            await load();
        } catch (error) {
            alert('Update failed. Please try again.');
        }
    };

    return { state, load, edit, submit, reset, saveMargin };
};
