// BlazorIDB storage module. Two storage modes, chosen in .NET at registration:
//
// legacy (default) - the 4.x format: each table is one array stored under the table name in
//   idb-keyval's default database ("keyval-store" / "keyval"). Data stays readable by 4.x.
//
// perEntity (opt-in) - database "blazor-idb":
//   entities  key: [table, id]   value: { t: table, o: insertion order, v: entity }
//             index "order" on [t, o] so a table reads back in insertion order.
//   meta      small flags (e.g. whether 4.x data has been migrated).
//
// In both modes every exported function runs in a single transaction, so range operations are
// atomic and concurrent calls cannot overwrite each other's changes. Both namespaces expose the
// same functions with the same signatures and return conventions.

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

// ---- Per-entity storage --------------------------------------------------------------------

export const perEntity = {
    // Inserts entities. Returns null on success, or the first id that already exists (in the
    // table or twice in the batch), in which case the transaction is rolled back and nothing is written.
    async addItems(table, ids, items) {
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
    },

    // Replaces the entities that exist, keeping their position. Returns how many were found,
    // or -1 if the table has no entities at all.
    putItems(table, idField, ids, items) {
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
    },

    // Deletes the entities that exist. Returns how many were found, or -1 if the table has no
    // entities at all.
    deleteItems(table, idField, ids) {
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
    },

    // Returns { status, item }: status 1 = found, 0 = not found, -1 = table has no entities.
    getItem(table, idField, id) {
        return run(ENTITIES, 'readonly', async tx => {
            const store = tx.objectStore(ENTITIES);
            const record = await request(store.get([table, id]));
            if (record) return { status: 1, item: record.v };
            return { status: (await tableIsEmpty(store, table)) ? -1 : 0, item: null };
        });
    },

    // Entities in insertion order, or null if the table has none.
    getAll(table) {
        return run(ENTITIES, 'readonly', async tx => {
            // A primary-key range read plus an in-memory sort is cheaper than reading through the index.
            const records = await request(tx.objectStore(ENTITIES).getAll(tableRange(table)));
            return records.length ? records.sort((a, b) => a.o - b.o).map(record => record.v) : null;
        });
    },

    dropTable(table) {
        return run(ENTITIES, 'readwrite', tx => request(tx.objectStore(ENTITIES).delete(tableRange(table))));
    },

    clearStore() {
        return run(ENTITIES, 'readwrite', tx => request(tx.objectStore(ENTITIES).clear()));
    },

    // Names of all tables that contain at least one entity. Jumps from table to table with the
    // cursor instead of walking every key.
    getTables() {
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
    },
};

// ---- Legacy (4.x format) storage -------------------------------------------------------------
//
// Same data layout and semantics as 4.x (duplicates allowed, an update moves the entity to the
// end, first match wins), but the read-modify-write now happens inside one IndexedDB transaction
// in JS: only the affected entities cross the .NET interop boundary, and concurrent calls can no
// longer lose each other's writes.

let legacyConnection = null;

function legacyDb() {
    legacyConnection ??= openDb(LEGACY_DB, undefined, req => {
        if (!req.result.objectStoreNames.contains(LEGACY_STORE)) req.result.createObjectStore(LEGACY_STORE);
    }).then(db => {
        db.onversionchange = () => { db.close(); legacyConnection = null; };
        db.onclose = () => { legacyConnection = null; };
        return db;
    }).catch(error => {
        legacyConnection = null;
        throw error;
    });
    return legacyConnection;
}

async function legacyRun(mode, work) {
    return transact(await legacyDb(), LEGACY_STORE, mode, tx => work(tx.objectStore(LEGACY_STORE)));
}

const indexOfId = (list, idField, id) => list.findIndex(entity => entity?.[idField] === id);

export const legacy = {
    // Appends entities (duplicate ids are allowed, as in 4.x). Always returns null.
    addItems(table, ids, items) {
        return legacyRun('readwrite', async store => {
            const list = (await request(store.get(table))) ?? [];
            for (const item of items) list.push(item);
            store.put(list, table);
            return null;
        });
    },

    // For each entity: removes the first entity with the same id and appends the new one.
    // Returns how many were found, or -1 if the table does not exist.
    putItems(table, idField, ids, items) {
        return legacyRun('readwrite', async store => {
            const list = await request(store.get(table));
            if (list === undefined) return -1;
            let found = 0;
            ids.forEach((id, i) => {
                const index = indexOfId(list, idField, id);
                if (index < 0) return;
                list.splice(index, 1);
                list.push(items[i]);
                found++;
            });
            if (found > 0) store.put(list, table);
            return found;
        });
    },

    // Removes the first entity with each id. Returns how many were found, or -1 if the table
    // does not exist.
    deleteItems(table, idField, ids) {
        return legacyRun('readwrite', async store => {
            const list = await request(store.get(table));
            if (list === undefined) return -1;
            let found = 0;
            for (const id of ids) {
                const index = indexOfId(list, idField, id);
                if (index < 0) continue;
                list.splice(index, 1);
                found++;
            }
            if (found > 0) store.put(list, table);
            return found;
        });
    },

    // Returns { status, item }: status 1 = found, 0 = not found, -1 = table does not exist.
    getItem(table, idField, id) {
        return legacyRun('readonly', async store => {
            const list = await request(store.get(table));
            if (list === undefined) return { status: -1, item: null };
            const index = indexOfId(list, idField, id);
            return index < 0 ? { status: 0, item: null } : { status: 1, item: list[index] };
        });
    },

    // The table's entities (possibly empty), or null if the table does not exist.
    getAll(table) {
        return legacyRun('readonly', async store => (await request(store.get(table))) ?? null);
    },

    dropTable(table) {
        return legacyRun('readwrite', store => request(store.delete(table)));
    },

    clearStore() {
        return legacyRun('readwrite', store => request(store.clear()));
    },

    // All keys in the store, i.e. every table name (including tables that are empty).
    getTables() {
        return legacyRun('readonly', store => request(store.getAllKeys()));
    },
};
