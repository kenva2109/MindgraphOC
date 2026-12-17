/* =========================================================
   migrations.js - Chuẩn hóa Schema & Di cư Dữ liệu (Forward/Backward Compatible)
   Mọi thay đổi cấu trúc dữ liệu trong các bản update tương lai đều
   phải đi qua file này để đảm bảo file sao lưu cũ luôn khôi phục được.
   ========================================================= */
(function (global) {
    const CURRENT_FORMAT_VERSION = 3;
    const CURRENT_SCHEMAS = {
        home: 1,
        mindgraph: 1,
        mindflow: 1,
        lorenet: 1
    };

    const DEFAULT_HOME_CONFIG = {
        schemaVersion: CURRENT_SCHEMAS.home,
        bgColor: '#0f172a',
        bgImage: '',
        bgBlur: 0,           // px (0 - 25)
        bgOpacity: 1,        // 0 - 1
        overlayColor: '#0f172a',
        overlayOpacity: 0.45,
        title1: {
            text: 'MINDHUB WORKSPACE',
            font: 'system-ui, -apple-system, sans-serif',
            color: '#f8fafc',
            size: 42,
            bold: true,
            italic: false,
            underline: false,
            align: 'center',
            shadow: true
        },
        title2: {
            text: 'Không gian tổ chức tư duy, dòng chảy ý tưởng và thế giới quan',
            font: 'system-ui, -apple-system, sans-serif',
            color: '#cbd5e1',
            size: 20,
            bold: false,
            italic: true,
            underline: false,
            align: 'center',
            shadow: true
        },
        intro: {
            text: 'Chào mừng trở lại. Chọn một không gian bên dưới để bắt đầu làm việc hoàn toàn offline với bộ nhớ IndexedDB.',
            font: 'system-ui, -apple-system, sans-serif',
            color: '#94a3b8',
            size: 15,
            bold: false,
            italic: false,
            underline: false,
            align: 'center',
            shadow: false
        },
        modulesIconSize: 112,
        modulesLabelColor: '#f8fafc',
        modules: {
            mindgraph: { label: 'Mindgraph', icon: '', subtitle: 'Đồ thị tư duy & liên kết' },
            mindflow:  { label: 'Mindflow',  icon: '', subtitle: 'Dòng chảy ý tưởng & thẻ' },
            lorenet:   { label: 'Lorenet',   icon: '', subtitle: 'Mạng lưới tri thức & thiết lập' }
        },
        notesLayout: 'grid', // 'grid' (3 ô ngang) | 'stack' (3 hàng dọc)
        notesTextColor: '#e2e8f0',
        notesBgOpacity: 0.14,
        notes: [
            { id: 'note_1', title: 'Ghi chú nhanh 1', content: 'Bấm "✏️ Chỉnh sửa Trang chủ" ở góc trên để thay nền, phông chữ, biểu tượng hoặc nội dung ô này.', align: 'left' },
            { id: 'note_2', title: 'Ghi chú nhanh 2', content: 'Khu vực trang trí, câu trích dẫn hoặc danh sách mục tiêu hôm nay.', align: 'left' },
            { id: 'note_3', title: 'Ghi chú nhanh 3', content: 'Nhớ sao lưu định kỳ bằng file .zip (toàn bộ web hoặc riêng cốt lõi từng mục).', align: 'left' }
        ]
    };

    const DEFAULT_MG_SETTINGS = {
        title: 'Mindgraph',
        themeColor: '#ffffff',
        avatar: '',
        banner: '',
        mainBg: '',
        folderPanelBg: '',
        folderOverlayColor: '#ffffff',
        folderOverlayOpacity: 0.75,
        graphBg: '',
        editorBg: '',
        folderSort: 'manual',
        folderSize: 'lg',
        fileSort: 'manual',
        fileSize: 'lg',
        urlHistory: []
    };

    function deepClone(obj) {
        return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj));
    }

    function dataUrlToBlob(dataUrl) {
        const parts = dataUrl.split(',');
        const meta = parts[0] || '';
        const mimeMatch = meta.match(/data:([^;]+);/);
        const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
        const bstr = atob(parts[1] || '');
        let n = bstr.length;
        const u8 = new Uint8Array(n);
        while (n--) u8[n] = bstr.charCodeAt(n);
        return new Blob([u8], { type: mime });
    }

    function extractMediaIdsDeep(obj, outSet = new Set()) {
        if (!obj) return outSet;
        if (typeof obj === 'string') {
            const regex = /media:\/\/([a-zA-Z0-9_-]+)/g;
            let m;
            while ((m = regex.exec(obj)) !== null) {
                outSet.add(m[1]);
            }
            return outSet;
        }
        if (Array.isArray(obj)) {
            obj.forEach((item) => extractMediaIdsDeep(item, outSet));
            return outSet;
        }
        if (typeof obj === 'object') {
            Object.values(obj).forEach((v) => extractMediaIdsDeep(v, outSet));
        }
        return outSet;
    }

    function normalizeTextBlock(raw, fallback) {
        return Object.assign({}, fallback, raw || {});
    }

    function normalizeHomeConfig(raw) {
        const base = deepClone(DEFAULT_HOME_CONFIG);
        if (!raw || typeof raw !== 'object') return base;
        const merged = Object.assign({}, base, raw);
        merged.schemaVersion = CURRENT_SCHEMAS.home;
        merged.title1 = normalizeTextBlock(raw.title1, base.title1);
        merged.title2 = normalizeTextBlock(raw.title2, base.title2);
        merged.intro  = normalizeTextBlock(raw.intro, base.intro);
        merged.modules = {
            mindgraph: Object.assign({}, base.modules.mindgraph, raw.modules?.mindgraph || {}),
            mindflow:  Object.assign({}, base.modules.mindflow,  raw.modules?.mindflow || {}),
            lorenet:   Object.assign({}, base.modules.lorenet,   raw.modules?.lorenet || {})
        };
        const rawNotes = Array.isArray(raw.notes) ? raw.notes : [];
        merged.notes = [0, 1, 2].map((i) => Object.assign({}, base.notes[i], rawNotes[i] || {}));
        return merged;
    }

    function normalizeMindgraphSettings(raw) {
        return Object.assign(deepClone(DEFAULT_MG_SETTINGS), raw || {});
    }

    function normalizeGlossary(raw) {
        return {
            abbr: Array.isArray(raw?.abbr) ? raw.abbr.filter((x) => x && typeof x.key === 'string') : [],
            kw: Array.isArray(raw?.kw) ? raw.kw.filter((x) => x && typeof x.key === 'string') : []
        };
    }

    function stripFolderToCore(folder, idx = 0) {
        return {
            id: folder.id || ('folder_' + Date.now() + '_' + idx),
            name: String(folder.name || 'Không tên'),
            order: folder.order ?? idx,
            updatedAt: folder.updatedAt || Date.now()
        };
    }

    function normalizeFolderFull(folder, idx = 0) {
        return Object.assign({
            icon: '',
            fileBg: '',
            fileOverlayColor: '#ffffff',
            fileOverlayOpacity: 0.75
        }, folder || {}, stripFolderToCore(folder || {}, idx));
    }

    function normalizeNodesMap(nodes) {
        const out = {};
        if (!nodes || typeof nodes !== 'object') return out;
        Object.entries(nodes).forEach(([k, n]) => {
            if (!n || typeof n !== 'object') return;
            const id = n.id || k;
            out[id] = {
                id,
                title: String(n.title ?? ''),
                content: String(n.content ?? ''),
                x: Number.isFinite(n.x) ? n.x : 180,
                y: Number.isFinite(n.y) ? n.y : 180,
                subgraphIds: Array.isArray(n.subgraphIds) ? [...n.subgraphIds] : []
            };
        });
        return out;
    }

    function normalizeEdgesList(edges) {
        if (!Array.isArray(edges)) return [];
        return edges
            .filter((e) => e && e.from && e.to)
            .map((e, idx) => ({
                id: e.id || ('e_' + Date.now() + '_' + idx),
                from: String(e.from),
                to: String(e.to),
                label: String(e.label ?? '')
            }));
    }

    function normalizeSubgraphsMap(subgraphs) {
        const out = {};
        if (!subgraphs || typeof subgraphs !== 'object') return out;
        Object.entries(subgraphs).forEach(([k, sg]) => {
            if (!sg || typeof sg !== 'object') return;
            const id = sg.id || k;
            out[id] = {
                id,
                name: String(sg.name ?? ''),
                repNodeId: sg.repNodeId || null,
                isCollapsed: Boolean(sg.isCollapsed),
                parentId: sg.parentId || null
            };
        });
        return out;
    }

    function stripGraphToCore(graph, idx = 0) {
        return {
            id: graph.id || ('file_' + Date.now() + '_' + idx),
            folderId: graph.folderId || null,
            name: String(graph.name || 'Không tên'),
            order: graph.order ?? idx,
            updatedAt: graph.updatedAt || Date.now(),
            nodes: normalizeNodesMap(graph.nodes),
            edges: normalizeEdgesList(graph.edges),
            subgraphs: normalizeSubgraphsMap(graph.subgraphs)
        };
    }

    function normalizeGraphFull(graph, idx = 0) {
        return Object.assign({
            thumb: ''
        }, graph || {}, stripGraphToCore(graph || {}, idx));
    }

    // --- Mindflow Schema Migration Pipeline ---
    function migrateMindflowPayload(payload, fromVersion = 1) {
        // Khi bản sau nâng CURRENT_SCHEMAS.mindflow lên 2, 3..., thêm bước chuyển đổi tuần tự ở đây:
        // if (fromVersion < 2) { ... }
        const items = Array.isArray(payload?.items) ? payload.items.map((it, idx) => Object.assign({
            id: it?.id || ('mf_' + Date.now() + '_' + idx),
            title: String(it?.title ?? ''),
            content: String(it?.content ?? ''),
            tagIds: Array.isArray(it?.tagIds) ? [...it.tagIds] : [],
            createdAt: it?.createdAt || Date.now(),
            updatedAt: it?.updatedAt || Date.now()
        }, it || {})) : [];

        const tags = Array.isArray(payload?.tags) ? payload.tags.map((t, idx) => Object.assign({
            id: t?.id || ('mft_' + Date.now() + '_' + idx),
            name: String(t?.name ?? ''),
            color: t?.color || '#3b82f6',
            updatedAt: t?.updatedAt || Date.now()
        }, t || {})) : [];

        return { schemaVersion: CURRENT_SCHEMAS.mindflow, items, tags };
    }

    // --- Lorenet Schema Migration Pipeline ---
    function migrateLorenetPayload(payload, fromVersion = 1) {
        // Cấu trúc mở (extensible envelope) cho Lorenet: giữ nguyên mọi thuộc tính tương lai
        // if (fromVersion < 2) { ... }
        const records = Array.isArray(payload?.records) ? payload.records.map((r, idx) => Object.assign({
            id: r?.id || ('ln_' + Date.now() + '_' + idx),
            type: r?.type || 'entry',
            title: String(r?.title ?? ''),
            data: r?.data ?? {},
            createdAt: r?.createdAt || Date.now(),
            updatedAt: r?.updatedAt || Date.now()
        }, r || {})) : [];

        const meta = (payload?.meta && typeof payload.meta === 'object') ? deepClone(payload.meta) : {};
        return { schemaVersion: CURRENT_SCHEMAS.lorenet, records, meta };
    }

    // --- Mindgraph Schema Migration Pipeline ---
    function migrateMindgraphPayload(payload, fromVersion = 1, coreOnly = false) {
        // if (fromVersion < 2) { ... }
        const rawFolders = Array.isArray(payload?.folders) ? payload.folders : [];
        const rawGraphs  = Array.isArray(payload?.graphs) ? payload.graphs : (Array.isArray(payload?.files) ? payload.files : []);
        const folders = rawFolders.map((f, i) => coreOnly ? stripFolderToCore(f, i) : normalizeFolderFull(f, i));
        const graphs  = rawGraphs.map((g, i) => coreOnly ? stripGraphToCore(g, i) : normalizeGraphFull(g, i));
        const glossary = payload?.glossary ? normalizeGlossary(payload.glossary) : null;
        return { schemaVersion: CURRENT_SCHEMAS.mindgraph, folders, graphs, glossary };
    }

    // --- Chuyển đổi dữ liệu v1 JSON cũ (có Base64) sang v3 ---
    function convertLegacyV1Json(raw) {
        const mediaItems = [];
        let counter = 0;

        const convertDataUrl = (val) => {
            if (typeof val === 'string' && val.startsWith('data:image/')) {
                const blob = dataUrlToBlob(val);
                const id = 'm_mig_' + Date.now() + '_' + (++counter);
                mediaItems.push({ id, blob, mimeType: blob.type, createdAt: Date.now() });
                return 'media://' + id;
            }
            return val;
        };

        const convertHtmlBase64 = (html) => {
            if (!html || typeof html !== 'string' || !html.includes('data:image/')) return html;
            return html.replace(/src=["'](data:image\/[^"']+)["']/gi, (match, dataUrl) => {
                const ref = convertDataUrl(dataUrl);
                const mid = ref.slice(8);
                return `src="${ref}" data-media-id="${mid}"`;
            });
        };

        const mgSettings = normalizeMindgraphSettings(raw.settings || {});
        ['avatar', 'banner', 'mainBg', 'folderPanelBg', 'graphBg', 'editorBg'].forEach((k) => {
            if (mgSettings[k]) mgSettings[k] = convertDataUrl(mgSettings[k]);
        });

        const folders = (raw.folders || []).map((f, idx) => {
            const copy = normalizeFolderFull(f, idx);
            if (copy.icon) copy.icon = convertDataUrl(copy.icon);
            if (copy.fileBg) copy.fileBg = convertDataUrl(copy.fileBg);
            return copy;
        });

        const graphs = (raw.files || raw.graphs || []).map((g, idx) => {
            const copy = normalizeGraphFull(g, idx);
            if (copy.thumb) copy.thumb = convertDataUrl(copy.thumb);
            Object.values(copy.nodes).forEach((n) => {
                if (n.content) n.content = convertHtmlBase64(n.content);
            });
            return copy;
        });

        const glossary = normalizeGlossary(raw.glossary);
        return {
            backupType: 'legacy-v1-mindgraph',
            sourceVersion: 1,
            includesUI: true,
            mindgraphSettings: mgSettings,
            glossary,
            folders,
            graphs,
            mediaItems
        };
    }

    // --- Bộ phân tích & chuẩn hóa gói khôi phục tổng quát ---
    function normalizeIncomingBackup({ manifest, data, mediaItems }) {
        // Trường hợp 1: ZIP v3+ chuẩn mới (có backup-manifest.json)
        if (manifest && manifest.backupType) {
            const type = manifest.backupType;
            const schemas = manifest.schemas || {};
            if (type === 'full-web') {
                const mg = migrateMindgraphPayload(
                    { folders: data.mindgraph?.folders, graphs: data.mindgraph?.graphs, glossary: data.glossary },
                    schemas.mindgraph || 1,
                    false
                );
                const mf = migrateMindflowPayload(data.mindflow || {}, schemas.mindflow || 1);
                const ln = migrateLorenetPayload(data.lorenet || {}, schemas.lorenet || 1);
                return {
                    backupType: 'full-web',
                    sourceVersion: manifest.formatVersion || 3,
                    includesUI: true,
                    homeConfig: normalizeHomeConfig(data.homeConfig),
                    mindgraphSettings: normalizeMindgraphSettings(data.mindgraphSettings),
                    glossary: mg.glossary || normalizeGlossary(data.glossary),
                    folders: mg.folders,
                    graphs: mg.graphs,
                    mindflowItems: mf.items,
                    mindflowTags: mf.tags,
                    lorenetRecords: ln.records,
                    lorenetMeta: ln.meta,
                    mediaItems: mediaItems || []
                };
            }
            if (type === 'core-mindgraph') {
                const mg = migrateMindgraphPayload(data, schemas.mindgraph || 1, true);
                return {
                    backupType: 'core-mindgraph',
                    sourceVersion: manifest.formatVersion || 3,
                    includesUI: false,
                    folders: mg.folders,
                    graphs: mg.graphs,
                    glossary: mg.glossary,
                    mediaItems: mediaItems || []
                };
            }
            if (type === 'core-mindflow') {
                const mf = migrateMindflowPayload(data, schemas.mindflow || 1);
                return {
                    backupType: 'core-mindflow',
                    sourceVersion: manifest.formatVersion || 3,
                    includesUI: false,
                    mindflowItems: mf.items,
                    mindflowTags: mf.tags,
                    mediaItems: mediaItems || []
                };
            }
            if (type === 'core-lorenet') {
                const ln = migrateLorenetPayload(data, schemas.lorenet || 1);
                return {
                    backupType: 'core-lorenet',
                    sourceVersion: manifest.formatVersion || 3,
                    includesUI: false,
                    lorenetRecords: ln.records,
                    lorenetMeta: ln.meta,
                    mediaItems: mediaItems || []
                };
            }
            throw new Error(`Loại sao lưu không được hỗ trợ: ${type}`);
        }

        // Trường hợp 2: ZIP v2 cũ (không có backup-manifest.json, data.formatVersion === 2)
        if (data && (data.formatVersion === 2 || Array.isArray(data.graphs))) {
            const mg = migrateMindgraphPayload(
                { folders: data.folders, graphs: data.graphs, glossary: data.glossary },
                1,
                false
            );
            return {
                backupType: 'legacy-v2-mindgraph',
                sourceVersion: 2,
                includesUI: true,
                mindgraphSettings: normalizeMindgraphSettings(data.settings || {}),
                glossary: mg.glossary || normalizeGlossary(data.glossary),
                folders: mg.folders,
                graphs: mg.graphs,
                mediaItems: mediaItems || []
            };
        }

        throw new Error('Không nhận diện được định dạng gói sao lưu.');
    }

    global.MigrationEngine = {
        CURRENT_FORMAT_VERSION,
        CURRENT_SCHEMAS,
        DEFAULT_HOME_CONFIG,
        DEFAULT_MG_SETTINGS,
        deepClone,
        dataUrlToBlob,
        extractMediaIdsDeep,
        normalizeHomeConfig,
        normalizeMindgraphSettings,
        normalizeGlossary,
        stripFolderToCore,
        stripGraphToCore,
        normalizeFolderFull,
        normalizeGraphFull,
        migrateMindgraphPayload,
        migrateMindflowPayload,
        migrateLorenetPayload,
        convertLegacyV1Json,
        normalizeIncomingBackup
    };
})(window);
