import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';
import { createApi } from '../stubs/api.js';
import { createPushQueue } from '../src/pushQueue.js';
import { createSlowPush } from '../stubs/store.js';
import { createCustomerForm } from '../src/forms/customerForm.js';

const seed = () => ({ orders: [{ id: 'o1', note: 'a', logs: [] }], customers: [{ id: 'c1', name: 'Contact One', phone: '100', logs: [] }], suppliers: [], inventory: [] });

test('an order saved from an old copy is refused', async () => {
    const api = createApi(createServer(seed()));
    const [opened] = await api.get('orders');
    await api.put('orders', 'o1', { ...opened, note: 'b' });
    await assert.rejects(api.put('orders', 'o1', { ...opened, note: 'c' }), { code: 'STALE_COPY' });
});

test('the customer form saves', async () => {
    const api = createApi(createServer(seed()));
    const form = createCustomerForm({ api, alert: assert.fail });
    await form.load();
    form.edit(form.state.list[0]);
    form.state.form.phone = '200';
    await form.submit();
    assert.equal(form.state.list[0].phone, '200');
});

test('a save and then a restore both reach the store', async () => {
    const store = createSlowPush();
    const q = createPushQueue({ push: store.push });
    q.schedulePush('copy', { customers: ['a'] });
    q.schedulePush('copy', { customers: ['a', 'b'] });
    q.schedulePush('copy', { customers: ['restored'] }, { force: true });
    await store.drain();
    assert.deepEqual(store.sent.map(s => s.data.customers.at(-1)), ['a', 'b', 'restored']);
});
