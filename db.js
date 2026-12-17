/* =========================================================
   db.js - Tầng lưu trữ IndexedDB (DB v2 - tương thích ngược v1)
   Stores:
     - settings        (keyPath: 'key')  : homeConfig, appSettings, glossary, clipboard, moduleUI...
     - folders         (keyPath: 'id')   : Thư mục Mindgraph
     - graphs          (keyPath: 'id')   : Đồ thị Mindgraph
     - media           (keyPath: 'id')   : Ảnh Blob dùng chung cho toàn hệ thống
     - mindflow_items  (keyPath: 'id')   : Nội dung cốt lõi Mindflow
     - mindflow_tags   (keyPath: 'id')   : Danh sách tag Mindflow
     - lorenet_records (keyPath: 'id')   : Nội dung cốt lõi Lorenet
   ========================================================= */
(function (global) {
    const DB_NAME = 'MindGraphDB';
    const DB_VERSION = 2;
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
                if (!db.objectStoreNames.contains('mindflow_items')) {
                    const mfi = db.createObjectStore('mindflow_items', { keyPath: 'id' });
                    mfi.createIndex('updatedAt', 'updatedAt', { unique: false });
                }
                if (!db.objectStoreNames.contains('mindflow_tags')) {
                    const mft = db.createObjectStore('mindflow_tags', { keyPath: 'id' });
                    mft.createIndex('name', 'name', { unique: false });
                }
                if (!db.objectStoreNames.contains('lorenet_records')) {
                    const ln = db.createObjectStore('lorenet_records', { keyPath: 'id' });
                    ln.createIndex('type', 'type', { unique: false });
                    ln.createIndex('updatedAt', 'updatedAt', { unique: false });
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

    async function getAllFromStore(storeName) {
        const { store } = await getStore(storeName, 'readonly');
        return await reqToPromise(store.getAll());
    }

    async function putInStore(storeName, record) {
        const { tx, store } = await getStore(storeName, 'readwrite');
        store.put(record);
        await txDone(tx);
    }

    async function putBulkInStore(storeName, records) {
        if (!records || records.length === 0) return;
        const { tx, store } = await getStore(storeName, 'readwrite');
        records.forEach((r) => store.put(r));
        await txDone(tx);
    }

    async function deleteInStore(storeName, id) {
        const { tx, store } = await getStore(storeName, 'readwrite');
        store.delete(id);
        await txDone(tx);
    }

    const MindGraphDB = {
        DB_NAME,
        DB_VERSION,
        open: openDB,

        // --- Settings ---
        async getSetting(key, defaultValue = null) {
            const { store } = await getStore('settings', 'readonly');
            const rec = await reqToPromise(store.get(key));
            return rec !== undefined ? rec.value : defaultValue;
        },
        async setSetting(key, value) {
            await putInStore('settings', { key, value });
        },
        async deleteSetting(key) {
            await deleteInStore('settings', key);
        },

        // --- Mindgraph Folders ---
        async getAllFolders() {
            const list = await getAllFromStore('folders');
            return list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        },
        async putFolder(folder) { await putInStore('folders', folder); },
        async putFoldersBulk(folders) { await putBulkInStore('folders', folders); },
        async deleteFolder(id) { await deleteInStore('folders', id); },

        // --- Mindgraph Graphs ---
        async getAllGraphs() {
            const list = await getAllFromStore('graphs');
            return list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        },
        async getGraph(id) {
            const { store } = await getStore('graphs', 'readonly');
            return await reqToPromise(store.get(id));
        },
        async putGraph(graph) { await putInStore('graphs', graph); },
        async putGraphsBulk(graphs) { await putBulkInStore('graphs', graphs); },
        async deleteGraph(id) { await deleteInStore('graphs', id); },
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

        // --- Mindflow Core ---
        async getAllMindflowItems() { return await getAllFromStore('mindflow_items'); },
        async putMindflowItem(item) { await putInStore('mindflow_items', item); },
        async deleteMindflowItem(id) { await deleteInStore('mindflow_items', id); },
        async getAllMindflowTags() { return await getAllFromStore('mindflow_tags'); },
        async putMindflowTag(tag) { await putInStore('mindflow_tags', tag); },
        async deleteMindflowTag(id) { await deleteInStore('mindflow_tags', id); },

        // --- Lorenet Core ---
        async getAllLorenetRecords() { return await getAllFromStore('lorenet_records'); },
        async putLorenetRecord(rec) { await putInStore('lorenet_records', rec); },
        async deleteLorenetRecord(id) { await deleteInStore('lorenet_records', id); },

        // --- Media (Blobs) ---
        async putMedia(blob, customId = null) {
            const id = customId || ('m_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
            const record = {
                id,
                blob,
                mimeType: blob.type || 'application/octet-stream',
                size: blob.size || 0,
                createdAt: Date.now()
            };
            await putInStore('media', record);
            return id;
        },
        async getMedia(id) {
            const { store } = await getStore('media', 'readonly');
            return await reqToPromise(store.get(id));
        },
        async getAllMedia() { return await getAllFromStore('media'); },
        async deleteMediaBulk(ids) {
            if (!ids || ids.length === 0) return;
            const { tx, store } = await getStore('media', 'readwrite');
            ids.forEach((id) => store.delete(id));
            await txDone(tx);
        },

        // --- Atomic Full Replace (Full-Web Restore) ---
        async replaceFullWeb({
            homeConfig,
            mindgraphSettings,
            glossary,
            folders,
            graphs,
            mindflowItems,
            mindflowTags,
            lorenetRecords,
            lorenetMeta,
            mediaItems
        }) {
            const db = await openDB();
            const stores = ['settings', 'folders', 'graphs', 'media', 'mindflow_items', 'mindflow_tags', 'lorenet_records'];
            const tx = db.transaction(stores, 'readwrite');
            stores.forEach((s) => tx.objectStore(s).clear());

            const sStore = tx.objectStore('settings');
            if (homeConfig) sStore.put({ key: 'homeConfig', value: homeConfig });
            sStore.put({ key: 'appSettings', value: mindgraphSettings || {} });
            sStore.put({ key: 'glossary', value: glossary || { abbr: [], kw: [] } });
            if (lorenetMeta) sStore.put({ key: 'lorenetMeta', value: lorenetMeta });

            const fStore = tx.objectStore('folders');
            (folders || []).forEach((f, idx) => {
                if (f.order === undefined) f.order = idx;
                fStore.put(f);
            });

            const gStore = tx.objectStore('graphs');
            (graphs || []).forEach((g, idx) => {
                if (g.order === undefined) g.order = idx;
                gStore.put(g);
            });

            const mfiStore = tx.objectStore('mindflow_items');
            (mindflowItems || []).forEach((it) => mfiStore.put(it));

            const mftStore = tx.objectStore('mindflow_tags');
            (mindflowTags || []).forEach((t) => mftStore.put(t));

            const lnStore = tx.objectStore('lorenet_records');
            (lorenetRecords || []).forEach((r) => lnStore.put(r));

            const mStore = tx.objectStore('media');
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

        // --- Atomic Scoped Replace: Mindgraph Core Only (Preserves Home/UI/Other Modules) ---
        async replaceMindgraphCore({ folders, graphs, glossary, mediaItems, preserveLocalUI = true }) {
            const existingFolders = preserveLocalUI ? await this.getAllFolders() : [];
            const existingGraphs = preserveLocalUI ? await this.getAllGraphs() : [];
            const folderUiMap = new Map(existingFolders.map((f) => [f.id, {
                icon: f.icon || '',
                fileBg: f.fileBg || '',
                fileOverlayColor: f.fileOverlayColor || '#ffffff',
                fileOverlayOpacity: f.fileOverlayOpacity ?? 0.75
            }]));
            const graphUiMap = new Map(existingGraphs.map((g) => [g.id, {
                thumb: g.thumb || ''
            }]));

            const db = await openDB();
            const tx = db.transaction(['folders', 'graphs', 'settings', 'media'], 'readwrite');
            const fStore = tx.objectStore('folders');
            const gStore = tx.objectStore('graphs');
            const sStore = tx.objectStore('settings');
            const mStore = tx.objectStore('media');

            fStore.clear();
            gStore.clear();

            (folders || []).forEach((f, idx) => {
                const ui = folderUiMap.get(f.id) || {
                    icon: '',
                    fileBg: '',
                    fileOverlayColor: '#ffffff',
                    fileOverlayOpacity: 0.75
                };
                fStore.put({
                    id: f.id,
                    name: f.name || 'Không tên',
                    order: f.order ?? idx,
                    updatedAt: f.updatedAt || Date.now(),
                    ...ui
                });
            });

            (graphs || []).forEach((g, idx) => {
                const ui = graphUiMap.get(g.id) || { thumb: '' };
                gStore.put({
                    id: g.id,
                    folderId: g.folderId,
                    name: g.name || 'Không tên',
                    order: g.order ?? idx,
                    updatedAt: g.updatedAt || Date.now(),
                    nodes: g.nodes || {},
                    edges: g.edges || [],
                    subgraphs: g.subgraphs || {},
                    ...ui
                });
            });

            if (glossary) {
                sStore.put({ key: 'glossary', value: glossary });
            }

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

        // --- Atomic Scoped Replace: Mindflow Core Only ---
        async replaceMindflowCore({ items, tags, mediaItems }) {
            const db = await openDB();
            const tx = db.transaction(['mindflow_items', 'mindflow_tags', 'media'], 'readwrite');
            const iStore = tx.objectStore('mindflow_items');
            const tStore = tx.objectStore('mindflow_tags');
            const mStore = tx.objectStore('media');

            iStore.clear();
            tStore.clear();

            (items || []).forEach((it) => iStore.put(it));
            (tags || []).forEach((t) => tStore.put(t));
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

        // --- Atomic Scoped Replace: Lorenet Core Only ---
        async replaceLorenetCore({ records, meta, mediaItems }) {
            const db = await openDB();
            const tx = db.transaction(['lorenet_records', 'settings', 'media'], 'readwrite');
            const rStore = tx.objectStore('lorenet_records');
            const sStore = tx.objectStore('settings');
            const mStore = tx.objectStore('media');

            rStore.clear();
            (records || []).forEach((r) => rStore.put(r));
            if (meta !== undefined) {
                sStore.put({ key: 'lorenetMeta', value: meta });
            }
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

        // --- Storage Quota & Persistence ---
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
