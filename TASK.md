# Task: two faults

## A. A form opened earlier overwrites newer data
A record form (customer, supplier, opening line of stock) is opened. The data changes after that, for example a saved copy is
restored. Saving the old form answers 200 and puts the old values back. The same holds for a change of one customer, supplier
or stock item by `PUT /api/v1/<list>/:id`. Orders are already protected (`src/recordRev.js`).

Wanted, the same way as for orders:
- Every reply that gives a customer, supplier, stock item or opening line (list, one record, create, change, add a part)
  carries `recordRev`, computed from what is stored (never from the reply-only figures) and never stored itself. An opening
  line's `recordRev` covers that line only, not the rest of its stock item.
- A change sent with a `recordRev` that no longer fits is refused: status 409, `{ code: 'STALE_COPY', error, errorAr }`, nothing
  stored. The text says clearly, in English and in Arabic, that the record was changed after it was opened, that nothing was
  saved, and to open it again. It must not speak of an order. The order texts stay as they are.
- A change without `recordRev` is not checked (other callers go on as today). A `recordRev` in the body of a create is not stored.
- The three forms and the margin save send the `recordRev` of the copy **whose values they send**: a form, the copy the user
  opened (not one reloaded later while the form stayed open with the old values).
- A refused save in a form or of the margin: the user sees the server's reason (`errorAr` where the form already chooses it), the typed values
  stay in the form, the list is reloaded, so that closing and pressing "edit" again gives the current record, and that save works.
  This also covers the price list upload (message of type `error` with the server's reason) and the supplier form's save,
  which today does not catch errors at all.
- The user's own "add part" or price list upload from the open supplier form must not make their own following save of that
  form be refused. If somebody else, or a restore, changed a field of the form since it was opened, the save is still refused,
  also after such an own action.

## B. A waiting save is lost when a second restore comes
`src/pushQueue.js`: while one send is under way, a restore waits; a normal save made after it is merged into that waiting
restore; a second restore then replaces the merged text. The saved data never reaches the store.

Wanted: whatever a normal save held is sent to the store before a later restore replaces it (the data of that save, or a
later normal state that contains it). The last state scheduled is always the last one sent. Every caller's promise still
resolves with the result of a send that held its data or, for a save, a newer normal state. Normal saves with no restore
between them are still merged into one send. A send that holds a restore has `force` and `whole` true; normal saves
made with no restore or `opts.whole` send waiting have both false. Any number of saves and restores may wait.

A send asked for with `opts.whole` (without `force`) stays whole: it goes out with `whole` true and `force` false (`force`
true only if it shares its send with a restore). Like a restore, it does not take the place of a waiting save. A normal save
merged into such a waiting send leaves `whole` true, and a later restore must not drop what that save held.

## Change
Only files under `src/`. Keep the exported names and what they take and return. Add tests under `test/`.

## Success
`node --test` passes, your tests cover A and B, and hidden tests of the same behaviour pass. Everything not named here stays
as it is.
