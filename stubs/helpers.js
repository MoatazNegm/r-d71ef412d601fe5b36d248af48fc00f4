// Stand-ins for the server's own functions. The data is kept as text, so every read is a fresh copy, as with the real data file.
const copy = (v) => JSON.parse(JSON.stringify(v));

export const createHelpers = (seed) => {
    let text = JSON.stringify(seed);
    const onHand = (item) => Number(item.quantityInStock ?? item.quantity) || 0;
    const lots = (item) => (item.supplierLots ||= []);
    const lot = (item, id) => lots(item).find(l => (l.supplierId || null) === (id || null));
    const refuse = (res, status, error, errorAr) => res.status(status).json({ error, errorAr });
    return {
        getDb: () => JSON.parse(text),
        writeDb: (db) => { text = JSON.stringify(db); return true; },
        getDbPath: () => 'data',
        replaceDb: (db) => { text = JSON.stringify(db); },
        createAuditLog: (message, status, user) => ({ message, status, user, timestamp: new Date().toISOString() }),
        copyHistory: (logs) => (Array.isArray(logs) ? copy(logs) : []),
        // reply-only figures: they are not part of the stored record
        computeCustomerWallet: (c, orders) => ({ ...c, storedWalletBalance: Number(c.walletBalance) || 0, walletBalance: (Number(c.walletBalance) || 0) + orders.filter(o => o.customerName === c.name).length }),
        withIncoming: (db) => (db.inventory || []).map(i => ({ ...i, quantityIncoming: 0, incomingEntries: [] })),
        obWriteGate: () => true,
        obRefuse: refuse,
        obInUse: (db, item) => (Number(item.quantityReserved) > 0 ? 'units are reserved' : ''),
        obOnHand: onHand,
        obText: (v, what) => (typeof v === 'string' && v.trim() ? { v: v.trim() } : { error: `Refused: enter the ${what}.`, errorAr: 'مرفوض: أدخل النص.' }),
        obNum: (v, what) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? { n: Number(v) } : { error: `Refused: ${what} must be a number.`, errorAr: 'مرفوض: أدخل رقمًا.' }),
        supplierRefusal: (list, id) => ((list || []).some(s => s.id === id) ? null : { error: 'Refused: unknown supplier.', errorAr: 'مرفوض: مورد غير معروف.' }),
        supplierRef: (list, id) => { const s = (list || []).find(x => x.id === id); return s ? { id: s.id, name: s.name } : null; },
        lotQuantity: (item, id) => Number(lot(item, id)?.quantity) || 0,
        takeLots: (item, n, id) => { const l = lot(item, id); if (l) l.quantity -= n; item.quantityInStock = onHand(item) - n; },
        receiveLot: (item, supplier, n) => {
            const l = lot(item, supplier?.id);
            if (l) l.quantity += n; else lots(item).push({ supplierId: supplier?.id, supplierName: supplier?.name, quantity: n });
            item.quantityInStock = onHand(item) + n;
        },
    };
};
