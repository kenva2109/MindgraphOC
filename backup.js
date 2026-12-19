/* backup.js - Hệ thống Sao lưu & Khôi phục 3 Tầng (Drive-ready) */
(function (global) {
    function getTimestamp() {
        const now = new Date(), pad = (n) => String(n).padStart(2, '0');
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
    }
    function safeSlug(str) { return (String(str || 'OU').trim().replace(/[\\/:*?"<>|\s]+/g, '_') || 'OU').slice(0, 32); }
    function triggerDownloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    async function collectMediaEntriesForIds(mediaIdSet) {
        const allMedia = await MindGraphDB.getAllMedia();
        const entries = [], mediaMeta = [];
        for (const item of allMedia) {
            if (mediaIdSet !== null && !mediaIdSet.has(item.id)) continue;
            entries.push({ name: 'media/' + item.id, data: new Uint8Array(await item.blob.arrayBuffer()) });
            mediaMeta.push({ id: item.id, name: item.name || '', mimeType: item.mimeType || item.blob.type || 'application/octet-stream', size: item.blob.size || 0, createdAt: item.createdAt || Date.now() });
        }
        return { entries, mediaMeta };
    }

    async function buildZipBlob(backupType, includesUI, dataPayload, mediaIdSet, stats) {
        if (typeof global.flushPendingSaves === 'function') await global.flushPendingSaves();
        const { entries: mediaEntries, mediaMeta } = await collectMediaEntriesForIds(mediaIdSet);
        const manifest = { app: 'MindHub', formatVersion: MigrationEngine.CURRENT_FORMAT_VERSION, backupType, exportedAt: Date.now(), schemas: MigrationEngine.CURRENT_SCHEMAS, includesUI, stats: Object.assign({}, stats, { mediaCount: mediaMeta.length }) };
        const encoder = new TextEncoder();
        const blob = ZipUtils.createZipBlob([
            { name: 'backup-manifest.json', data: encoder.encode(JSON.stringify(manifest, null, 2)) },
            { name: 'data.json', data: encoder.encode(JSON.stringify(Object.assign({}, dataPayload, { mediaMeta }), null, 2)) },
            ...mediaEntries
        ]);
        return { blob, size: blob.size, manifest };
    }

    async function buildAndDownloadZip(backupType, includesUI, dataPayload, mediaIdSet, filenamePrefix, stats) {
        const { blob, size, manifest } = await buildZipBlob(backupType, includesUI, dataPayload, mediaIdSet, stats);
        triggerDownloadBlob(blob, `${filenamePrefix}_${getTimestamp()}.zip`);
        return { size, stats: manifest.stats };
    }

    async function exportFullWebBackup() {
        const [homeConfig, userProfile, globalAbbr, legacyKeywords, globalStickers, ous, folders, graphs, mindflowItems, mindflowThemes, ctlFolders, ctlDocs, lorenetRecords] = await Promise.all([
            MindGraphDB.getSetting('homeConfig', MigrationEngine.DEFAULT_HOME_CONFIG),
            MindGraphDB.getSetting('userProfile', MigrationEngine.DEFAULT_USER_PROFILE),
            MindGraphDB.getSetting('globalAbbr', []),
            MindGraphDB.getSetting('legacyKeywords', []),
            MindGraphDB.getSetting('globalStickers', []),
            MindGraphDB.getAllOUs(), MindGraphDB.getAllFolders(), MindGraphDB.getAllGraphs(),
            MindGraphDB.getAllMindflowItems(), MindGraphDB.getAllMindflowThemes(),
            MindGraphDB.getAllCtlFolders(), MindGraphDB.getAllCtlDocs(), MindGraphDB.getAllLorenetRecords()
        ]);
        const payload = { homeConfig: MigrationEngine.normalizeHomeConfig(homeConfig), userProfile, globalAbbr, legacyKeywords, globalStickers, ous, mindgraph: { folders, graphs }, mindflow: { items: mindflowItems, themes: mindflowThemes }, cometolive: { folders: ctlFolders, docs: ctlDocs }, lorenet: { records: lorenetRecords } };
        return await buildAndDownloadZip('full-web', true, payload, MigrationEngine.extractMediaIdsDeep(payload), 'MindHub_FullBackup', { ous: ous.length, graphs: graphs.length, mindflowItems: mindflowItems.length, ctlDocs: ctlDocs.length, lorenetRecords: lorenetRecords.length });
    }

    async function buildCoreAllBackupBlob() {
        const [globalAbbr, legacyKeywords, globalStickers, ous, folders, graphs, mindflowItems, mindflowThemes, ctlFolders, ctlDocs, lorenetRecords] = await Promise.all([
            MindGraphDB.getSetting('globalAbbr', []),
            MindGraphDB.getSetting('legacyKeywords', []),
            MindGraphDB.getSetting('globalStickers', []),
            MindGraphDB.getAllOUs(), MindGraphDB.getAllFolders(), MindGraphDB.getAllGraphs(),
            MindGraphDB.getAllMindflowItems(), MindGraphDB.getAllMindflowThemes(),
            MindGraphDB.getAllCtlFolders(), MindGraphDB.getAllCtlDocs(), MindGraphDB.getAllLorenetRecords()
        ]);
        const coreOUs = ous.map((o, i) => MigrationEngine.stripOUToCore(o, i));
        const coreFolders = folders.map((f, i) => MigrationEngine.stripFolderToCore(f, i));
        const coreGraphs = graphs.map((g, i) => MigrationEngine.stripGraphToCore(g, i));
        const payload = { globalAbbr, legacyKeywords, globalStickers, ous: coreOUs, mindgraph: { folders: coreFolders, graphs: coreGraphs }, mindflow: { items: mindflowItems, themes: mindflowThemes }, cometolive: { folders: ctlFolders, docs: ctlDocs }, lorenet: { records: lorenetRecords } };
        return await buildZipBlob('core-all', false, payload, MigrationEngine.extractMediaIdsDeep(payload), { ous: coreOUs.length, graphs: coreGraphs.length, mindflowItems: mindflowItems.length, ctlDocs: ctlDocs.length, lorenetRecords: lorenetRecords.length });
    }

    async function exportCoreAllBackup() {
        const { blob, size, manifest } = await buildCoreAllBackupBlob();
        triggerDownloadBlob(blob, `MindHub_CoreAllOUs_${getTimestamp()}.zip`);
        return { size, stats: manifest.stats };
    }

    async function exportOUCoreBackup(ouId) {
        const ou = await MindGraphDB.getOU(ouId);
        if (!ou) throw new Error('Không tìm thấy OU để sao lưu.');
        const [folders, graphs, mfItems, mfThemes, ctlFolders, ctlDocs, lnRecords] = await Promise.all([
            MindGraphDB.getFoldersByOU(ouId), MindGraphDB.getGraphsByOU(ouId),
            MindGraphDB.getMindflowItemsByOU(ouId), MindGraphDB.getMindflowThemesByOU(ouId),
            MindGraphDB.getCtlFoldersByOU(ouId), MindGraphDB.getCtlDocsByOU(ouId), MindGraphDB.getLorenetRecordsByOU(ouId)
        ]);
        const payload = { ouName: ou.name, glossary: MigrationEngine.normalizeGlossary(ou.glossary), mindgraph: { folders: folders.map((f, i) => MigrationEngine.stripFolderToCore(f, i)), graphs: graphs.map((g, i) => MigrationEngine.stripGraphToCore(g, i)) }, mindflow: { items: mfItems, themes: mfThemes }, cometolive: { folders: ctlFolders, docs: ctlDocs }, lorenet: { records: lnRecords, meta: ou.lorenetMeta || {} } };
        return await buildAndDownloadZip('core-ou', false, payload, MigrationEngine.extractMediaIdsDeep(payload), `OU_${safeSlug(ou.name)}_CoreBackup`, { graphs: graphs.length, mindflowItems: mfItems.length, mindflowThemes: mfThemes.length, ctlDocs: ctlDocs.length, lorenetRecords: lnRecords.length });
    }

    async function exportMindgraphCoreBackup(ouId, includeGlossary = true) {
        const ou = await MindGraphDB.getOU(ouId);
        const [folders, graphs] = await Promise.all([MindGraphDB.getFoldersByOU(ouId), MindGraphDB.getGraphsByOU(ouId)]);
        const coreFolders = folders.map((f, i) => MigrationEngine.stripFolderToCore(f, i));
        const coreGraphs = graphs.map((g, i) => MigrationEngine.stripGraphToCore(g, i));
        const payload = { folders: coreFolders, graphs: coreGraphs };
        if (includeGlossary) payload.glossary = { abbr: await MindGraphDB.getSetting('globalAbbr', []), kw: [] };
        return await buildAndDownloadZip('core-mindgraph', false, payload, MigrationEngine.extractMediaIdsDeep(coreGraphs), `Mindgraph_${safeSlug(ou?.name)}_Core`, { folders: coreFolders.length, graphs: coreGraphs.length });
    }

    async function exportMindflowCoreBackup(ouId) {
        const ou = await MindGraphDB.getOU(ouId);
        const [items, themes] = await Promise.all([MindGraphDB.getMindflowItemsByOU(ouId), MindGraphDB.getMindflowThemesByOU(ouId)]);
        const payload = { items, themes };
        return await buildAndDownloadZip('core-mindflow', false, payload, MigrationEngine.extractMediaIdsDeep(payload), `Mindflow_${safeSlug(ou?.name)}_Core`, { items: items.length, themes: themes.length });
    }

    async function exportCtlCoreBackup(ouId) {
        const ou = await MindGraphDB.getOU(ouId);
        const [folders, docs] = await Promise.all([MindGraphDB.getCtlFoldersByOU(ouId), MindGraphDB.getCtlDocsByOU(ouId)]);
        const payload = { folders, docs };
        return await buildAndDownloadZip('core-cometolive', false, payload, MigrationEngine.extractMediaIdsDeep(payload), `ComeToLive_${safeSlug(ou?.name)}_Core`, { folders: folders.length, docs: docs.length });
    }

    async function exportLorenetCoreBackup(ouId) {
        const ou = await MindGraphDB.getOU(ouId);
        const records = await MindGraphDB.getLorenetRecordsByOU(ouId);
        const payload = { records, meta: ou?.lorenetMeta || {} };
        return await buildAndDownloadZip('core-lorenet', false, payload, MigrationEngine.extractMediaIdsDeep(payload), `Lorenet_${safeSlug(ou?.name)}_Core`, { records: records.length });
    }

    async function inspectBackupFile(file) {
        const buf = await file.arrayBuffer();
        const header = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
        const decoder = new TextDecoder('utf-8');
        if (!(header[0] === 0x50 && header[1] === 0x4B)) return MigrationEngine.convertLegacyV1Json(JSON.parse(decoder.decode(buf)));

        const filesMap = await ZipUtils.parseZipArrayBuffer(buf);
        const dataBytes = filesMap.get('data.json');
        if (!dataBytes) throw new Error('File ZIP thiếu data.json!');
        const data = JSON.parse(decoder.decode(dataBytes));
        const manifest = filesMap.has('backup-manifest.json') ? JSON.parse(decoder.decode(filesMap.get('backup-manifest.json'))) : null;
        const metaMap = new Map((data.mediaMeta || []).map((m) => [m.id, m]));
        const mediaItems = [];
        filesMap.forEach((bytes, path) => {
            if (path.startsWith('media/')) {
                const id = path.slice(6), meta = metaMap.get(id) || {}, mime = meta.mimeType || 'application/octet-stream';
                mediaItems.push({ id, name: meta.name || '', blob: new Blob([bytes], { type: mime }), mimeType: mime, createdAt: meta.createdAt || Date.now() });
            }
        });
        return MigrationEngine.normalizeIncomingBackup({ manifest, data, mediaItems });
    }

    function describeBackupSummary(parsed, targetOuName = '') {
        const t = parsed.backupType, ouSuffix = targetOuName ? ` vào OU "${targetOuName}"` : '';
        if (t === 'full-web') return { label: `Toàn bộ Web (v${parsed.sourceVersion})`, warning: 'Sẽ GHI ĐÈ toàn bộ Trang chủ, giao diện và mọi OU trên máy này.', details: `• Số OU: ${parsed.ous.length}\n• Mindgraph: ${parsed.folders.length} thư mục, ${parsed.graphs.length} đồ thị\n• Mindflow: ${parsed.mindflowItems.length} tin nhắn, ${parsed.mindflowThemes.length} theme\n• Come to live: ${parsed.ctlFolders.length} thư mục, ${parsed.ctlDocs.length} tài liệu\n• Lorenet: ${parsed.lorenetRecords.length} bản ghi\n• Tệp/Ảnh: ${parsed.mediaItems.length}` };
        if (t === 'core-all') return { label: 'Cốt lõi Toàn bộ các OU (Không giao diện)', warning: 'Thay thế dữ liệu cốt lõi mọi OU. GIỮ NGUYÊN giao diện trên máy này.', details: `• Số OU: ${parsed.coreOUs.length}\n• Mindgraph: ${parsed.graphs.length} đồ thị\n• Mindflow: ${parsed.mindflowItems.length} tin nhắn, ${parsed.mindflowThemes.length} theme\n• Come to live: ${parsed.ctlDocs.length} tài liệu\n• Lorenet: ${parsed.lorenetRecords.length} bản ghi\n• Ảnh/Tệp: ${parsed.mediaItems.length}` };
        if (t === 'core-ou') return { label: `Cốt lõi trọn gói 1 OU ("${parsed.ouName}")`, warning: `Thay thế dữ liệu 4 chuyên mục${ouSuffix}. GIỮ NGUYÊN giao diện và các OU khác.`, details: `• Mindgraph: ${parsed.graphs.length} đồ thị\n• Mindflow: ${parsed.mindflowItems.length} tin, ${parsed.mindflowThemes.length} theme\n• Come to live: ${parsed.ctlDocs.length} tài liệu\n• Lorenet: ${parsed.lorenetRecords.length} bản ghi\n• Ảnh/Tệp: ${parsed.mediaItems.length}` };
        if (t === 'core-mindgraph') return { label: 'Cốt lõi Mindgraph (Không giao diện)', warning: `Chỉ thay thế Mindgraph${ouSuffix}.`, details: `• ${parsed.folders.length} thư mục, ${parsed.graphs.length} đồ thị\n• Từ điển: ${parsed.glossary ? 'Có' : 'Không'}\n• Ảnh nội dung: ${parsed.mediaItems.length}` };
        if (t === 'core-mindflow') return { label: 'Cốt lõi Mindflow (Không giao diện)', warning: `Chỉ thay thế Rootflow, Lịch sử & Theme/Core${ouSuffix}.`, details: `• ${parsed.mindflowItems.length} tin nhắn\n• ${parsed.mindflowThemes.length} Theme (+ Core)\n• Ảnh/Tệp: ${parsed.mediaItems.length}` };
        if (t === 'core-cometolive') return { label: 'Cốt lõi Come to live (Không giao diện)', warning: `Chỉ thay thế Come to live${ouSuffix}.`, details: `• ${parsed.ctlFolders.length} thư mục, ${parsed.ctlDocs.length} tài liệu\n• Ảnh: ${parsed.mediaItems.length}` };
        if (t === 'core-lorenet') return { label: 'Cốt lõi Lorenet (Không giao diện)', warning: `Chỉ thay thế Lorenet${ouSuffix}.`, details: `• ${parsed.lorenetRecords.length} bản ghi\n• Tệp/Ảnh: ${parsed.mediaItems.length}` };
        if (t === 'legacy-v1-mindgraph' || t === 'legacy-v2-mindgraph') return { label: `Mindgraph cũ (v${parsed.sourceVersion})`, warning: `Nạp dữ liệu Mindgraph bản cũ${ouSuffix}.`, details: `• ${parsed.folders.length} thư mục, ${parsed.graphs.length} đồ thị\n• Ảnh: ${parsed.mediaItems.length}` };
        return { label: t, warning: '', details: '' };
    }

    async function applyParsedBackup(parsed, expectedScope = 'any', targetOuId = null) {
        const t = parsed.backupType;
        if (expectedScope === 'core-all' && t !== 'core-all') throw new Error('Sai loại gói (cần Cốt lõi Toàn bộ các OU).');
        if (expectedScope === 'core-ou' && t !== 'core-ou') throw new Error('Sai loại gói (cần Cốt lõi 1 OU).');
        if (expectedScope === 'core-mindgraph' && !['core-mindgraph', 'legacy-v1-mindgraph', 'legacy-v2-mindgraph'].includes(t)) throw new Error('Sai loại gói (cần Cốt lõi Mindgraph).');
        if (expectedScope === 'core-mindflow' && t !== 'core-mindflow') throw new Error('Sai loại gói (cần Cốt lõi Mindflow).');
        if (expectedScope === 'core-cometolive' && t !== 'core-cometolive') throw new Error('Sai loại gói (cần Cốt lõi Come to live).');
        if (expectedScope === 'core-lorenet' && t !== 'core-lorenet') throw new Error('Sai loại gói (cần Cốt lõi Lorenet).');

        if (t === 'full-web') { await MindGraphDB.replaceFullWeb(parsed); return; }
        if (t === 'core-all') { await MindGraphDB.replaceCoreAllOUs(parsed); return; }

        const ouId = targetOuId || (await MindGraphDB.getAllOUs())[0]?.id;
        if (!ouId) throw new Error('Chưa có OU đích để khôi phục.');

        if (t === 'core-ou') {
            await MindGraphDB.replaceMindgraphCoreForOU(ouId, { folders: parsed.folders, graphs: parsed.graphs, glossary: parsed.glossary, mediaItems: parsed.mediaItems, preserveLocalUI: true });
            await MindGraphDB.replaceMindflowCoreForOU(ouId, { items: parsed.mindflowItems, themes: parsed.mindflowThemes, mediaItems: [] });
            await MindGraphDB.replaceCtlCoreForOU(ouId, { folders: parsed.ctlFolders, docs: parsed.ctlDocs, mediaItems: [] });
            await MindGraphDB.replaceLorenetCoreForOU(ouId, { records: parsed.lorenetRecords, meta: parsed.lorenetMeta, mediaItems: [] });
            return;
        }
        if (t === 'core-mindgraph') { await MindGraphDB.replaceMindgraphCoreForOU(ouId, { folders: parsed.folders, graphs: parsed.graphs, glossary: parsed.glossary, mediaItems: parsed.mediaItems, preserveLocalUI: true }); return; }
        if (t === 'legacy-v1-mindgraph' || t === 'legacy-v2-mindgraph') {
            await MindGraphDB.replaceMindgraphCoreForOU(ouId, { folders: parsed.folders, graphs: parsed.graphs, glossary: parsed.glossary, mediaItems: parsed.mediaItems, preserveLocalUI: false });
            const ouRec = await MindGraphDB.getOU(ouId);
            if (ouRec && parsed.mindgraphSettings) { ouRec.mindgraphSettings = parsed.mindgraphSettings; await MindGraphDB.putOU(ouRec); }
            return;
        }
        if (t === 'core-mindflow') { await MindGraphDB.replaceMindflowCoreForOU(ouId, { items: parsed.mindflowItems, themes: parsed.mindflowThemes, mediaItems: parsed.mediaItems }); return; }
        if (t === 'core-cometolive') { await MindGraphDB.replaceCtlCoreForOU(ouId, { folders: parsed.ctlFolders, docs: parsed.ctlDocs, mediaItems: parsed.mediaItems }); return; }
        if (t === 'core-lorenet') { await MindGraphDB.replaceLorenetCoreForOU(ouId, { records: parsed.lorenetRecords, meta: parsed.lorenetMeta, mediaItems: parsed.mediaItems }); return; }
    }

    async function collectAllReferencedMediaIds(extraWorkingGraph = null) {
        const used = new Set();
        const all = await Promise.all([
            MindGraphDB.getSetting('homeConfig', null), MindGraphDB.getSetting('userProfile', null), MindGraphDB.getAllOUs(),
            MindGraphDB.getAllFolders(), MindGraphDB.getAllGraphs(), MindGraphDB.getAllMindflowItems(), MindGraphDB.getAllMindflowThemes(),
            MindGraphDB.getAllCtlFolders(), MindGraphDB.getAllCtlDocs(), MindGraphDB.getAllLorenetRecords(), MindGraphDB.getSetting('clipboard', null), MindGraphDB.getSetting('globalStickers', [])
        ]);
        [...all, extraWorkingGraph].forEach((x) => MigrationEngine.extractMediaIdsDeep(x, used));
        return used;
    }

    global.BackupManager = {
        buildCoreAllBackupBlob, exportFullWebBackup, exportCoreAllBackup, exportOUCoreBackup,
        exportMindgraphCoreBackup, exportMindflowCoreBackup, exportCtlCoreBackup, exportLorenetCoreBackup,
        inspectBackupFile, describeBackupSummary, applyParsedBackup, collectAllReferencedMediaIds
    };
})(window);
