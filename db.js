/* =========================================================
   db.js - Tầng lưu trữ IndexedDB (Không cần thư viện ngoài)
   Stores: settings, folders, graphs, media
   ========================================================= */
(function (global) {
    const DB_NAME = 'MindGraphDB';
    const DB_VERSION = 1;
    let dbPromise = null;

    function openDB() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            if (!('indexedDB' in global)) {
                reject(new Error('Trình duyệt không hỗ trợ IndexedDB.'));
                return;
            }
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('settings')) {
                    db.createObjectStore('settings', { keyPath: 'key' });
                }
                if (!db.objectStoreNames.contains('folders')) {
                    const fs = db.createObjectStore('folders', { keyPath: 'id' });
                    fs.createIndex('updatedAt', 'updatedAt', { unique: false });
                }
                if (!db.objectStoreNames.contains('graphs')) {
                    const gs = db.createObjectStore('graphs', { keyPath: 'id' });
                    gs.createIndex('folderId', 'folderId', { unique: false });
                    gs.createIndex('updatedAt', 'updatedAt', { unique: false });
                }
                if (!db.objectStoreNames.contains('media')) {
                    db.createObjectStore('media', { keyPath: 'id' });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('Không thể mở IndexedDB.'));
        });
        return dbPromise;
    }

    function reqToPromise(req) {
        return new Promise((resolve, reject) => {
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    function txDone(tx) {
        return new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
        });
    }

    async function getStore(storeName, mode = 'readonly') {
        const db = await openDB();
        const tx = db.transaction(storeName, mode);
        return { tx, store: tx.objectStore(storeName) };
    }

    const MindGraphDB = {
        open: openDB,

        async getSetting(key, defaultValue = null) {
            const { store } = await getStore('settings', 'readonly');
            const rec = await reqToPromise(store.get(key));
            return rec !== undefined ? rec.value : defaultValue;
        },

        async setSetting(key, value) {
            const { tx, store } = await getStore('settings', 'readwrite');
            store.put({ key, value });
            await txDone(tx);
        },

        async deleteSetting(key) {
            const { tx, store } = await getStore('settings', 'readwrite');
            store.delete(key);
            await txDone(tx);
        },

        async getAllFolders() {
            const { store } = await getStore('folders', 'readonly');
            const list = await reqToPromise(store.getAll());
            return list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        },

        async putFolder(folder) {
            const { tx, store } = await getStore('folders', 'readwrite');
            store.put(folder);
            await txDone(tx);
        },

        async putFoldersBulk(folders) {
            const { tx, store } = await getStore('folders', 'readwrite');
            folders.forEach((f) => store.put(f));
            await txDone(tx);
        },

        async deleteFolder(id) {
            const { tx, store } = await getStore('folders', 'readwrite');
            store.delete(id);
            await txDone(tx);
        },

        async getAllGraphs() {
            const { store } = await getStore('graphs', 'readonly');
            const list = await reqToPromise(store.getAll());
            return list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        },

        async getGraph(id) {
            const { store } = await getStore('graphs', 'readonly');
            return await reqToPromise(store.get(id));
        },

        async putGraph(graph) {
            const { tx, store } = await getStore('graphs', 'readwrite');
            store.put(graph);
            await txDone(tx);
        },

        async putGraphsBulk(graphs) {
            const { tx, store } = await getStore('graphs', 'readwrite');
            graphs.forEach((g) => store.put(g));
            await txDone(tx);
        },

        async deleteGraph(id) {
            const { tx, store } = await getStore('graphs', 'readwrite');
            store.delete(id);
            await txDone(tx);
        },

        async deleteGraphsByFolder(folderId) {
            const db = await openDB();
            const tx = db.transaction('graphs', 'readwrite');
            const store = tx.objectStore('graphs');
            const idx = store.index('folderId');
            const keys = await reqToPromise(idx.getAllKeys(folderId));
            keys.forEach((k) => store.delete(k));
            await txDone(tx);
            return keys;
        },

        async putMedia(blob, customId = null) {
            const id = customId || ('m_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
            const record = {
                id,
                blob,
                mimeType: blob.type || 'application/octet-stream',
                size: blob.size || 0,
                createdAt: Date.now()
            };
            const { tx, store } = await getStore('media', 'readwrite');
            store.put(record);
            await txDone(tx);
            return id;
        },

        async getMedia(id) {
            const { store } = await getStore('media', 'readonly');
            return await reqToPromise(store.get(id));
        },

        async getAllMedia() {
            const { store } = await getStore('media', 'readonly');
            return await reqToPromise(store.getAll());
        },

        async deleteMediaBulk(ids) {
            if (!ids || ids.length === 0) return;
            const { tx, store } = await getStore('media', 'readwrite');
            ids.forEach((id) => store.delete(id));
            await txDone(tx);
        },

        async replaceAllData({ settings, glossary, folders, graphs, mediaItems }) {
            const db = await openDB();
            const tx = db.transaction(['settings', 'folders', 'graphs', 'media'], 'readwrite');
            const sStore = tx.objectStore('settings');
            const fStore = tx.objectStore('folders');
            const gStore = tx.objectStore('graphs');
            const mStore = tx.objectStore('media');

            sStore.clear();
            fStore.clear();
            gStore.clear();
            mStore.clear();

            sStore.put({ key: 'appSettings', value: settings || {} });
            sStore.put({ key: 'glossary', value: glossary || { abbr: [], kw: [] } });

            (folders || []).forEach((f, idx) => {
                if (f.order === undefined) f.order = idx;
                fStore.put(f);
            });
            (graphs || []).forEach((g, idx) => {
                if (g.order === undefined) g.order = idx;
                gStore.put(g);
            });
            (mediaItems || []).forEach((m) => {
                mStore.put({
                    id: m.id,
                    blob: m.blob,
                    mimeType: m.mimeType || m.blob.type || 'application/octet-stream',
                    size: m.blob.size || 0,
                    createdAt: m.createdAt || Date.now()
                });
            });

            await txDone(tx);
        },

        async getStorageStatus() {
            let usage = null, quota = null, persisted = null;
            try {
                if (navigator.storage && navigator.storage.estimate) {
                    const est = await navigator.storage.estimate();
                    usage = est.usage ?? null;
                    quota = est.quota ?? null;
                }
                if (navigator.storage && navigator.storage.persisted) {
                    persisted = await navigator.storage.persisted();
                }
            } catch (_) {}
            return { usage, quota, persisted };
        },

        async requestPersistence() {
            try {
                if (navigator.storage && navigator.storage.persist) {
                    return await navigator.storage.persist();
                }
            } catch (_) {}
            return false;
        }
    };

    global.MindGraphDB = MindGraphDB;
})(window);
