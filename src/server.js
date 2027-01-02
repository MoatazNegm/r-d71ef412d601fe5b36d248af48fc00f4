// Part of the server. Lines marked "as in the server" are copied unchanged; keep your change as close to them as you can.
import { recordRevMiddleware, recordRevOf, staleRefusal, staleRecordRefusal } from './recordRev.js';
import { createApp } from '../stubs/app.js';
import { createHelpers } from '../stubs/helpers.js';

const CONTACTS = ['customers', 'suppliers'];

export const createServer = (seed) => {
const app = createApp();
const h = createHelpers(seed);
const { getDb, writeDb, getDbPath, createAuditLog, copyHistory, computeCustomerWallet, withIncoming, obWriteGate, obRefuse, obInUse, obOnHand, obText, obNum,
    supplierRefusal, supplierRef, lotQuantity, takeLots, receiveLot } = h;

// ---- as in the server ----
app.use(recordRevMiddleware((req) => getDb(req).orders || [])); // every order reply carries recordRev

// A reply's record with the recordRev of what is stored (`view` may add reply-only figures). It is never stored.
// Orders get theirs from the middleware above.
const withRev = (view, stored) => (stored && typeof stored === 'object' ? { ...view, recordRev: recordRevOf(stored) } : view);

// ---- whole-record reads (shortened) ----
const getCollection = (col) => (req, res) => {
    const db = getDb(req);
    const stored = db[col] || [];
    if (col === 'inventory') return res.json(withIncoming(db).map((view, i) => withRev(view, stored[i])));
    if (col === 'customers') return res.json(stored.map(c => withRev(computeCustomerWallet(c, db.orders || []), c)));
    if (col === 'suppliers') return res.json(stored.map(s => withRev(s, s)));
    res.json(stored);
};
const getItemFromCollection = (col) => (req, res) => {
    const db = getDb(req);
    const item = (db[col] || []).find(it => it.id === req.params.id);
    if (!item) return res.status(404).json({ error: "Item not found" });
    const view = col === 'customers' ? computeCustomerWallet(item, db.orders || []) : item;
    res.json(col === 'orders' ? view : withRev(view, item));
};
const addToCollection = (col) => (req, res) => {
    const db = getDb(req);
    delete req.body?.recordRev;
    const newItem = { id: `${col}_${(db[col] || []).length + 1}_${Date.now()}`, ...req.body, logs: [] };
    (db[col] ||= []).push(newItem);
    if (writeDb(db, getDbPath(req))) res.status(201).json(col === 'orders' ? newItem : withRev(newItem, newItem)); else res.status(500).json({ error: 'Write failed' });
};

// ---- update of one record (the server's many other checks are left out) ----
const updateInCollection = (col) => (req, res) => {
    const db = getDb(req);
    if (!db[col]) db[col] = [];
    let index = db[col].findIndex(it => it.id === req.params.id);
    // as in the server:
    const sentRev = req.body?.recordRev; delete req.body?.recordRev;
    if (index === -1) return res.status(404).json({ error: "Item not found" });
    const user = req.headers['x-user'] || 'System';
    const oldItem = db[col][index];
    // as in the server (after the role and lock checks):
    if (col === 'orders') { const st = staleRefusal(oldItem, sentRev); if (st) return res.status(409).json(st); } // after the role / lock 403s
    else { const st = staleRecordRefusal(oldItem, sentRev); if (st) return res.status(409).json(st); }
    let updated = { ...oldItem, ...req.body };
    if (col !== 'orders') delete updated.recordRev;
    // as in the server:
    if (col === 'orders' || col === 'inventory' || CONTACTS.includes(col)) updated.logs = copyHistory(oldItem.logs);
    db[col][index] = updated;
    if (writeDb(db, getDbPath(req))) res.json(col === 'orders' ? updated : withRev(updated, updated)); else res.status(500).json({ error: 'Write failed' });
};

// ---- opening lines of stock (the list and its two helpers as in the server, the reply shortened) ----
const obView = (db, item, lot) => {
    const why = obInUse(db, item);
    return { ...lot, supplierId: lot.supplierId || '', supplierName: lot.supplierName || '', opening: true, inventoryItemId: item.id, sku: item.sku, onHand: obOnHand(item), reserved: Number(item.quantityReserved) || 0, itemCost: Number(item.lastCost) || 0, itemPrice: item.sellingPrice !== undefined ? Number(item.sellingPrice) || 0 : null, locked: Boolean(why), lockReason: why || undefined };
};
const obFind = (db, lineId) => {
    for (const item of (db.inventory || [])) {
        if (!item || !Array.isArray(item.openingLots)) continue;
        const lot = item.openingLots.find(l => l && l.id === lineId);
        if (lot) return { item, lot };
    }
    return null;
};
app.get('/api/v1/inventory/opening-balance', (req, res) => {
    const db = getDb(req);
    const lines = [];
    (db.inventory || []).forEach(item => { if (item && Array.isArray(item.openingLots)) item.openingLots.forEach(l => { if (l) lines.push(withRev(obView(db, item, l), l)); }); });
    res.json({ lines });
});
// ---- change of one opening line, as in the server ----
app.put('/api/v1/inventory/opening-balance/:lineId', (req, res) => {
    const db = getDb(req);
    if (!obWriteGate(req, res, db)) return;
    const f = obFind(db, String(req.params.lineId || ''));
    if (!f) return obRefuse(res, 404, 'Refused: opening line not found; nothing was changed.', 'مرفوض: سطر الرصيد الافتتاحي غير موجود؛ لم يتغير شيء.');
    const { item, lot } = f;
    const b = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
    const stale = staleRecordRefusal(lot, b.recordRev); // of this line only, not of the rest of its stock item
    if (stale) return res.status(409).json(stale);
    if (b.partNumber !== undefined && String(b.partNumber).trim().toLowerCase() !== String(lot.partNumber).trim().toLowerCase()) return obRefuse(res, 400, 'Refused: the part number of an opening line is not changed; remove the line and add the right part; nothing was changed.', 'مرفوض: لا يتغير رقم الصنف في سطر الرصيد الافتتاحي؛ احذف السطر وأضف الصنف الصحيح؛ لم يتغير شيء.');
    const why = obInUse(db, item);
    if (why) return obRefuse(res, 409, `Refused: the opening line of ${lot.partNumber} can no longer be changed: ${why}; nothing was changed.`, `مرفوض: لا يمكن تعديل سطر الرصيد الافتتاحي للصنف ${lot.partNumber} بعد استخدام مخزونه؛ لم يتغير شيء.`);
    const next = { description: lot.description, cost: lot.cost, price: lot.price, quantity: lot.quantity };
    let any = false;
    if (b.description !== undefined) { const d = obText(b.description, 'part description', 300, true); if (d.error) return obRefuse(res, 400, d.error, d.errorAr); next.description = d.v; any = true; }
    if (b.cost !== undefined) { const c = obNum(b.cost, 'cost', false); if (c.error) return obRefuse(res, 400, c.error, c.errorAr); next.cost = c.n; any = true; }
    if (b.price !== undefined) { const p = obNum(b.price, 'price', false); if (p.error) return obRefuse(res, 400, p.error, p.errorAr); next.price = p.n; any = true; }
    if (b.quantity !== undefined) { const q = obNum(b.quantity, 'quantity', true); if (q.error) return obRefuse(res, 400, q.error, q.errorAr); next.quantity = q.n; any = true; }
    let moveTo = null; // the new supplier, only when the request names another one than the line has
    if (b.supplierId !== undefined) {
        any = true;
        if (String(b.supplierId ?? '') !== String(lot.supplierId || '')) {
            const refusal = supplierRefusal(db.suppliers, b.supplierId);
            if (refusal) return res.status(400).json(refusal);
            moveTo = supplierRef(db.suppliers, b.supplierId);
            if (item.openingLots.some(l => l && l !== lot && String(l.supplierId || '') === String(moveTo.id))) return obRefuse(res, 409, `Refused: part ${lot.partNumber} already has an opening line for this supplier; nothing was changed.`, `مرفوض: للصنف ${lot.partNumber} سطر رصيد افتتاحي لهذا المورد بالفعل؛ لم يتغير شيء.`);
        }
    }
    if (!any) return obRefuse(res, 400, 'Refused: nothing to change (description, cost, price, quantity or supplier); nothing was changed.', 'مرفوض: لا يوجد ما يتغير (الوصف أو التكلفة أو السعر أو الكمية أو المورد)؛ لم يتغير شيء.');
    const before = obOnHand(item);
    const diff = next.quantity - lot.quantity;
    if (diff > 0 && !moveTo && !lot.supplierId) return obRefuse(res, 400, 'Refused: choose the supplier (supplierId) to raise the quantity of this line; nothing was changed.', 'مرفوض: اختر المورد لزيادة كمية هذا السطر؛ لم يتغير شيء.');
    if (diff < 0 && before + diff < 0) return obRefuse(res, 409, `Refused: on hand would go below zero (${before + diff}); nothing was changed.`, `مرفوض: سيصبح المخزون أقل من صفر (${before + diff})؛ لم يتغير شيء.`);
    const fromId = lot.supplierId || null;
    const leaving = moveTo ? Number(lot.quantity) || 0 : Math.max(0, -diff); // units that leave the line's supplier's lot
    if (leaving > 0 && lotQuantity(item, fromId) < leaving) return obRefuse(res, 409, `Refused: the supplier's lot of ${lot.partNumber} no longer holds ${leaving} units; nothing was changed.`, `مرفوض: لم تعد كمية هذا المورد من الصنف ${lot.partNumber} تحتوي على ${leaving} وحدة؛ لم يتغير شيء.`);
    const user = String(req.headers['x-user'] || 'System');
    const old = { description: lot.description, cost: lot.cost, price: lot.price, quantity: lot.quantity };
    const keeper = moveTo || (lot.supplierId ? supplierRef(db.suppliers, lot.supplierId) || { id: lot.supplierId, name: lot.supplierName } : null);
    if (leaving > 0) takeLots(item, leaving, fromId);
    const arriving = moveTo ? next.quantity : Math.max(0, diff);
    if (arriving > 0) receiveLot(item, keeper, arriving);
    if (moveTo) { old.supplierName = lot.supplierName || ''; next.supplierName = moveTo.name; next.supplierId = moveTo.id; }
    const after = obOnHand(item);
    // a part the opening created follows its line; a part that existed before keeps its own description / cost / price
    if (lot.createdPart) { item.description = next.description; item.lastCost = next.cost; item.sellingPrice = next.price; }
    Object.assign(lot, next, { editedBy: user, editedAt: new Date().toISOString(), edits: (Number(lot.edits) || 0) + 1 });
    const base = Number(item.openingBaseline);
    item.openingBaseline = item.openingLots.filter(Boolean).length > 1 && Number.isFinite(base) ? base + diff : after;
    if (!Array.isArray(item.logs)) item.logs = [];
    item.logs.push(createAuditLog(`Inventory opening line of ${lot.partNumber} changed: ${Object.keys(old).filter(k => old[k] !== next[k]).map(k => `${k} ${old[k]} -> ${next[k]}`).join(', ') || 'no change'} (on hand ${before} -> ${after})`, 'OPENING_STOCK', user));
    if (!writeDb(db, getDbPath(req))) return res.status(503).json({ error: 'Refused: the database is read-only, nothing was saved', errorAr: 'مرفوض: قاعدة البيانات للقراءة فقط، لم يُحفظ شيء.' });
    res.json({ ok: true, line: withRev(obView(db, item, lot), lot), item: withRev(item, item) });
});

['orders', 'customers', 'suppliers', 'inventory'].forEach(col => {
    app.get(`/api/v1/${col}`, getCollection(col));
    app.get(`/api/v1/${col}/:id`, getItemFromCollection(col));
    app.post(`/api/v1/${col}`, addToCollection(col));
    app.put(`/api/v1/${col}/:id`, updateInCollection(col));
});

// ---- a change made from inside an open supplier form (shortened) ----
app.post('/api/v1/suppliers/:id/parts', (req, res) => {
    const db = getDb(req);
    const supplier = (db.suppliers || []).find(s => s.id === req.params.id);
    if (!supplier) return res.status(404).json({ error: "Supplier not found" });
    delete req.body?.recordRev;
    supplier.priceList = supplier.priceList || [];
    supplier.priceList.push({ id: `part_${supplier.priceList.length + 1}`, ...req.body });
    (supplier.logs ||= []).push(createAuditLog('Part added to price list', undefined, req.headers['x-user'] || 'System'));
    if (writeDb(db, getDbPath(req))) res.status(201).json(withRev(supplier, supplier)); else res.status(500).json({ error: 'Write failed' });
});

// An administrator puts a saved copy of the data back.
app.get('/api/v1/backup', (req, res) => res.json(getDb(req)));
app.post('/api/v1/restore', (req, res) => { h.replaceDb(req.body); res.json({ ok: true }); });

return { handle: app.handle, db: () => h.getDb() };
};
