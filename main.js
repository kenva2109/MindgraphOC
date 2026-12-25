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
const MAX_IMAGE_BYTES = 500 * 1024; // 500 KB trần cứng cho mọi ảnh tải lên từ mọi thiết bị

function encodeCanvasSingle(canvas, quality, preserveAlpha) {
    return new Promise((resolve) => {
        canvas.toBlob((wb) => {
            if (wb && wb.type === 'image/webp') {
                resolve(wb);
                return;
            }
            if (preserveAlpha) {
                canvas.toBlob((pngBlob) => resolve(pngBlob), 'image/png');
                return;
            }
            // Safari/iOS không hỗ trợ mã hóa WebP -> chuyển sang JPEG nền trắng gọn nhẹ thay vì PNG khổng lồ
            const opaque = document.createElement('canvas');
            opaque.width = canvas.width;
            opaque.height = canvas.height;
            const octx = opaque.getContext('2d');
            octx.fillStyle = '#ffffff';
            octx.fillRect(0, 0, opaque.width, opaque.height);
            octx.drawImage(canvas, 0, 0);
            opaque.toBlob((jpgBlob) => resolve(jpgBlob), 'image/jpeg', quality);
        }, 'image/webp', quality);
    });
}

async function canvasToBlob(canvas, quality = 0.84, preserveAlpha = false, maxBytes = MAX_IMAGE_BYTES) {
    let workCanvas = canvas;
    const qualities = preserveAlpha ? [quality, 0.72, 0.56] : [quality, 0.74, 0.62, 0.50, 0.38];
    let bestBlob = null;

    for (let scalePass = 0; scalePass < 5; scalePass++) {
        for (const q of qualities) {
            const blob = await encodeCanvasSingle(workCanvas, q, preserveAlpha);
            if (!blob) continue;
            bestBlob = blob;
            if (blob.size <= maxBytes) return blob;
            // Nếu trình duyệt rơi về PNG (không bị ảnh hưởng bởi tham số quality), thoát vòng quality để thu nhỏ pixel ngay
            if (blob.type === 'image/png') break;
        }
        if (workCanvas.width <= 260 && workCanvas.height <= 260) break;
        const nextW = Math.max(240, Math.round(workCanvas.width * 0.78));
        const nextH = Math.max(240, Math.round(workCanvas.height * 0.78));
        const scaled = document.createElement('canvas');
        scaled.width = nextW;
        scaled.height = nextH;
        const sctx = scaled.getContext('2d');
        if (preserveAlpha) sctx.clearRect(0, 0, nextW, nextH);
        sctx.drawImage(workCanvas, 0, 0, nextW, nextH);
        workCanvas = scaled;
    }
    return bestBlob;
}

function resizeAndStoreImageFile(file, maxWidth = 1400, preserveAlpha = false, maxBytes = MAX_IMAGE_BYTES) {
    return new Promise((resolve, reject) => {
        const objUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onerror = () => {
            URL.revokeObjectURL(objUrl);
            reject(new Error('File không phải ảnh hợp lệ'));
        };
        img.onload = async () => {
            try {
                let w = img.naturalWidth || img.width;
                let h = img.naturalHeight || img.height;
                if (w > maxWidth || h > maxWidth) {
                    const r = Math.min(maxWidth / w, maxWidth / h);
                    w = Math.max(1, Math.round(w * r));
                    h = Math.max(1, Math.round(h * r));
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                if (preserveAlpha) {
                    ctx.clearRect(0, 0, w, h);
                } else {
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, w, h);
                }
                ctx.drawImage(img, 0, 0, w, h);
                URL.revokeObjectURL(objUrl);

                const blob = await canvasToBlob(canvas, 0.84, preserveAlpha, maxBytes);
                const ext = getExtFromMime(blob.type);
                const baseName = (file.name || 'image').replace(/\.[^.]+$/, '');
                const finalName = `${baseName}.${ext}`;
                const mediaId = await MindGraphDB.putMedia(blob, null, finalName);
                const blobUrl = URL.createObjectURL(blob);
                mediaUrlCache.set(mediaId, blobUrl);
                resolve({ mediaId, blobUrl, size: blob.size, mimeType: blob.type, name: finalName });
            } catch (err) {
                URL.revokeObjectURL(objUrl);
                reject(err);
            }
        };
        img.src = objUrl;
    });
}

function getExtFromMime(mimeType) {
    const m = (mimeType || '').toLowerCase();
    if (m.includes('webp')) return 'webp';
    if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
    if (m.includes('png')) return 'png';
    if (m.includes('gif')) return 'gif';
    if (m.includes('svg')) return 'svg';
    return 'jpg';
}

function sanitizeImageFilename(name, fallback = 'image', ext = 'jpg') {
    const clean = String(name || '').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '_').trim();
    return `${(clean || fallback).slice(0, 64)}.${ext}`;
}

async function downloadMediaById(mediaId, preferredName = '') {
    if (!mediaId) return false;
    const rec = await MindGraphDB.getMedia(mediaId);
    if (!rec || !rec.blob) {
        openModalAlert('Không tìm thấy ảnh này trong IndexedDB.');
        return false;
    }
    const ext = getExtFromMime(rec.mimeType || rec.blob.type);
    const filename = sanitizeImageFilename(preferredName || rec.name || mediaId, 'mindhub_image', ext);
    const url = URL.createObjectURL(rec.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 8000);
    return true;
}
window.downloadMediaById = downloadMediaById;

async function downloadMediaBatch(items, zipBaseName = 'MindHub_Images') {
    const unique = [];
    const seen = new Set();
    (items || []).forEach((it) => {
        const id = typeof it === 'string' ? it : it?.mediaId;
        if (!id || seen.has(id)) return;
        seen.add(id);
        unique.push({ mediaId: id, name: typeof it === 'object' ? (it.name || '') : '' });
    });

    if (unique.length === 0) {
        showToast('Không có ảnh nào để tải về.');
        return;
    }
    if (unique.length === 1) {
        const ok = await downloadMediaById(unique[0].mediaId, unique[0].name);
        if (ok) showToast('⬇ Đã tải 1 ảnh về máy!');
        return;
    }

    showToast(`Đang gom ${unique.length} ảnh thành file .zip...`);
    const entries = [];
    const usedNames = new Set();
    let idx = 0;

    for (const item of unique) {
        const rec = await MindGraphDB.getMedia(item.mediaId);
        if (!rec || !rec.blob) continue;
        idx++;
        const ext = getExtFromMime(rec.mimeType || rec.blob.type);
        const prefix = String(idx).padStart(2, '0');
        let fname = `${prefix}_${sanitizeImageFilename(item.name || rec.name || ('anh_' + prefix), 'anh_' + prefix, ext)}`;
        while (usedNames.has(fname.toLowerCase())) {
            fname = `${prefix}_${Math.random().toString(36).slice(2, 5)}_${fname}`;
        }
        usedNames.add(fname.toLowerCase());
        entries.push({ name: fname, data: new Uint8Array(await rec.blob.arrayBuffer()) });
    }

    if (entries.length === 0) {
        showToast('Không tìm thấy dữ liệu ảnh trong IndexedDB.');
        return;
    }
    if (entries.length === 1) {
        const ok = await downloadMediaById(unique[0].mediaId, unique[0].name);
        if (ok) showToast('⬇ Đã tải 1 ảnh về máy!');
        return;
    }

    const zipBlob = ZipUtils.createZipBlob(entries);
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const safeZipName = (String(zipBaseName || 'MindHub_Images').replace(/[\\/:*?"<>|\s]+/g, '_') || 'MindHub_Images').slice(0, 48);
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeZipName}_${entries.length}anh_${stamp}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showToast(`⬇ Đã tải ${entries.length} ảnh (${formatBytes(zipBlob.size)})!`);
}
window.downloadMediaBatch = downloadMediaBatch;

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

/* ==============================================
   TRUE NAVIGATION HISTORY STACK (BACK VỀ ĐÚNG TRANG TRƯỚC ĐÓ)
   ============================================== */

const LAST_SESSION_LS_KEY = 'MINDHUB_LAST_SESSION_V1';
const BOOT_GUARD_LS_KEY = 'MINDHUB_BOOTING_GUARD_V1';

function saveLastSessionNow() {
    try {
        const st = getCurrentNavState();
        if (st && st.view) {
            localStorage.setItem(LAST_SESSION_LS_KEY, JSON.stringify(st));
        }
    } catch (_) {}
}
window.saveLastSessionNow = saveLastSessionNow;

function readSavedSession() {
    try {
        const raw = localStorage.getItem(LAST_SESSION_LS_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.view) return parsed;
    } catch (_) {}
    return null;
}

const navHistory = [];
const MAX_NAV_HISTORY = 60;
let isRestoringNav = false;

function getCurrentNavState() {
    if (activeSectionName === 'home') return { view: 'home' };
    if (activeSectionName === 'ou-hub') return { view: 'ou-hub', ouId: currentOuId };
    if (activeSectionName === 'mindgraph' && typeof window.getMindgraphNavState === 'function') {
        return window.getMindgraphNavState();
    }
    if (activeSectionName === 'mindflow' && window.Mindflow?.getNavState) {
        return window.Mindflow.getNavState();
    }
    if (activeSectionName === 'cometolive' && window.ComeToLive?.getNavState) {
        return window.ComeToLive.getNavState();
    }
    if (activeSectionName === 'lorenet') return { view: 'lorenet', ouId: currentOuId };
    return { view: activeSectionName, ouId: currentOuId };
}

function sameNavState(a, b) {
    if (!a || !b) return false;
    return a.view === b.view
        && (a.ouId || null) === (b.ouId || null)
        && (a.sub || null) === (b.sub || null)
        && (a.fileId || null) === (b.fileId || null)
        && (a.nodeId || null) === (b.nodeId || null)
        && (a.themeId || null) === (b.themeId || null)
        && (a.docId || null) === (b.docId || null);
}

function pushCurrentStateToHistory() {
    if (isRestoringNav) return;
    const snap = getCurrentNavState();
    if (!snap || !snap.view) return;
    const last = navHistory[navHistory.length - 1];
    if (last && sameNavState(last, snap)) return;
    navHistory.push(snap);
    if (navHistory.length > MAX_NAV_HISTORY) navHistory.shift();
    updateNavButtonsUI();
}
window.pushCurrentStateToHistory = pushCurrentStateToHistory;

function encodeStateHash(st) {
    if (!st || st.view === 'home') return '#home';
    const parts = [st.view, encodeURIComponent(st.ouId || '')];
    if (st.sub) parts.push(encodeURIComponent(st.sub));
    if (st.themeId) parts.push(encodeURIComponent(st.themeId));
    else if (st.fileId) parts.push(encodeURIComponent(st.fileId));
    else if (st.docId) parts.push(encodeURIComponent(st.docId));
    return '#' + parts.join('/');
}

async function restoreRouteState(st, pushBrowserHash = false) {
    const valid = ['home', 'ou-hub', 'mindgraph', 'mindflow', 'cometolive', 'lorenet'];
    let target = (st && valid.includes(st.view)) ? st.view : 'home';

    closeHeaderMenu();
    if (window.ThemeDictionary) ThemeDictionary.hidePopover(true);
    if (window.Stickers) Stickers.closePicker();
    if (window.AudioVault) { AudioVault.closeAudioMenu(); AudioVault.stopActivePlayback(); }
    await flushPendingSaves();
    if (window.RichImageTools) window.RichImageTools.deselectRichImage();

    if (target !== 'home') {
        const wantOuId = st.ouId || currentOuId;
        if (wantOuId) {
            const raw = await MindGraphDB.getOU(wantOuId);
            if (raw) {
                currentOuId = raw.id;
                currentOuRecord = MigrationEngine.normalizeOU(raw, raw.order ?? 0);
            }
        }
        if (!currentOuId) {
            const ous = await MindGraphDB.getAllOUs();
            if (ous.length > 0) {
                currentOuId = ous[0].id;
                currentOuRecord = MigrationEngine.normalizeOU(ous[0], 0);
            } else {
                target = 'home';
            }
        }
    }

    activeSectionName = target;
    valid.forEach((s) => document.getElementById(s + '-view')?.classList.toggle('active-section', s === target));

    if (pushBrowserHash) {
        const h = encodeStateHash(Object.assign({}, st, { view: target, ouId: currentOuId }));
        if (location.hash !== h) history.pushState(null, '', h);
    }

    if (target === 'home') {
        HomePortal.toggleEditMode('ou', false);
        await HomePortal.reloadOUs();
    } else if (target === 'ou-hub') {
        HomePortal.toggleEditMode('home', false);
        if (window.ThemeDictionary) await ThemeDictionary.refreshForOU(currentOuId);
        const l = await MindGraphDB.getOU(currentOuId);
        if (l) currentOuRecord = MigrationEngine.normalizeOU(l, l.order ?? 0);
        await HomePortal.renderOUHub(currentOuRecord);
    } else if (target === 'mindgraph') {
        await window.restoreMindgraphNavState(Object.assign({}, st, { ouId: currentOuId }));
    } else if (target === 'mindflow') {
        await Mindflow.restoreNavState(Object.assign({}, st, { ouId: currentOuId }));
    } else if (target === 'cometolive') {
        await ComeToLive.restoreNavState(Object.assign({}, st, { ouId: currentOuId }));
    } else if (target === 'lorenet') {
        await LorenetModule.onEnter(currentOuId);
    }
}

async function navigateToState(st, recordPrev = true) {
    if (recordPrev) pushCurrentStateToHistory();
    isRestoringNav = true;
    try {
        await restoreRouteState(st, true);
    } finally {
        isRestoringNav = false;
    }
}
window.navigateToState = navigateToState;

async function openOU(ouId, recordPrev = true) {
    await navigateToState({ view: 'ou-hub', ouId }, recordPrev);
}
window.openOU = openOU;

async function navigateTo(sectionName, recordPrev = true) {
    await navigateToState({ view: sectionName, ouId: currentOuId }, recordPrev);
}
window.navigateTo = navigateTo;

async function goBack() {
    if (navHistory.length > 0) {
        const prev = navHistory.pop();
        isRestoringNav = true;
        try {
            await restoreRouteState(prev, true);
        } finally {
            isRestoringNav = false;
        }
        return;
    }
    // Fallback an toàn khi không còn lịch sử (mới mở trang trực tiếp)
    if (activeSectionName === 'mindgraph' && document.getElementById('workspace-view')?.style.display === 'flex') {
        await backToDashboard();
    } else if (activeSectionName === 'mindflow' && window.Mindflow?.getSubView() !== 'landing') {
        await Mindflow.switchSubView('landing', true);
    } else if (activeSectionName !== 'home' && activeSectionName !== 'ou-hub') {
        await navigateToState({ view: 'ou-hub', ouId: currentOuId }, false);
    } else if (activeSectionName === 'ou-hub') {
        await navigateToState({ view: 'home' }, false);
    }
}
window.goBack = goBack;

function getParentLabelForCurrentView() {
    if (activeSectionName === 'home') return 'Đang ở cấp cao nhất (Trang chủ)';
    if (activeSectionName === 'ou-hub') return 'Lên trang mẹ: Trang chủ';
    if (activeSectionName === 'mindgraph') {
        const inWs = document.getElementById('workspace-view')?.style.display === 'flex';
        return inWs ? 'Lên trang mẹ: Danh sách Đồ thị' : 'Lên trang mẹ: Trung tâm OU';
    }
    if (activeSectionName === 'mindflow') {
        const sub = window.Mindflow ? Mindflow.getSubView() : 'landing';
        return sub !== 'landing' ? 'Lên trang mẹ: Tổng quan Mindflow' : 'Lên trang mẹ: Trung tâm OU';
    }
    return 'Lên trang mẹ: Trung tâm OU';
}

function updateNavButtonsUI() {
    const homeBackBtn = document.getElementById('btn-home-back');
    if (homeBackBtn) {
        homeBackBtn.disabled = navHistory.length === 0;
        homeBackBtn.title = navHistory.length > 0
            ? 'Quay lại trang làm việc trước đó'
            : 'Chưa có lịch sử trang trước đó';
    }
    const parentTitle = getParentLabelForCurrentView();
    document.querySelectorAll('.nav-up-btn').forEach((btn) => {
        if (!btn.disabled) btn.title = parentTitle;
    });
}
window.updateNavButtonsUI = updateNavButtonsUI;

async function goUpParent() {
    if (activeSectionName === 'home') return;
    if (activeSectionName === 'ou-hub') {
        await navigateToState({ view: 'home' }, true);
        return;
    }
    if (activeSectionName === 'mindgraph') {
        const inWs = document.getElementById('workspace-view')?.style.display === 'flex';
        if (inWs) {
            pushCurrentStateToHistory();
            await backToDashboard();
            const h = encodeStateHash({ view: 'mindgraph', ouId: currentOuId, sub: 'dashboard' });
            if (location.hash !== h) history.pushState(null, '', h);
            updateNavButtonsUI();
        } else {
            await navigateToState({ view: 'ou-hub', ouId: currentOuId }, true);
        }
        return;
    }
    if (activeSectionName === 'mindflow') {
        const sub = window.Mindflow ? Mindflow.getSubView() : 'landing';
        if (sub !== 'landing') {
            await Mindflow.switchSubView('landing', false);
            const h = encodeStateHash({ view: 'mindflow', ouId: currentOuId, sub: 'landing' });
            if (location.hash !== h) history.pushState(null, '', h);
            updateNavButtonsUI();
        } else {
            await navigateToState({ view: 'ou-hub', ouId: currentOuId }, true);
        }
        return;
    }
    await navigateToState({ view: 'ou-hub', ouId: currentOuId }, true);
}
window.goUpParent = goUpParent;

window.addEventListener('popstate', async () => {
    if (navHistory.length > 0) {
        const prev = navHistory.pop();
        isRestoringNav = true;
        try { await restoreRouteState(prev, false); }
        finally { isRestoringNav = false; }
    } else {
        await applyHashRoute();
    }
});

async function applyHashRoute() {
    const parts = (location.hash || '#home').replace(/^#/, '').split('/').map((p) => decodeURIComponent(p || ''));
    const view = parts[0] || 'home';
    const ouId = parts[1] || null;
    const sub = parts[2] || null;
    const itemId = parts[3] || null;
    const st = { view, ouId };
    if (view === 'mindflow' && sub) {
        st.sub = sub;
        if (sub === 'theme' && itemId) st.themeId = itemId;
    } else if (view === 'mindgraph' && sub) {
        st.sub = sub;
        if (sub === 'workspace' && itemId) st.fileId = itemId;
    } else if (view === 'cometolive' && sub) {
        st.docId = sub;
    }
    isRestoringNav = true;
    try { await restoreRouteState(st, false); }
    finally { isRestoringNav = false; }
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
                await MindGraphDB.runWithoutDirtyNotify(async () => {
                    await BackupManager.applyParsedBackup(parsed, pendingImportExpectedScope, targetOuId);
                });
                if (window.DriveSync) DriveSync.markCoreDirty();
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


/* ==============================================
   CHẾ ĐỘ GÕ NHANH (PLAIN-TEXT TEXTAREA CHO ĐIỆN THOẠI)
   Bảo toàn ảnh bằng token [[IMG:mediaId|width]] để không mất ảnh khi chuyển qua lại
   ============================================== */

/* ==============================================
   TIỆN ÍCH SẮP XẾP TIẾNG VIỆT & DÁN THUẦN CHỮ (KHÔNG ĐỊNH DẠNG)
   ============================================== */
function compareViText(a, b) {
    return String(a || '').localeCompare(String(b || ''), 'vi', { numeric: true, sensitivity: 'base' });
}
window.compareViText = compareViText;

function resolveItemCreatedTs(item) {
    if (!item) return 0;
    if (typeof item.createdAt === 'number' && item.createdAt > 0) return item.createdAt;
    const m = String(item.id || '').match(/_(\d{10,})/);
    if (m) return parseInt(m[1], 10) || 0;
    return Number(item.updatedAt) || 0;
}
window.resolveItemCreatedTs = resolveItemCreatedTs;

let plainTextPasteEnabled = true;
window.isPlainTextPasteEnabled = () => plainTextPasteEnabled;

function insertPlainTextAtSelection(rawText) {
    const text = String(rawText || '').replace(/\r\n?/g, '\n');
    if (!text) return true;
    try {
        if (document.execCommand('insertText', false, text)) return true;
    } catch (_) {}
    // Fallback bằng Selection / Range nếu trình duyệt không hỗ trợ execCommand('insertText')
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const frag = document.createDocumentFragment();
    const lines = text.split('\n');
    let lastNode = null;
    lines.forEach((line, idx) => {
        if (idx > 0) {
            const br = document.createElement('br');
            frag.appendChild(br);
            lastNode = br;
        }
        if (line) {
            const tn = document.createTextNode(line);
            frag.appendChild(tn);
            lastNode = tn;
        }
    });
    range.insertNode(frag);
    if (lastNode) {
        const nextRange = document.createRange();
        nextRange.setStartAfter(lastNode);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
    }
    return true;
}
window.insertPlainTextAtSelection = insertPlainTextAtSelection;

async function handleRichEditorPaste(e, { onImageFile = null, onAfterPlainPaste = null } = {}) {
    const cd = e.clipboardData;
    if (!cd) return;
    const plainText = cd.getData('text/plain') || '';
    const items = Array.from(cd.items || []);
    const imgItem = items.find((it) => it.kind === 'file' && it.type && it.type.startsWith('image/'));

    // Chỉ xử lý dán ảnh khi clipboard thực sự là ảnh (không có văn bản đi kèm, tránh bị Word/Excel đẩy ảnh chụp thừa)
    if (imgItem && !plainText.trim() && typeof onImageFile === 'function') {
        e.preventDefault();
        const file = imgItem.getAsFile();
        if (file) await onImageFile(file);
        return;
    }

    if (plainTextPasteEnabled && plainText) {
        e.preventDefault();
        insertPlainTextAtSelection(plainText);
        if (typeof onAfterPlainPaste === 'function') onAfterPlainPaste();
    }
}
window.handleRichEditorPaste = handleRichEditorPaste;

async function togglePlainTextPasteMode() {
    plainTextPasteEnabled = !plainTextPasteEnabled;
    await MindGraphDB.runWithoutDirtyNotify(() => MindGraphDB.setSetting('plainTextPasteEnabled', plainTextPasteEnabled));
    showToast(plainTextPasteEnabled
        ? '📋 Đã BẬT Dán chỉ nội dung (tự động bỏ định dạng thừa)'
        : '🎨 Đã TẮT Dán thuần chữ (giữ nguyên định dạng gốc khi dán)');
}
window.togglePlainTextPasteMode = togglePlainTextPasteMode;

let fastTypingMode = false;
window.isFastTypingMode = () => fastTypingMode;

function htmlToFastText(html) {
    if (!html) return '';
    // Giữ lại ảnh dưới dạng mã [[IMG:mediaId|width%]] trước khi tách văn bản thuần
    let s = String(html).replace(/<img\b[^>]*>/gi, (tag) => {
        const mid = tag.match(/data-media-id=["']([^"']+)["']/i)?.[1]
            || tag.match(/src=["']media:\/\/([^"']+)["']/i)?.[1];
        if (!mid) return '';
        const w = tag.match(/width\s*:\s*([0-9]+%)/i)?.[1] || '80%';
        return `\n[[IMG:${mid}|${w}]]\n`;
    });
    s = s.replace(/<br\s*\/?>/gi, '\n')
         .replace(/<\/(p|div|h1|h2|h3|h4|li|blockquote)>/gi, '\n')
         .replace(/<[^>]+>/g, '');
    const ta = document.createElement('textarea');
    ta.innerHTML = s;
    return ta.value.replace(/\n{3,}/g, '\n\n').trim();
}
window.htmlToFastText = htmlToFastText;

function fastTextToHtml(text) {
    if (!text) return '';
    const lines = String(text).replace(/\r\n/g, '\n').split('\n');
    return lines.map((line) => {
        const trimmed = line.trim();
        const imgMatch = trimmed.match(/^\[\[IMG:([a-zA-Z0-9_-]+)(?:\|([0-9]+%))?\]\]$/);
        if (imgMatch) {
            const mid = imgMatch[1], w = imgMatch[2] || '80%';
            return `<p><img src="media://${mid}" data-media-id="${mid}" style="width:${w}; max-width:100%; display:block; margin:8px auto;" alt="image"></p>`;
        }
        return `<p>${line ? escapeHtml(line) : '<br>'}</p>`;
    }).join('');
}
window.fastTextToHtml = fastTextToHtml;

function applyFastTypingBodyClass(enabled) {
    fastTypingMode = Boolean(enabled);
    document.body.classList.toggle('fast-typing-mode', fastTypingMode);
}

async function toggleFastTypingMode() {
    await flushPendingSaves();
    applyFastTypingBodyClass(!fastTypingMode);
    await MindGraphDB.setSetting('fastTypingMode', fastTypingMode);
    if (window.ComeToLive?.applyFastModeChange) await ComeToLive.applyFastModeChange();
    if (window.Mindflow?.applyFastModeChange) await Mindflow.applyFastModeChange();
    if (typeof window.syncMindgraphFastTextarea === 'function') window.syncMindgraphFastTextarea();
    showToast(fastTypingMode
        ? '⚡ Đã BẬT Chế độ Gõ Nhanh (Textarea gốc — tối ưu điện thoại)'
        : '✨ Đã chuyển về Chế độ Soạn thảo Định dạng (Rich Text)');
}
window.toggleFastTypingMode = toggleFastTypingMode;

// Tự động xả lưu ngay khi chuyển app / khóa màn hình (an toàn tuyệt đối với debounce 2.5s)
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { saveLastSessionNow(); flushPendingSaves(); }
});
window.addEventListener('pagehide', () => { saveLastSessionNow(); flushPendingSaves(); });

function openHeaderMenu(btnEl, context) {
    const pop = document.getElementById('global-header-menu');
    if (!pop) return;
    if (pop.style.display === 'flex' && pop.dataset.ctx === context) {
        closeHeaderMenu();
        return;
    }
    pop.dataset.ctx = context;

    const fastItem = `<button onclick="closeHeaderMenu(); toggleFastTypingMode()">⚡ Gõ nhanh (Textarea): <b>${fastTypingMode ? 'Bật' : 'Tắt'}</b></button>`;
    const plainPasteItem = `<button onclick="closeHeaderMenu(); togglePlainTextPasteMode()">📋 Dán không định dạng: <b>${plainTextPasteEnabled ? 'Bật' : 'Tắt'}</b></button>`;
    const spellItem = `<button onclick="closeHeaderMenu(); toggleSpellcheckSetting()">🔤 Chính tả trình duyệt: <b>${spellcheckEnabled ? 'Bật' : 'Tắt'}</b></button>`;
    const abbrItem = `<button onclick="closeHeaderMenu(); Abbreviations.open()">⌨️ Bảng Viết Tắt (Toàn web)</button>`;
    const stickerItem = `<button onclick="closeHeaderMenu(); Stickers.openManagerModal()">😊 Kho Sticker (Toàn web)</button>`;
    const dictItem = `<button onclick="closeHeaderMenu(); ThemeDictionary.open()">📚 Từ điển Theme (OU này)</button>`;
    const driveInfo = window.DriveSync ? DriveSync.getCompactStatusSummary() : { dot: 'off', menuLabel: 'Drive' };
    const driveItem = `
        <button onclick="closeHeaderMenu(); DriveSync.syncNow({ interactive: true })">☁️ Sao lưu lên Drive ngay</button>
        <button onclick="closeHeaderMenu(); DriveSync.openDriveModal()"><span class="drive-dot ${driveInfo.dot}"></span> Cài đặt Drive: <b style="margin-left:auto; font-size:11.5px;">${escapeHtml(driveInfo.menuLabel)}</b></button>
    `;
    const storageItem = `<button onclick="closeHeaderMenu(); openStorageModal()">💾 Quản lý Bộ nhớ (GC)</button>`;
    const homeItem = '';
    const sep = `<hr class="hm-sep">`;

    let html = '';
    if (context === 'home') {
        html = `
            <button onclick="closeHeaderMenu(); HomePortal.toggleEditMode('home')">✏️ Chỉnh sửa Trang chủ</button>
            <button onclick="closeHeaderMenu(); HomePortal.openGlobalBgModal()">🎨 Màu nền chung toàn web</button>
            <button onclick="closeHeaderMenu(); HomePortal.openBgModal('home')">🖼 Nền &amp; Lớp phủ Trang chủ</button>
            ${sep}
            ${abbrItem}
            ${stickerItem}
            ${driveItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('full-web')">📦 Sao lưu thủ công (.zip)</button>
            ${storageItem}
            ${fastItem}
            ${plainPasteItem}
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
            ${stickerItem}
            ${driveItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-ou')">📦 Sao lưu thủ công OU (.zip)</button>
            ${storageItem}
            ${fastItem}
            ${plainPasteItem}
            ${spellItem}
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
                <button onclick="closeHeaderMenu(); manageBackground('editorBg')">🖼 Ảnh nền Soạn thảo</button>
                <button onclick="closeHeaderMenu(); formatEditorContent(false)">✨ Quét Từ điển Theme</button>
                <button onclick="closeHeaderMenu(); downloadActiveNodeImages()">🖼 Tải toàn bộ ảnh (Điểm này)</button>
            ` : ''}
            ${sep}
            ${dictItem}
            ${abbrItem}
            ${stickerItem}
            ${driveItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-mindgraph')">📦 Sao lưu thủ công (.zip)</button>
            ${storageItem}
            ${fastItem}
            ${plainPasteItem}
            ${spellItem}
        `;
    } else if (context === 'cometolive') {
        html = `
            <button onclick="closeHeaderMenu(); ComeToLive.toggleFormatToolbar()">✍️ Ẩn/Hiện thanh định dạng</button>
            <button onclick="closeHeaderMenu(); ComeToLive.triggerImportFile()">⬆ Nhập file (.docx / .txt)</button>
            <button onclick="closeHeaderMenu(); ComeToLive.exportCurrent('docx')">⬇ Xuất Word (.docx)</button>
            <button onclick="closeHeaderMenu(); ComeToLive.exportCurrent('txt')">⬇ Xuất văn bản (.txt)</button>
            <button onclick="closeHeaderMenu(); ComeToLive.exportCurrent('pdf')">⬇ In / Lưu PDF (.pdf)</button>
            <button onclick="closeHeaderMenu(); ComeToLive.downloadAllImagesInCurrentDoc()">🖼 Tải toàn bộ ảnh (File này)</button>
            <button onclick="closeHeaderMenu(); ComeToLive.applyGlossaryKeywords()">✨ Quét Từ điển Theme</button>
            ${sep}
            <button onclick="closeHeaderMenu(); ComeToLive.openBgPicker()">🎨 Màu nền Come to live</button>
            ${dictItem}
            ${abbrItem}
            ${stickerItem}
            ${driveItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-cometolive')">📦 Sao lưu thủ công (.zip)</button>
            ${storageItem}
            ${fastItem}
            ${plainPasteItem}
            ${spellItem}
        `;
    } else if (context === 'mindflow') {
        const sub = window.Mindflow ? Mindflow.getSubView() : 'landing';
        if (sub === 'flow') {
            const zFlow = Mindflow.getPaneZoom('flowAppearance');
            html = `
                <button onclick="closeHeaderMenu(); Mindflow.enterBulkSelectMode('flow')">☑️ Chọn nhiều tin (Thêm / Xóa Theme)</button>
                <button onclick="closeHeaderMenu(); Mindflow.toggleSearchBar('flow')">🔎 Tìm tin nhắn theo từ khóa</button>
                <button onclick="closeHeaderMenu(); Mindflow.toggleFilterBar('flow')">🔍 Lọc theo Năm / Tháng / Ngày</button>
                <div class="hm-zoom-row">
                    <span>🔎 Cỡ chữ Rootflow</span>
                    <div class="hm-zoom-btns">
                        <button onclick="Mindflow.changeZoom('flowAppearance', -10); this.nextElementSibling.innerText = Mindflow.getPaneZoom('flowAppearance') + '%'">-</button>
                        <span onclick="Mindflow.resetZoom('flowAppearance'); this.innerText='100%'">${zFlow}%</span>
                        <button onclick="Mindflow.changeZoom('flowAppearance', 10); this.previousElementSibling.innerText = Mindflow.getPaneZoom('flowAppearance') + '%'">+</button>
                    </div>
                </div>
                <button onclick="closeHeaderMenu(); Mindflow.openAppearanceModal('flowAppearance')">🎨 Giao diện Rootflow</button>
                <button onclick="closeHeaderMenu(); AudioVault.openVaultModal()">🎙 Kho Âm thanh (Drive / Ổ cứng)</button>
                ${sep}
                <button onclick="closeHeaderMenu(); Mindflow.switchSubView('theme')">🏷 Chuyển sang Theme</button>
                <button onclick="closeHeaderMenu(); Mindflow.switchSubView('landing')">📌 Tổng quan Mindflow</button>
                ${sep}
                ${dictItem}
                ${abbrItem}
            ${stickerItem}
                ${driveItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-mindflow')">📦 Sao lưu thủ công (.zip)</button>
                ${storageItem}
                ${fastItem}
            ${plainPasteItem}
                ${spellItem}
            `;
        } else if (sub === 'theme') {
            const st = Mindflow.getPaneCollapseStates();
            const zTf = Mindflow.getPaneZoom('themeFlowAppearance');
            const zCore = Mindflow.getPaneZoom('themeCoreAppearance');
            html = `
                <div class="hm-section-label">🏷 Quản lý Theme</div>
                <button onclick="closeHeaderMenu(); Mindflow.createTheme()">➕ Tạo Theme mới</button>
                ${!st.isSysTheme ? `
                    <button onclick="closeHeaderMenu(); Mindflow.renameCurrentTheme()">✏️ Đổi tên Theme này</button>
                    <button style="color:#ef4444;" onclick="closeHeaderMenu(); Mindflow.deleteCurrentTheme()">🗑 Xóa Theme này</button>
                ` : ''}
                ${sep}
                <div class="hm-section-label">📐 Bố cục Theme Flow &amp; Core</div>
                <button onclick="closeHeaderMenu(); Mindflow.toggleThemePane('flow', ${st.flowCollapsed ? 'true' : 'false'})">${st.flowCollapsed ? '👁 Mở lại Theme Flow' : '◀ Thu gọn Theme Flow'}</button>
                <button onclick="closeHeaderMenu(); Mindflow.toggleThemePane('core', ${st.coreCollapsed ? 'true' : 'false'})">${st.coreCollapsed ? '👁 Mở lại Core' : '▶ Thu gọn Core'}</button>
                <button onclick="closeHeaderMenu(); Mindflow.resetThemeSplit50()">◫ Chia đều 50 / 50</button>
                ${sep}
                <div class="hm-section-label">🌊 Tùy chọn Theme Flow</div>
                <button onclick="closeHeaderMenu(); Mindflow.enterBulkSelectMode('theme')">☑️ Chọn nhiều tin (Thêm / Gỡ Theme)</button>
                <button onclick="closeHeaderMenu(); Mindflow.toggleSearchBar('theme')">🔎 Tìm tin nhắn theo từ khóa</button>
                <button onclick="closeHeaderMenu(); Mindflow.toggleFilterBar('theme')">🔍 Lọc Năm / Tháng / Ngày</button>
                <div class="hm-zoom-row">
                    <span>🔎 Cỡ chữ Flow</span>
                    <div class="hm-zoom-btns">
                        <button onclick="Mindflow.changeZoom('themeFlowAppearance', -10); this.nextElementSibling.innerText = Mindflow.getPaneZoom('themeFlowAppearance') + '%'">-</button>
                        <span onclick="Mindflow.resetZoom('themeFlowAppearance'); this.innerText='100%'">${zTf}%</span>
                        <button onclick="Mindflow.changeZoom('themeFlowAppearance', 10); this.previousElementSibling.innerText = Mindflow.getPaneZoom('themeFlowAppearance') + '%'">+</button>
                    </div>
                </div>
                <button onclick="closeHeaderMenu(); Mindflow.openAppearanceModal('themeFlowAppearance')">🎨 Giao diện Theme Flow</button>
                <button onclick="closeHeaderMenu(); AudioVault.openVaultModal()">🎙 Kho Âm thanh (Drive / Ổ cứng)</button>
                ${sep}
                <div class="hm-section-label">📝 Tùy chọn Core</div>
                <button onclick="closeHeaderMenu(); Mindflow.openCoreMetaModal()">🏷 Tiêu đề Core &amp; Từ đồng nghĩa</button>
                <button onclick="closeHeaderMenu(); Mindflow.toggleCoreFormatBar()">✍️ Ẩn/Hiện thanh định dạng (B/I/U)</button>
                <div class="hm-zoom-row">
                    <span>🔎 Cỡ chữ Core</span>
                    <div class="hm-zoom-btns">
                        <button onclick="Mindflow.changeZoom('themeCoreAppearance', -10); this.nextElementSibling.innerText = Mindflow.getPaneZoom('themeCoreAppearance') + '%'">-</button>
                        <span onclick="Mindflow.resetZoom('themeCoreAppearance'); this.innerText='100%'">${zCore}%</span>
                        <button onclick="Mindflow.changeZoom('themeCoreAppearance', 10); this.previousElementSibling.innerText = Mindflow.getPaneZoom('themeCoreAppearance') + '%'">+</button>
                    </div>
                </div>
                <button onclick="closeHeaderMenu(); Mindflow.openAppearanceModal('themeCoreAppearance')">🎨 Giao diện Core</button>
                <button onclick="closeHeaderMenu(); Mindflow.triggerImportCore()">⬆ Nhập file vào Core</button>
                <button onclick="closeHeaderMenu(); Mindflow.exportThemeCore('docx')">⬇ Xuất Core (.docx)</button>
                <button onclick="closeHeaderMenu(); Mindflow.exportThemeCore('txt')">⬇ Xuất Core (.txt)</button>
                <button onclick="closeHeaderMenu(); Mindflow.exportThemeCore('pdf')">⬇ Xuất Core (.pdf)</button>
                <button onclick="closeHeaderMenu(); Mindflow.downloadAllImagesInCurrentCore()">🖼 Tải toàn bộ ảnh (Core này)</button>
                <button onclick="closeHeaderMenu(); Mindflow.coreApplyKeywords()">✨ Quét Từ điển (Description)</button>
                ${sep}
                <button onclick="closeHeaderMenu(); Mindflow.switchSubView('flow')">💬 Chuyển sang Rootflow</button>
                <button onclick="closeHeaderMenu(); Mindflow.switchSubView('landing')">📌 Tổng quan Mindflow</button>
                ${sep}
                ${dictItem}
                ${abbrItem}
            ${stickerItem}
                ${driveItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-mindflow')">📦 Sao lưu thủ công (.zip)</button>
                ${storageItem}
                ${fastItem}
            ${plainPasteItem}
                ${spellItem}
            `;
        } else {
            html = `
                <button onclick="closeHeaderMenu(); Mindflow.switchSubView('flow')">💬 Mở Rootflow</button>
                <button onclick="closeHeaderMenu(); Mindflow.switchSubView('theme')">🏷 Mở Theme &amp; Core</button>
                ${sep}
                ${dictItem}
                ${abbrItem}
            ${stickerItem}
                ${driveItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-mindflow')">📦 Sao lưu thủ công (.zip)</button>
                ${storageItem}
                ${fastItem}
            ${plainPasteItem}
                ${spellItem}
            `;
        }
    } else if (context === 'lorenet') {
        html = `
            <button onclick="closeHeaderMenu(); LorenetModule.openBgPicker()">🎨 Màu nền Lorenet</button>
            ${sep}
            ${dictItem}
            ${abbrItem}
            ${stickerItem}
            ${driveItem}
            <button onclick="closeHeaderMenu(); openBackupCenter('core-lorenet')">📦 Sao lưu thủ công (.zip)</button>
            ${storageItem}
            ${fastItem}
            ${plainPasteItem}
            ${spellItem}
        `;
    }

    pop.innerHTML = html;
    pop.style.display = 'flex';
    const rect = btnEl.getBoundingClientRect();
    const mw = Math.min(275, window.innerWidth - 16);
    pop.style.width = mw + 'px';
    const left = Math.max(8, Math.min(rect.right - mw, window.innerWidth - mw - 8));
    const top = Math.min(rect.bottom + 6, window.innerHeight - Math.min(pop.scrollHeight, window.innerHeight * 0.8) - 8);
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
        if (window.Stickers) await Stickers.load();
        if (window.DriveSync) await DriveSync.init();
        if (window.AudioVault) await AudioVault.init();
        applySpellcheckSetting(await MindGraphDB.getSetting('spellcheckEnabled', false));
        applyFastTypingBodyClass(await MindGraphDB.getSetting('fastTypingMode', false));
        plainTextPasteEnabled = (await MindGraphDB.getSetting('plainTextPasteEnabled', true)) !== false;
        await HomePortal.load();

        // Chống vòng lặp sập (Crash-loop guard) khi tự mở lại phiên làm việc cũ
        let hadBootCrash = false;
        try { hadBootCrash = localStorage.getItem(BOOT_GUARD_LS_KEY) === '1'; } catch (_) {}

        const rawHash = (location.hash || '').replace(/^#/, '').trim();
        if (hadBootCrash) {
            try {
                localStorage.removeItem(BOOT_GUARD_LS_KEY);
                localStorage.removeItem(LAST_SESSION_LS_KEY);
            } catch (_) {}
            await navigateToState({ view: 'home' }, false);
            showToast('Phát hiện lần mở trước gặp sự cố, đã mở Trang chủ an toàn.');
        } else if (rawHash) {
            await applyHashRoute();
        } else {
            const savedSession = readSavedSession();
            if (savedSession && savedSession.view && savedSession.view !== 'home') {
                try { localStorage.setItem(BOOT_GUARD_LS_KEY, '1'); } catch (_) {}
                // Xác thực OU vẫn còn tồn tại trước khi khôi phục
                let validSession = savedSession;
                if (savedSession.ouId) {
                    const ouRec = await MindGraphDB.getOU(savedSession.ouId);
                    if (!ouRec) validSession = { view: 'home' };
                }
                isRestoringNav = true;
                try {
                    await restoreRouteState(validSession, false);
                } catch (_) {
                    await restoreRouteState({ view: 'home' }, false);
                } finally {
                    isRestoringNav = false;
                }
                setTimeout(() => { try { localStorage.removeItem(BOOT_GUARD_LS_KEY); } catch (_) {} }, 900);
            } else {
                await applyHashRoute();
            }
        }
    } catch (err) { openModalAlert('Không thể khởi tạo IndexedDB: ' + err.message + '\nHãy mở cửa sổ thường qua localhost hoặc HTTPS.'); }
}

bootApp();
