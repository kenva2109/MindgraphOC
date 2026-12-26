/* migrations.js - Chuẩn hóa Schema & Di cư Dữ liệu (v4 - Đa OU) */
(function (global) {
    const CURRENT_FORMAT_VERSION = 7;
    const CURRENT_SCHEMAS = { home: 3, ou: 2, mindgraph: 2, mindflow: 4, cometolive: 1, lorenet: 1 };

    const DEFAULT_USER_PROFILE = { loggedIn: false, displayName: 'Khách (Offline)', email: '', avatar: '' };

    const DEFAULT_HOME_CONFIG = {
        schemaVersion: CURRENT_SCHEMAS.home,
        globalBgColor: '#f8fafc', bgColor: '#1f292e', bgImage: '', bgBlur: 0, bgOpacity: 1,
        overlayColor: '#0f172a', overlayOpacity: 0.35,
        title1: { text: 'MINDHUB WORKSPACE', font: 'system-ui, -apple-system, sans-serif', color: '#f8fafc', size: 38, bold: true, italic: false, underline: false, align: 'center', shadow: true },
        title2: { text: 'Không gian quản lý các OU (Dự án / Thế giới độc lập)', font: 'system-ui, -apple-system, sans-serif', color: '#cbd5e1', size: 18, bold: false, italic: true, underline: false, align: 'center', shadow: true },
        intro: { text: 'Chọn một OU bên dưới để mở không gian làm việc riêng gồm Mindgraph, Mindflow, Come to live và Lorenet.', font: 'system-ui, -apple-system, sans-serif', color: '#94a3b8', size: 14, bold: false, italic: false, underline: false, align: 'center', shadow: false },
        ouIconSize: 88, ouLabelColor: '#f8fafc',
        notesLayout: 'grid', notesTextColor: '#e2e8f0', notesBgOpacity: 0.16,
        notes: [
            { id: 'note_1', title: 'Ghi chú nhanh 1', content: 'Mỗi OU có dữ liệu tách biệt hoàn toàn giữa 4 chuyên mục.', align: 'left' },
            { id: 'note_2', title: 'Ghi chú nhanh 2', content: 'Hiển thị trực tiếp tối đa 20 OU (tối đa 4 OU/hàng) trên Trang chủ; các OU còn lại nằm gọn trong mục "Các OU khác".', align: 'left' },
            { id: 'note_3', title: 'Ghi chú nhanh 3', content: 'Dùng nút Sao lưu (.zip) để tải bản Toàn web hoặc Cốt lõi (chuẩn sẵn cho Google Drive).', align: 'left' }
        ]
    };

    function createDefaultOUHubConfig(ouName = 'OU Mới') {
        return {
            bgColor: '#0f172a', bgImage: '', bgBlur: 0, bgOpacity: 1,
            overlayColor: '#0f172a', overlayOpacity: 0.45,
            title1: { text: ouName, font: 'system-ui, -apple-system, sans-serif', color: '#f8fafc', size: 36, bold: true, italic: false, underline: false, align: 'center', shadow: true },
            title2: { text: 'Không gian làm việc chuyên biệt của OU', font: 'system-ui, -apple-system, sans-serif', color: '#cbd5e1', size: 17, bold: false, italic: true, underline: false, align: 'center', shadow: true },
            intro: { text: 'Chọn một trong 4 chuyên mục bên dưới để bắt đầu làm việc.', font: 'system-ui, -apple-system, sans-serif', color: '#94a3b8', size: 14, bold: false, italic: false, underline: false, align: 'center', shadow: false },
            modulesIconSize: 104, modulesLabelColor: '#f8fafc',
            modules: {
                mindgraph:  { label: 'Mindgraph',    icon: '', subtitle: 'Đồ thị tư duy & phân nhánh' },
                mindflow:   { label: 'Mindflow',     icon: '', subtitle: 'Rootflow & Theme đồng bộ' },
                cometolive: { label: 'Come to live', icon: '', subtitle: 'Soạn thảo tài liệu & bản thảo' },
                lorenet:    { label: 'Lorenet',      icon: '', subtitle: 'Mạng lưới tri thức (Chờ bổ sung)' }
            },
            notesLayout: 'grid', notesTextColor: '#e2e8f0', notesBgOpacity: 0.14,
            notes: [
                { id: 'ou_note_1', title: 'Ghi chú OU #1', content: 'Ghi chú cốt truyện, mục tiêu hoặc lời nhắc riêng của OU này.', align: 'left' },
                { id: 'ou_note_2', title: 'Ghi chú OU #2', content: 'Bấm "✏️ Chỉnh sửa Giao diện OU" để đổi nền, chữ và icon 4 mục.', align: 'left' },
                { id: 'ou_note_3', title: 'Ghi chú OU #3', content: 'Khu vực trang trí hoặc trích dẫn yêu thích.', align: 'left' }
            ]
        };
    }

    const DEFAULT_MG_SETTINGS = {
        title: 'Mindgraph', useGlobalBg: true, themeColor: '#ffffff', avatar: '', banner: '', mainBg: '',
        folderPanelBg: '', folderOverlayColor: '#ffffff', folderOverlayOpacity: 0.75,
        graphBg: '', editorBg: '', folderSort: 'manual', folderSize: 'lg', fileSort: 'manual', fileSize: 'lg', urlHistory: []
    };

    const DEFAULT_FLOW_APPEARANCE = { useGlobalBg: true, bgColor: '#0f172a', bgImage: '', overlayColor: '#0f172a', overlayOpacity: 0.35, bubbleColor: '#1e293b', bubbleOpacity: 0.92, textColor: '#f1f5f9', zoom: 100 };
    const DEFAULT_CORE_APPEARANCE = { useGlobalBg: true, bgColor: '#f1f5f9', bgImage: '', overlayColor: '#ffffff', overlayOpacity: 0.45, bubbleColor: '#ffffff', bubbleOpacity: 0.96, textColor: '#1e293b', zoom: 100 };

    function createDefaultMindflowUI() {
        return {
            landingNotes: [
                { id: 'mf_note_1', title: 'Ghi chú Mindflow #1', content: 'Rootflow ghi nhanh mọi mảnh ý tưởng theo thời gian tạo gốc, hỗ trợ lọc năm/tháng/ngày.' },
                { id: 'mf_note_2', title: 'Ghi chú Mindflow #2', content: 'Theme đồng bộ 2 chiều với Rootflow: có thể gửi tin, chỉnh sửa và chắt lọc sang cột Core.' }
            ],
            flowAppearance: deepClone(DEFAULT_FLOW_APPEARANCE),
            themeFlowAppearance: deepClone(DEFAULT_FLOW_APPEARANCE),
            themeCoreAppearance: deepClone(DEFAULT_CORE_APPEARANCE)
        };
    }

    function deepClone(obj) { return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj)); }

    function dataUrlToBlob(dataUrl) {
        const parts = dataUrl.split(',');
        const mimeMatch = (parts[0] || '').match(/data:([^;]+);/);
        const bstr = atob(parts[1] || '');
        let n = bstr.length;
        const u8 = new Uint8Array(n);
        while (n--) u8[n] = bstr.charCodeAt(n);
        return new Blob([u8], { type: mimeMatch ? mimeMatch[1] : 'image/jpeg' });
    }

    function extractMediaIdsDeep(obj, outSet = new Set()) {
        if (!obj) return outSet;
        if (typeof obj === 'string') {
            const regex = /media:\/\/([a-zA-Z0-9_-]+)/g;
            let m;
            while ((m = regex.exec(obj)) !== null) outSet.add(m[1]);
            return outSet;
        }
        if (Array.isArray(obj)) { obj.forEach((item) => extractMediaIdsDeep(item, outSet)); return outSet; }
        if (typeof obj === 'object') {
            if (typeof obj.mediaId === 'string' && obj.mediaId) outSet.add(obj.mediaId);
            Object.values(obj).forEach((v) => extractMediaIdsDeep(v, outSet));
        }
        return outSet;
    }

    function normalizeTextBlock(raw, fb) { return Object.assign({}, fb, raw || {}); }
    function normalizeHomeConfig(raw) {
        const base = deepClone(DEFAULT_HOME_CONFIG);
        if (!raw || typeof raw !== 'object') return base;
        const merged = Object.assign({}, base, raw);
        merged.schemaVersion = CURRENT_SCHEMAS.home;
        merged.title1 = normalizeTextBlock(raw.title1, base.title1);
        merged.title2 = normalizeTextBlock(raw.title2, base.title2);
        merged.intro = normalizeTextBlock(raw.intro, base.intro);
        const rawNotes = Array.isArray(raw.notes) ? raw.notes : [];
        merged.notes = [0, 1, 2].map((i) => Object.assign({}, base.notes[i], rawNotes[i] || {}));
        return merged;
    }
    function normalizeOUHubConfig(raw, ouName) {
        const base = createDefaultOUHubConfig(ouName);
        if (!raw || typeof raw !== 'object') return base;
        const merged = Object.assign({}, base, raw);
        merged.title1 = normalizeTextBlock(raw.title1, base.title1);
        merged.title2 = normalizeTextBlock(raw.title2, base.title2);
        merged.intro = normalizeTextBlock(raw.intro, base.intro);
        merged.modules = {
            mindgraph:  Object.assign({}, base.modules.mindgraph,  raw.modules?.mindgraph || {}),
            mindflow:   Object.assign({}, base.modules.mindflow,   raw.modules?.mindflow || {}),
            cometolive: Object.assign({}, base.modules.cometolive, raw.modules?.cometolive || {}),
            lorenet:    Object.assign({}, base.modules.lorenet,    raw.modules?.lorenet || {})
        };
        const rawNotes = Array.isArray(raw.notes) ? raw.notes : [];
        merged.notes = [0, 1, 2].map((i) => Object.assign({}, base.notes[i], rawNotes[i] || {}));
        return merged;
    }
    function normalizeMindflowUI(raw) {
        const base = createDefaultMindflowUI();
        if (!raw || typeof raw !== 'object') return base;
        const rawNotes = Array.isArray(raw.landingNotes) ? raw.landingNotes : [];
        return {
            landingNotes: [0, 1].map((i) => Object.assign({}, base.landingNotes[i], rawNotes[i] || {})),
            flowAppearance: Object.assign({}, base.flowAppearance, raw.flowAppearance || {}),
            themeFlowAppearance: Object.assign({}, base.themeFlowAppearance, raw.themeFlowAppearance || {}),
            themeCoreAppearance: Object.assign({}, base.themeCoreAppearance, raw.themeCoreAppearance || {})
        };
    }
    function normalizeMindgraphSettings(raw) { return Object.assign(deepClone(DEFAULT_MG_SETTINGS), raw || {}); }
    function normalizeGlossary(raw) {
        return {
            abbr: Array.isArray(raw?.abbr) ? raw.abbr.filter((x) => x && typeof x.key === 'string') : [],
            kw: Array.isArray(raw?.kw) ? raw.kw.filter((x) => x && typeof x.key === 'string') : []
        };
    }
    function normalizeOU(raw, idx = 0) {
        const id = raw?.id || ('ou_' + Date.now() + '_' + idx);
        const name = String(raw?.name || 'OU Mới');
        return {
            id, name, icon: raw?.icon || '',
            pinned: raw?.pinned !== undefined ? Boolean(raw.pinned) : (idx < 20),
            order: raw?.order ?? idx,
            createdAt: raw?.createdAt || Date.now(), updatedAt: raw?.updatedAt || Date.now(),
            hubConfig: normalizeOUHubConfig(raw?.hubConfig, name),
            mindgraphSettings: normalizeMindgraphSettings(raw?.mindgraphSettings),
            glossary: normalizeGlossary(raw?.glossary),
            mindflowUI: normalizeMindflowUI(raw?.mindflowUI),
            ctlUI: Object.assign({ useGlobalBg: true, bgColor: '' }, raw?.ctlUI || {}),
            lorenetUI: Object.assign({ useGlobalBg: true, bgColor: '' }, raw?.lorenetUI || {}),
            lorenetMeta: (raw?.lorenetMeta && typeof raw.lorenetMeta === 'object') ? deepClone(raw.lorenetMeta) : {}
        };
    }
    function stripOUToCore(ou, idx = 0) {
        return {
            id: ou.id, name: String(ou.name || 'OU'), order: ou.order ?? idx, pinned: Boolean(ou.pinned),
            glossary: normalizeGlossary(ou.glossary),
            lorenetMeta: (ou.lorenetMeta && typeof ou.lorenetMeta === 'object') ? deepClone(ou.lorenetMeta) : {},
            createdAt: ou.createdAt || Date.now(), updatedAt: ou.updatedAt || Date.now()
        };
    }
    function stripFolderToCore(folder, idx = 0) {
        return { id: folder.id || ('folder_' + Date.now() + '_' + idx), ouId: folder.ouId || null, name: String(folder.name || 'Không tên'), order: folder.order ?? idx, updatedAt: folder.updatedAt || Date.now() };
    }
    function normalizeFolderFull(folder, idx = 0) {
        return Object.assign({ icon: '', fileBg: '', fileOverlayColor: '#ffffff', fileOverlayOpacity: 0.75 }, folder || {}, stripFolderToCore(folder || {}, idx));
    }
    function normalizeNodesMap(nodes) {
        const out = {};
        if (!nodes || typeof nodes !== 'object') return out;
        Object.entries(nodes).forEach(([k, n]) => {
            if (!n || typeof n !== 'object') return;
            const id = n.id || k;
            out[id] = { id, title: String(n.title ?? ''), content: String(n.content ?? ''), x: Number.isFinite(n.x) ? n.x : 180, y: Number.isFinite(n.y) ? n.y : 180, subgraphIds: Array.isArray(n.subgraphIds) ? [...n.subgraphIds] : [] };
        });
        return out;
    }
    function normalizeEdgesList(edges) {
        return Array.isArray(edges) ? edges.filter((e) => e && e.from && e.to).map((e, idx) => ({ id: e.id || ('e_' + Date.now() + '_' + idx), from: String(e.from), to: String(e.to), label: String(e.label ?? '') })) : [];
    }
    function normalizeSubgraphsMap(sgs) {
        const out = {};
        if (!sgs || typeof sgs !== 'object') return out;
        Object.entries(sgs).forEach(([k, sg]) => {
            if (!sg || typeof sg !== 'object') return;
            const id = sg.id || k;
            out[id] = { id, name: String(sg.name ?? ''), repNodeId: sg.repNodeId || null, isCollapsed: Boolean(sg.isCollapsed), parentId: sg.parentId || null };
        });
        return out;
    }
    function stripGraphToCore(graph, idx = 0) {
        return {
            id: graph.id || ('file_' + Date.now() + '_' + idx), ouId: graph.ouId || null, folderId: graph.folderId || null,
            name: String(graph.name || 'Không tên'), order: graph.order ?? idx, updatedAt: graph.updatedAt || Date.now(),
            nodes: normalizeNodesMap(graph.nodes), edges: normalizeEdgesList(graph.edges), subgraphs: normalizeSubgraphsMap(graph.subgraphs)
        };
    }
    function normalizeGraphFull(graph, idx = 0) { return Object.assign({ thumb: '' }, graph || {}, stripGraphToCore(graph || {}, idx)); }

    function migrateMindgraphPayload(payload, fromVersion = 1, coreOnly = false) {
        const rawFolders = Array.isArray(payload?.folders) ? payload.folders : [];
        const rawGraphs = Array.isArray(payload?.graphs) ? payload.graphs : (Array.isArray(payload?.files) ? payload.files : []);
        return {
            schemaVersion: CURRENT_SCHEMAS.mindgraph,
            folders: rawFolders.map((f, i) => coreOnly ? stripFolderToCore(f, i) : normalizeFolderFull(f, i)),
            graphs: rawGraphs.map((g, i) => coreOnly ? stripGraphToCore(g, i) : normalizeGraphFull(g, i)),
            glossary: payload?.glossary ? normalizeGlossary(payload.glossary) : null
        };
    }

    function hasMeaningfulHtml(html) {
        if (!html || typeof html !== 'string') return false;
        if (/<img\b/i.test(html)) return true;
        return html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim().length > 0;
    }

    function normalizeCoreComponents(themeObj) {
        const now = Date.now();
        if (Array.isArray(themeObj?.coreComponents)) {
            return themeObj.coreComponents.map((c, idx) => ({
                id: c?.id || ('comp_' + now + '_' + idx),
                title: String(c?.title ?? 'Component'),
                description: String(c?.description ?? ''),
                createdAt: c?.createdAt || now,
                updatedAt: c?.updatedAt || now
            }));
        }
        // Tự động di cư coreContent cũ (v4/v5) sang Component #1 để không mất dữ liệu
        if (hasMeaningfulHtml(themeObj?.coreContent)) {
            return [{
                id: 'comp_mig_' + now + '_' + Math.random().toString(36).slice(2, 5),
                title: String(themeObj.coreTitle || (themeObj.name ? themeObj.name + ' (Bản cũ)' : 'Nội dung Core (Bản cũ)')),
                description: String(themeObj.coreContent),
                createdAt: themeObj.createdAt || now,
                updatedAt: themeObj.updatedAt || now
            }];
        }
        return [];
    }

    function normalizeThemeAliases(rawAliases) {
        if (!Array.isArray(rawAliases)) return [];
        return rawAliases.map((a) => String(a || '').trim()).filter(Boolean);
    }

    function migrateMindflowPayload(payload) {
        const rawItems = Array.isArray(payload?.items) ? payload.items : [];
        const rawThemes = Array.isArray(payload?.themes) ? payload.themes : (Array.isArray(payload?.tags) ? payload.tags : []);
        const themes = rawThemes.map((t, idx) => ({
            id: t?.id || ('theme_' + Date.now() + '_' + idx), ouId: t?.ouId || null,
            name: String(t?.name || 'Theme'),
            aliases: normalizeThemeAliases(t?.aliases),
            isSystemHighlight: Boolean(t?.isSystemHighlight),
            coreTitle: String(t?.coreTitle ?? (t?.name ? t.name + ' — Core' : 'Core')),
            coreComponents: normalizeCoreComponents(t),
            coreContent: '',
            createdAt: t?.createdAt || Date.now(), updatedAt: t?.updatedAt || Date.now()
        }));
        const items = rawItems.map((it, idx) => {
            const created = it?.createdAt || it?.timestamp || Date.now();
            const ts = it?.timestamp || it?.updatedAt || created;
            return {
                id: it?.id || ('mf_' + Date.now() + '_' + idx), ouId: it?.ouId || null,
                content: String(it?.content ?? ''),
                attachments: Array.isArray(it?.attachments) ? deepClone(it.attachments) : [],
                stickers: Array.isArray(it?.stickers) ? deepClone(it.stickers) : [],
                inlineStickers: Array.isArray(it?.inlineStickers) ? deepClone(it.inlineStickers) : [],
                links: Array.isArray(it?.links) ? deepClone(it.links) : [],
                replyTo: (it?.replyTo && typeof it.replyTo === 'object' && it.replyTo.msgId)
                    ? { msgId: String(it.replyTo.msgId), snippet: String(it.replyTo.snippet || '').slice(0, 180), createdAt: it.replyTo.createdAt || null }
                    : null,
                themeIds: Array.isArray(it?.themeIds) ? [...it.themeIds] : (Array.isArray(it?.tagIds) ? [...it.tagIds] : []),
                highlighted: Boolean(it?.highlighted),
                createdAt: created, timestamp: ts, updatedAt: it?.updatedAt || ts,
                history: Array.isArray(it?.history) ? deepClone(it.history) : []
            };
        });
        return { schemaVersion: CURRENT_SCHEMAS.mindflow, items, themes };
    }

    function migrateCtlPayload(payload) {
        const folders = (Array.isArray(payload?.folders) ? payload.folders : []).map((f, idx) => ({
            id: f?.id || ('ctlf_' + Date.now() + '_' + idx), ouId: f?.ouId || null,
            name: String(f?.name || 'Thư mục mới'), order: f?.order ?? idx,
            createdAt: f?.createdAt || Date.now(), updatedAt: f?.updatedAt || Date.now()
        }));
        const docs = (Array.isArray(payload?.docs) ? payload.docs : []).map((d, idx) => ({
            id: d?.id || ('ctld_' + Date.now() + '_' + idx), ouId: d?.ouId || null, folderId: d?.folderId || null,
            title: String(d?.title || 'Tài liệu chưa đặt tên'), content: String(d?.content ?? ''),
            order: d?.order ?? idx, createdAt: d?.createdAt || Date.now(), updatedAt: d?.updatedAt || Date.now()
        }));
        return { schemaVersion: CURRENT_SCHEMAS.cometolive, folders, docs };
    }

    function migrateLorenetPayload(payload) {
        const records = (Array.isArray(payload?.records) ? payload.records : []).map((r, idx) => Object.assign({
            id: r?.id || ('ln_' + Date.now() + '_' + idx), ouId: r?.ouId || null, type: r?.type || 'entry',
            title: String(r?.title ?? ''), data: r?.data ?? {}, createdAt: r?.createdAt || Date.now(), updatedAt: r?.updatedAt || Date.now()
        }, r || {}));
        return { schemaVersion: CURRENT_SCHEMAS.lorenet, records, meta: (payload?.meta && typeof payload.meta === 'object') ? deepClone(payload.meta) : {} };
    }

    function convertLegacyV1Json(raw) {
        const mediaItems = []; let counter = 0;
        const convertDataUrl = (val) => {
            if (typeof val === 'string' && val.startsWith('data:image/')) {
                const blob = dataUrlToBlob(val);
                const id = 'm_mig_' + Date.now() + '_' + (++counter);
                mediaItems.push({ id, blob, name: '', mimeType: blob.type, createdAt: Date.now() });
                return 'media://' + id;
            }
            return val;
        };
        const convertHtmlBase64 = (html) => {
            if (!html || typeof html !== 'string' || !html.includes('data:image/')) return html;
            return html.replace(/src=["'](data:image\/[^"']+)["']/gi, (m, dataUrl) => {
                const ref = convertDataUrl(dataUrl);
                return `src="${ref}" data-media-id="${ref.slice(8)}"`;
            });
        };
        const mgSettings = normalizeMindgraphSettings(raw.settings || {});
        ['avatar', 'banner', 'mainBg', 'folderPanelBg', 'graphBg', 'editorBg'].forEach((k) => { if (mgSettings[k]) mgSettings[k] = convertDataUrl(mgSettings[k]); });
        const folders = (raw.folders || []).map((f, idx) => { const c = normalizeFolderFull(f, idx); if (c.icon) c.icon = convertDataUrl(c.icon); if (c.fileBg) c.fileBg = convertDataUrl(c.fileBg); return c; });
        const graphs = (raw.files || raw.graphs || []).map((g, idx) => { const c = normalizeGraphFull(g, idx); if (c.thumb) c.thumb = convertDataUrl(c.thumb); Object.values(c.nodes).forEach((n) => { if (n.content) n.content = convertHtmlBase64(n.content); }); return c; });
        return { backupType: 'legacy-v1-mindgraph', sourceVersion: 1, includesUI: true, mindgraphSettings: mgSettings, glossary: normalizeGlossary(raw.glossary), folders, graphs, mediaItems };
    }

    function normalizeIncomingBackup({ manifest, data, mediaItems }) {
        if (manifest && manifest.backupType) {
            const type = manifest.backupType, schemas = manifest.schemas || {}, ver = manifest.formatVersion || 3;
            if (type === 'full-web') {
                if (ver >= 4 && Array.isArray(data.ous)) {
                    const mg = migrateMindgraphPayload(data.mindgraph || {}, schemas.mindgraph || 2, false);
                    const mf = migrateMindflowPayload(data.mindflow || {});
                    const ctl = migrateCtlPayload(data.cometolive || {});
                    const ln = migrateLorenetPayload(data.lorenet || {});
                    return { backupType: 'full-web', sourceVersion: ver, includesUI: true, homeConfig: normalizeHomeConfig(data.homeConfig), userProfile: Object.assign(deepClone(DEFAULT_USER_PROFILE), data.userProfile || {}), globalAbbr: Array.isArray(data.globalAbbr) ? data.globalAbbr.filter((x) => x && typeof x.key === 'string') : (data.globalGlossary?.abbr || null),
                        legacyKeywords: Array.isArray(data.legacyKeywords) ? data.legacyKeywords : (data.globalGlossary?.kw || null),
                        globalStickers: Array.isArray(data.globalStickers) ? deepClone(data.globalStickers.filter((s) => s && s.id && s.mediaId)) : null, ous: data.ous.map((o, i) => normalizeOU(o, i)), folders: mg.folders, graphs: mg.graphs, mindflowItems: mf.items, mindflowThemes: mf.themes, ctlFolders: ctl.folders, ctlDocs: ctl.docs, lorenetRecords: ln.records, mediaItems: mediaItems || [] };
                }
                const defaultOuId = 'ou_migrated_' + Date.now();
                const ou = normalizeOU({ id: defaultOuId, name: data.homeConfig?.title1?.text || 'OU Chính (Từ v3)', pinned: true, order: 0, hubConfig: data.homeConfig, mindgraphSettings: data.mindgraphSettings, glossary: data.glossary, lorenetMeta: data.lorenet?.meta || {} }, 0);
                const mg = migrateMindgraphPayload(data.mindgraph || {}, schemas.mindgraph || 1, false);
                mg.folders.forEach((f) => { f.ouId = defaultOuId; }); mg.graphs.forEach((g) => { g.ouId = defaultOuId; });
                const mf = migrateMindflowPayload(data.mindflow || {}); mf.items.forEach((it) => { it.ouId = defaultOuId; }); mf.themes.forEach((th) => { th.ouId = defaultOuId; });
                const ln = migrateLorenetPayload(data.lorenet || {}); ln.records.forEach((r) => { r.ouId = defaultOuId; });
                return { backupType: 'full-web', sourceVersion: ver, includesUI: true, homeConfig: normalizeHomeConfig(data.homeConfig), userProfile: deepClone(DEFAULT_USER_PROFILE), ous: [ou], folders: mg.folders, graphs: mg.graphs, mindflowItems: mf.items, mindflowThemes: mf.themes, ctlFolders: [], ctlDocs: [], lorenetRecords: ln.records, mediaItems: mediaItems || [] };
            }
            if (type === 'core-all') {
                const mg = migrateMindgraphPayload(data.mindgraph || {}, schemas.mindgraph || 2, true);
                const mf = migrateMindflowPayload(data.mindflow || {});
                const ctl = migrateCtlPayload(data.cometolive || {});
                const ln = migrateLorenetPayload(data.lorenet || {});
                return { backupType: 'core-all', sourceVersion: ver, includesUI: false, coreOUs: (Array.isArray(data.ous) ? data.ous : []).map((o, i) => stripOUToCore(o, i)), globalAbbr: Array.isArray(data.globalAbbr) ? data.globalAbbr.filter((x) => x && typeof x.key === 'string') : (data.globalGlossary?.abbr || null),
                        legacyKeywords: Array.isArray(data.legacyKeywords) ? data.legacyKeywords : (data.globalGlossary?.kw || null),
                        globalStickers: Array.isArray(data.globalStickers) ? deepClone(data.globalStickers.filter((s) => s && s.id && s.mediaId)) : null, folders: mg.folders, graphs: mg.graphs, mindflowItems: mf.items, mindflowThemes: mf.themes, ctlFolders: ctl.folders, ctlDocs: ctl.docs, lorenetRecords: ln.records, mediaItems: mediaItems || [] };
            }
            if (type === 'core-ou') {
                const mg = migrateMindgraphPayload(data.mindgraph || {}, schemas.mindgraph || 2, true);
                const mf = migrateMindflowPayload(data.mindflow || {});
                const ctl = migrateCtlPayload(data.cometolive || {});
                const ln = migrateLorenetPayload(data.lorenet || {});
                return { backupType: 'core-ou', sourceVersion: ver, includesUI: false, ouName: data.ouName || 'OU', folders: mg.folders, graphs: mg.graphs, glossary: mg.glossary || normalizeGlossary(data.glossary), mindflowItems: mf.items, mindflowThemes: mf.themes, ctlFolders: ctl.folders, ctlDocs: ctl.docs, lorenetRecords: ln.records, lorenetMeta: ln.meta, mediaItems: mediaItems || [] };
            }
            if (type === 'core-mindgraph') { const mg = migrateMindgraphPayload(data, schemas.mindgraph || 1, true); return { backupType: 'core-mindgraph', sourceVersion: ver, includesUI: false, folders: mg.folders, graphs: mg.graphs, glossary: mg.glossary, mediaItems: mediaItems || [] }; }
            if (type === 'core-mindflow') { const mf = migrateMindflowPayload(data); return { backupType: 'core-mindflow', sourceVersion: ver, includesUI: false, mindflowItems: mf.items, mindflowThemes: mf.themes, mediaItems: mediaItems || [] }; }
            if (type === 'core-cometolive') { const ctl = migrateCtlPayload(data); return { backupType: 'core-cometolive', sourceVersion: ver, includesUI: false, ctlFolders: ctl.folders, ctlDocs: ctl.docs, mediaItems: mediaItems || [] }; }
            if (type === 'core-lorenet') { const ln = migrateLorenetPayload(data); return { backupType: 'core-lorenet', sourceVersion: ver, includesUI: false, lorenetRecords: ln.records, lorenetMeta: ln.meta, mediaItems: mediaItems || [] }; }
            throw new Error(`Loại sao lưu không được hỗ trợ: ${type}`);
        }
        if (data && (data.formatVersion === 2 || Array.isArray(data.graphs))) {
            const mg = migrateMindgraphPayload({ folders: data.folders, graphs: data.graphs, glossary: data.glossary }, 1, false);
            return { backupType: 'legacy-v2-mindgraph', sourceVersion: 2, includesUI: true, mindgraphSettings: normalizeMindgraphSettings(data.settings || {}), glossary: mg.glossary || normalizeGlossary(data.glossary), folders: mg.folders, graphs: mg.graphs, mediaItems: mediaItems || [] };
        }
        throw new Error('Không nhận diện được định dạng gói sao lưu.');
    }

    global.MigrationEngine = {
        CURRENT_FORMAT_VERSION, CURRENT_SCHEMAS, DEFAULT_USER_PROFILE, DEFAULT_HOME_CONFIG, DEFAULT_MG_SETTINGS,
        DEFAULT_FLOW_APPEARANCE, DEFAULT_CORE_APPEARANCE, createDefaultOUHubConfig, createDefaultMindflowUI,
        deepClone, dataUrlToBlob, extractMediaIdsDeep, normalizeHomeConfig, normalizeOUHubConfig, normalizeMindflowUI,
        normalizeMindgraphSettings, normalizeGlossary, normalizeOU, stripOUToCore, stripFolderToCore, stripGraphToCore,
        normalizeFolderFull, normalizeGraphFull, migrateMindgraphPayload, migrateMindflowPayload, migrateCtlPayload,
        migrateLorenetPayload, normalizeCoreComponents, normalizeThemeAliases, hasMeaningfulHtml, convertLegacyV1Json, normalizeIncomingBackup
    };
})(window);
