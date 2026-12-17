/* =========================================================
   backup.js - Hệ thống Sao lưu & Khôi phục Đa tầng (.zip)
   - Full Web Backup (Giao diện + Toàn bộ 3 mô-đun + Media)
   - Core-only Backup cho từng chuyên mục (KHÔNG gồm giao diện):
       + Mindgraph Core: Thư mục + Đồ thị + Nội dung node (+ tùy chọn Từ điển) + Ảnh trong node
       + Mindflow Core:  Nội dung Mindflow + Tags + Ảnh trong nội dung
       + Lorenet Core:   Dữ liệu Lorenet + Meta + Ảnh trong nội dung
   - Tương thích ngược với v1 (.json Base64) và v2 (.zip)
   ========================================================= */
(function (global) {
    function getTimestamp() {
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
    }

    function triggerDownloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    async function collectMediaEntriesForIds(mediaIdSet) {
        const allMedia = await MindGraphDB.getAllMedia();
        const entries = [];
        const mediaMeta = [];
        for (const item of allMedia) {
            if (mediaIdSet !== null && !mediaIdSet.has(item.id)) continue;
            const buf = await item.blob.arrayBuffer();
            entries.push({ name: 'media/' + item.id, data: new Uint8Array(buf) });
            mediaMeta.push({
                id: item.id,
                mimeType: item.mimeType || item.blob.type || 'application/octet-stream',
                size: item.blob.size || 0,
                createdAt: item.createdAt || Date.now()
            });
        }
        return { entries, mediaMeta };
    }

    async function buildAndDownloadZip(backupType, includesUI, dataPayload, mediaIdSet, filenamePrefix, stats) {
        if (typeof global.flushPendingSaves === 'function') {
            await global.flushPendingSaves();
        }
        const { entries: mediaEntries, mediaMeta } = await collectMediaEntriesForIds(mediaIdSet);

        const manifest = {
            app: 'MindHub',
            formatVersion: MigrationEngine.CURRENT_FORMAT_VERSION,
            backupType,
            exportedAt: Date.now(),
            schemas: MigrationEngine.CURRENT_SCHEMAS,
            includesUI,
            stats: Object.assign({}, stats, { mediaCount: mediaMeta.length })
        };

        const fullData = Object.assign({}, dataPayload, { mediaMeta });
        const encoder = new TextEncoder();
        const zipEntries = [
            { name: 'backup-manifest.json', data: encoder.encode(JSON.stringify(manifest, null, 2)) },
            { name: 'data.json', data: encoder.encode(JSON.stringify(fullData, null, 2)) },
            ...mediaEntries
        ];

        const zipBlob = ZipUtils.createZipBlob(zipEntries);
        triggerDownloadBlob(zipBlob, `${filenamePrefix}_${getTimestamp()}.zip`);
        return { size: zipBlob.size, stats: manifest.stats };
    }

    // 1. SAO LƯU TOÀN BỘ WEB (Giao diện + 3 mô-đun)
    async function exportFullWebBackup() {
        const [
            homeConfig,
            mindgraphSettings,
            glossary,
            folders,
            graphs,
            mindflowItems,
            mindflowTags,
            lorenetRecords,
            lorenetMeta
        ] = await Promise.all([
            MindGraphDB.getSetting('homeConfig', MigrationEngine.DEFAULT_HOME_CONFIG),
            MindGraphDB.getSetting('appSettings', MigrationEngine.DEFAULT_MG_SETTINGS),
            MindGraphDB.getSetting('glossary', { abbr: [], kw: [] }),
            MindGraphDB.getAllFolders(),
            MindGraphDB.getAllGraphs(),
            MindGraphDB.getAllMindflowItems(),
            MindGraphDB.getAllMindflowTags(),
            MindGraphDB.getAllLorenetRecords(),
            MindGraphDB.getSetting('lorenetMeta', {})
        ]);

        const payload = {
            homeConfig: MigrationEngine.normalizeHomeConfig(homeConfig),
            mindgraphSettings: MigrationEngine.normalizeMindgraphSettings(mindgraphSettings),
            glossary: MigrationEngine.normalizeGlossary(glossary),
            mindgraph: { folders, graphs },
            mindflow: { items: mindflowItems, tags: mindflowTags },
            lorenet: { records: lorenetRecords, meta: lorenetMeta }
        };

        const referencedIds = MigrationEngine.extractMediaIdsDeep(payload);
        return await buildAndDownloadZip(
            'full-web',
            true,
            payload,
            referencedIds,
            'MindHub_FullBackup',
            {
                folders: folders.length,
                graphs: graphs.length,
                mindflowItems: mindflowItems.length,
                mindflowTags: mindflowTags.length,
                lorenetRecords: lorenetRecords.length
            }
        );
    }

    // 2. SAO LƯU CỐT LÕI MINDGRAPH (KHÔNG giao diện)
    async function exportMindgraphCoreBackup(includeGlossary = true) {
        const [folders, graphs, glossary] = await Promise.all([
            MindGraphDB.getAllFolders(),
            MindGraphDB.getAllGraphs(),
            includeGlossary ? MindGraphDB.getSetting('glossary', { abbr: [], kw: [] }) : Promise.resolve(null)
        ]);

        const coreFolders = folders.map((f, i) => MigrationEngine.stripFolderToCore(f, i));
        const coreGraphs  = graphs.map((g, i) => MigrationEngine.stripGraphToCore(g, i));
        const payload = {
            folders: coreFolders,
            graphs: coreGraphs
        };
        if (includeGlossary && glossary) {
            payload.glossary = MigrationEngine.normalizeGlossary(glossary);
        }

        // Chỉ gom các ảnh thực sự nằm trong nội dung node của Mindgraph
        const referencedIds = MigrationEngine.extractMediaIdsDeep(coreGraphs);
        return await buildAndDownloadZip(
            'core-mindgraph',
            false,
            payload,
            referencedIds,
            'Mindgraph_CoreBackup',
            {
                folders: coreFolders.length,
                graphs: coreGraphs.length,
                includesGlossary: Boolean(includeGlossary)
            }
        );
    }

    // 3. SAO LƯU CỐT LÕI MINDFLOW (KHÔNG giao diện)
    async function exportMindflowCoreBackup() {
        const [items, tags] = await Promise.all([
            MindGraphDB.getAllMindflowItems(),
            MindGraphDB.getAllMindflowTags()
        ]);

        const payload = { items, tags };
        const referencedIds = MigrationEngine.extractMediaIdsDeep(payload);
        return await buildAndDownloadZip(
            'core-mindflow',
            false,
            payload,
            referencedIds,
            'Mindflow_CoreBackup',
            {
                mindflowItems: items.length,
                mindflowTags: tags.length
            }
        );
    }

    // 4. SAO LƯU CỐT LÕI LORENET (KHÔNG giao diện)
    async function exportLorenetCoreBackup() {
        const [records, meta] = await Promise.all([
            MindGraphDB.getAllLorenetRecords(),
            MindGraphDB.getSetting('lorenetMeta', {})
        ]);

        const payload = { records, meta };
        const referencedIds = MigrationEngine.extractMediaIdsDeep(payload);
        return await buildAndDownloadZip(
            'core-lorenet',
            false,
            payload,
            referencedIds,
            'Lorenet_CoreBackup',
            {
                lorenetRecords: records.length
            }
        );
    }

    // 5. ĐỌC & PHÂN TÍCH FILE KHÔI PHỤC (Chưa ghi DB để hiển thị xác nhận an toàn)
    async function inspectBackupFile(file) {
        const buf = await file.arrayBuffer();
        const header = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
        const isZip = header[0] === 0x50 && header[1] === 0x4B;
        const decoder = new TextDecoder('utf-8');

        if (!isZip) {
            const raw = JSON.parse(decoder.decode(buf));
            return MigrationEngine.convertLegacyV1Json(raw);
        }

        const filesMap = await ZipUtils.parseZipArrayBuffer(buf);
        const dataBytes = filesMap.get('data.json');
        if (!dataBytes) throw new Error('File ZIP thiếu data.json!');
        const data = JSON.parse(decoder.decode(dataBytes));

        let manifest = null;
        if (filesMap.has('backup-manifest.json')) {
            manifest = JSON.parse(decoder.decode(filesMap.get('backup-manifest.json')));
        }

        const metaMap = new Map();
        (data.mediaMeta || []).forEach((m) => metaMap.set(m.id, m));

        const mediaItems = [];
        filesMap.forEach((bytes, path) => {
            if (path.startsWith('media/')) {
                const id = path.slice(6);
                const meta = metaMap.get(id) || {};
                const mime = meta.mimeType || 'image/webp';
                mediaItems.push({
                    id,
                    blob: new Blob([bytes], { type: mime }),
                    mimeType: mime,
                    createdAt: meta.createdAt || Date.now()
                });
            }
        });

        return MigrationEngine.normalizeIncomingBackup({ manifest, data, mediaItems });
    }

    function describeBackupSummary(parsed) {
        const t = parsed.backupType;
        if (t === 'full-web') {
            return {
                label: 'Toàn bộ Web (Gồm Giao diện + 3 Chuyên mục)',
                warning: 'Sẽ GHI ĐÈ toàn bộ trang chủ, giao diện và dữ liệu của cả 3 mục Mindgraph, Mindflow, Lorenet.',
                details: `• Mindgraph: ${parsed.folders.length} thư mục, ${parsed.graphs.length} đồ thị\n• Mindflow: ${parsed.mindflowItems.length} mục, ${parsed.mindflowTags.length} tag\n• Lorenet: ${parsed.lorenetRecords.length} bản ghi\n• Hình ảnh kèm theo: ${parsed.mediaItems.length} ảnh`
            };
        }
        if (t === 'core-mindgraph') {
            return {
                label: 'Cốt lõi Mindgraph (Chỉ nội dung, KHÔNG gồm giao diện)',
                warning: 'Chỉ thay thế Thư mục & Đồ thị trong Mindgraph. GIỮ NGUYÊN trang chủ, giao diện, màu nền, Mindflow và Lorenet.',
                details: `• ${parsed.folders.length} thư mục, ${parsed.graphs.length} đồ thị\n• Từ điển đi kèm: ${parsed.glossary ? 'Có' : 'Không'}\n• Ảnh nội dung node: ${parsed.mediaItems.length} ảnh`
            };
        }
        if (t === 'core-mindflow') {
            return {
                label: 'Cốt lõi Mindflow (Chỉ nội dung & Tag, KHÔNG gồm giao diện)',
                warning: 'Chỉ thay thế dữ liệu Mindflow & Tags. GIỮ NGUYÊN trang chủ, giao diện, Mindgraph và Lorenet.',
                details: `• ${parsed.mindflowItems.length} nội dung Mindflow\n• ${parsed.mindflowTags.length} tag\n• Ảnh kèm theo: ${parsed.mediaItems.length} ảnh`
            };
        }
        if (t === 'core-lorenet') {
            return {
                label: 'Cốt lõi Lorenet (Chỉ nội dung, KHÔNG gồm giao diện)',
                warning: 'Chỉ thay thế dữ liệu Lorenet. GIỮ NGUYÊN trang chủ, giao diện, Mindgraph và Mindflow.',
                details: `• ${parsed.lorenetRecords.length} bản ghi Lorenet\n• Ảnh kèm theo: ${parsed.mediaItems.length} ảnh`
            };
        }
        if (t === 'legacy-v1-mindgraph' || t === 'legacy-v2-mindgraph') {
            return {
                label: `Bản sao lưu Mindgraph thế hệ cũ (v${parsed.sourceVersion})`,
                warning: 'Sẽ nạp dữ liệu Mindgraph từ bản cũ vào mục Mindgraph (GIỮ NGUYÊN Trang chủ, Mindflow và Lorenet).',
                details: `• ${parsed.folders.length} thư mục, ${parsed.graphs.length} đồ thị\n• Ảnh đã chuyển đổi: ${parsed.mediaItems.length} ảnh`
            };
        }
        return { label: t, warning: '', details: '' };
    }

    // 6. THỰC THI KHÔI PHỤC VÀO INDEXEDDB (Đảm bảo tính nguyên tử & cách ly chuyên mục)
    async function applyParsedBackup(parsed, expectedScope = 'any') {
        const t = parsed.backupType;

        // Chặn nhầm lẫn khi người dùng bấm nút khôi phục riêng của một mô-đun
        if (expectedScope === 'core-mindgraph' && !['core-mindgraph', 'legacy-v1-mindgraph', 'legacy-v2-mindgraph'].includes(t)) {
            throw new Error(`File này thuộc loại "${describeBackupSummary(parsed).label}", không phải bản sao lưu riêng của Mindgraph.`);
        }
        if (expectedScope === 'core-mindflow' && t !== 'core-mindflow') {
            throw new Error(`File này thuộc loại "${describeBackupSummary(parsed).label}", không phải bản sao lưu riêng của Mindflow.`);
        }
        if (expectedScope === 'core-lorenet' && t !== 'core-lorenet') {
            throw new Error(`File này thuộc loại "${describeBackupSummary(parsed).label}", không phải bản sao lưu riêng của Lorenet.`);
        }
        if (expectedScope === 'full-web' && t !== 'full-web') {
            throw new Error(`File này là "${describeBackupSummary(parsed).label}". Hãy dùng nút Khôi phục tương ứng hoặc nút "Khôi phục Thông minh".`);
        }

        if (t === 'full-web') {
            await MindGraphDB.replaceFullWeb({
                homeConfig: parsed.homeConfig,
                mindgraphSettings: parsed.mindgraphSettings,
                glossary: parsed.glossary,
                folders: parsed.folders,
                graphs: parsed.graphs,
                mindflowItems: parsed.mindflowItems,
                mindflowTags: parsed.mindflowTags,
                lorenetRecords: parsed.lorenetRecords,
                lorenetMeta: parsed.lorenetMeta,
                mediaItems: parsed.mediaItems
            });
            return;
        }

        if (t === 'core-mindgraph') {
            await MindGraphDB.replaceMindgraphCore({
                folders: parsed.folders,
                graphs: parsed.graphs,
                glossary: parsed.glossary,
                mediaItems: parsed.mediaItems,
                preserveLocalUI: true
            });
            return;
        }

        if (t === 'legacy-v1-mindgraph' || t === 'legacy-v2-mindgraph') {
            // Với bản cũ v1/v2: giữ nguyên Home, Mindflow, Lorenet; chỉ thay Mindgraph + settings Mindgraph
            await MindGraphDB.replaceMindgraphCore({
                folders: parsed.folders,
                graphs: parsed.graphs,
                glossary: parsed.glossary,
                mediaItems: parsed.mediaItems,
                preserveLocalUI: false
            });
            if (parsed.mindgraphSettings) {
                await MindGraphDB.setSetting('appSettings', parsed.mindgraphSettings);
            }
            // Khôi phục lại ảnh bìa/nền folder của bản cũ nếu có
            if (parsed.folders.length) await MindGraphDB.putFoldersBulk(parsed.folders);
            if (parsed.graphs.length) await MindGraphDB.putGraphsBulk(parsed.graphs);
            return;
        }

        if (t === 'core-mindflow') {
            await MindGraphDB.replaceMindflowCore({
                items: parsed.mindflowItems,
                tags: parsed.mindflowTags,
                mediaItems: parsed.mediaItems
            });
            return;
        }

        if (t === 'core-lorenet') {
            await MindGraphDB.replaceLorenetCore({
                records: parsed.lorenetRecords,
                meta: parsed.lorenetMeta,
                mediaItems: parsed.mediaItems
            });
            return;
        }
    }

    // 7. QUÉT TOÀN BỘ ẢNH ĐANG ĐƯỢC THAM CHIẾU TRÊN TOÀN WEB (CHO GARBAGE COLLECTION)
    async function collectAllReferencedMediaIds(extraWorkingGraph = null) {
        const used = new Set();
        const [
            homeConfig,
            mgSettings,
            folders,
            graphs,
            mfItems,
            mfTags,
            lnRecords,
            lnMeta,
            clipboard
        ] = await Promise.all([
            MindGraphDB.getSetting('homeConfig', null),
            MindGraphDB.getSetting('appSettings', null),
            MindGraphDB.getAllFolders(),
            MindGraphDB.getAllGraphs(),
            MindGraphDB.getAllMindflowItems(),
            MindGraphDB.getAllMindflowTags(),
            MindGraphDB.getAllLorenetRecords(),
            MindGraphDB.getSetting('lorenetMeta', null),
            MindGraphDB.getSetting('clipboard', null)
        ]);

        MigrationEngine.extractMediaIdsDeep(homeConfig, used);
        MigrationEngine.extractMediaIdsDeep(mgSettings, used);
        MigrationEngine.extractMediaIdsDeep(folders, used);
        MigrationEngine.extractMediaIdsDeep(graphs, used);
        MigrationEngine.extractMediaIdsDeep(mfItems, used);
        MigrationEngine.extractMediaIdsDeep(mfTags, used);
        MigrationEngine.extractMediaIdsDeep(lnRecords, used);
        MigrationEngine.extractMediaIdsDeep(lnMeta, used);
        MigrationEngine.extractMediaIdsDeep(clipboard, used);
        if (extraWorkingGraph) {
            MigrationEngine.extractMediaIdsDeep(extraWorkingGraph, used);
        }
        return used;
    }

    global.BackupManager = {
        exportFullWebBackup,
        exportMindgraphCoreBackup,
        exportMindflowCoreBackup,
        exportLorenetCoreBackup,
        inspectBackupFile,
        describeBackupSummary,
        applyParsedBackup,
        collectAllReferencedMediaIds
    };
})(window);
