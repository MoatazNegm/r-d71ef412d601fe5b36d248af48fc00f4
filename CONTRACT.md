# Stand-ins

## createServer(seed) (src/server.js) -> { handle(method, path, body, headers) -> { status, body }, db() }
`seed`: `{ orders, customers, suppliers, inventory }`. Routes: list and one record of each, create, change (PUT), opening lines
of stock (`GET inventory/opening-balance`, `PUT inventory/opening-balance/:lineId`), add a part to a supplier, backup, restore.
Replies of customers and stock carry extra figures that are not stored (`walletBalance`, `storedWalletBalance`,
`quantityIncoming`, `incomingEntries`).
An opening line is an entry of `inventory[i].openingLots`: `{ id, partNumber, description, cost, price, quantity, supplierId, date }`.

## stubs/helpers.js
The server's own functions: `getDb(req)` (a fresh copy), `writeDb(db)` -> true, `copyHistory(logs)`, and the stock helpers.

## stubs/api.js
`get(what)`, `post(what, data)`, `put(what, id, data)`: a refused call throws `Error(reply.error)` with `errorAr` and `code`.
The screens send only what they put into `data`; they can add fields to it.

## stubs/store.js
`createSlowPush()` -> `{ push(targetId, job), sent, drain() }`. `job.payload` is the text to store. Example: see test/basic.test.js.
