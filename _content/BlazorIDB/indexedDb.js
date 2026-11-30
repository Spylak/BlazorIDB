// BlazorIDB storage module.
//
// Database "blazor-idb":
//   entities  key: [table, id]   value: { t: table, o: insertion order, v: entity }
//             index "order" on [t, o] so a table reads back in insertion order.
//   meta      small flags (e.g. whether 4.x data has been migrated).
//
// Every exported function runs in a single transaction, so range operations are atomic
// and concurrent calls cannot overwrite each other's changes.

const DB_NAME = 'blazor-idb';
const DB_VERSION = 1;
const ENTITIES = 'entities';
const META = 'meta';
const ORDER_INDEX = 'order';

// BlazorIDB <= 4.x stored each table as one array in idb-keyval's default store.
const LEGACY_DB = 'keyval-store';
const LEGACY_STORE = 'keyval';
const LEGACY_MIGRATED = 'legacyKeyvalMigrated';

const tableRange = table => IDBKeyRange.bound([table], [table, []]); // arrays sort after every id
const orderRange = table => IDBKeyRange.bound([table, -Infinity], [table, Infinity]);

let connection = null;

function request(req) {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function completion(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = tx.onerror = () =>
            reject(tx.error ?? new DOMException('The transaction was aborted.', 'AbortError'));
    });
}

async function transact(db, storeNames, mode, work) {
    const tx = db.transaction(storeNames, mode);
    const done = completion(tx);
    try {
        const result = await work(tx);
        await done;
        return result;
    } catch (error) {
        done.catch(() => { });
        try { tx.abort(); } catch { /* already committed or aborting */ }
        throw error;
    }
}

function openDb(name, version, onUpgrade) {
    return new Promise((resolve, reject) => {
        const req = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
        req.onupgradeneeded = event => onUpgrade(req, event);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function connect() {
    connection ??= open().catch(error => {
        connection = null;
        throw error;
    });
    return connection;
}

async function open() {
    const db = await openDb(DB_NAME, DB_VERSION, req => {
        const upgrading = req.result;
        if (!upgrading.objectStoreNames.contains(ENTITIES))
            upgrading.createObjectStore(ENTITIES).createIndex(ORDER_INDEX, ['t', 'o']);
        if (!upgrading.objectStoreNames.contains(META))
            upgrading.createObjectStore(META);
    });
    db.onversionchange = () => { db.close(); connection = null; };
    db.onclose = () => { connection = null; };
    await migrateLegacy(db);
    return db;
}

async function run(storeNames, mode, work) {
    return transact(await connect(), storeNames, mode, work);
}

async function nextOrder(store, table) {
    const cursor = await request(store.index(ORDER_INDEX).openKeyCursor(orderRange(table), 'prev'));
    return cursor ? cursor.key[1] + 1 : 0;
}

async function tableIsEmpty(store, table) {
    return (await request(store.count(tableRange(table)))) === 0;
}

// ---- 4.x migration -------------------------------------------------------------------------

// Opens the legacy database only if it already exists (aborting the upgrade stops the browser
// from creating an empty one). Resolves to null when it does not exist.
async function openLegacy() {
    try {
        return await openDb(LEGACY_DB, undefined, req => req.transaction.abort());
    } catch (error) {
        if (error?.name === 'AbortError') return null;
        throw error;
    }
}

async function readLegacyTables() {
    const db = await openLegacy();
    if (!db) return [];
    try {
        if (!db.objectStoreNames.contains(LEGACY_STORE)) return [];
        return await transact(db, LEGACY_STORE, 'readonly', async tx => {
            const store = tx.objectStore(LEGACY_STORE);
            const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
            return keys
                .map((key, i) => [key, values[i]])
                .filter(([key, value]) => typeof key === 'string' && Array.isArray(value));
        });
    } finally {
        db.close();
    }
}

async function deleteLegacyTables(tables) {
    const db = await openLegacy();
    if (!db) return;
    try {
        await transact(db, LEGACY_STORE, 'readwrite', tx => {
            const store = tx.objectStore(LEGACY_STORE);
            tables.forEach(table => store.delete(table));
        });
    } finally {
        db.close();
    }
}

const isValidId = id => (typeof id === 'string' && id.trim() !== '') || Number.isFinite(id);

const newId = () => globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;

async function migrateLegacy(db) {
    const done = await transact(db, META, 'readonly', tx => request(tx.objectStore(META).get(LEGACY_MIGRATED)));
    if (done) return;

    let legacy;
    try {
        legacy = await readLegacyTables();
    } catch (error) {
        // Leave the flag unset so the migration is retried next time instead of losing data.
        console.warn('BlazorIDB: could not read 4.x data, migration will be retried.', error);
        return;
    }

    const migrated = await transact(db, [ENTITIES, META], 'readwrite', async tx => {
        const meta = tx.objectStore(META);
        if (await request(meta.get(LEGACY_MIGRATED))) return []; // another tab already did it
        const store = tx.objectStore(ENTITIES);
        for (const [table, items] of legacy) {
            let order = await nextOrder(store, table);
            for (const item of items) {
                if (item === null || typeof item !== 'object') continue;
                let id = item.id ?? item.Id;
                if (!isValidId(id)) item.id = id = newId();
                store.put({ t: table, o: order++, v: item }, [table, id]);
            }
        }
        meta.put(true, LEGACY_MIGRATED);
        return legacy.map(([table]) => table);
    });

    // The data is safely committed above; removing the old copy just frees space.
    if (migrated.length) await deleteLegacyTables(migrated).catch(() => { });
}

// ---- API used from .NET --------------------------------------------------------------------

// Inserts entities. Returns null on success, or the first id that already exists (in the
// table or twice in the batch), in which case the transaction is rolled back and nothing is written.
export async function addItems(table, ids, items) {
    let duplicate = null;
    try {
        await run(ENTITIES, 'readwrite', async tx => {
            const store = tx.objectStore(ENTITIES);
            let order = await nextOrder(store, table);
            items.forEach((item, i) => {
                const req = store.add({ t: table, o: order++, v: item }, [table, ids[i]]);
                // A ConstraintError aborts the whole transaction; just remember which id caused it.
                req.onerror = () => {
                    if (req.error?.name === 'ConstraintError') duplicate ??= String(ids[i]);
                };
            });
        });
    } catch (error) {
        if (duplicate !== null) return duplicate;
        throw error;
    }
    return null;
}

// Replaces the entities that exist, keeping their position. Returns how many were found,
// or -1 if the table has no entities at all.
export function putItems(table, ids, items) {
    return run(ENTITIES, 'readwrite', async tx => {
        const store = tx.objectStore(ENTITIES);
        const records = await Promise.all(ids.map(id => request(store.get([table, id]))));
        let found = 0;
        records.forEach((record, i) => {
            if (!record) return;
            found++;
            store.put({ t: table, o: record.o, v: items[i] }, [table, ids[i]]);
        });
        return found > 0 || !(await tableIsEmpty(store, table)) ? found : -1;
    });
}

// Deletes the entities that exist. Returns how many were found, or -1 if the table has no
// entities at all.
export function deleteItems(table, ids) {
    return run(ENTITIES, 'readwrite', async tx => {
        const store = tx.objectStore(ENTITIES);
        const keys = await Promise.all(ids.map(id => request(store.getKey([table, id]))));
        let found = 0;
        keys.forEach(key => {
            if (key === undefined) return;
            found++;
            store.delete(key);
        });
        return found > 0 || !(await tableIsEmpty(store, table)) ? found : -1;
    });
}

export function getItem(table, id) {
    return run(ENTITIES, 'readonly', async tx => {
        const record = await request(tx.objectStore(ENTITIES).get([table, id]));
        return record ? record.v : null;
    });
}

export function getAll(table) {
    return run(ENTITIES, 'readonly', async tx => {
        // A primary-key range read plus an in-memory sort is cheaper than reading through the index.
        const records = await request(tx.objectStore(ENTITIES).getAll(tableRange(table)));
        return records.sort((a, b) => a.o - b.o).map(record => record.v);
    });
}

export function dropTable(table) {
    return run(ENTITIES, 'readwrite', tx => request(tx.objectStore(ENTITIES).delete(tableRange(table))));
}

export function clearStore() {
    return run(ENTITIES, 'readwrite', tx => request(tx.objectStore(ENTITIES).clear()));
}

// Names of all tables that contain at least one entity. Jumps from table to table with the
// cursor instead of walking every key.
export function getTables() {
    return run(ENTITIES, 'readonly', tx => new Promise((resolve, reject) => {
        const tables = [];
        const req = tx.objectStore(ENTITIES).openKeyCursor();
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) return resolve(tables);
            const table = cursor.key[0];
            tables.push(table);
            cursor.continue([table, []]);
        };
    }));
}
