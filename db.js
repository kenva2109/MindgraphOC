/* db.js - Tầng lưu trữ IndexedDB (DB v3 - Đa OU, tương thích v1/v2) */
(function (global) {
    const DB_NAME = 'MindGraphDB';
    const DB_VERSION = 3;
    let dbPromise = null;

    function ensureIndex(store, name, keyPath) {
        if (!store.indexNames.contains(name)) store.createIndex(name, keyPath, { unique: false });
    }

    function openDB() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            if (!('indexedDB' in global)) { reject(new Error('Trình duyệt không hỗ trợ IndexedDB.')); return; }
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                const tx = e.target.transaction;

                if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });

                const ouStore = db.objectStoreNames.contains('ous') ? tx.objectStore('ous') : db.createObjectStore('ous', { keyPath: 'id' });
                ensureIndex(ouStore, 'order', 'order'); ensureIndex(ouStore, 'updatedAt', 'updatedAt');

                const folderStore = db.objectStoreNames.contains('folders') ? tx.objectStore('folders') : db.createObjectStore('folders', { keyPath: 'id' });
                ensureIndex(folderStore, 'ouId', 'ouId'); ensureIndex(folderStore, 'updatedAt', 'updatedAt');

                const graphStore = db.objectStoreNames.contains('graphs') ? tx.objectStore('graphs') : db.createObjectStore('graphs', { keyPath: 'id' });
                ensureIndex(graphStore, 'ouId', 'ouId'); ensureIndex(graphStore, 'folderId', 'folderId'); ensureIndex(graphStore, 'updatedAt', 'updatedAt');

                const mfiStore = db.objectStoreNames.contains('mindflow_items') ? tx.objectStore('mindflow_items') : db.createObjectStore('mindflow_items', { keyPath: 'id' });
                ensureIndex(mfiStore, 'ouId', 'ouId'); ensureIndex(mfiStore, 'createdAt', 'createdAt'); ensureIndex(mfiStore, 'updatedAt', 'updatedAt');

                const mftStore = db.objectStoreNames.contains('mindflow_themes') ? tx.objectStore('mindflow_themes') : db.createObjectStore('mindflow_themes', { keyPath: 'id' });
                ensureIndex(mftStore, 'ouId', 'ouId'); ensureIndex(mftStore, 'updatedAt', 'updatedAt');

                if (!db.objectStoreNames.contains('mindflow_tags')) {
                    ensureIndex(db.createObjectStore('mindflow_tags', { keyPath: 'id' }), 'name', 'name');
                }

                const ctlFolderStore = db.objectStoreNames.contains('ctl_folders') ? tx.objectStore('ctl_folders') : db.createObjectStore('ctl_folders', { keyPath: 'id' });
                ensureIndex(ctlFolderStore, 'ouId', 'ouId'); ensureIndex(ctlFolderStore, 'updatedAt', 'updatedAt');

                const ctlDocStore = db.objectStoreNames.contains('ctl_docs') ? tx.objectStore('ctl_docs') : db.createObjectStore('ctl_docs', { keyPath: 'id' });
                ensureIndex(ctlDocStore, 'ouId', 'ouId'); ensureIndex(ctlDocStore, 'folderId', 'folderId'); ensureIndex(ctlDocStore, 'updatedAt', 'updatedAt');

                const lnStore = db.objectStoreNames.contains('lorenet_records') ? tx.objectStore('lorenet_records') : db.createObjectStore('lorenet_records', { keyPath: 'id' });
                ensureIndex(lnStore, 'ouId', 'ouId'); ensureIndex(lnStore, 'type', 'type'); ensureIndex(lnStore, 'updatedAt', 'updatedAt');

                if (!db.objectStoreNames.contains('media')) db.createObjectStore('media', { keyPath: 'id' });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('Không thể mở IndexedDB.'));
        });
        return dbPromise;
    }

    function reqToPromise(req) {
        return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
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
    async function getAll(storeName) { return await reqToPromise((await getStore(storeName, 'readonly')).store.getAll()); }
    async function getByOu(storeName, ouId) {
        const { store } = await getStore(storeName, 'readonly');
        if (store.indexNames.contains('ouId')) return await reqToPromise(store.index('ouId').getAll(ouId));
        return (await reqToPromise(store.getAll())).filter((x) => x.ouId === ouId);
    }
    async function getOne(storeName, id) { return await reqToPromise((await getStore(storeName, 'readonly')).store.get(id)); }
    const CORE_SYNC_STORES = new Set([
        'ous', 'folders', 'graphs', 'mindflow_items', 'mindflow_themes',
        'ctl_folders', 'ctl_docs', 'lorenet_records'
    ]);
    let suppressDirtyDepth = 0;

    function notifyCoreMutation(storeName, keyOrRecord = null) {
        if (suppressDirtyDepth > 0) return;
        let isCore = CORE_SYNC_STORES.has(storeName);
        if (!isCore && storeName === 'settings') {
            const k = typeof keyOrRecord === 'string' ? keyOrRecord : keyOrRecord?.key;
            if (k === 'globalAbbr' || k === 'legacyKeywords' || k === 'globalStickers') isCore = true;
        }
        if (isCore && typeof global.onCoreDataMutated === 'function') {
            global.onCoreDataMutated(storeName);
        }
    }

    async function putOne(storeName, record) { const { tx, store } = await getStore(storeName, 'readwrite'); store.put(record); await txDone(tx); notifyCoreMutation(storeName, record); }
    async function putBulk(storeName, records) {
        if (!records || records.length === 0) return;
        const { tx, store } = await getStore(storeName, 'readwrite');
        records.forEach((r) => store.put(r));
        await txDone(tx);
        notifyCoreMutation(storeName);
    }
    async function deleteOne(storeName, id) { const { tx, store } = await getStore(storeName, 'readwrite'); store.delete(id); await txDone(tx); notifyCoreMutation(storeName, id); }
    async function deleteByIndexInTx(store, indexName, keyValue) {
        const keys = await reqToPromise(store.index(indexName).getAllKeys(keyValue));
        keys.forEach((k) => store.delete(k));
        return keys;
    }

    const MindGraphDB = {
        DB_NAME, DB_VERSION, open: openDB,
        async runWithoutDirtyNotify(fn) { suppressDirtyDepth++; try { return await fn(); } finally { suppressDirtyDepth = Math.max(0, suppressDirtyDepth - 1); } },

        async getSetting(key, defaultValue = null) { const rec = await getOne('settings', key); return rec !== undefined ? rec.value : defaultValue; },
        async setSetting(key, value) { await putOne('settings', { key, value }); },
        async deleteSetting(key) { await deleteOne('settings', key); },

        async getAllOUs() { return (await getAll('ous')).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
        async getOU(id) { return await getOne('ous', id); },
        async putOU(ou) { await putOne('ous', ou); },
        async putOUsBulk(ous) { await putBulk('ous', ous); },
        async deleteOUCascade(ouId) {
            const db = await openDB();
            const stores = ['ous', 'folders', 'graphs', 'mindflow_items', 'mindflow_themes', 'ctl_folders', 'ctl_docs', 'lorenet_records'];
            const tx = db.transaction(stores, 'readwrite');
            tx.objectStore('ous').delete(ouId);
            await Promise.all([
                deleteByIndexInTx(tx.objectStore('folders'), 'ouId', ouId),
                deleteByIndexInTx(tx.objectStore('graphs'), 'ouId', ouId),
                deleteByIndexInTx(tx.objectStore('mindflow_items'), 'ouId', ouId),
                deleteByIndexInTx(tx.objectStore('mindflow_themes'), 'ouId', ouId),
                deleteByIndexInTx(tx.objectStore('ctl_folders'), 'ouId', ouId),
                deleteByIndexInTx(tx.objectStore('ctl_docs'), 'ouId', ouId),
                deleteByIndexInTx(tx.objectStore('lorenet_records'), 'ouId', ouId)
            ]);
            await txDone(tx);
            notifyCoreMutation('ous');
        },

        async getAllFolders() { return (await getAll('folders')).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
        async getFoldersByOU(ouId) { return (await getByOu('folders', ouId)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
        async putFolder(folder) { await putOne('folders', folder); },
        async putFoldersBulk(folders) { await putBulk('folders', folders); },
        async deleteFolder(id) { await deleteOne('folders', id); },

        async getAllGraphs() { return (await getAll('graphs')).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
        async getGraphsByOU(ouId) { return (await getByOu('graphs', ouId)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
        async getGraph(id) { return await getOne('graphs', id); },
        async putGraph(graph) { await putOne('graphs', graph); },
        async putGraphsBulk(graphs) { await putBulk('graphs', graphs); },
        async deleteGraph(id) { await deleteOne('graphs', id); },
        async deleteGraphsByFolder(folderId) {
            const db = await openDB();
            const tx = db.transaction('graphs', 'readwrite');
            const keys = await deleteByIndexInTx(tx.objectStore('graphs'), 'folderId', folderId);
            await txDone(tx);
            notifyCoreMutation('graphs');
            return keys;
        },

        async getAllMindflowItems() { return await getAll('mindflow_items'); },
        async getMindflowItemsByOU(ouId) { return await getByOu('mindflow_items', ouId); },
        async getMindflowItem(id) { return await getOne('mindflow_items', id); },
        async putMindflowItem(item) { await putOne('mindflow_items', item); },
        async putMindflowItemsBulk(items) { await putBulk('mindflow_items', items); },
        async deleteMindflowItem(id) { await deleteOne('mindflow_items', id); },
        async deleteMindflowItemsBulk(ids) {
            if (!ids || ids.length === 0) return;
            const { tx, store } = await getStore('mindflow_items', 'readwrite');
            ids.forEach((id) => store.delete(id));
            await txDone(tx);
            notifyCoreMutation('mindflow_items');
        },

        async getAllMindflowThemes() { return await getAll('mindflow_themes'); },
        async getMindflowThemesByOU(ouId) { return await getByOu('mindflow_themes', ouId); },
        async getMindflowTheme(id) { return await getOne('mindflow_themes', id); },
        async putMindflowTheme(theme) { await putOne('mindflow_themes', theme); },
        async putMindflowThemesBulk(themes) { await putBulk('mindflow_themes', themes); },
        async deleteMindflowTheme(id) { await deleteOne('mindflow_themes', id); },

        async getAllCtlFolders() { return (await getAll('ctl_folders')).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
        async getCtlFoldersByOU(ouId) { return (await getByOu('ctl_folders', ouId)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
        async putCtlFolder(folder) { await putOne('ctl_folders', folder); },
        async putCtlFoldersBulk(folders) { await putBulk('ctl_folders', folders); },
        async deleteCtlFolder(id) { await deleteOne('ctl_folders', id); },

        async getAllCtlDocs() { return (await getAll('ctl_docs')).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
        async getCtlDocsByOU(ouId) { return (await getByOu('ctl_docs', ouId)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
        async getCtlDoc(id) { return await getOne('ctl_docs', id); },
        async putCtlDoc(doc) { await putOne('ctl_docs', doc); },
        async putCtlDocsBulk(docs) { await putBulk('ctl_docs', docs); },
        async deleteCtlDoc(id) { await deleteOne('ctl_docs', id); },
        async deleteCtlDocsByFolder(folderId) {
            const db = await openDB();
            const tx = db.transaction('ctl_docs', 'readwrite');
            const keys = await deleteByIndexInTx(tx.objectStore('ctl_docs'), 'folderId', folderId);
            await txDone(tx);
            notifyCoreMutation('ctl_docs');
            return keys;
        },

        async getAllLorenetRecords() { return await getAll('lorenet_records'); },
        async getLorenetRecordsByOU(ouId) { return await getByOu('lorenet_records', ouId); },
        async putLorenetRecord(rec) { await putOne('lorenet_records', rec); },
        async deleteLorenetRecord(id) { await deleteOne('lorenet_records', id); },

        async putMedia(blob, customId = null, extraName = '') {
            const id = customId || ('m_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
            await putOne('media', {
                id, blob, name: extraName || blob.name || '',
                mimeType: blob.type || 'application/octet-stream',
                size: blob.size || 0, createdAt: Date.now()
            });
            return id;
        },
        async getMedia(id) { return await getOne('media', id); },
        async getAllMedia() { return await getAll('media'); },
        async deleteMediaBulk(ids) {
            if (!ids || ids.length === 0) return;
            const { tx, store } = await getStore('media', 'readwrite');
            ids.forEach((id) => store.delete(id));
            await txDone(tx);
        },

        async replaceFullWeb({ homeConfig, userProfile, globalAbbr, legacyKeywords, globalStickers, globalGlossary, ous, folders, graphs, mindflowItems, mindflowThemes, ctlFolders, ctlDocs, lorenetRecords, mediaItems }) {
            const db = await openDB();
            const stores = ['settings', 'ous', 'folders', 'graphs', 'mindflow_items', 'mindflow_themes', 'ctl_folders', 'ctl_docs', 'lorenet_records', 'media'];
            const tx = db.transaction(stores, 'readwrite');
            stores.forEach((s) => tx.objectStore(s).clear());
            if (homeConfig) tx.objectStore('settings').put({ key: 'homeConfig', value: homeConfig });
            if (userProfile) tx.objectStore('settings').put({ key: 'userProfile', value: userProfile });
            if (Array.isArray(globalAbbr)) tx.objectStore('settings').put({ key: 'globalAbbr', value: globalAbbr });
            else if (globalGlossary?.abbr) tx.objectStore('settings').put({ key: 'globalAbbr', value: globalGlossary.abbr });
            if (Array.isArray(legacyKeywords)) tx.objectStore('settings').put({ key: 'legacyKeywords', value: legacyKeywords });
            if (Array.isArray(globalStickers)) tx.objectStore('settings').put({ key: 'globalStickers', value: globalStickers });
            else if (globalGlossary?.kw?.length) tx.objectStore('settings').put({ key: 'legacyKeywords', value: globalGlossary.kw });
            if (Array.isArray(globalStickers)) tx.objectStore('settings').put({ key: 'globalStickers', value: globalStickers });
            (ous || []).forEach((o, i) => { if (o.order === undefined) o.order = i; tx.objectStore('ous').put(o); });
            (folders || []).forEach((f, i) => { if (f.order === undefined) f.order = i; tx.objectStore('folders').put(f); });
            (graphs || []).forEach((g, i) => { if (g.order === undefined) g.order = i; tx.objectStore('graphs').put(g); });
            (mindflowItems || []).forEach((it) => tx.objectStore('mindflow_items').put(it));
            (mindflowThemes || []).forEach((th) => tx.objectStore('mindflow_themes').put(th));
            (ctlFolders || []).forEach((cf, i) => { if (cf.order === undefined) cf.order = i; tx.objectStore('ctl_folders').put(cf); });
            (ctlDocs || []).forEach((cd, i) => { if (cd.order === undefined) cd.order = i; tx.objectStore('ctl_docs').put(cd); });
            (lorenetRecords || []).forEach((lr) => tx.objectStore('lorenet_records').put(lr));
            (mediaItems || []).forEach((m) => tx.objectStore('media').put({ id: m.id, blob: m.blob, name: m.name || '', mimeType: m.mimeType || m.blob.type || 'application/octet-stream', size: m.blob.size || 0, createdAt: m.createdAt || Date.now() }));
            await txDone(tx);
        },

        async replaceCoreAllOUs({ coreOUs, globalAbbr, legacyKeywords, globalStickers, globalGlossary, folders, graphs, mindflowItems, mindflowThemes, ctlFolders, ctlDocs, lorenetRecords, mediaItems }) {
            const existingOUs = await this.getAllOUs();
            const existingFolders = await this.getAllFolders();
            const existingGraphs = await this.getAllGraphs();
            const ouMap = new Map(existingOUs.map((o) => [o.id, o]));
            const folderUiMap = new Map(existingFolders.map((f) => [f.id, { icon: f.icon || '', fileBg: f.fileBg || '', fileOverlayColor: f.fileOverlayColor || '#ffffff', fileOverlayOpacity: f.fileOverlayOpacity ?? 0.75 }]));
            const graphUiMap = new Map(existingGraphs.map((g) => [g.id, { thumb: g.thumb || '' }]));

            const db = await openDB();
            const stores = ['settings', 'ous', 'folders', 'graphs', 'mindflow_items', 'mindflow_themes', 'ctl_folders', 'ctl_docs', 'lorenet_records', 'media'];
            const tx = db.transaction(stores, 'readwrite');
            ['ous', 'folders', 'graphs', 'mindflow_items', 'mindflow_themes', 'ctl_folders', 'ctl_docs', 'lorenet_records'].forEach((s) => tx.objectStore(s).clear());
            if (Array.isArray(globalAbbr)) tx.objectStore('settings').put({ key: 'globalAbbr', value: globalAbbr });
            else if (globalGlossary?.abbr) tx.objectStore('settings').put({ key: 'globalAbbr', value: globalGlossary.abbr });
            if (Array.isArray(legacyKeywords)) tx.objectStore('settings').put({ key: 'legacyKeywords', value: legacyKeywords });
            if (Array.isArray(globalStickers)) tx.objectStore('settings').put({ key: 'globalStickers', value: globalStickers });
            else if (globalGlossary?.kw?.length) tx.objectStore('settings').put({ key: 'legacyKeywords', value: globalGlossary.kw });
            if (Array.isArray(globalStickers)) tx.objectStore('settings').put({ key: 'globalStickers', value: globalStickers });

            (coreOUs || []).forEach((co, idx) => {
                const prev = ouMap.get(co.id);
                tx.objectStore('ous').put(MigrationEngine.normalizeOU({
                    id: co.id, name: co.name, order: co.order ?? idx,
                    pinned: prev ? prev.pinned : (co.pinned ?? idx < 20),
                    icon: prev ? prev.icon : '',
                    hubConfig: prev ? prev.hubConfig : undefined,
                    mindgraphSettings: prev ? prev.mindgraphSettings : undefined,
                    mindflowUI: prev ? prev.mindflowUI : undefined,
                    glossary: co.glossary || (prev ? prev.glossary : { abbr: [], kw: [] }),
                    lorenetMeta: co.lorenetMeta || (prev ? prev.lorenetMeta : {}),
                    createdAt: co.createdAt || prev?.createdAt || Date.now(),
                    updatedAt: co.updatedAt || Date.now()
                }, idx));
            });

            (folders || []).forEach((f, i) => tx.objectStore('folders').put(Object.assign({}, f, folderUiMap.get(f.id) || { icon: '', fileBg: '', fileOverlayColor: '#ffffff', fileOverlayOpacity: 0.75 }, { order: f.order ?? i })));
            (graphs || []).forEach((g, i) => tx.objectStore('graphs').put(Object.assign({}, g, graphUiMap.get(g.id) || { thumb: '' }, { order: g.order ?? i })));
            (mindflowItems || []).forEach((it) => tx.objectStore('mindflow_items').put(it));
            (mindflowThemes || []).forEach((th) => tx.objectStore('mindflow_themes').put(th));
            (ctlFolders || []).forEach((cf, i) => tx.objectStore('ctl_folders').put(Object.assign({}, cf, { order: cf.order ?? i })));
            (ctlDocs || []).forEach((cd, i) => tx.objectStore('ctl_docs').put(Object.assign({}, cd, { order: cd.order ?? i })));
            (lorenetRecords || []).forEach((lr) => tx.objectStore('lorenet_records').put(lr));
            (mediaItems || []).forEach((m) => tx.objectStore('media').put({ id: m.id, blob: m.blob, name: m.name || '', mimeType: m.mimeType || m.blob.type || 'application/octet-stream', size: m.blob.size || 0, createdAt: m.createdAt || Date.now() }));
            await txDone(tx);
        },

        async replaceMindgraphCoreForOU(ouId, { folders, graphs, glossary, mediaItems, preserveLocalUI = true }) {
            const existingFolders = preserveLocalUI ? await this.getFoldersByOU(ouId) : [];
            const existingGraphs = preserveLocalUI ? await this.getGraphsByOU(ouId) : [];
            const folderUiMap = new Map(existingFolders.map((f) => [f.id, { icon: f.icon || '', fileBg: f.fileBg || '', fileOverlayColor: f.fileOverlayColor || '#ffffff', fileOverlayOpacity: f.fileOverlayOpacity ?? 0.75 }]));
            const graphUiMap = new Map(existingGraphs.map((g) => [g.id, { thumb: g.thumb || '' }]));
            const ouRec = await this.getOU(ouId);

            const db = await openDB();
            const tx = db.transaction(['folders', 'graphs', 'ous', 'settings', 'media'], 'readwrite');
            await deleteByIndexInTx(tx.objectStore('folders'), 'ouId', ouId);
            await deleteByIndexInTx(tx.objectStore('graphs'), 'ouId', ouId);

            (folders || []).forEach((f, idx) => {
                const ui = preserveLocalUI ? (folderUiMap.get(f.id) || { icon: '', fileBg: '', fileOverlayColor: '#ffffff', fileOverlayOpacity: 0.75 }) : { icon: f.icon || '', fileBg: f.fileBg || '', fileOverlayColor: f.fileOverlayColor || '#ffffff', fileOverlayOpacity: f.fileOverlayOpacity ?? 0.75 };
                tx.objectStore('folders').put({ id: f.id, ouId, name: f.name || 'Không tên', order: f.order ?? idx, updatedAt: f.updatedAt || Date.now(), ...ui });
            });
            (graphs || []).forEach((g, idx) => {
                const ui = preserveLocalUI ? (graphUiMap.get(g.id) || { thumb: '' }) : { thumb: g.thumb || '' };
                tx.objectStore('graphs').put({ id: g.id, ouId, folderId: g.folderId, name: g.name || 'Không tên', order: g.order ?? idx, updatedAt: g.updatedAt || Date.now(), nodes: g.nodes || {}, edges: g.edges || [], subgraphs: g.subgraphs || {}, ...ui });
            });
            if (glossary?.abbr) { tx.objectStore('settings').put({ key: 'globalAbbr', value: glossary.abbr }); }
            if (glossary?.kw?.length) { tx.objectStore('settings').put({ key: 'legacyKeywords', value: glossary.kw }); }
            (mediaItems || []).forEach((m) => tx.objectStore('media').put({ id: m.id, blob: m.blob, name: m.name || '', mimeType: m.mimeType || m.blob.type || 'application/octet-stream', size: m.blob.size || 0, createdAt: m.createdAt || Date.now() }));
            await txDone(tx);
        },

        async replaceMindflowCoreForOU(ouId, { items, themes, mediaItems }) {
            const db = await openDB();
            const tx = db.transaction(['mindflow_items', 'mindflow_themes', 'media'], 'readwrite');
            await deleteByIndexInTx(tx.objectStore('mindflow_items'), 'ouId', ouId);
            await deleteByIndexInTx(tx.objectStore('mindflow_themes'), 'ouId', ouId);

            const targetHlId = 'theme_hl_' + ouId;
            const hlIdAliases = new Set();
            let hasHlTheme = false;

            (themes || []).forEach((th) => {
                const copy = Object.assign({}, th, { ouId });
                if (copy.isSystemHighlight) { hlIdAliases.add(copy.id); copy.id = targetHlId; copy.name = 'Highlight'; hasHlTheme = true; }
                tx.objectStore('mindflow_themes').put(copy);
            });
            if (!hasHlTheme) {
                tx.objectStore('mindflow_themes').put({ id: targetHlId, ouId, name: 'Highlight', isSystemHighlight: true, aliases: [], coreTitle: 'Highlight — Core', coreComponents: [], coreContent: '', createdAt: Date.now(), updatedAt: Date.now() });
            }
            (items || []).forEach((it) => {
                const copy = Object.assign({}, it, { ouId });
                copy.themeIds = (copy.themeIds || []).map((tid) => hlIdAliases.has(tid) ? targetHlId : tid);
                if (copy.highlighted && !copy.themeIds.includes(targetHlId)) copy.themeIds.push(targetHlId);
                tx.objectStore('mindflow_items').put(copy);
            });
            (mediaItems || []).forEach((m) => tx.objectStore('media').put({ id: m.id, blob: m.blob, name: m.name || '', mimeType: m.mimeType || m.blob.type || 'application/octet-stream', size: m.blob.size || 0, createdAt: m.createdAt || Date.now() }));
            await txDone(tx);
        },

        async replaceCtlCoreForOU(ouId, { folders, docs, mediaItems }) {
            const db = await openDB();
            const tx = db.transaction(['ctl_folders', 'ctl_docs', 'media'], 'readwrite');
            await deleteByIndexInTx(tx.objectStore('ctl_folders'), 'ouId', ouId);
            await deleteByIndexInTx(tx.objectStore('ctl_docs'), 'ouId', ouId);
            (folders || []).forEach((f, i) => tx.objectStore('ctl_folders').put(Object.assign({}, f, { ouId, order: f.order ?? i })));
            (docs || []).forEach((d, i) => tx.objectStore('ctl_docs').put(Object.assign({}, d, { ouId, order: d.order ?? i })));
            (mediaItems || []).forEach((m) => tx.objectStore('media').put({ id: m.id, blob: m.blob, name: m.name || '', mimeType: m.mimeType || m.blob.type || 'application/octet-stream', size: m.blob.size || 0, createdAt: m.createdAt || Date.now() }));
            await txDone(tx);
        },

        async replaceLorenetCoreForOU(ouId, { records, meta, mediaItems }) {
            const ouRec = await this.getOU(ouId);
            const db = await openDB();
            const tx = db.transaction(['lorenet_records', 'ous', 'media'], 'readwrite');
            await deleteByIndexInTx(tx.objectStore('lorenet_records'), 'ouId', ouId);
            (records || []).forEach((r) => tx.objectStore('lorenet_records').put(Object.assign({}, r, { ouId })));
            if (ouRec && meta !== undefined) { ouRec.lorenetMeta = meta; ouRec.updatedAt = Date.now(); tx.objectStore('ous').put(ouRec); }
            (mediaItems || []).forEach((m) => tx.objectStore('media').put({ id: m.id, blob: m.blob, name: m.name || '', mimeType: m.mimeType || m.blob.type || 'application/octet-stream', size: m.blob.size || 0, createdAt: m.createdAt || Date.now() }));
            await txDone(tx);
        },

        async getStorageStatus() {
            let usage = null, quota = null, persisted = null;
            try {
                if (navigator.storage?.estimate) { const est = await navigator.storage.estimate(); usage = est.usage ?? null; quota = est.quota ?? null; }
                if (navigator.storage?.persisted) persisted = await navigator.storage.persisted();
            } catch (_) {}
            return { usage, quota, persisted };
        },
        async requestPersistence() {
            try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch (_) {}
            return false;
        }
    };

    global.MindGraphDB = MindGraphDB;
})(window);
