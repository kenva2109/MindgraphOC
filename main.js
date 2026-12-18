/* main.js - Điều hướng Đa OU, Media Engine, Backup Center & Khởi động */
const DEFAULT_AVATAR = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="%23e2e8f0"/></svg>';
const mediaUrlCache = new Map();
let activeSectionName = 'home', currentOuId = null, currentOuRecord = null;

function getCurrentOU() { return currentOuRecord; }
function getCurrentOUId() { return currentOuId; }
function syncCurrentOURecord(ou) { if (ou && ou.id === currentOuId) currentOuRecord = ou; }
window.getCurrentOU = getCurrentOU; window.getCurrentOUId = getCurrentOUId; window.syncCurrentOURecord = syncCurrentOURecord;

function showToast(msg) {
    const c = document.getElementById('toast-container'), t = document.createElement('div');
    t.className = 'toast'; t.innerText = msg; c.appendChild(t);
    setTimeout(() => { if (t.parentNode) t.parentNode.removeChild(t); }, 2800);
}
function escapeHtml(str) { return String(str ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
function formatBytes(bytes) {
    if (bytes === null || bytes === undefined || isNaN(bytes)) return 'Không rõ';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1073741824) return (bytes / 1048576).toFixed(2) + ' MB';
    return (bytes / 1073741824).toFixed(2) + ' GB';
}
function addLight(color, amount) {
    if (!color || !color.startsWith('#')) return '#ffffff';
    if (color.length === 4) color = '#' + color[1]+color[1]+color[2]+color[2]+color[3]+color[3];
    const clamp = (v) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0');
    return '#' + clamp(parseInt(color.substring(1,3),16)+amount) + clamp(parseInt(color.substring(3,5),16)+amount) + clamp(parseInt(color.substring(5,7),16)+amount);
}
async function resolveMediaUrl(ref) {
    if (!ref) return '';
    if (typeof ref === 'string' && ref.startsWith('media://')) {
        const id = ref.slice(8);
        if (mediaUrlCache.has(id)) return mediaUrlCache.get(id);
        try { const rec = await MindGraphDB.getMedia(id); if (!rec || !rec.blob) return ''; const u = URL.createObjectURL(rec.blob); mediaUrlCache.set(id, u); return u; }
        catch (_) { return ''; }
    }
    return ref;
}
function revokeMediaCacheIds(ids) { ids.forEach((id) => { if (mediaUrlCache.has(id)) { URL.revokeObjectURL(mediaUrlCache.get(id)); mediaUrlCache.delete(id); } }); }
function canvasToBlob(canvas, quality = 0.85, preserveAlpha = false) {
    return new Promise((resolve) => {
        canvas.toBlob((wb) => {
            if (wb && wb.type === 'image/webp') resolve(wb);
            else canvas.toBlob((fb) => resolve(fb), preserveAlpha ? 'image/png' : 'image/jpeg', quality);
        }, 'image/webp', quality);
    });
}
function resizeAndStoreImageFile(file, maxWidth = 1400, preserveAlpha = false) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Không đọc được file ảnh'));
        reader.onload = (ev) => {
            const img = new Image();
            img.onerror = () => reject(new Error('File không phải ảnh hợp lệ'));
            img.onload = async () => {
                try {
                    const canvas = document.createElement('canvas');
                    let w = img.width, h = img.height;
                    if (w > maxWidth || (preserveAlpha && h > maxWidth)) { const r = Math.min(maxWidth / w, preserveAlpha ? (maxWidth / h) : 1); w = Math.round(w * r); h = Math.round(h * r); }
                    canvas.width = w; canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    if (preserveAlpha) ctx.clearRect(0, 0, w, h);
                    ctx.drawImage(img, 0, 0, w, h);
                    const blob = await canvasToBlob(canvas, preserveAlpha ? 0.92 : 0.84, preserveAlpha);
                    const mediaId = await MindGraphDB.putMedia(blob, null, file.name || '');
                    const blobUrl = URL.createObjectURL(blob); mediaUrlCache.set(mediaId, blobUrl);
                    resolve({ mediaId, blobUrl });
                } catch (err) { reject(err); }
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    });
}

let modalMode = 'prompt', modalCallback = null;
function openModalPrompt(title, defaultVal, callback) {
    document.getElementById('custom-modal').style.display = 'flex';
    document.getElementById('modal-title').innerText = title;
    document.getElementById('modal-msg').style.display = 'none';
    const inp = document.getElementById('modal-input'); inp.style.display = 'block'; inp.value = defaultVal || '';
    setTimeout(() => { inp.focus(); inp.select(); }, 20);
    document.getElementById('btn-modal-cancel').style.display = 'inline-block';
    document.getElementById('btn-modal-ok').innerText = 'Xác nhận';
    modalMode = 'prompt'; modalCallback = callback;
}
function openModalConfirm(message, callback) {
    document.getElementById('custom-modal').style.display = 'flex';
    document.getElementById('modal-title').innerText = 'Xác nhận';
    const msg = document.getElementById('modal-msg'); msg.style.display = 'block'; msg.innerText = message;
    document.getElementById('modal-input').style.display = 'none';
    document.getElementById('btn-modal-cancel').style.display = 'inline-block';
    document.getElementById('btn-modal-ok').innerText = 'Đồng ý';
    modalMode = 'confirm'; modalCallback = callback;
}
function openModalAlert(message) {
    document.getElementById('custom-modal').style.display = 'flex';
    document.getElementById('modal-title').innerText = 'Thông báo';
    const msg = document.getElementById('modal-msg'); msg.style.display = 'block'; msg.innerText = message;
    document.getElementById('modal-input').style.display = 'none';
    document.getElementById('btn-modal-cancel').style.display = 'none';
    document.getElementById('btn-modal-ok').innerText = 'Đã hiểu';
    modalMode = 'alert'; modalCallback = null;
}
function cancelModal() { document.getElementById('custom-modal').style.display = 'none'; const cb = modalCallback; modalCallback = null; if (modalMode === 'confirm' && cb) cb(false); }
function submitModal() { document.getElementById('custom-modal').style.display = 'none'; const cb = modalCallback; modalCallback = null; if (modalMode === 'prompt' && cb) cb(document.getElementById('modal-input').value); else if (modalMode === 'confirm' && cb) cb(true); }
document.getElementById('modal-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitModal(); } else if (e.key === 'Escape') { e.preventDefault(); cancelModal(); } });

async function flushPendingSaves() {
    if (typeof window.flushMindgraphPendingSave === 'function') await window.flushMindgraphPendingSave();
    if (window.ComeToLive?.flushSave) await window.ComeToLive.flushSave();
    if (window.Mindflow?.flushSave) await window.Mindflow.flushSave();
}
window.flushPendingSaves = flushPendingSaves;

async function openOU(ouId, pushHash = true) {
    const raw = await MindGraphDB.getOU(ouId);
    if (!raw) { await navigateTo('home', pushHash); return; }
    currentOuId = raw.id; currentOuRecord = MigrationEngine.normalizeOU(raw, raw.order ?? 0);
    if (window.ThemeDictionary) await ThemeDictionary.refreshForOU(currentOuId);
    await navigateTo('ou-hub', pushHash);
}
window.openOU = openOU;

async function navigateTo(sectionName, pushHash = true) {
    const valid = ['home', 'ou-hub', 'mindgraph', 'mindflow', 'cometolive', 'lorenet'];
    let target = valid.includes(sectionName) ? sectionName : 'home';
    closeHeaderMenu();
    if (window.ThemeDictionary) ThemeDictionary.hidePopover(true);
    await flushPendingSaves();
    if (window.RichImageTools) window.RichImageTools.deselectRichImage();
    if (target !== 'home' && !currentOuId) {
        const ous = await MindGraphDB.getAllOUs();
        if (ous.length > 0) { currentOuId = ous[0].id; currentOuRecord = MigrationEngine.normalizeOU(ous[0], 0); }
        else target = 'home';
    }
    activeSectionName = target;
    valid.forEach((s) => document.getElementById(s + '-view')?.classList.toggle('active-section', s === target));
    if (pushHash) {
        const h = target === 'home' ? '#home' : `#${target}/${encodeURIComponent(currentOuId)}`;
        if (location.hash !== h) history.pushState(null, '', h);
    }
    if (target === 'home') { HomePortal.toggleEditMode('ou', false); await HomePortal.reloadOUs(); }
    else if (target === 'ou-hub') { HomePortal.toggleEditMode('home', false); const l = await MindGraphDB.getOU(currentOuId); if (l) currentOuRecord = MigrationEngine.normalizeOU(l, l.order ?? 0); await HomePortal.renderOUHub(currentOuRecord); }
    else if (target === 'mindgraph') await loadMindgraphForOU(currentOuId);
    else if (target === 'mindflow') await Mindflow.onEnter(currentOuId);
    else if (target === 'cometolive') await ComeToLive.onEnter(currentOuId);
    else if (target === 'lorenet') await LorenetModule.onEnter(currentOuId);
}

window.addEventListener('hashchange', async () => { await applyHashRoute(); });
async function applyHashRoute() {
    const [sec, enc] = (location.hash || '#home').replace(/^#/, '').split('/');
    if (enc) { const rec = await MindGraphDB.getOU(decodeURIComponent(enc)); if (rec) { currentOuId = rec.id; currentOuRecord = MigrationEngine.normalizeOU(rec, rec.order ?? 0); } }
    await navigateTo(sec || 'home', false);
}

let pendingImportExpectedScope = 'any';
async function openBackupCenter(highlightScope = 'full-web') {
    const ous = await MindGraphDB.getAllOUs(), sel = document.getElementById('backup-target-ou-select');
    if (sel) { sel.innerHTML = ous.map((o) => `<option value="${o.id}">${escapeHtml(o.name)}</option>`).join(''); sel.value = (currentOuId && ous.some((o) => o.id === currentOuId)) ? currentOuId : (ous[0]?.id || ''); }
    ['full-web', 'core-all', 'core-ou', 'core-mindgraph', 'core-mindflow', 'core-cometolive', 'core-lorenet'].forEach((id) => document.getElementById('backup-card-' + id)?.classList.toggle('highlighted', id === highlightScope));
    document.getElementById('backup-center-modal').style.display = 'flex';
}
function closeBackupCenter() { document.getElementById('backup-center-modal').style.display = 'none'; }
function getBackupSelectedOuId() { return document.getElementById('backup-target-ou-select')?.value || currentOuId; }

async function triggerExportBackup(scope) {
    try {
        showToast('Đang đóng gói file sao lưu .zip...');
        const ouId = getBackupSelectedOuId();
        let res;
        if (scope === 'full-web') res = await BackupManager.exportFullWebBackup();
        else if (scope === 'core-all') res = await BackupManager.exportCoreAllBackup();
        else if (scope === 'core-ou') res = await BackupManager.exportOUCoreBackup(ouId);
        else if (scope === 'core-mindgraph') res = await BackupManager.exportMindgraphCoreBackup(ouId, document.getElementById('chk-mg-include-glossary')?.checked ?? true);
        else if (scope === 'core-mindflow') res = await BackupManager.exportMindflowCoreBackup(ouId);
        else if (scope === 'core-cometolive') res = await BackupManager.exportCtlCoreBackup(ouId);
        else if (scope === 'core-lorenet') res = await BackupManager.exportLorenetCoreBackup(ouId);
        showToast(`Đã xuất sao lưu (${formatBytes(res.size)})!`);
    } catch (err) { openModalAlert('Lỗi khi xuất sao lưu: ' + err.message); }
}

function triggerImportBackup(expectedScope = 'any') { pendingImportExpectedScope = expectedScope; const inp = document.getElementById('importBackupInput'); inp.value = ''; inp.click(); }

async function handleImportBackupFile(e) {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try {
        showToast('Đang kiểm tra gói sao lưu...');
        const parsed = await BackupManager.inspectBackupFile(file);
        const targetOuId = getBackupSelectedOuId(), targetOu = targetOuId ? await MindGraphDB.getOU(targetOuId) : null;
        const info = BackupManager.describeBackupSummary(parsed, targetOu?.name || '');

        if ((pendingImportExpectedScope === 'core-all' && parsed.backupType !== 'core-all') ||
            (pendingImportExpectedScope === 'core-ou' && parsed.backupType !== 'core-ou') ||
            (pendingImportExpectedScope === 'core-mindgraph' && !['core-mindgraph', 'legacy-v1-mindgraph', 'legacy-v2-mindgraph'].includes(parsed.backupType)) ||
            (pendingImportExpectedScope === 'core-mindflow' && parsed.backupType !== 'core-mindflow') ||
            (pendingImportExpectedScope === 'core-cometolive' && parsed.backupType !== 'core-cometolive') ||
            (pendingImportExpectedScope === 'core-lorenet' && parsed.backupType !== 'core-lorenet')) {
            openModalAlert(`File "${file.name}" là gói [${info.label}], không khớp với nút khôi phục bạn vừa chọn.`);
            return;
        }

        openModalConfirm(`File: ${file.name}\nLoại gói: ${info.label}\n\n${info.details}\n\n⚠️ ${info.warning}\n\nBạn có chắc chắn muốn khôi phục?`, async (ok) => {
            if (!ok) return;
            try {
                showToast('Đang khôi phục dữ liệu...');
                await BackupManager.applyParsedBackup(parsed, pendingImportExpectedScope, targetOuId);
                closeBackupCenter(); showToast('Khôi phục thành công! Đang tải lại...');
                setTimeout(() => location.reload(), 600);
            } catch (err2) { openModalAlert('Khôi phục thất bại: ' + err2.message); }
        });
    } catch (err) { openModalAlert('File sao lưu không hợp lệ:\n' + err.message); }
}

async function openStorageModal() { document.getElementById('storage-modal').style.display = 'flex'; await refreshStorageStats(); }
function closeStorageModal() { document.getElementById('storage-modal').style.display = 'none'; }
async function refreshStorageStats() {
    const [st, media, ous, graphs, mfi, mft, ctld, lnr] = await Promise.all([
        MindGraphDB.getStorageStatus(), MindGraphDB.getAllMedia(), MindGraphDB.getAllOUs(), MindGraphDB.getAllGraphs(),
        MindGraphDB.getAllMindflowItems(), MindGraphDB.getAllMindflowThemes(), MindGraphDB.getAllCtlDocs(), MindGraphDB.getAllLorenetRecords()
    ]);
    const mediaBytes = media.reduce((s, m) => s + (m.size || m.blob?.size || 0), 0);
    document.getElementById('storage-stats-body').innerHTML = `
        <div class="storage-stat-card"><small>Dung lượng trình duyệt</small><b>${formatBytes(st.usage)} / ${formatBytes(st.quota)}</b></div>
        <div class="storage-stat-card"><small>OU &amp; Mindgraph</small><b>${ous.length} OU · ${graphs.length} đồ thị</b></div>
        <div class="storage-stat-card"><small>Mindflow · CTL · Lorenet</small><b>MF: ${mfi.length} (${mft.length} Th) · CTL: ${ctld.length} · LN: ${lnr.length}</b></div>
        <div class="storage-stat-card"><small>Ảnh &amp; Tệp (Blob)</small><b>${media.length} tệp (${formatBytes(mediaBytes)})</b></div>
    `;
    document.getElementById('storage-persist-note').innerText = st.persisted === true
        ? '✅ Đã cấp quyền lưu trữ bền vững. Vẫn nên sao lưu .zip định kỳ.'
        : '⚠️ Chưa cấp quyền bền vững. Hãy bấm "Quyền bền vững" và sao lưu .zip thường xuyên.';
}
async function requestPersistentStorageUI() { const g = await MindGraphDB.requestPersistence(); await refreshStorageStats(); showToast(g ? 'Đã cấp quyền bền vững!' : 'Trình duyệt chưa cấp tự động.'); }
async function runGarbageCollection() {
    const used = await BackupManager.collectAllReferencedMediaIds(typeof window.getCurrentWorkingGraph === 'function' ? window.getCurrentWorkingGraph() : null);
    const allMedia = await MindGraphDB.getAllMedia();
    const orphanIds = []; let freed = 0;
    allMedia.forEach((m) => { if (!used.has(m.id)) { orphanIds.push(m.id); freed += (m.size || m.blob?.size || 0); } });
    if (orphanIds.length === 0) { showToast('Bộ nhớ sạch, không có tệp rác!'); return; }
    await MindGraphDB.deleteMediaBulk(orphanIds); revokeMediaCacheIds(orphanIds); await refreshStorageStats();
    showToast(`Đã dọn ${orphanIds.length} tệp rác (${formatBytes(freed)})!`);
}

async function ensureInitialOUsAndMigration() {
    if ((await MindGraphDB.getAllOUs()).length > 0) return;
    const now = Date.now(), defaultOuId = 'ou_default';
    const [oldSettings, oldGlossary, oldFolders, oldGraphs, oldMfItems, oldLnRecords, oldLnMeta] = await Promise.all([
        MindGraphDB.getSetting('appSettings', null), MindGraphDB.getSetting('glossary', null), MindGraphDB.getAllFolders(),
        MindGraphDB.getAllGraphs(), MindGraphDB.getAllMindflowItems(), MindGraphDB.getAllLorenetRecords(), MindGraphDB.getSetting('lorenetMeta', {})
    ]);
    await MindGraphDB.putOU(MigrationEngine.normalizeOU({
        id: defaultOuId, name: 'OU Chính', icon: '', pinned: true, order: 0, createdAt: now, updatedAt: now,
        mindgraphSettings: oldSettings || MigrationEngine.DEFAULT_MG_SETTINGS,
        glossary: oldGlossary || { abbr: [{ key: 'ko', val: 'không' }], kw: [{ key: 'IndexedDB', val: 'Cơ sở dữ liệu nhị phân dung lượng lớn chạy offline' }] },
        lorenetMeta: oldLnMeta || {}
    }, 0));
    await MindGraphDB.putMindflowTheme({ id: 'theme_hl_' + defaultOuId, ouId: defaultOuId, name: 'Highlight', isSystemHighlight: true, coreTitle: 'Highlight — Core', coreContent: '', createdAt: now, updatedAt: now });

    if (oldFolders.length || oldGraphs.length || oldMfItems.length || oldLnRecords.length) {
        if (oldFolders.length) await MindGraphDB.putFoldersBulk(oldFolders.map((f) => Object.assign({}, f, { ouId: f.ouId || defaultOuId })));
        if (oldGraphs.length) await MindGraphDB.putGraphsBulk(oldGraphs.map((g) => Object.assign({}, g, { ouId: g.ouId || defaultOuId })));
        if (oldMfItems.length) await MindGraphDB.putMindflowItemsBulk(oldMfItems.map((it) => Object.assign({}, it, { ouId: it.ouId || defaultOuId })));
        for (const r of oldLnRecords) await MindGraphDB.putLorenetRecord(Object.assign({}, r, { ouId: r.ouId || defaultOuId }));
        showToast('Đã tự động đưa dữ liệu cũ vào "OU Chính"!'); return;
    }
    try {
        const legacyStr = localStorage.getItem('MIND_GRAPH_WORKSPACE_V1');
        if (legacyStr) { await BackupManager.applyParsedBackup(MigrationEngine.convertLegacyV1Json(JSON.parse(legacyStr)), 'any', defaultOuId); showToast('Đã chuyển dữ liệu cũ vào "OU Chính"!'); return; }
    } catch (_) {}

    const fId = 'folder_' + now, fileId = 'file_' + now, nId = 'n_' + now;
    await MindGraphDB.putFolder({ id: fId, ouId: defaultOuId, name: 'Dự án mẫu', icon: '', fileBg: '', fileOverlayColor: '#ffffff', fileOverlayOpacity: 0.75, order: 0, updatedAt: now });
    await MindGraphDB.putGraph({ id: fileId, ouId: defaultOuId, folderId: fId, name: 'Đồ thị gốc', thumb: '', order: 0, updatedAt: now, nodes: { [nId]: { id: nId, title: 'Khởi đầu', content: 'Không gian Mindgraph riêng của OU Chính.', x: 200, y: 180, subgraphIds: [] } }, edges: [], subgraphs: {} });
}


/* ==============================================
   MÀU NỀN CHUNG TOÀN WEB & OVERRIDE TỪNG CHUYÊN MỤC
   ============================================== */
function computeSurfacePalette(hexColor) {
    let hex = (hexColor && hexColor.startsWith('#')) ? hexColor : '#f8fafc';
    if (hex.length === 4) hex = '#' + hex[1]+hex[1]+hex[2]+hex[2]+hex[3]+hex[3];
    const r = parseInt(hex.substring(1, 3), 16) || 0;
    const g = parseInt(hex.substring(3, 5), 16) || 0;
    const b = parseInt(hex.substring(5, 7), 16) || 0;
    const isDark = (0.2126 * r + 0.7152 * g + 0.0722 * b) < 135;
    if (isDark) {
        return {
            isDark: true,
            bg: hex,
            panel: addLight(hex, 14),
            text: '#f1f5f9',
            border: 'rgba(255, 255, 255, 0.24)',
            overlayPanel: 'rgba(0, 0, 0, 0.78)'
        };
    }
    return {
        isDark: false,
        bg: hex,
        panel: addLight(hex, 12),
        text: '#1e293b',
        border: 'rgba(0, 0, 0, 0.2)',
        overlayPanel: 'rgba(255, 255, 255, 0.85)'
    };
}
window.computeSurfacePalette = computeSurfacePalette;

function applyGlobalWorkspaceTheme(hexColor) {
    const tokens = computeSurfacePalette(hexColor);
    const root = document.documentElement;
    root.style.setProperty('--bg', tokens.bg);
    root.style.setProperty('--panel', tokens.panel);
    root.style.setProperty('--text', tokens.text);
    root.style.setProperty('--border', tokens.border);
    root.style.setProperty('--overlay-panel', tokens.overlayPanel);
}
window.applyGlobalWorkspaceTheme = applyGlobalWorkspaceTheme;

let wsBgModalCb = null;
function openWorkspaceBgModal({ title, useGlobal, color, onSave }) {
    wsBgModalCb = onSave;
    document.getElementById('ws-bg-modal-title').innerText = title || '🎨 Màu nền giao diện';
    document.getElementById('ws-bg-use-global').checked = Boolean(useGlobal);
    const colInp = document.getElementById('ws-bg-color-input');
    colInp.value = color || (window.HomePortal ? HomePortal.getGlobalBgColor() : '#f8fafc');
    document.getElementById('ws-bg-modal').style.display = 'flex';
}
window.openWorkspaceBgModal = openWorkspaceBgModal;

async function saveWorkspaceBgModal() {
    const useGlobal = document.getElementById('ws-bg-use-global').checked;
    const color = document.getElementById('ws-bg-color-input').value;
    document.getElementById('ws-bg-modal').style.display = 'none';
    if (wsBgModalCb) await wsBgModalCb(useGlobal, color);
    wsBgModalCb = null;
}
window.saveWorkspaceBgModal = saveWorkspaceBgModal;

/* ==============================================
   SPELLCHECK TOGGLE (GIẢM LAG BÀN PHÍM DI ĐỘNG)
   ============================================== */
let spellcheckEnabled = false;
function applySpellcheckSetting(enabled) {
    spellcheckEnabled = Boolean(enabled);
    document.querySelectorAll('[contenteditable="true"], textarea, input[type="text"]').forEach((el) => {
        el.setAttribute('spellcheck', spellcheckEnabled ? 'true' : 'false');
    });
}
async function toggleSpellcheckSetting() {
    applySpellcheckSetting(!spellcheckEnabled);
    await MindGraphDB.setSetting('spellcheckEnabled', spellcheckEnabled);
    showToast(spellcheckEnabled ? 'Đã BẬT kiểm tra chính tả trình duyệt' : 'Đã TẮT kiểm tra chính tả (gõ mượt hơn trên di động)');
}
window.toggleSpellcheckSetting = toggleSpellcheckSetting;

/* ==============================================
   UNIFIED 3-DOT VERTICAL HEADER OVERFLOW MENU (⋮)
   ============================================== */
function closeHeaderMenu() {
    const pop = document.getElementById('global-header-menu');
    if (pop) pop.style.display = 'none';
}
window.closeHeaderMenu = closeHeaderMenu;

function openHeaderMenu(btnEl, context) {
    const pop = document.getElementById('global-header-menu');
    if (!pop) return;
    if (pop.style.display === 'flex' && pop.dataset.ctx === context) {
        closeHeaderMenu();
        return;
    }
    pop.dataset.ctx = context;

    const spellItem = `<button onclick="closeHeaderMenu(); toggleSpellcheckSetting()">🔤 Kiểm tra chính tả: <b>${spellcheckEnabled ? 'Bật' : 'Tắt (Mượt)'}</b></button>`;
    const abbrItem = `<button onclick="closeHeaderMenu(); Abbreviations.open()">⌨️ Bảng Viết Tắt (Toàn web)</button>`;
    const dictItem = `<button onclick="closeHeaderMenu(); ThemeDictionary.open()">📚 Từ điển Theme (OU này)</button>`;
    const storageItem = `<button onclick="closeHeaderMenu(); openStorageModal()">💾 Quản lý Bộ nhớ (GC)</button>`;
    const homeItem = `<button onclick="closeHeaderMenu(); navigateTo('home')">🏠 Về Trang chủ</button>`;
    const sep = `<hr class="hm-sep">`;

    let html = '';
    if (context === 'home') {
        html = `
            <button onclick="closeHeaderMenu(); HomePortal.toggleEditMode('home')">✏️ Chỉnh sửa Trang chủ</button>
            <button onclick="closeHeaderMenu(); HomePortal.openGlobalBgModal()">🎨 Màu nền chung toàn web</button>
            <button onclick="closeHeaderMenu(); HomePortal.openBgModal('home')">🖼 Nền &amp; Lớp phủ Trang chủ</button>
            ${sep}
            ${abbrItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('full-web')">📦 Sao lưu / Khôi phục</button>
            ${storageItem}
            ${spellItem}
        `;
    } else if (context === 'ou-hub') {
        html = `
            <button onclick="closeHeaderMenu(); HomePortal.toggleEditMode('ou')">✏️ Chỉnh sửa Giao diện OU</button>
            <button onclick="closeHeaderMenu(); HomePortal.openBgModal('ou')">🖼 Nền &amp; Lớp phủ OU</button>
            <button onclick="closeHeaderMenu(); HomePortal.openGlobalBgModal()">🎨 Màu nền chung toàn web</button>
            ${sep}
            ${dictItem}
            ${abbrItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-ou')">📦 Sao lưu / Khôi phục OU</button>
            ${storageItem}
            ${spellItem}
            ${sep}
            ${homeItem}
        `;
    } else if (context === 'mindgraph') {
        const inWs = document.getElementById('workspace-view').style.display === 'flex';
        html = `
            <button onclick="closeHeaderMenu(); openMindgraphBgPicker()">🎨 Màu nền Mindgraph</button>
            <button onclick="closeHeaderMenu(); manageBackground('mainBg')">🌍 Ảnh nền Mindgraph</button>
            <button onclick="closeHeaderMenu(); manageBackground('webBanner')">🖼 Ảnh nền Header</button>
            <button onclick="closeHeaderMenu(); manageBackground('webAvatar')">🪪 Đổi ảnh đại diện</button>
            <button onclick="closeHeaderMenu(); changeWebTitle()">✏️ Đổi tên Mindgraph</button>
            ${inWs ? `
                ${sep}
                <button onclick="closeHeaderMenu(); manageBackground('graphBg')">🖼 Ảnh nền Bảng vẽ</button>
                <button onclick="closeHeaderMenu(); manageBackground('editorBg')">🖼 Ảnh nền Khung soạn thảo</button>
                <button onclick="closeHeaderMenu(); formatEditorContent(false)">✨ Áp dụng Ghi chú Từ khóa</button>
            ` : ''}
            ${sep}
            ${dictItem}
            ${abbrItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-mindgraph')">📦 Sao lưu / Khôi phục</button>
            ${storageItem}
            ${spellItem}
            ${sep}
            ${homeItem}
        `;
    } else if (context === 'cometolive') {
        html = `
            <button onclick="closeHeaderMenu(); ComeToLive.triggerImportFile()">⬆ Nhập file (.docx / .txt)</button>
            <button onclick="closeHeaderMenu(); ComeToLive.exportCurrent('docx')">⬇ Xuất Word (.docx)</button>
            <button onclick="closeHeaderMenu(); ComeToLive.exportCurrent('txt')">⬇ Xuất văn bản (.txt)</button>
            <button onclick="closeHeaderMenu(); ComeToLive.exportCurrent('pdf')">⬇ In / Lưu PDF (.pdf)</button>
            <button onclick="closeHeaderMenu(); ComeToLive.applyGlossaryKeywords()">✨ Áp dụng Ghi chú Từ khóa</button>
            ${sep}
            <button onclick="closeHeaderMenu(); ComeToLive.openBgPicker()">🎨 Màu nền Come to live</button>
            ${dictItem}
            ${abbrItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-cometolive')">📦 Sao lưu / Khôi phục</button>
            ${storageItem}
            ${spellItem}
            ${sep}
            ${homeItem}
        `;
    } else if (context === 'mindflow') {
        const sub = window.Mindflow ? Mindflow.getSubView() : 'landing';
        html = `
            <button onclick="closeHeaderMenu(); Mindflow.switchSubView('landing')">📌 Tổng quan Mindflow</button>
            <button onclick="closeHeaderMenu(); Mindflow.switchSubView('flow')">💬 Mở Rootflow</button>
            <button onclick="closeHeaderMenu(); Mindflow.switchSubView('theme')">🏷 Mở Theme &amp; Core</button>
            ${sep}
            ${sub === 'flow' ? `<button onclick="closeHeaderMenu(); Mindflow.openAppearanceModal('flowAppearance')">🎨 Giao diện Rootflow</button>` : ''}
            ${sub === 'theme' ? `
                <button onclick="closeHeaderMenu(); Mindflow.openAppearanceModal('themeFlowAppearance')">🎨 Giao diện Theme Flow</button>
                <button onclick="closeHeaderMenu(); Mindflow.openAppearanceModal('themeCoreAppearance')">🎨 Giao diện Core</button>
                <button onclick="closeHeaderMenu(); Mindflow.triggerImportCore()">⬆ Nhập file vào Core</button>
                <button onclick="closeHeaderMenu(); Mindflow.exportThemeCore('docx')">⬇ Xuất Core (.docx)</button>
                <button onclick="closeHeaderMenu(); Mindflow.exportThemeCore('txt')">⬇ Xuất Core (.txt)</button>
                <button onclick="closeHeaderMenu(); Mindflow.exportThemeCore('pdf')">⬇ Xuất Core (.pdf)</button>
                <button onclick="closeHeaderMenu(); Mindflow.coreApplyKeywords()">✨ Áp dụng Ghi chú Từ khóa (Core)</button>
            ` : ''}
            ${sep}
            ${dictItem}
            ${abbrItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-mindflow')">📦 Sao lưu / Khôi phục</button>
            ${storageItem}
            ${spellItem}
            ${sep}
            ${homeItem}
        `;
    } else if (context === 'lorenet') {
        html = `
            <button onclick="closeHeaderMenu(); LorenetModule.openBgPicker()">🎨 Màu nền Lorenet</button>
            ${sep}
            ${dictItem}
            ${abbrItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-lorenet')">📦 Sao lưu / Khôi phục</button>
            ${storageItem}
            ${spellItem}
            ${sep}
            ${homeItem}
        `;
    }

    pop.innerHTML = html;
    pop.style.display = 'flex';
    const rect = btnEl.getBoundingClientRect();
    const mw = Math.min(265, window.innerWidth - 16);
    pop.style.width = mw + 'px';
    const left = Math.max(8, Math.min(rect.right - mw, window.innerWidth - mw - 8));
    const top = Math.min(rect.bottom + 6, window.innerHeight - Math.min(pop.scrollHeight, window.innerHeight * 0.78) - 8);
    pop.style.left = left + 'px';
    pop.style.top = Math.max(8, top) + 'px';
}
window.openHeaderMenu = openHeaderMenu;
document.addEventListener('click', (e) => {
    const pop = document.getElementById('global-header-menu');
    if (pop && pop.style.display === 'flex' && !pop.contains(e.target) && !e.target.closest('.header-more-btn')) {
        closeHeaderMenu();
    }
});

async function bootApp() {
    if (location.protocol === 'file:') document.getElementById('file-protocol-warning').style.display = 'block';
    try {
        await MindGraphDB.open(); MindGraphDB.requestPersistence();
        await ensureInitialOUsAndMigration();
        await Abbreviations.load();
        applySpellcheckSetting(await MindGraphDB.getSetting('spellcheckEnabled', false));
        await HomePortal.load();
        await applyHashRoute();
    } catch (err) { openModalAlert('Không thể khởi tạo IndexedDB: ' + err.message + '\nHãy mở cửa sổ thường qua localhost hoặc HTTPS.'); }
}

bootApp();
