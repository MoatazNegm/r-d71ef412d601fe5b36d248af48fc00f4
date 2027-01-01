import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';
import { createApi } from '../stubs/api.js';
import { createPushQueue } from '../src/pushQueue.js';
import { createSlowPush } from '../stubs/store.js';
import { createCustomerForm } from '../src/forms/customerForm.js';
import { createSupplierForm } from '../src/forms/supplierForm.js';
import { createOpeningLineForm } from '../src/forms/openingLineForm.js';

const line = (id, supplierId) => ({ id, partNumber: `P-${id}`, description: 'made-up part', cost: 1, price: 2, quantity: 3, supplierId, date: '2026-01-01' });
const seed = () => ({
    orders: [],
    customers: [{ id: 'c1', name: 'Contact One', phone: '100', logs: [] }, { id: 'c2', name: 'Contact Two', phone: '200', logs: [] }],
    suppliers: [{ id: 's1', name: 'Supplier One', phone: '100', priceList: [], logs: [] }, { id: 's2', name: 'Supplier Two', phone: '200', logs: [] }],
    inventory: [{ id: 'i1', sku: 'A', quantityInStock: 6, openingLots: [line('l1', 's1'), line('l2', 's2')], supplierLots: [{ supplierId: 's1', quantity: 3 }, { supplierId: 's2', quantity: 3 }], logs: [] }],
});

// `other` is somebody else. A reply of `api` is kept back when `hold(method, path)` says so, after the server did the work.
const setup = () => {
    const server = createServer(seed());
    const held = [], alerts = [];
    const env = { server, held, alerts, hold: () => false, alert: (m) => alerts.push(m), other: createApi(server, 'other') };
    env.api = createApi({
        handle: async (method, path, body, headers) => {
            const keep = env.hold(method, path);
            const reply = await server.handle(method, path, body, headers);
            if (keep) await new Promise((release) => held.push({ method, path, release }));
            return reply;
        },
    });
    env.release = async () => { env.hold = () => false; while (held.length) { held.shift().release(); await tick(); } };
    env.supplier = () => server.db().suppliers[0];
    return env;
};
const tick = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const isPart = (method, path) => method === 'POST' && path.endsWith('/parts');
const openForm = async (create, env, at = 0) => {
    const form = create({ api: env.api, alert: env.alert });
    await form.load();
    form.edit(form.state.list[at]);
    return form;
};
const reopen = async (form, at = 0) => { form.reset(); await form.load(); form.edit(form.state.list[at]); };

test('replies carry recordRev, an old one is refused and none is stored', async () => {
    const env = setup();
    for (const what of ['customers', 'suppliers', 'inventory']) {
        const [row] = await env.api.get(what);
        const one = await env.api.get(`${what}/${row.id}`);
        assert.ok(row.recordRev);
        assert.equal(one.recordRev, row.recordRev);
        const changed = await env.api.put(what, row.id, { ...row, note: 'new' });
        assert.notEqual(changed.recordRev, row.recordRev);
        await assert.rejects(env.api.put(what, row.id, { ...row, note: 'old' }), (e) => e.code === 'STALE_COPY' && !/order/i.test(e.message) && !e.errorAr.includes('الأمر'));
        await env.api.put(what, row.id, { note: 'unchecked' });
        const made = await env.api.post(what, { name: 'Made Up', recordRev: 'x' });
        assert.ok(made.recordRev && made.recordRev !== 'x');
    }
    const withPart = await env.api.post('suppliers/s1/parts', { name: 'bolt' });
    assert.equal(withPart.recordRev, (await env.api.get('suppliers/s1')).recordRev);
    for (const list of Object.values(env.server.db())) assert.ok(list.every((r) => !('recordRev' in r)));
});

test('an opening line has its own revision', async () => {
    const env = setup();
    const [one, two] = (await env.api.get('inventory/opening-balance')).lines;
    const reply = await env.api.put('inventory/opening-balance', one.id, { description: 'changed', recordRev: one.recordRev });
    assert.notEqual(reply.line.recordRev, one.recordRev);
    assert.ok(reply.item.recordRev);
    await env.api.put('inventory/opening-balance', two.id, { description: 'also changed', recordRev: two.recordRev });
    await assert.rejects(env.api.put('inventory/opening-balance', one.id, { description: 'old', recordRev: one.recordRev }), { code: 'STALE_COPY' });
});

for (const [what, create] of [['customers', createCustomerForm], ['suppliers', createSupplierForm]]) {
    test(`${what}: a form opened before a restore is refused, then works when opened again`, async () => {
        const env = setup();
        const backup = await env.other.get('backup');
        await env.other.put(what, backup[what][0].id, { address: 'newer' });
        const form = await openForm(create, env);
        await env.other.post('restore', backup);
        await form.load();
        form.state.form.phone = '300';
        await form.submit();
        assert.match(env.alerts.join(), /changed after you opened it/);
        assert.equal(form.state.form.phone, '300');
        assert.equal(env.server.db()[what][0].phone, '100');
        form.reset();
        form.edit(form.state.list[0]);
        form.state.form.phone = '300';
        await form.submit();
        assert.equal(env.server.db()[what][0].phone, '300');
        assert.equal(env.alerts.length, 1);
    });

    test(`${what}: a second press on a new form keeps the typed values and makes one record`, async () => {
        const env = setup();
        const form = create({ api: env.api, alert: env.alert });
        form.state.visible = true;
        form.state.form.name = 'New Contact';
        env.hold = (method) => method === 'POST';
        const first = form.submit();
        form.state.form.phone = '999';
        const second = form.submit();
        await tick();
        await env.release();
        await Promise.all([first, second]);
        const made = env.server.db()[what].filter((r) => r.name === 'New Contact');
        assert.deepEqual(made.map((r) => r.phone), ['999']);
        assert.equal(form.state.visible, false);
        assert.deepEqual(env.alerts, []);
    });

    test(`${what}: values typed while a save is unanswered stay in the form`, async () => {
        const env = setup();
        const form = create({ api: env.api, alert: env.alert });
        form.state.form.name = 'New Contact';
        env.hold = (method) => method === 'POST';
        const saving = form.submit();
        form.state.form.phone = '999';
        await tick();
        await env.release();
        await saving;
        assert.equal(form.state.form.phone, '999');
        await form.submit();
        const made = env.server.db()[what].filter((r) => r.name === 'New Contact');
        assert.deepEqual(made.map((r) => r.phone), ['999']);
        assert.deepEqual(env.alerts, []);
    });

    test(`${what}: a late save reply leaves another opened form alone`, async () => {
        const env = setup();
        const form = await openForm(create, env);
        env.hold = (method) => method === 'PUT';
        form.state.form.phone = '301';
        const saving = form.submit();
        await tick();
        form.reset();
        form.edit(form.state.list[1]);
        form.state.form.phone = '302';
        await env.release();
        await saving;
        assert.equal(form.state.visible, true);
        assert.equal(form.state.form.phone, '302');
        await form.submit();
        assert.deepEqual(env.server.db()[what].map((r) => r.phone), ['301', '302']);
        assert.deepEqual(env.alerts, []);
    });
}

test('a refused margin save shows the reason and works on the reloaded row', async () => {
    const env = setup();
    const form = createCustomerForm({ api: env.api, alert: env.alert });
    await form.load();
    await env.other.put('customers', 'c1', { phone: '888' });
    await form.saveMargin(form.state.list[0], 5);
    assert.match(env.alerts.join(), /changed after you opened it/);
    await form.saveMargin(form.state.list[0], 5);
    assert.equal(env.server.db().customers[0].minimumMarginPct, 5);
    assert.equal(env.server.db().customers[0].phone, '888');
    assert.equal(env.alerts.length, 1);
});

const ownActions = {
    'add part': [isPart, (form) => form.addPart({ name: 'bolt' })],
    upload: [(method) => method === 'PUT', (form) => form.uploadPriceList([{ id: 'p1' }])],
};
for (const [name, [isAction, act]] of Object.entries(ownActions)) {
    test(`own ${name}, answered or not, then save`, async () => {
        for (const held of [false, true]) {
            const env = setup();
            const form = await openForm(createSupplierForm, env);
            if (held) env.hold = isAction;
            const acting = act(form);
            await tick();
            form.state.form.phone = '300';
            const saving = form.submit();
            await env.release();
            await Promise.all([acting, saving]);
            assert.equal(env.supplier().phone, '300');
            assert.equal(env.supplier().priceList.length, 1);
            assert.deepEqual(env.alerts, []);
        }
    });

    test(`own ${name}, then close and edit again from the old list before the reply`, async () => {
        const env = setup();
        const form = await openForm(createSupplierForm, env);
        env.hold = isAction;
        const acting = act(form);
        await tick();
        form.reset();
        form.edit(form.state.list[0]);
        form.state.form.phone = '300';
        const saving = form.submit();
        await env.release();
        await Promise.all([acting, saving]);
        assert.equal(env.supplier().phone, '300');
        assert.deepEqual(env.alerts, []);
    });

    test(`a late ${name} reply does not move a form opened from a newer copy`, async () => {
        for (const saveFirst of [false, true]) {
            const env = setup();
            const form = await openForm(createSupplierForm, env);
            env.hold = isAction;
            const acting = act(form);
            await tick();
            env.hold = () => false;
            await env.other.put('suppliers', 's1', { note: 'newer' });
            await reopen(form);
            form.state.form.phone = '300';
            const saving = saveFirst ? form.submit() : null;
            await env.release();
            await acting;
            await (saving || form.submit());
            assert.deepEqual(env.alerts, []);
            assert.equal(env.supplier().phone, '300');
            assert.equal(env.supplier().note, 'newer');
        }
    });

    test(`own ${name} after somebody changed a field of the form: the save is still refused`, async () => {
        const env = setup();
        const form = await openForm(createSupplierForm, env);
        await env.other.put('suppliers', 's1', { address: 'somebody else' });
        await act(form);
        form.state.form.phone = '300';
        await form.submit();
        assert.equal(env.supplier().address, 'somebody else');
        assert.equal(env.supplier().phone, '100');
        assert.equal(env.alerts.length, 1);
        assert.equal(form.state.form.phone, '300');
    });
}

for (const [name, [isAction, act]] of Object.entries(ownActions)) {
    test(`new supplier: own ${name} while a second press still waits does not refuse that save`, async () => {
        for (const heldSave of [false, true]) {
            const env = setup();
            const form = createSupplierForm({ api: env.api, alert: env.alert });
            form.state.visible = true;
            form.state.form.name = 'New Contact';
            env.hold = (method) => method === 'POST';
            const first = form.submit();
            form.state.form.phone = '999';
            const second = form.submit();
            await tick();
            // the create is answered; then its list reload, or the second save, is still on the way
            env.hold = (method) => method === (heldSave ? 'PUT' : 'GET');
            env.held.shift().release();
            await tick();
            assert.ok(form.state.editing);
            env.hold = (method, path) => method === 'GET' || isAction(method, path);
            const acting = act(form);
            await tick();
            form.state.form.address = 'typed later';
            await env.release();
            await Promise.all([first, second, acting]);
            const made = () => env.server.db().suppliers.filter((s) => s.name === 'New Contact');
            assert.deepEqual(made().map((s) => [s.phone, s.priceList?.length]), [['999', 1]]);
            assert.notEqual(form.state.uploadMessage?.type, 'error');
            await form.submit();
            assert.deepEqual(made().map((s) => [s.phone, s.address, s.priceList?.length]), [['999', 'typed later', 1]]);
            assert.deepEqual(env.alerts, []);
        }
    });

    test(`own ${name}, then a form opened from a newer copy: a restore of the earlier copy refuses it`, async () => {
        for (const upload of [false, true]) {
            const env = setup();
            const form = await openForm(createSupplierForm, env);
            await act(form);
            const backup = await env.other.get('backup');
            await env.other.put('suppliers', 's1', { note: 'newer' });
            await reopen(form);
            await env.other.post('restore', backup);
            form.state.form.phone = '300';
            if (upload) {
                await form.uploadPriceList([{ id: 'p2' }, { id: 'p3' }]);
                assert.equal(form.state.uploadMessage.type, 'error');
                assert.equal(env.supplier().priceList.length, 1);
                continue;
            }
            await form.submit();
            assert.equal(env.alerts.length, 1);
            assert.equal(env.supplier().phone, '100');
            assert.equal(form.state.form.phone, '300');
            form.reset();
            form.edit(form.state.list[0]);
            form.state.form.phone = '300';
            await form.submit();
            assert.equal(env.supplier().phone, '300');
            assert.equal(env.alerts.length, 1);
        }
    });
}

test('a late reply does not put an old row over a newer one', async () => {
    const env = setup();
    const form = await openForm(createSupplierForm, env);
    env.hold = isPart;
    const adding = form.addPart({ name: 'bolt' });
    await tick();
    env.hold = () => false;
    await env.other.put('suppliers', 's1', { phone: '777' });
    await reopen(form);
    env.hold = (method) => method === 'GET';
    env.held.shift().release();
    await tick();
    assert.equal(form.state.list[0].phone, '777');
    assert.equal(form.state.editing.phone, '777');
    await env.release();
    await adding;
    assert.equal(form.state.list[0].phone, '777');
});

test('a list reply that arrives late does not replace a newer list', async () => {
    for (const create of [createCustomerForm, createSupplierForm]) {
        const env = setup();
        const form = create({ api: env.api, alert: env.alert });
        env.hold = () => true;
        const old = form.load();
        await tick();
        env.hold = () => false;
        const { id } = (await env.other.get(create === createCustomerForm ? 'customers' : 'suppliers'))[0];
        await env.other.put(create === createCustomerForm ? 'customers' : 'suppliers', id, { phone: '555' });
        await form.load();
        await env.release();
        await old;
        assert.equal(form.state.list[0].phone, '555');
    }
});

test('a refused price list upload shows the server reason and the next one works', async () => {
    const env = setup();
    const form = await openForm(createSupplierForm, env);
    await env.other.put('suppliers', 's1', { note: 'newer' });
    await form.uploadPriceList([{ id: 'p1' }]);
    assert.equal(form.state.uploadMessage.type, 'error');
    assert.match(form.state.uploadMessage.text, /changed after you opened it/);
    await form.uploadPriceList([{ id: 'p1' }]);
    assert.equal(form.state.uploadMessage.type, 'success');
    assert.equal(env.supplier().note, 'newer');
});

test('opening line form: refused, reopened, and a late reply leaves another line open', async () => {
    const env = setup();
    const form = createOpeningLineForm({ api: env.api, isAr: true });
    await form.load();
    form.edit(form.state.data.lines[0]);
    await env.other.put('inventory/opening-balance', 'l1', { description: 'somebody else' });
    form.state.editing.description = 'typed';
    await form.save();
    assert.match(form.state.error, /تم تغيير هذا السجل/);
    assert.equal(form.state.editing.description, 'typed');
    form.cancel();
    form.edit(form.state.data.lines[0]);
    form.state.editing.description = 'typed';
    env.hold = (method) => method === 'PUT';
    const saving = form.save();
    await tick();
    form.edit(form.state.data.lines[1]);
    await env.release();
    await saving;
    assert.equal(form.state.editing.id, 'l2');
    assert.equal(env.server.db().inventory[0].openingLots[0].description, 'typed');
});

test('opening line form: a second press with changed values follows the first', async () => {
    const env = setup();
    const form = createOpeningLineForm({ api: env.api });
    await form.load();
    form.edit(form.state.data.lines[0]);
    env.hold = (method) => method === 'PUT';
    form.state.editing.description = 'one';
    const first = form.save();
    form.state.editing.description = 'two';
    const second = form.save();
    await tick();
    await env.release();
    await Promise.all([first, second]);
    assert.equal(form.state.error, '');
    assert.equal(form.state.editing, null);
    assert.equal(env.server.db().inventory[0].openingLots[0].description, 'two');
});

const queue = () => {
    const store = createSlowPush();
    const { schedulePush } = createPushQueue({ push: store.push });
    const save = (state, opts) => schedulePush('copy', { state }, opts);
    const sentStates = () => store.sent.map((s) => [s.data.state, s.force, s.whole]);
    return { store, save, sentStates };
};

test('a save waiting with a restore is not lost to a second restore', async () => {
    const { store, save, sentStates } = queue();
    const all = [save('a'), save('restore 1', { force: true }), save('saved after'), save('restore 2', { force: true }), save('restore 3', { force: true })];
    await store.drain();
    assert.deepEqual(sentStates(), [['a', false, false], ['saved after', true, true], ['restore 2', true, true], ['restore 3', true, true]]);
    assert.deepEqual((await Promise.all(all)).map((r) => r.revision), [1, 2, 2, 3, 4]);
});

test('a whole send stays whole and keeps the waiting save; normal saves still merge', async () => {
    const { store, save, sentStates } = queue();
    const all = [save('a'), save('b'), save('c'), save('whole', { whole: true }), save('d'), save('restore', { force: true })];
    await store.drain();
    assert.deepEqual(sentStates(), [['a', false, false], ['c', false, false], ['d', false, true], ['restore', true, true]]);
    assert.deepEqual((await Promise.all(all)).map((r) => r.revision), [1, 2, 2, 3, 3, 4]);
});
