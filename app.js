/* =========================================================
   app.js - Hệ Thống Đồ Thị Tư Duy (IndexedDB + Blob Media + ZIP Backup)
   ========================================================= */

/* ==============================================
   1. TIỆN ÍCH CHUNG & MEDIA ENGINE
   ============================================== */
const DEFAULT_AVATAR = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="%23e2e8f0"/></svg>';
const mediaUrlCache = new Map();

function showToast(msg) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerText = msg;
    container.appendChild(toast);
    setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 2800);
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatBytes(bytes) {
    if (bytes === null || bytes === undefined || isNaN(bytes)) return 'Không rõ';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
    return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function addLight(color, amount) {
    if (!color || !color.startsWith('#')) return '#ffffff';
    if (color.length === 4) {
        color = '#' + color[1] + color[1] + color[2] + color[2] + color[3] + color[3];
    }
    let R = Math.min(255, Math.max(0, parseInt(color.substring(1, 3), 16) + amount));
    let G = Math.min(255, Math.max(0, parseInt(color.substring(3, 5), 16) + amount));
    let B = Math.min(255, Math.max(0, parseInt(color.substring(5, 7), 16) + amount));
    const toHex = (n) => (n.toString(16).length === 1 ? '0' + n.toString(16) : n.toString(16));
    return '#' + toHex(R) + toHex(G) + toHex(B);
}

async function resolveMediaUrl(ref) {
    if (!ref) return '';
    if (typeof ref === 'string' && ref.startsWith('media://')) {
        const mediaId = ref.slice(8);
        if (mediaUrlCache.has(mediaId)) return mediaUrlCache.get(mediaId);
        try {
            const rec = await MindGraphDB.getMedia(mediaId);
            if (!rec || !rec.blob) return '';
            const url = URL.createObjectURL(rec.blob);
            mediaUrlCache.set(mediaId, url);
            return url;
        } catch (_) {
            return '';
        }
    }
    return ref;
}

function revokeMediaCacheIds(ids) {
    ids.forEach((id) => {
        if (mediaUrlCache.has(id)) {
            URL.revokeObjectURL(mediaUrlCache.get(id));
            mediaUrlCache.delete(id);
        }
    });
}

function canvasToBlob(canvas, quality = 0.82) {
    return new Promise((resolve) => {
        canvas.toBlob((webpBlob) => {
            if (webpBlob && webpBlob.type === 'image/webp') {
                resolve(webpBlob);
            } else {
                canvas.toBlob((jpegBlob) => {
                    resolve(jpegBlob);
                }, 'image/jpeg', quality);
            }
        }, 'image/webp', quality);
    });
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

function serializeEditorHTML(html) {
    if (!html) return '';
    const div = document.createElement('div');
    div.innerHTML = html;
    div.querySelectorAll('img').forEach((img) => {
        const mid = img.getAttribute('data-media-id');
        if (mid) {
            img.setAttribute('src', 'media://' + mid);
        }
    });
    return div.innerHTML;
}

async function hydrateEditorHTML(html) {
    if (!html) return '';
    const div = document.createElement('div');
    div.innerHTML = html;
    const imgs = Array.from(div.querySelectorAll('img'));
    await Promise.all(imgs.map(async (img) => {
        let mid = img.getAttribute('data-media-id');
        const src = img.getAttribute('src') || '';
        if (!mid && src.startsWith('media://')) {
            mid = src.slice(8);
            img.setAttribute('data-media-id', mid);
        }
        if (mid) {
            const url = await resolveMediaUrl('media://' + mid);
            if (url) img.setAttribute('src', url);
        }
    }));
    return div.innerHTML;
}

function resizeAndStoreImageFile(file, maxWidth = 1200) {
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
                    if (w > maxWidth) {
                        h = Math.round(h * (maxWidth / w));
                        w = maxWidth;
                    }
                    canvas.width = w;
                    canvas.height = h;
                    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                    const blob = await canvasToBlob(canvas, 0.82);
                    const mediaId = await MindGraphDB.putMedia(blob);
                    const blobUrl = URL.createObjectURL(blob);
                    mediaUrlCache.set(mediaId, blobUrl);
                    resolve({ mediaId, blobUrl });
                } catch (err) {
                    reject(err);
                }
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    });
}

/* ==============================================
   2. TRẠNG THÁI TOÀN CỤC
   ============================================== */
const LEGACY_STORAGE_KEY = 'MIND_GRAPH_WORKSPACE_V1';

let appSettings = {};
let appGlossary = { abbr: [], kw: [] };
let foldersList = [];
let filesList = []; // Metadata nhẹ: { id, folderId, name, thumb, updatedAt, order, nodeCount }

let currentFolderId = null;
let currentFileId = null;
let activeNodeId = null;
let workingGraph = { nodes: {}, edges: [], subgraphs: {} };
let workingGraphMeta = null;

let selectedForSplit = new Set();
let currentActiveSubgraph = '';
let undoStack = [];
let redoStack = [];
const MAX_HISTORY = 50;

let isGraphDirty = false;
let autoSaveTimer = null;

function setSaveStatus(dirty) {
    isGraphDirty = dirty;
    const badge = document.getElementById('save-status-badge');
    if (!badge) return;
    if (dirty) {
        badge.className = 'dirty';
        badge.innerText = '● Chưa lưu';
    } else {
        badge.className = 'saved';
        badge.innerText = '✓ Đã lưu';
    }
}

function scheduleGraphAutoSave() {
    if (!currentFileId) return;
    setSaveStatus(true);
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
        saveCurrentGraph(true);
    }, 800);
}

async function saveAppSettings() {
    await MindGraphDB.setSetting('appSettings', appSettings);
}

async function saveAppGlossary() {
    await MindGraphDB.setSetting('glossary', appGlossary);
}

/* ==============================================
   3. GIAO DIỆN & THEME
   ============================================== */
function changeWebTitle() {
    openModalPrompt('Đổi tên Không gian làm việc:', appSettings.title || 'Không Gian Đồ Thị', async (val) => {
        appSettings.title = (val || '').trim() || 'Không Gian Đồ Thị';
        await saveAppSettings();
        await applyThemeSettings();
    });
}

async function changeThemeColor(color) {
    appSettings.themeColor = color;
    await saveAppSettings();
    await applyThemeSettings();
}

async function applyThemeSettings() {
    document.getElementById('web-title').innerText = appSettings.title || 'Không Gian Đồ Thị';

    const avatarUrl = await resolveMediaUrl(appSettings.avatar);
    document.getElementById('web-avatar').src = avatarUrl || DEFAULT_AVATAR;

    const tc = appSettings.themeColor || '#ffffff';
    document.documentElement.style.setProperty('--panel', tc);
    document.getElementById('theme-color-input').value = tc;

    const r = parseInt(tc.substring(1, 3), 16);
    const g = parseInt(tc.substring(3, 5), 16);
    const b = parseInt(tc.substring(5, 7), 16);
    if (0.2126 * r + 0.7152 * g + 0.0722 * b < 128) {
        document.documentElement.style.setProperty('--text', '#f1f5f9');
        document.documentElement.style.setProperty('--bg', addLight(tc, 15));
        document.documentElement.style.setProperty('--border', 'rgba(255, 255, 255, 0.35)');
        document.documentElement.style.setProperty('--overlay-panel', 'rgba(0, 0, 0, 0.85)');
    } else {
        document.documentElement.style.setProperty('--text', '#1e293b');
        document.documentElement.style.setProperty('--bg', addLight(tc, -10));
        document.documentElement.style.setProperty('--border', 'rgba(0, 0, 0, 0.25)');
        document.documentElement.style.setProperty('--overlay-panel', 'rgba(255, 255, 255, 0.85)');
    }

    const [bannerUrl, mainBgUrl, folderBgUrl, graphBgUrl, editorBgUrl] = await Promise.all([
        resolveMediaUrl(appSettings.banner),
        resolveMediaUrl(appSettings.mainBg),
        resolveMediaUrl(appSettings.folderPanelBg),
        resolveMediaUrl(appSettings.graphBg),
        resolveMediaUrl(appSettings.editorBg)
    ]);

    document.getElementById('app-header').style.backgroundImage = bannerUrl ? `url('${bannerUrl}')` : 'none';
    document.body.style.backgroundImage = mainBgUrl ? `url('${mainBgUrl}')` : 'none';

    const fp = document.getElementById('panel-folders');
    fp.style.backgroundImage = folderBgUrl ? `url('${folderBgUrl}')` : 'none';
    folderBgUrl ? fp.classList.add('has-bg') : fp.classList.remove('has-bg');
    fp.style.setProperty('--overlay-color', appSettings.folderOverlayColor || '#ffffff');
    fp.style.setProperty('--overlay-opacity', appSettings.folderOverlayOpacity ?? 0.75);

    document.getElementById('graph-panel').style.backgroundImage = graphBgUrl ? `url('${graphBgUrl}')` : 'none';
    document.getElementById('editor-panel').style.backgroundImage = editorBgUrl ? `url('${editorBgUrl}')` : 'none';
}

/* ==============================================
   4. MODAL CHUNG & OVERLAY EDITOR
   ============================================== */
let modalMode = 'prompt';
let modalCallback = null;

function openModalPrompt(title, defaultVal, callback) {
    document.getElementById('custom-modal').style.display = 'flex';
    document.getElementById('modal-title').innerText = title;
    document.getElementById('modal-msg').style.display = 'none';
    const input = document.getElementById('modal-input');
    input.style.display = 'block';
    input.value = defaultVal || '';
    setTimeout(() => { input.focus(); input.select(); }, 20);
    document.getElementById('btn-modal-cancel').style.display = 'inline-block';
    document.getElementById('btn-modal-ok').innerText = 'Xác nhận';
    modalMode = 'prompt';
    modalCallback = callback;
}

function openModalConfirm(message, callback) {
    document.getElementById('custom-modal').style.display = 'flex';
    document.getElementById('modal-title').innerText = 'Xác nhận';
    const msg = document.getElementById('modal-msg');
    msg.style.display = 'block';
    msg.innerText = message;
    document.getElementById('modal-input').style.display = 'none';
    document.getElementById('btn-modal-cancel').style.display = 'inline-block';
    document.getElementById('btn-modal-ok').innerText = 'Đồng ý';
    modalMode = 'confirm';
    modalCallback = callback;
}

function openModalAlert(message) {
    document.getElementById('custom-modal').style.display = 'flex';
    document.getElementById('modal-title').innerText = 'Thông báo';
    const msg = document.getElementById('modal-msg');
    msg.style.display = 'block';
    msg.innerText = message;
    document.getElementById('modal-input').style.display = 'none';
    document.getElementById('btn-modal-cancel').style.display = 'none';
    document.getElementById('btn-modal-ok').innerText = 'Đã hiểu';
    modalMode = 'alert';
    modalCallback = null;
}

function cancelModal() {
    document.getElementById('custom-modal').style.display = 'none';
    const cb = modalCallback;
    modalCallback = null;
    if (modalMode === 'confirm' && cb) cb(false);
}

function submitModal() {
    document.getElementById('custom-modal').style.display = 'none';
    const cb = modalCallback;
    modalCallback = null;
    if (modalMode === 'prompt' && cb) cb(document.getElementById('modal-input').value);
    else if (modalMode === 'confirm' && cb) cb(true);
}

document.getElementById('modal-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitModal(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelModal(); }
});

// Overlay Editor (bị thiếu ở bản cũ, đã bổ sung hoàn chỉnh)
let overlayTarget = null;
let overlayItemId = null;
let overlayBackup = null;

function openOverlayEditor(targetType, itemId = null) {
    overlayTarget = targetType;
    overlayItemId = itemId;
    let color = '#ffffff', opacity = 0.75;
    if (targetType === 'folderPanel') {
        color = appSettings.folderOverlayColor || '#ffffff';
        opacity = appSettings.folderOverlayOpacity ?? 0.75;
    } else if (targetType === 'filePanel') {
        const folder = foldersList.find((x) => x.id === itemId);
        if (!folder) return;
        color = folder.fileOverlayColor || '#ffffff';
        opacity = folder.fileOverlayOpacity ?? 0.75;
    }
    overlayBackup = { color, opacity };
    document.getElementById('overlay-color-input').value = color;
    document.getElementById('overlay-opacity-input').value = opacity;
    document.getElementById('overlay-opacity-val').innerText = Math.round(opacity * 100) + '%';
    document.getElementById('overlay-modal').style.display = 'flex';
}

function previewOverlayLive() {
    const color = document.getElementById('overlay-color-input').value;
    const opacity = parseFloat(document.getElementById('overlay-opacity-input').value);
    document.getElementById('overlay-opacity-val').innerText = Math.round(opacity * 100) + '%';
    const el = overlayTarget === 'folderPanel'
        ? document.getElementById('panel-folders')
        : document.getElementById('panel-files');
    if (el) {
        el.style.setProperty('--overlay-color', color);
        el.style.setProperty('--overlay-opacity', opacity);
    }
}

document.getElementById('overlay-color-input').addEventListener('input', previewOverlayLive);
document.getElementById('overlay-opacity-input').addEventListener('input', previewOverlayLive);

function cancelOverlay() {
    if (overlayBackup) {
        const el = overlayTarget === 'folderPanel'
            ? document.getElementById('panel-folders')
            : document.getElementById('panel-files');
        if (el) {
            el.style.setProperty('--overlay-color', overlayBackup.color);
            el.style.setProperty('--overlay-opacity', overlayBackup.opacity);
        }
    }
    document.getElementById('overlay-modal').style.display = 'none';
}

async function applyOverlay() {
    const color = document.getElementById('overlay-color-input').value;
    const opacity = parseFloat(document.getElementById('overlay-opacity-input').value);
    if (overlayTarget === 'folderPanel') {
        appSettings.folderOverlayColor = color;
        appSettings.folderOverlayOpacity = opacity;
        await saveAppSettings();
    } else if (overlayTarget === 'filePanel') {
        const folder = foldersList.find((x) => x.id === overlayItemId);
        if (folder) {
            folder.fileOverlayColor = color;
            folder.fileOverlayOpacity = opacity;
            folder.updatedAt = Date.now();
            await MindGraphDB.putFolder(folder);
        }
    }
    document.getElementById('overlay-modal').style.display = 'none';
    showToast('Đã lưu cài đặt lớp phủ!');
}

/* ==============================================
   5. QUẢN LÝ ẢNH & CROPPER (LƯU BLOB VÀO INDEXEDDB)
   ============================================== */
function updateURLHistoryDatalist() {
    const dl = document.getElementById('url-history-list');
    dl.innerHTML = '';
    if (appSettings.urlHistory) {
        dl.innerHTML = appSettings.urlHistory.map((u) => `<option value="${escapeHtml(u)}">`).join('');
    }
}

function manageBackground(targetType, itemId = null) {
    document.getElementById('image-action-modal').style.display = 'flex';
    document.getElementById('image-action-target').value = targetType;
    document.getElementById('image-action-id').value = itemId || '';
    document.getElementById('image-url-input').value = '';
    updateURLHistoryDatalist();
}

async function applyImageReference(targetType, itemId, refValue) {
    if (targetType === 'webAvatar') { appSettings.avatar = refValue; await saveAppSettings(); }
    else if (targetType === 'webBanner') { appSettings.banner = refValue; await saveAppSettings(); }
    else if (targetType === 'mainBg') { appSettings.mainBg = refValue; await saveAppSettings(); }
    else if (targetType === 'folderPanelBg') { appSettings.folderPanelBg = refValue; await saveAppSettings(); }
    else if (targetType === 'graphBg') { appSettings.graphBg = refValue; await saveAppSettings(); }
    else if (targetType === 'editorBg') { appSettings.editorBg = refValue; await saveAppSettings(); }
    else if (targetType === 'filePanelBg') {
        const f = foldersList.find((x) => x.id === itemId);
        if (f) { f.fileBg = refValue; f.updatedAt = Date.now(); await MindGraphDB.putFolder(f); }
    } else if (targetType === 'folderIcon') {
        const f = foldersList.find((x) => x.id === itemId);
        if (f) { f.icon = refValue; f.updatedAt = Date.now(); await MindGraphDB.putFolder(f); }
    } else if (targetType === 'fileThumb') {
        const meta = filesList.find((x) => x.id === itemId);
        const full = await MindGraphDB.getGraph(itemId);
        if (full) {
            full.thumb = refValue;
            full.updatedAt = Date.now();
            await MindGraphDB.putGraph(full);
            if (meta) { meta.thumb = refValue; meta.updatedAt = full.updatedAt; }
        }
    }
    await applyThemeSettings();
    await renderFolders();
    if (currentFolderId) await selectFolder(currentFolderId);
}

async function executeRemoveImage() {
    const t = document.getElementById('image-action-target').value;
    const id = document.getElementById('image-action-id').value;
    await applyImageReference(t, id, '');
    document.getElementById('image-action-modal').style.display = 'none';
    showToast('Đã xóa ảnh!');
}

async function executeImageURL() {
    const t = document.getElementById('image-action-target').value;
    const id = document.getElementById('image-action-id').value;
    const url = document.getElementById('image-url-input').value.trim();
    if (!url) return;
    if (!appSettings.urlHistory) appSettings.urlHistory = [];
    if (!appSettings.urlHistory.includes(url)) {
        appSettings.urlHistory.unshift(url);
        if (appSettings.urlHistory.length > 20) appSettings.urlHistory.pop();
        await saveAppSettings();
    }
    await applyImageReference(t, id, url);
    document.getElementById('image-action-modal').style.display = 'none';
}

function executeChangeImage() {
    const t = document.getElementById('image-action-target').value;
    const id = document.getElementById('image-action-id').value;
    document.getElementById('image-action-modal').style.display = 'none';
    const picker = document.getElementById('imagePicker');
    picker.onchange = function (e) {
        const f = e.target.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = (ev) => openCropperUI(ev.target.result, t, id);
        r.readAsDataURL(f);
        picker.value = '';
    };
    picker.click();
}

let cropTargetType = '', cropItemId = null, cropImg = new Image();
let cScale = 1, cX = 0, cY = 0, dragStartX = 0, dragStartY = 0, isDraggingCrop = false;
let canvasW = 800, canvasH = 450;
const cropCanvas = document.getElementById('crop-canvas');
const cropCtx = cropCanvas.getContext('2d');

function openCropperUI(imgData, targetType, itemId) {
    cropTargetType = targetType;
    cropItemId = itemId;
    if (targetType === 'webAvatar' || targetType === 'folderIcon') { canvasW = 300; canvasH = 300; }
    else if (targetType === 'webBanner') { canvasW = 1000; canvasH = 220; }
    else if (targetType === 'folderPanelBg') { canvasW = 500; canvasH = 900; }
    else if (targetType === 'fileThumb') { canvasW = 480; canvasH = 270; }
    else { canvasW = 1280; canvasH = 720; }

    cropCanvas.width = canvasW;
    cropCanvas.height = canvasH;
    cropImg.onload = () => {
        cScale = Math.max(canvasW / cropImg.width, canvasH / cropImg.height);
        cX = (canvasW - cropImg.width * cScale) / 2;
        cY = (canvasH - cropImg.height * cScale) / 2;
        const z = document.getElementById('crop-zoom');
        z.min = cScale / 2;
        z.max = cScale * 3;
        z.step = cScale / 50;
        z.value = cScale;
        drawCrop();
        document.getElementById('cropper-modal').style.display = 'flex';
    };
    cropImg.src = imgData;
}

function drawCrop() {
    cropCtx.fillStyle = '#ffffff';
    cropCtx.fillRect(0, 0, canvasW, canvasH);
    cropCtx.drawImage(cropImg, cX, cY, cropImg.width * cScale, cropImg.height * cScale);
}

cropCanvas.onmousedown = (e) => {
    e.preventDefault();
    isDraggingCrop = true;
    dragStartX = e.clientX - cX;
    dragStartY = e.clientY - cY;
};
window.addEventListener('mousemove', (e) => {
    if (isDraggingCrop) {
        cX = e.clientX - dragStartX;
        cY = e.clientY - dragStartY;
        drawCrop();
    }
});
window.addEventListener('mouseup', () => { isDraggingCrop = false; });
document.getElementById('crop-zoom').oninput = (e) => {
    const oS = cScale;
    cScale = parseFloat(e.target.value);
    cX -= (cropImg.width * cScale - cropImg.width * oS) / 2;
    cY -= (cropImg.height * cScale - cropImg.height * oS) / 2;
    drawCrop();
};
function cancelCrop() { document.getElementById('cropper-modal').style.display = 'none'; }

async function applyCrop() {
    try {
        const blob = await canvasToBlob(cropCanvas, 0.82);
        const mediaId = await MindGraphDB.putMedia(blob);
        const blobUrl = URL.createObjectURL(blob);
        mediaUrlCache.set(mediaId, blobUrl);
        await applyImageReference(cropTargetType, cropItemId, 'media://' + mediaId);
        document.getElementById('cropper-modal').style.display = 'none';
        showToast(`Đã lưu ảnh (${formatBytes(blob.size)}) vào IndexedDB!`);
    } catch (err) {
        openModalAlert('Lỗi khi lưu ảnh: ' + err.message);
    }
}

/* ==============================================
   6. TỪ ĐIỂN VIẾT TẮT & TỪ KHÓA (GLOSSARY)
   ============================================== */
function escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function smartCaseReplace(typedKey, originalKey, originalVal) {
    if (typedKey === originalKey.toUpperCase()) return originalVal.toUpperCase();
    if (typedKey === originalKey.charAt(0).toUpperCase() + originalKey.slice(1).toLowerCase()) {
        if (originalVal !== originalVal.toLowerCase()) return originalVal;
        return originalVal.charAt(0).toUpperCase() + originalVal.slice(1);
    }
    return originalVal;
}

function handleInputAbbreviation(e) {
    const input = e.target;
    const isTrigger = (e.data && /[\s\u00A0.,;!?\n]/.test(e.data));
    if (!isTrigger) return;
    const text = input.value;
    const cursor = input.selectionStart;
    const textBefore = text.slice(0, cursor);
    for (const item of appGlossary.abbr) {
        if (!item.key) continue;
        const safeKey = escapeRegExp(item.key);
        const regex = new RegExp(`(^|[\\s\\u00A0.,;!?()>-])(${safeKey})([\\s\\u00A0.,;!?\\n])$`, 'i');
        const match = textBefore.match(regex);
        if (match) {
            const typedKey = match[2];
            const newVal = smartCaseReplace(typedKey, item.key, item.val);
            const newTextBefore = textBefore.replace(regex, `$1${newVal}$3`);
            input.value = newTextBefore + text.slice(cursor);
            const newOffset = cursor + (newVal.length - typedKey.length);
            input.setSelectionRange(newOffset, newOffset);
            break;
        }
    }
}

function syncGlossaryInputs() {
    const extract = (type) => {
        const items = [];
        document.querySelectorAll(`#list-${type} .gl-item`).forEach((el) => {
            items.push({
                key: el.querySelector('.gl-key').value,
                val: el.querySelector('.gl-val').value
            });
        });
        return items;
    };
    appGlossary.abbr = extract('abbr');
    appGlossary.kw = extract('kw');
}

function openGlossary(targetKey = null) {
    document.getElementById('glossary-modal').style.display = 'flex';
    renderGlossaryLists();
    if (targetKey) {
        switchGlTab('kw');
        setTimeout(() => {
            const inputs = document.querySelectorAll('#list-kw .gl-key');
            for (const i of inputs) {
                if (i.value === targetKey) {
                    i.focus();
                    i.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    break;
                }
            }
        }, 100);
    }
}

function closeGlossary() { document.getElementById('glossary-modal').style.display = 'none'; }

function switchGlTab(tabId) {
    document.querySelectorAll('.gl-tab').forEach((el) => el.classList.remove('active'));
    document.querySelectorAll('.gl-content').forEach((el) => el.classList.remove('active'));
    document.getElementById('tab-' + tabId).classList.add('active');
    document.getElementById('content-' + tabId).classList.add('active');
}

function renderGlossaryLists() {
    const buildList = (type, data) => {
        const list = document.getElementById('list-' + type);
        list.innerHTML = data.map((item, idx) => `
            <div class="gl-item" data-idx="${idx}">
                <input type="text" class="gl-key" value="${escapeHtml(item.key)}" placeholder="Mã">
                ${type === 'abbr'
                    ? `<input type="text" class="gl-val" value="${escapeHtml(item.val)}" placeholder="Từ đầy đủ">`
                    : `<textarea class="gl-val" placeholder="Nội dung ghi chú" rows="2">${escapeHtml(item.val)}</textarea>`}
                <button class="btn-danger" onclick="removeGlItem('${type}', ${idx})" style="padding:4px 8px;">Xóa</button>
            </div>
        `).join('');
    };
    buildList('abbr', appGlossary.abbr);
    buildList('kw', appGlossary.kw);
}

function addGlItem(type) {
    syncGlossaryInputs();
    appGlossary[type].push({ key: '', val: '' });
    renderGlossaryLists();
}

function removeGlItem(type, idx) {
    syncGlossaryInputs();
    appGlossary[type].splice(idx, 1);
    renderGlossaryLists();
}

async function saveGlossary() {
    syncGlossaryInputs();
    appGlossary.abbr = appGlossary.abbr.filter((i) => i.key.trim() !== '');
    appGlossary.kw = appGlossary.kw.filter((i) => i.key.trim() !== '');
    await saveAppGlossary();
    closeGlossary();
    showToast('Đã lưu dữ liệu từ điển!');
}

function handleEditorInput(e) {
    saveActiveNodeContent();
    const isTrigger = (e.data && /[\s\u00A0.,;!?\n]/.test(e.data))
        || e.inputType === 'insertParagraph'
        || e.inputType === 'insertLineBreak';
    if (isTrigger) {
        const sel = window.getSelection();
        if (!sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        const node = range.startContainer;
        if (node.nodeType === Node.TEXT_NODE) {
            const offset = range.startOffset;
            const text = node.textContent;
            const textBefore = text.slice(0, offset);
            for (const item of appGlossary.abbr) {
                if (!item.key) continue;
                const safeKey = escapeRegExp(item.key);
                const regex = new RegExp(`(^|[\\s\\u00A0.,;!?()>-])(${safeKey})([\\s\\u00A0.,;!?\\n])$`, 'i');
                const match = textBefore.match(regex);
                if (match) {
                    initUndoForText();
                    const typedKey = match[2];
                    const newVal = smartCaseReplace(typedKey, item.key, item.val);
                    const newTextBefore = textBefore.replace(regex, `$1${newVal}$3`);
                    node.textContent = newTextBefore + text.slice(offset);
                    const newOffset = offset + (newVal.length - typedKey.length);
                    range.setStart(node, newOffset);
                    range.setEnd(node, newOffset);
                    sel.removeAllRanges();
                    sel.addRange(range);
                    saveActiveNodeContent();
                    commitUndoForText();
                    break;
                }
            }
        }
    }
}

function handleEditorBlur() {
    commitUndoForText();
    formatEditorContent();
}

function formatEditorContent() {
    if (!activeNodeId) return;
    initUndoForText();
    const editor = document.getElementById('rte-content');
    let html = editor.innerHTML;
    let changed = false;

    if (html.includes('kw-hl')) {
        html = html.replace(/<span class="kw-hl"[^>]*>(.*?)<\/span>/g, '$1');
        changed = true;
    }

    const escapes = [];
    const escapeRegex = /(?![^<]*>)\/([^/<>]+)\//g;
    html = html.replace(escapeRegex, (match, p1) => {
        escapes.push(p1);
        return `%%ESC${escapes.length - 1}%%`;
    });
    if (escapes.length > 0) changed = true;

    appGlossary.abbr.forEach((item) => {
        if (!item.key) return;
        const safeKey = escapeRegExp(item.key);
        const regex = new RegExp(`(?![^<]*>)(^|[\\s\\u00A0.,;!?()>-])(${safeKey})(?=[\\s\\u00A0.,;!?()<]|$)`, 'gi');
        html = html.replace(regex, (match, p1, p2) => {
            changed = true;
            return p1 + smartCaseReplace(p2, item.key, item.val);
        });
    });

    appGlossary.kw.forEach((item) => {
        if (!item.key) return;
        const safeKey = escapeRegExp(item.key);
        const regex = new RegExp(`(?![^<]*>)(^|[\\s\\u00A0.,;!?()>-])(${safeKey})(?=[\\s\\u00A0.,;!?()<]|$)`, 'gi');
        html = html.replace(regex, (match, p1, p2) => {
            changed = true;
            return `${p1}<span class="kw-hl" title="${escapeHtml(item.val)}" onclick="openGlossary('${escapeHtml(item.key)}')">${p2}</span>`;
        });
    });

    if (escapes.length > 0) {
        escapes.forEach((text, i) => {
            html = html.replace(`%%ESC${i}%%`, `<span class="escaped-text">${text}</span>`);
        });
    }

    if (changed) {
        editor.innerHTML = html;
        saveActiveNodeContent();
        commitUndoForText();
    }
}

/* ==============================================
   7. QUẢN LÝ BỘ NHỚ & DỌN ẢNH RÁC (GARBAGE COLLECTION)
   ============================================== */
async function openStorageModal() {
    document.getElementById('storage-modal').style.display = 'flex';
    await refreshStorageStats();
}

function closeStorageModal() {
    document.getElementById('storage-modal').style.display = 'none';
}

async function refreshStorageStats() {
    const [status, allMedia] = await Promise.all([
        MindGraphDB.getStorageStatus(),
        MindGraphDB.getAllMedia()
    ]);
    const mediaBytes = allMedia.reduce((sum, m) => sum + (m.size || m.blob?.size || 0), 0);
    const body = document.getElementById('storage-stats-body');
    body.innerHTML = `
        <div class="storage-stat-card">
            <small>Dung lượng trình duyệt đang dùng</small>
            <b>${formatBytes(status.usage)} / ${formatBytes(status.quota)}</b>
        </div>
        <div class="storage-stat-card">
            <small>Thư mục & Đồ thị</small>
            <b>${foldersList.length} thư mục · ${filesList.length} đồ thị</b>
        </div>
        <div class="storage-stat-card">
            <small>Ảnh lưu trong IndexedDB (Blob)</small>
            <b>${allMedia.length} ảnh (${formatBytes(mediaBytes)})</b>
        </div>
        <div class="storage-stat-card">
            <small>Trạng thái lưu trữ bền vững</small>
            <b>${status.persisted === true ? '✅ Đã cấp quyền' : (status.persisted === false ? '⚠️ Chưa cấp quyền' : 'Không hỗ trợ')}</b>
        </div>
    `;
    document.getElementById('storage-persist-note').innerText =
        status.persisted === true
            ? 'Trình duyệt đã cấp quyền lưu trữ bền vững. Tuy nhiên vẫn nên xuất file .zip định kỳ để dự phòng.'
            : 'Lưu ý: Safari/iOS hoặc trình duyệt có thể tự dọn bộ nhớ web nếu ổ cứng đầy và lâu không mở. Hãy bấm "Xin quyền bền vững" và sao lưu .zip thường xuyên.';
}

async function requestPersistentStorageUI() {
    const granted = await MindGraphDB.requestPersistence();
    await refreshStorageStats();
    showToast(granted ? 'Đã cấp quyền lưu trữ bền vững!' : 'Trình duyệt chưa cấp tự động (hãy cài PWA hoặc sao lưu .zip định kỳ).');
}

async function collectReferencedMediaIds() {
    const used = new Set();
    const scanStr = (val) => {
        if (!val || typeof val !== 'string') return;
        const regex = /media:\/\/([a-zA-Z0-9_-]+)/g;
        let m;
        while ((m = regex.exec(val)) !== null) {
            used.add(m[1]);
        }
    };

    Object.values(appSettings).forEach(scanStr);
    foldersList.forEach((f) => {
        scanStr(f.icon);
        scanStr(f.fileBg);
    });

    const allGraphs = await MindGraphDB.getAllGraphs();
    allGraphs.forEach((g) => {
        scanStr(g.thumb);
        Object.values(g.nodes || {}).forEach((n) => scanStr(n.content));
    });

    // Bao gồm cả workingGraph chưa kịp lưu
    Object.values(workingGraph.nodes || {}).forEach((n) => scanStr(n.content));

    // Bao gồm cả clipboard nếu có
    const clip = await MindGraphDB.getSetting('clipboard', null);
    if (clip && clip.nodes) {
        Object.values(clip.nodes).forEach((n) => scanStr(n.content));
    }

    return used;
}

async function runGarbageCollection() {
    const used = await collectReferencedMediaIds();
    const allMedia = await MindGraphDB.getAllMedia();
    const orphanIds = [];
    let freedBytes = 0;

    allMedia.forEach((m) => {
        if (!used.has(m.id)) {
            orphanIds.push(m.id);
            freedBytes += (m.size || m.blob?.size || 0);
        }
    });

    if (orphanIds.length === 0) {
        showToast('Bộ nhớ sạch, không có ảnh rác!');
        return;
    }

    await MindGraphDB.deleteMediaBulk(orphanIds);
    revokeMediaCacheIds(orphanIds);
    await refreshStorageStats();
    showToast(`Đã dọn ${orphanIds.length} ảnh rác (giải phóng ${formatBytes(freedBytes)})!`);
}

/* ==============================================
   8. UNDO / REDO
   ============================================== */
function updateUndoRedoBtns() {
    document.getElementById('btn-undo').disabled = (undoStack.length === 0);
    document.getElementById('btn-redo').disabled = (redoStack.length === 0);
    checkClipboard();
}

function recordHistory() {
    undoStack.push(JSON.stringify(workingGraph));
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack = [];
    updateUndoRedoBtns();
    scheduleGraphAutoSave();
}

async function performUndoRedo(isUndo) {
    if (isUndo ? undoStack.length === 0 : redoStack.length === 0) return;
    (isUndo ? redoStack : undoStack).push(JSON.stringify(workingGraph));
    workingGraph = JSON.parse(isUndo ? undoStack.pop() : redoStack.pop());
    if (activeNodeId && !workingGraph.nodes[activeNodeId]) {
        activeNodeId = null;
        document.getElementById('editor-empty').style.display = 'block';
        document.getElementById('editor-active').style.display = 'none';
    } else if (activeNodeId) {
        document.getElementById('node-title-input').value = workingGraph.nodes[activeNodeId].title || '';
        document.getElementById('rte-content').innerHTML = await hydrateEditorHTML(workingGraph.nodes[activeNodeId].content || '');
        updateEdgeControls();
    }
    updateSubgraphDropdowns();
    updateUndoRedoBtns();
    renderGraphCanvas();
    scheduleGraphAutoSave();
}

function undoAction() { performUndoRedo(true); }
function redoAction() { performUndoRedo(false); }

document.addEventListener('keydown', (e) => {
    const inWorkspace = document.getElementById('workspace-view').style.display === 'flex';
    if (!inWorkspace) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveCurrentGraph(false);
        return;
    }
    const anyModalOpen = Array.from(document.querySelectorAll('.modal-wrapper')).some((m) => m.style.display === 'flex');
    if (anyModalOpen) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undoAction();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redoAction();
    }
});

let textFocusState = null;
function initUndoForText() {
    if (!textFocusState) textFocusState = JSON.stringify(workingGraph);
}
function commitUndoForText() {
    if (textFocusState && JSON.stringify(workingGraph) !== textFocusState) {
        undoStack.push(textFocusState);
        if (undoStack.length > MAX_HISTORY) undoStack.shift();
        redoStack = [];
        updateUndoRedoBtns();
        scheduleGraphAutoSave();
    }
    textFocusState = null;
}

/* ==============================================
   9. DASHBOARD: THƯ MỤC & ĐỒ THỊ
   ============================================== */
async function changeSetting(key, val) {
    appSettings[key] = val;
    await saveAppSettings();
    if (key.includes('folder')) await renderFolders();
    if (key.includes('file')) await renderFiles();
}

function getSortedArray(arr, sortKey) {
    const copy = [...arr];
    if (sortKey === 'manual') {
        return copy.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }
    const [type, dir] = sortKey.split('-');
    const mult = dir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
        if (type === 'name') return (a.name || '').localeCompare(b.name || '') * mult;
        if (type === 'created') return ((parseInt((a.id || '').split('_')[1], 10) || 0) - (parseInt((b.id || '').split('_')[1], 10) || 0)) * mult;
        if (type === 'modified') return ((a.updatedAt || 0) - (b.updatedAt || 0)) * mult;
        return 0;
    });
    return copy;
}

let draggedItemType = null, draggedItemId = null;
function dragStart(ev, type, id) { draggedItemType = type; draggedItemId = id; }
function dragOver(ev) { ev.preventDefault(); ev.currentTarget.classList.add('drag-over'); }
function dragLeave(ev) { ev.currentTarget.classList.remove('drag-over'); }

async function dropItem(ev, type, targetId) {
    ev.preventDefault();
    ev.currentTarget.classList.remove('drag-over');
    if (type !== draggedItemType || draggedItemId === targetId) return;

    if (type === 'folder') {
        const sorted = getSortedArray(foldersList, 'manual');
        const fromIdx = sorted.findIndex((x) => x.id === draggedItemId);
        const toIdx = sorted.findIndex((x) => x.id === targetId);
        if (fromIdx >= 0 && toIdx >= 0) {
            const [item] = sorted.splice(fromIdx, 1);
            sorted.splice(toIdx, 0, item);
            sorted.forEach((f, idx) => { f.order = idx; });
            foldersList = sorted;
            await MindGraphDB.putFoldersBulk(foldersList);
            await renderFolders();
        }
    } else {
        const folderFiles = getSortedArray(filesList.filter((f) => f.folderId === currentFolderId), 'manual');
        const fromIdx = folderFiles.findIndex((x) => x.id === draggedItemId);
        const toIdx = folderFiles.findIndex((x) => x.id === targetId);
        if (fromIdx >= 0 && toIdx >= 0) {
            const [item] = folderFiles.splice(fromIdx, 1);
            folderFiles.splice(toIdx, 0, item);
            const updatedFull = [];
            for (let idx = 0; idx < folderFiles.length; idx++) {
                folderFiles[idx].order = idx;
                const full = await MindGraphDB.getGraph(folderFiles[idx].id);
                if (full) {
                    full.order = idx;
                    updatedFull.push(full);
                }
            }
            if (updatedFull.length) await MindGraphDB.putGraphsBulk(updatedFull);
            await renderFiles();
        }
    }
}

async function renderFolders() {
    const list = document.getElementById('folder-list');
    list.className = `folder-list size-${appSettings.folderSize || 'lg'}`;
    const sortedFolders = getSortedArray(foldersList, appSettings.folderSort || 'manual');
    const isManual = (appSettings.folderSort || 'manual') === 'manual';

    const iconUrls = await Promise.all(sortedFolders.map((f) => resolveMediaUrl(f.icon)));
    list.innerHTML = sortedFolders.map((f, idx) => {
        const act = f.id === currentFolderId ? 'active' : '';
        const iconHtml = iconUrls[idx] ? `<img src="${iconUrls[idx]}">` : `<div class="icon-placeholder">📁</div>`;
        const dragAttrs = isManual
            ? `draggable="true" ondragstart="dragStart(event, 'folder', '${f.id}')" ondragover="dragOver(event)" ondragleave="dragLeave(event)" ondrop="dropItem(event, 'folder', '${f.id}')"`
            : '';
        return `
            <div class="card ${act}" onclick="selectFolder('${f.id}')" title="${escapeHtml(f.name)}" ${dragAttrs}>
                <div class="card-thumb-wrap">${iconHtml}<div class="title-wrap">${escapeHtml(f.name)}</div></div>
                <div class="card-actions" onclick="event.stopPropagation()">
                    <button onclick="manageBackground('folderIcon', '${f.id}')" draggable="false" title="Đổi biểu tượng">🖼</button>
                    <button onclick="renameFolder('${f.id}')" draggable="false" title="Đổi tên">✏️</button>
                    <button onclick="deleteFolder('${f.id}')" draggable="false" title="Xóa">🗑</button>
                </div>
            </div>`;
    }).join('');
}

async function selectFolder(id) {
    currentFolderId = id;
    const folder = foldersList.find((f) => f.id === id);
    if (!folder) {
        document.getElementById('current-folder-title').innerText = 'Chọn thư mục...';
        document.getElementById('btn-new-file').style.display = 'none';
        document.getElementById('btn-file-bg').style.display = 'none';
        document.getElementById('btn-file-overlay').style.display = 'none';
        document.getElementById('file-controls').style.display = 'none';
        document.getElementById('file-list').innerHTML = '';
        return;
    }
    document.getElementById('current-folder-title').innerText = `📂 ${folder.name}`;
    document.getElementById('btn-new-file').style.display = 'block';
    document.getElementById('btn-file-bg').style.display = 'block';
    document.getElementById('btn-file-overlay').style.display = 'block';
    document.getElementById('file-controls').style.display = 'flex';

    const filePanel = document.getElementById('panel-files');
    const bgUrl = await resolveMediaUrl(folder.fileBg);
    filePanel.style.backgroundImage = bgUrl ? `url('${bgUrl}')` : 'none';
    bgUrl ? filePanel.classList.add('has-bg') : filePanel.classList.remove('has-bg');
    filePanel.style.setProperty('--overlay-color', folder.fileOverlayColor || '#ffffff');
    filePanel.style.setProperty('--overlay-opacity', folder.fileOverlayOpacity ?? 0.75);

    await renderFolders();
    await renderFiles();
}

function createFolder() {
    openModalPrompt('Tên thư mục mới:', '', async (name) => {
        if (name && name.trim()) {
            const newId = 'folder_' + Date.now();
            const newFolder = {
                id: newId,
                name: name.trim(),
                icon: '',
                fileBg: '',
                fileOverlayColor: '#ffffff',
                fileOverlayOpacity: 0.75,
                order: foldersList.length,
                updatedAt: Date.now()
            };
            foldersList.push(newFolder);
            await MindGraphDB.putFolder(newFolder);
            await selectFolder(newId);
        }
    });
}

function renameFolder(id) {
    const f = foldersList.find((x) => x.id === id);
    if (!f) return;
    openModalPrompt('Đổi tên thư mục:', f.name, async (name) => {
        if (name && name.trim()) {
            f.name = name.trim();
            f.updatedAt = Date.now();
            await MindGraphDB.putFolder(f);
            await renderFolders();
            if (currentFolderId === id) {
                document.getElementById('current-folder-title').innerText = `📂 ${f.name}`;
            }
        }
    });
}

function deleteFolder(id) {
    openModalConfirm('Xóa thư mục sẽ mất toàn bộ Đồ thị bên trong?', async (ok) => {
        if (ok) {
            await MindGraphDB.deleteFolder(id);
            await MindGraphDB.deleteGraphsByFolder(id);
            foldersList = foldersList.filter((f) => f.id !== id);
            filesList = filesList.filter((f) => f.folderId !== id);
            if (currentFolderId === id) currentFolderId = foldersList[0]?.id || null;
            await renderFolders();
            await selectFolder(currentFolderId);
            showToast('Đã xóa thư mục!');
        }
    });
}

async function renderFiles() {
    const c = document.getElementById('file-list');
    if (!currentFolderId) { c.innerHTML = ''; return; }
    c.className = `file-list size-${appSettings.fileSize || 'lg'}`;
    const folderFiles = filesList.filter((f) => f.folderId === currentFolderId);
    const sortedFiles = getSortedArray(folderFiles, appSettings.fileSort || 'manual');
    const isManual = (appSettings.fileSort || 'manual') === 'manual';

    const thumbUrls = await Promise.all(sortedFiles.map((f) => resolveMediaUrl(f.thumb)));
    c.innerHTML = sortedFiles.map((f, idx) => {
        const thumbHtml = thumbUrls[idx]
            ? `<img src="${thumbUrls[idx]}" class="card-thumb">`
            : `<div class="card-thumb">(${f.nodeCount ?? 0} điểm)</div>`;
        const dragAttrs = isManual
            ? `draggable="true" ondragstart="dragStart(event, 'file', '${f.id}')" ondragover="dragOver(event)" ondragleave="dragLeave(event)" ondrop="dropItem(event, 'file', '${f.id}')"`
            : '';
        return `
            <div class="card" onclick="openGraphFile('${f.id}')" title="${escapeHtml(f.name)}" ${dragAttrs}>
                ${thumbHtml}
                <div class="title-wrap">${escapeHtml(f.name)}</div>
                <div class="card-actions" onclick="event.stopPropagation()">
                    <button onclick="manageBackground('fileThumb', '${f.id}')" draggable="false" title="Đổi ảnh bìa">🖼</button>
                    <button onclick="renameFile('${f.id}')" draggable="false" title="Đổi tên">✏️</button>
                    <button onclick="deleteFile('${f.id}')" draggable="false" title="Xóa">🗑</button>
                </div>
            </div>`;
    }).join('');
}

function createGraphFile() {
    if (!currentFolderId) return;
    openModalPrompt('Tên Đồ thị mới:', '', async (name) => {
        if (name && name.trim()) {
            const now = Date.now();
            const rootNodeId = 'n_' + now;
            const folderCount = filesList.filter((x) => x.folderId === currentFolderId).length;
            const newGraph = {
                id: 'file_' + now,
                folderId: currentFolderId,
                name: name.trim(),
                thumb: '',
                order: folderCount,
                updatedAt: now,
                nodes: {
                    [rootNodeId]: { id: rootNodeId, title: 'Gốc', content: '', x: 250, y: 200, subgraphIds: [] }
                },
                edges: [],
                subgraphs: {}
            };
            await MindGraphDB.putGraph(newGraph);
            filesList.push({
                id: newGraph.id,
                folderId: newGraph.folderId,
                name: newGraph.name,
                thumb: '',
                order: newGraph.order,
                updatedAt: now,
                nodeCount: 1
            });
            await openGraphFile(newGraph.id);
        }
    });
}

function renameFile(id) {
    const meta = filesList.find((x) => x.id === id);
    if (!meta) return;
    openModalPrompt('Đổi tên Đồ thị:', meta.name, async (name) => {
        if (name && name.trim()) {
            const full = await MindGraphDB.getGraph(id);
            if (full) {
                full.name = name.trim();
                full.updatedAt = Date.now();
                await MindGraphDB.putGraph(full);
                meta.name = full.name;
                meta.updatedAt = full.updatedAt;
                await renderFiles();
            }
        }
    });
}

function deleteFile(id) {
    openModalConfirm('Bạn muốn xóa đồ thị này?', async (ok) => {
        if (ok) {
            await MindGraphDB.deleteGraph(id);
            filesList = filesList.filter((f) => f.id !== id);
            await renderFiles();
            showToast('Đã xóa đồ thị!');
        }
    });
}

function toggleFolderPanel(show) {
    const panel = document.getElementById('panel-folders');
    const resizer = document.getElementById('dashboard-resizer');
    const btn = document.getElementById('restore-folder-btn');
    if (!show) {
        panel.dataset.oldWidth = panel.offsetWidth;
        panel.style.display = 'none';
        resizer.style.display = 'none';
        btn.style.display = 'block';
    } else {
        panel.style.display = 'flex';
        resizer.style.display = 'flex';
        panel.style.width = (panel.dataset.oldWidth || 320) + 'px';
        btn.style.display = 'none';
    }
}

function toggleEditorPanel(show) {
    const graph = document.getElementById('graph-wrapper');
    const editor = document.getElementById('editor-panel');
    const resizer = document.getElementById('workspace-resizer');
    const btn = document.getElementById('restore-editor-btn');
    if (!show) {
        editor.dataset.oldWidth = editor.style.width || '45%';
        editor.style.display = 'none';
        resizer.style.display = 'none';
        graph.style.width = '100%';
        btn.style.display = 'block';
    } else {
        editor.style.display = 'flex';
        resizer.style.display = 'flex';
        editor.style.width = editor.dataset.oldWidth || '45%';
        graph.style.width = (100 - parseFloat(editor.style.width)) + '%';
        btn.style.display = 'none';
    }
}

// Resizers
let isResizingDash = false;
document.getElementById('dashboard-resizer').addEventListener('mousedown', (e) => {
    isResizingDash = true;
    document.body.style.cursor = 'col-resize';
    document.getElementById('dashboard-resizer').classList.add('active');
    e.preventDefault();
});
document.addEventListener('mousemove', (e) => {
    if (!isResizingDash) return;
    let newWidth = e.clientX - document.getElementById('dashboard-view').getBoundingClientRect().left;
    newWidth = Math.max(200, Math.min(600, newWidth));
    document.getElementById('panel-folders').style.width = newWidth + 'px';
});
document.addEventListener('mouseup', () => {
    if (isResizingDash) {
        isResizingDash = false;
        document.body.style.cursor = 'default';
        document.getElementById('dashboard-resizer').classList.remove('active');
    }
});

let isResizingWork = false;
document.getElementById('workspace-resizer').addEventListener('mousedown', (e) => {
    isResizingWork = true;
    document.body.style.cursor = 'col-resize';
    document.getElementById('workspace-resizer').classList.add('active');
    e.preventDefault();
});
document.addEventListener('mousemove', (e) => {
    if (!isResizingWork) return;
    let newPct = (e.clientX / document.getElementById('workspace-view').offsetWidth) * 100;
    newPct = Math.max(20, Math.min(80, newPct));
    document.getElementById('graph-wrapper').style.width = newPct + '%';
    document.getElementById('editor-panel').style.width = (100 - newPct) + '%';
});
document.addEventListener('mouseup', () => {
    if (isResizingWork) {
        isResizingWork = false;
        document.body.style.cursor = 'default';
        document.getElementById('workspace-resizer').classList.remove('active');
    }
});

/* ==============================================
   10. ZOOM, PANNING, MODES & CLIPBOARD
   ============================================== */
let currentZoom = 1;
function changeZoom(delta) {
    currentZoom = Math.max(0.2, Math.min(3, currentZoom + delta));
    applyZoom();
}
function resetZoom() {
    currentZoom = 1;
    applyZoom();
}
function applyZoom() {
    const canvas = document.getElementById('graph-canvas');
    canvas.style.transform = `scale(${currentZoom})`;
    document.getElementById('zoom-display').innerText = Math.round(currentZoom * 100) + '%';
    const w = parseFloat(canvas.style.width || 2400);
    const h = parseFloat(canvas.style.height || 1800);
    const wrapper = document.getElementById('graph-canvas-wrapper');
    wrapper.style.minWidth = (w * currentZoom) + 'px';
    wrapper.style.minHeight = (h * currentZoom) + 'px';
}

let isPanning = false, startPanX = 0, startPanY = 0, startScrollLeft = 0, startScrollTop = 0;
const graphPanel = document.getElementById('graph-panel');
graphPanel.addEventListener('mousedown', (e) => {
    if (e.target.id === 'graph-canvas' || e.target.id === 'edges-svg' || e.target.id === 'graph-canvas-wrapper' || e.target.id === 'graph-panel') {
        isPanning = true;
        startPanX = e.clientX;
        startPanY = e.clientY;
        startScrollLeft = graphPanel.scrollLeft;
        startScrollTop = graphPanel.scrollTop;
        graphPanel.style.cursor = 'grabbing';
    }
});
window.addEventListener('mousemove', (e) => {
    if (isPanning) {
        graphPanel.scrollLeft = startScrollLeft - (e.clientX - startPanX);
        graphPanel.scrollTop = startScrollTop - (e.clientY - startPanY);
    }
});
window.addEventListener('mouseup', () => {
    if (isPanning) {
        isPanning = false;
        graphPanel.style.cursor = 'grab';
    }
});
graphPanel.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        changeZoom(e.deltaY > 0 ? -0.1 : 0.1);
    }
}, { passive: false });

let isSelectMode = false, isIncorporateMode = false, isExpelMode = false;

function disableAllModes() {
    isSelectMode = false;
    isIncorporateMode = false;
    isExpelMode = false;
    const btnSel = document.getElementById('btn-select-mode');
    btnSel.style.backgroundColor = '';
    btnSel.style.color = '';
    btnSel.innerText = '🖱 Chọn điểm: Tắt';

    const btnInc = document.getElementById('btn-incorporate');
    btnInc.style.backgroundColor = '#e0f2fe';
    btnInc.style.color = 'var(--text)';
    btnInc.innerText = '➕ Click hội nhập';

    const btnExp = document.getElementById('btn-expel');
    btnExp.style.backgroundColor = '#fee2e2';
    btnExp.style.color = 'var(--text)';
    btnExp.innerText = '➖ Click khai trừ';
}

function toggleSelectMode() {
    const wasActive = isSelectMode;
    disableAllModes();
    if (!wasActive) {
        isSelectMode = true;
        const btn = document.getElementById('btn-select-mode');
        btn.style.backgroundColor = '#d97706';
        btn.style.color = '#fff';
        btn.innerText = '🖱 Đang bật chế độ CHỌN';
    } else {
        selectedForSplit.clear();
        updateToolbar();
    }
    renderGraphCanvas();
}

function toggleIncorporateMode() {
    if (!currentActiveSubgraph) {
        openModalAlert('Vui lòng chọn Vùng làm việc (Đồ thị con) trước khi hội nhập!');
        return;
    }
    const wasActive = isIncorporateMode;
    disableAllModes();
    if (!wasActive) {
        isIncorporateMode = true;
        const btn = document.getElementById('btn-incorporate');
        btn.style.backgroundColor = '#10b981';
        btn.style.color = '#fff';
        btn.innerText = '✅ ĐANG BẬT HỘI NHẬP (Tắt)';
        showToast('Chạm vào điểm bất kỳ để hội nhập');
    }
}

function toggleExpelMode() {
    if (!currentActiveSubgraph) {
        openModalAlert('Vui lòng chọn Vùng làm việc (Đồ thị con) trước khi khai trừ!');
        return;
    }
    const wasActive = isExpelMode;
    disableAllModes();
    if (!wasActive) {
        isExpelMode = true;
        const btn = document.getElementById('btn-expel');
        btn.style.backgroundColor = '#ef4444';
        btn.style.color = '#fff';
        btn.innerText = '❌ ĐANG BẬT KHAI TRỪ (Tắt)';
        showToast('Chạm vào điểm bất kỳ để khai trừ khỏi đồ thị này');
    }
}

function updateToolbar() {
    const bulkToolbar = document.getElementById('bulk-toolbar');
    const countSpan = document.getElementById('bulk-count');
    if (selectedForSplit.size > 0) {
        bulkToolbar.style.display = 'inline-flex';
        countSpan.innerText = selectedForSplit.size;
    } else {
        bulkToolbar.style.display = 'none';
    }
}

async function checkClipboard() {
    try {
        const clip = await MindGraphDB.getSetting('clipboard', null);
        document.getElementById('paste-toolbar').style.display = clip ? 'inline-flex' : 'none';
    } catch (_) {}
}

async function clearClipboard() {
    await MindGraphDB.deleteSetting('clipboard');
    await checkClipboard();
    showToast('Đã xóa bộ nhớ đệm');
}

async function copySelected() {
    if (selectedForSplit.size === 0) return;
    const clipNodes = {};
    const clipEdges = [];
    selectedForSplit.forEach((id) => {
        if (workingGraph.nodes[id]) clipNodes[id] = JSON.parse(JSON.stringify(workingGraph.nodes[id]));
    });
    workingGraph.edges.forEach((e) => {
        if (selectedForSplit.has(e.from) && selectedForSplit.has(e.to)) {
            clipEdges.push(JSON.parse(JSON.stringify(e)));
        }
    });
    await MindGraphDB.setSetting('clipboard', { nodes: clipNodes, edges: clipEdges });
    await checkClipboard();
    showToast(`Đã Copy ${selectedForSplit.size} điểm!`);
}

async function cutSelected() {
    if (selectedForSplit.size === 0) return;
    await copySelected();
    recordHistory();
    selectedForSplit.forEach((id) => delete workingGraph.nodes[id]);
    workingGraph.edges = workingGraph.edges.filter((e) => !selectedForSplit.has(e.from) && !selectedForSplit.has(e.to));
    selectedForSplit.clear();
    activeNodeId = null;
    document.getElementById('editor-empty').style.display = 'block';
    document.getElementById('editor-active').style.display = 'none';
    renderGraphCanvas();
    showToast('Đã Cắt điểm!');
}

function getAllAncestorIds(sgId) {
    const ids = [];
    let current = workingGraph.subgraphs[sgId];
    while (current) {
        ids.push(current.id);
        current = workingGraph.subgraphs[current.parentId];
    }
    return ids;
}

function getDescendantSgs(id) {
    let desc = [];
    Object.values(workingGraph.subgraphs || {}).forEach((child) => {
        if (child.parentId === id) {
            desc.push(child.id);
            desc = desc.concat(getDescendantSgs(child.id));
        }
    });
    return desc;
}

async function pasteClipboard() {
    const clip = await MindGraphDB.getSetting('clipboard', null);
    if (!clip) return;
    recordHistory();
    selectedForSplit.clear();
    const idMap = {};
    Object.values(clip.nodes || {}).forEach((n) => {
        const copy = JSON.parse(JSON.stringify(n));
        const newId = 'n_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
        idMap[copy.id] = newId;
        copy.id = newId;
        copy.x += 60;
        copy.y += 60;
        copy.subgraphIds = currentActiveSubgraph ? getAllAncestorIds(currentActiveSubgraph) : [];
        workingGraph.nodes[newId] = copy;
        selectedForSplit.add(newId);
    });
    (clip.edges || []).forEach((e) => {
        if (idMap[e.from] && idMap[e.to]) {
            workingGraph.edges.push({
                id: 'e_' + Date.now() + '_' + Math.floor(Math.random() * 10000),
                from: idMap[e.from],
                to: idMap[e.to],
                label: e.label || ''
            });
        }
    });
    showToast('Dán thành công!');
    renderGraphCanvas();
}

function selectConnectedFromEditor() {
    if (!activeNodeId) return;
    disableAllModes();
    isSelectMode = true;
    const btn = document.getElementById('btn-select-mode');
    btn.style.backgroundColor = '#d97706';
    btn.style.color = '#fff';
    btn.innerText = '🖱 Đang bật chế độ CHỌN';

    selectedForSplit.add(activeNodeId);
    let added = true;
    while (added) {
        added = false;
        workingGraph.edges.forEach((e) => {
            if (selectedForSplit.has(e.from) && !selectedForSplit.has(e.to) && workingGraph.nodes[e.to]) {
                selectedForSplit.add(e.to);
                added = true;
            }
            if (selectedForSplit.has(e.to) && !selectedForSplit.has(e.from) && workingGraph.nodes[e.from]) {
                selectedForSplit.add(e.from);
                added = true;
            }
        });
    }
    activeNodeId = null;
    document.getElementById('editor-empty').style.display = 'block';
    document.getElementById('editor-active').style.display = 'none';
    renderGraphCanvas();
}

/* ==============================================
   11. SUBGRAPHS & CÂY PHÂN CẤP
   ============================================== */
function changeActiveSubgraph(val) {
    currentActiveSubgraph = val;
    const btnInc = document.getElementById('btn-incorporate');
    const btnExp = document.getElementById('btn-expel');
    const btnTog = document.getElementById('btn-toggle-subgraph');
    const btnDel = document.getElementById('btn-delete-subgraph');
    if (val) {
        btnInc.style.display = 'inline-block';
        btnExp.style.display = 'inline-block';
        btnTog.style.display = 'inline-block';
        btnDel.style.display = 'inline-block';
        updateSubgraphDropdowns();
    } else {
        btnInc.style.display = 'none';
        btnExp.style.display = 'none';
        btnTog.style.display = 'none';
        btnDel.style.display = 'none';
        disableAllModes();
    }
    renderGraphCanvas();
}

function buildTreeHTML(parentId, depth) {
    let html = '';
    const children = Object.values(workingGraph.subgraphs || {})
        .filter((sg) => (sg.parentId || null) === parentId)
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    children.forEach((c) => {
        const indent = '&nbsp;'.repeat(depth * 4) + (depth > 0 ? '├─ ' : '');
        html += `<option value="${c.id}">${indent}${escapeHtml(c.name || 'Ẩn danh')}</option>`;
        html += buildTreeHTML(c.id, depth + 1);
    });
    return html;
}

function updateSubgraphDropdowns() {
    const sgSelect = document.getElementById('active-subgraph-select');
    const sgHtml = '<option value="">Toàn bộ đồ thị (Gốc)</option>' + buildTreeHTML(null, 0);
    if (sgSelect.innerHTML !== sgHtml) {
        sgSelect.innerHTML = sgHtml;
    }
    sgSelect.value = currentActiveSubgraph || '';

    if (currentActiveSubgraph && workingGraph.subgraphs[currentActiveSubgraph]) {
        const sg = workingGraph.subgraphs[currentActiveSubgraph];
        const btnTog = document.getElementById('btn-toggle-subgraph');
        btnTog.innerText = sg.isCollapsed ? 'Mở Đồ thị' : 'Thu gọn Đồ thị';
        btnTog.className = sg.isCollapsed ? 'btn-action' : 'btn-warning';
    }
}

function promptDeleteSubgraph() {
    if (!currentActiveSubgraph) return;
    document.getElementById('delete-subgraph-modal').style.display = 'flex';
}

function executeDeleteSubgraph(deleteContent) {
    const sgId = currentActiveSubgraph;
    if (!sgId || !workingGraph.subgraphs[sgId]) return;
    recordHistory();
    const sg = workingGraph.subgraphs[sgId];
    const parentId = sg.parentId;

    if (deleteContent) {
        const sgsToDelete = new Set([sgId, ...getDescendantSgs(sgId)]);
        const nodesToDelete = new Set();
        Object.values(workingGraph.nodes).forEach((n) => {
            if (n.subgraphIds && n.subgraphIds.some((id) => sgsToDelete.has(id))) {
                nodesToDelete.add(n.id);
            }
        });

        const incoming = new Set();
        const outgoing = new Set();
        workingGraph.edges.forEach((e) => {
            if (!nodesToDelete.has(e.from) && nodesToDelete.has(e.to)) incoming.add(e.from);
            if (nodesToDelete.has(e.from) && !nodesToDelete.has(e.to)) outgoing.add(e.to);
        });
        incoming.forEach((inId) => {
            outgoing.forEach((outId) => {
                if (inId !== outId) {
                    const exists = workingGraph.edges.some((e) => e.from === inId && e.to === outId);
                    if (!exists) {
                        workingGraph.edges.push({
                            id: 'e_' + Date.now() + '_' + Math.floor(Math.random() * 10000),
                            from: inId,
                            to: outId,
                            label: ''
                        });
                    }
                }
            });
        });

        nodesToDelete.forEach((nId) => delete workingGraph.nodes[nId]);
        workingGraph.edges = workingGraph.edges.filter((e) => !nodesToDelete.has(e.from) && !nodesToDelete.has(e.to));
        sgsToDelete.forEach((sId) => delete workingGraph.subgraphs[sId]);
    } else {
        Object.values(workingGraph.nodes).forEach((n) => {
            if (n.subgraphIds) n.subgraphIds = n.subgraphIds.filter((id) => id !== sgId);
        });
        Object.values(workingGraph.subgraphs).forEach((child) => {
            if (child.parentId === sgId) child.parentId = parentId;
        });
        delete workingGraph.subgraphs[sgId];
    }

    document.getElementById('delete-subgraph-modal').style.display = 'none';
    selectedForSplit.clear();
    disableAllModes();
    changeActiveSubgraph(parentId || '');
    showToast('Đã xóa đồ thị!');
}

function openSubgraphModal() {
    if (selectedForSplit.size === 0) return;
    const select = document.getElementById('sg-rep-input');
    select.innerHTML = Array.from(selectedForSplit).map((id) => {
        const isSelected = id === activeNodeId ? 'selected' : '';
        return `<option value="${id}" ${isSelected}>${escapeHtml(workingGraph.nodes[id]?.title || id)}</option>`;
    }).join('');
    document.getElementById('sg-name-input').value = '';
    document.getElementById('subgraph-modal').style.display = 'flex';
}

function submitSubgraph() {
    const name = document.getElementById('sg-name-input').value.trim();
    const repId = document.getElementById('sg-rep-input').value;
    if (!repId) return;
    recordHistory();
    if (!workingGraph.subgraphs) workingGraph.subgraphs = {};
    const sgId = 'sg_' + Date.now();
    workingGraph.subgraphs[sgId] = {
        id: sgId,
        name,
        repNodeId: repId,
        isCollapsed: false,
        parentId: currentActiveSubgraph || null
    };
    const idsToInherit = getAllAncestorIds(sgId);
    selectedForSplit.forEach((nodeId) => {
        if (!workingGraph.nodes[nodeId].subgraphIds) workingGraph.nodes[nodeId].subgraphIds = [];
        idsToInherit.forEach((inheritedId) => {
            if (!workingGraph.nodes[nodeId].subgraphIds.includes(inheritedId)) {
                workingGraph.nodes[nodeId].subgraphIds.push(inheritedId);
            }
        });
    });
    document.getElementById('subgraph-modal').style.display = 'none';
    selectedForSplit.clear();
    disableAllModes();
    changeActiveSubgraph(sgId);
    showToast('Đã gom nhóm thành công!');
}

function toggleCurrentSubgraph() {
    if (currentActiveSubgraph && workingGraph.subgraphs[currentActiveSubgraph]) {
        toggleSubgraph(currentActiveSubgraph);
        updateSubgraphDropdowns();
    }
}

function toggleSubgraph(sgId) {
    if (workingGraph.subgraphs[sgId]) {
        workingGraph.subgraphs[sgId].isCollapsed = !workingGraph.subgraphs[sgId].isCollapsed;
        renderGraphCanvas();
        scheduleGraphAutoSave();
    }
}

async function toggleSubgraphFromEditor(sgId) {
    toggleSubgraph(sgId);
    if (activeNodeId) await selectNodeForEdit(activeNodeId);
}

/* ==============================================
   12. CỐT LÕI RENDER & KÉO THẢ ĐỒ THỊ
   ============================================== */
async function openGraphFile(fileId) {
    const full = await MindGraphDB.getGraph(fileId);
    if (!full) {
        openModalAlert('Không tìm thấy dữ liệu đồ thị trong IndexedDB!');
        return;
    }
    currentFileId = fileId;
    workingGraphMeta = {
        id: full.id,
        folderId: full.folderId,
        name: full.name,
        thumb: full.thumb || '',
        order: full.order ?? 0,
        updatedAt: full.updatedAt || Date.now()
    };
    workingGraph = JSON.parse(JSON.stringify({
        nodes: full.nodes || {},
        edges: full.edges || [],
        subgraphs: full.subgraphs || {}
    }));

    activeNodeId = null;
    selectedForSplit.clear();
    disableAllModes();
    currentActiveSubgraph = '';
    changeActiveSubgraph('');
    undoStack = [];
    redoStack = [];
    setSaveStatus(false);
    updateUndoRedoBtns();
    resetZoom();
    toggleEditorPanel(true);
    await checkClipboard();

    document.getElementById('dashboard-view').style.display = 'none';
    document.getElementById('workspace-view').style.display = 'flex';
    document.getElementById('editor-empty').style.display = 'block';
    document.getElementById('editor-active').style.display = 'none';
    renderGraphCanvas();
}

async function backToDashboard() {
    if (isGraphDirty && currentFileId) {
        await saveCurrentGraph(true);
    }
    currentFileId = null;
    workingGraphMeta = null;
    document.getElementById('workspace-view').style.display = 'none';
    document.getElementById('dashboard-view').style.display = 'flex';
    toggleFolderPanel(true);
    await renderFiles();
}

function getSgDepth(sgId) {
    let depth = 0;
    let current = workingGraph.subgraphs[sgId];
    while (current && current.parentId) {
        depth++;
        current = workingGraph.subgraphs[current.parentId];
    }
    return depth;
}

function getHighestCollapsedAncestor(nodeId) {
    const node = workingGraph.nodes[nodeId];
    if (!node || !node.subgraphIds || node.subgraphIds.length === 0) return null;
    let highestCollapsed = null;
    let minDepth = 99999;
    node.subgraphIds.forEach((sgId) => {
        const sg = workingGraph.subgraphs[sgId];
        if (sg && sg.isCollapsed) {
            const d = getSgDepth(sgId);
            if (d < minDepth) {
                minDepth = d;
                highestCollapsed = sg;
            }
        }
    });
    return highestCollapsed;
}

function getEffectiveNodeId(nodeId) {
    const highestCollapsed = getHighestCollapsedAncestor(nodeId);
    if (highestCollapsed && workingGraph.nodes[highestCollapsed.repNodeId]) {
        return highestCollapsed.repNodeId;
    }
    return nodeId;
}

function renderGraphCanvas() {
    updateToolbar();
    updateSubgraphDropdowns();
    const nodesLayer = document.getElementById('nodes-layer');
    nodesLayer.innerHTML = '';
    let maxX = 2400, maxY = 1800;

    const visibleNodes = new Set();
    Object.values(workingGraph.nodes).forEach((node) => {
        const highestCollapsed = getHighestCollapsedAncestor(node.id);
        if (!highestCollapsed || highestCollapsed.repNodeId === node.id) {
            visibleNodes.add(node.id);
        }
    });

    const frag = document.createDocumentFragment();
    Object.values(workingGraph.nodes).forEach((node) => {
        if (!visibleNodes.has(node.id)) return;

        let isRepNode = false;
        if (node.subgraphIds) {
            node.subgraphIds.forEach((sgId) => {
                const sg = workingGraph.subgraphs[sgId];
                if (sg && sg.repNodeId === node.id) isRepNode = true;
            });
        }

        const isDimmed = Boolean(currentActiveSubgraph && (!node.subgraphIds || !node.subgraphIds.includes(currentActiveSubgraph)));
        if (node.x + 500 > maxX) maxX = node.x + 500;
        if (node.y + 500 > maxY) maxY = node.y + 500;

        const el = document.createElement('div');
        el.className = `graph-node ${node.id === activeNodeId ? 'active' : ''} ${selectedForSplit.has(node.id) ? 'selected-for-split' : ''} ${isRepNode ? 'is-rep-node' : ''} ${isDimmed ? 'dimmed-node' : ''}`;
        el.style.left = node.x + 'px';
        el.style.top = node.y + 'px';
        el.style.cursor = isSelectMode ? 'crosshair' : 'grab';

        if (node.subgraphIds && node.subgraphIds.length > 0) {
            const badges = node.subgraphIds
                .map((sgId) => workingGraph.subgraphs[sgId])
                .filter((sg) => sg && sg.name)
                .map((sg) => `<span style="font-size:10px; background:var(--border); color:var(--text); border-radius:4px; padding:1px 4px; margin-right:2px; opacity: 0.85;">${escapeHtml(sg.name)}</span>`)
                .join('');
            if (badges) {
                const bDiv = document.createElement('div');
                bDiv.innerHTML = badges;
                el.appendChild(bDiv);
            }
        }
        const span = document.createElement('span');
        span.innerText = node.title || '';
        el.appendChild(span);
        el.onmousedown = (e) => startDragNode(e, node.id);
        frag.appendChild(el);
    });
    nodesLayer.appendChild(frag);

    const graphCanvas = document.getElementById('graph-canvas');
    graphCanvas.style.width = maxX + 'px';
    graphCanvas.style.height = maxY + 'px';
    const wrapper = document.getElementById('graph-canvas-wrapper');
    wrapper.style.minWidth = (maxX * currentZoom) + 'px';
    wrapper.style.minHeight = (maxY * currentZoom) + 'px';

    const svg = document.getElementById('edges-svg');
    const edgeParts = [
        `<defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--border)" /></marker></defs>`
    ];

    workingGraph.edges.forEach((edge) => {
        const effectiveFrom = getEffectiveNodeId(edge.from);
        const effectiveTo = getEffectiveNodeId(edge.to);
        if (!effectiveFrom || !effectiveTo || effectiveFrom === effectiveTo) return;
        const nFrom = workingGraph.nodes[effectiveFrom];
        const nTo = workingGraph.nodes[effectiveTo];
        if (!nFrom || !nTo) return;

        let opacityAttr = '';
        if (currentActiveSubgraph) {
            const fromDimmed = !nFrom.subgraphIds || !nFrom.subgraphIds.includes(currentActiveSubgraph);
            const toDimmed = !nTo.subgraphIds || !nTo.subgraphIds.includes(currentActiveSubgraph);
            if (fromDimmed && toDimmed) opacityAttr = 'opacity="0.15"';
            else if (fromDimmed || toDimmed) opacityAttr = 'opacity="0.4"';
        }

        const x1 = nFrom.x + 65, y1 = nFrom.y + 18;
        const x2 = nTo.x + 65, y2 = nTo.y + 18;
        const labelHtml = edge.label
            ? `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 6}" fill="var(--text)" font-size="12px" text-anchor="middle">${escapeHtml(edge.label)}</text>`
            : '';
        edgeParts.push(`<g ${opacityAttr}><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--border)" stroke-width="2" marker-end="url(#arrow)" />${labelHtml}</g>`);
    });
    svg.innerHTML = edgeParts.join('');
}

let dragNodeId = null, dragStartGraphState = null;
let startMouseX = 0, startMouseY = 0;
let originalPositions = {};

function startDragNode(e, nodeId) {
    e.stopPropagation();

    if (isIncorporateMode) {
        const node = workingGraph.nodes[nodeId];
        if (!node.subgraphIds) node.subgraphIds = [];

        const sgsToIncorporate = [];
        Object.values(workingGraph.subgraphs || {}).forEach((sg) => {
            if (sg.repNodeId === nodeId && sg.id !== currentActiveSubgraph) sgsToIncorporate.push(sg.id);
        });

        if (sgsToIncorporate.length > 0) {
            recordHistory();
            sgsToIncorporate.forEach((sgId) => {
                workingGraph.subgraphs[sgId].parentId = currentActiveSubgraph;
                const descIds = [sgId, ...getDescendantSgs(sgId)];
                Object.values(workingGraph.nodes).forEach((n) => {
                    if (n.subgraphIds && n.subgraphIds.some((id) => descIds.includes(id))) {
                        const ancestors = getAllAncestorIds(currentActiveSubgraph);
                        ancestors.forEach((aid) => {
                            if (!n.subgraphIds.includes(aid)) n.subgraphIds.push(aid);
                        });
                    }
                });
            });
            renderGraphCanvas();
            showToast('Đã hội nhập toàn bộ Đồ thị con!');
            return;
        }

        if (node.subgraphIds.includes(currentActiveSubgraph)) {
            showToast('Điểm này đã thuộc đồ thị!');
        } else {
            recordHistory();
            const ancestorIds = getAllAncestorIds(currentActiveSubgraph);
            ancestorIds.forEach((id) => {
                if (!node.subgraphIds.includes(id)) node.subgraphIds.push(id);
            });
            if (activeNodeId && activeNodeId !== nodeId) {
                workingGraph.edges.push({
                    id: 'e_' + Date.now() + '_' + Math.floor(Math.random() * 10000),
                    from: activeNodeId,
                    to: nodeId,
                    label: ''
                });
            }
            renderGraphCanvas();
            showToast('Đã hội nhập điểm!');
        }
        return;
    }

    if (isExpelMode) {
        const node = workingGraph.nodes[nodeId];
        if (!node.subgraphIds) node.subgraphIds = [];

        const sgsToExpel = [];
        Object.values(workingGraph.subgraphs || {}).forEach((sg) => {
            if (sg.repNodeId === nodeId && sg.parentId === currentActiveSubgraph) sgsToExpel.push(sg.id);
        });

        if (sgsToExpel.length > 0) {
            recordHistory();
            sgsToExpel.forEach((sgId) => {
                workingGraph.subgraphs[sgId].parentId = workingGraph.subgraphs[currentActiveSubgraph].parentId || null;
                const descIds = [sgId, ...getDescendantSgs(sgId)];
                Object.values(workingGraph.nodes).forEach((n) => {
                    if (n.subgraphIds && n.subgraphIds.some((id) => descIds.includes(id))) {
                        n.subgraphIds = n.subgraphIds.filter((id) => id !== currentActiveSubgraph);
                    }
                });
            });
            renderGraphCanvas();
            showToast('Đã khai trừ Đồ thị con!');
            return;
        }

        if (!node.subgraphIds.includes(currentActiveSubgraph)) {
            showToast('Điểm không thuộc đồ thị hiện tại!');
        } else {
            recordHistory();
            node.subgraphIds = node.subgraphIds.filter((id) => id !== currentActiveSubgraph);
            if (workingGraph.subgraphs[currentActiveSubgraph].repNodeId === nodeId) {
                workingGraph.subgraphs[currentActiveSubgraph].repNodeId = null;
            }
            renderGraphCanvas();
            showToast('Đã khai trừ điểm!');
        }
        return;
    }

    dragNodeId = nodeId;
    const rect = document.getElementById('graph-canvas').getBoundingClientRect();
    startMouseX = (e.clientX - rect.left) / currentZoom;
    startMouseY = (e.clientY - rect.top) / currentZoom;

    originalPositions = {};
    const nodesToMove = new Set();
    if (isSelectMode || selectedForSplit.has(nodeId)) {
        selectedForSplit.forEach((id) => nodesToMove.add(id));
    } else {
        nodesToMove.add(nodeId);
    }

    nodesToMove.forEach((id) => {
        const n = workingGraph.nodes[id];
        if (n && n.subgraphIds) {
            n.subgraphIds.forEach((sgId) => {
                const sg = workingGraph.subgraphs[sgId];
                if (sg && sg.repNodeId === id && sg.isCollapsed) {
                    const descSgs = new Set([sg.id, ...getDescendantSgs(sg.id)]);
                    Object.values(workingGraph.nodes).forEach((childNode) => {
                        if (childNode.subgraphIds && childNode.subgraphIds.some((sid) => descSgs.has(sid))) {
                            nodesToMove.add(childNode.id);
                        }
                    });
                }
            });
        }
    });

    nodesToMove.forEach((id) => {
        if (workingGraph.nodes[id]) {
            originalPositions[id] = { x: workingGraph.nodes[id].x, y: workingGraph.nodes[id].y };
        }
    });

    dragStartGraphState = JSON.stringify(workingGraph);
    let isDragged = false;

    const moveHandler = (ev) => {
        const currentRect = document.getElementById('graph-canvas').getBoundingClientRect();
        const currentMouseX = (ev.clientX - currentRect.left) / currentZoom;
        const currentMouseY = (ev.clientY - currentRect.top) / currentZoom;
        const dx = currentMouseX - startMouseX;
        const dy = currentMouseY - startMouseY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
            isDragged = true;
            for (const id in originalPositions) {
                workingGraph.nodes[id].x = Math.max(10, originalPositions[id].x + dx);
                workingGraph.nodes[id].y = Math.max(10, originalPositions[id].y + dy);
            }
            renderGraphCanvas();
        }
    };

    const upHandler = () => {
        if (!isDragged) {
            if (isSelectMode) {
                if (selectedForSplit.has(dragNodeId)) selectedForSplit.delete(dragNodeId);
                else selectedForSplit.add(dragNodeId);
                renderGraphCanvas();
            } else {
                selectNodeForEdit(dragNodeId);
                toggleEditorPanel(true);
            }
        } else {
            undoStack.push(dragStartGraphState);
            if (undoStack.length > MAX_HISTORY) undoStack.shift();
            redoStack = [];
            updateUndoRedoBtns();
            scheduleGraphAutoSave();
        }
        dragNodeId = null;
        dragStartGraphState = null;
        document.removeEventListener('mousemove', moveHandler);
        document.removeEventListener('mouseup', upHandler);
    };

    document.addEventListener('mousemove', moveHandler);
    document.addEventListener('mouseup', upHandler);
}

/* ==============================================
   13. SOẠN THẢO NODE & RẼ NHÁNH
   ============================================== */
async function selectNodeForEdit(id) {
    activeNodeId = id;
    const node = workingGraph.nodes[id];
    if (!node) return;
    document.getElementById('editor-empty').style.display = 'none';
    document.getElementById('editor-active').style.display = 'flex';
    document.getElementById('node-title-input').value = node.title || '';
    document.getElementById('rte-content').innerHTML = await hydrateEditorHTML(node.content || '');

    const repSgs = [];
    if (node.subgraphIds) {
        node.subgraphIds.forEach((sgId) => {
            const sg = workingGraph.subgraphs[sgId];
            if (sg && sg.repNodeId === node.id) repSgs.push(sg);
        });
    }
    const warningDiv = document.getElementById('editor-collapsed-warning');
    if (repSgs.length > 0) {
        warningDiv.style.display = 'block';
        warningDiv.innerHTML = '<b style="color:#d97706; font-size:12px; display:block; margin-bottom:5px;">Điểm này đang là Đại diện cho Đồ thị:</b>' +
            repSgs.map((sg) => {
                const btnText = sg.isCollapsed ? `Mở rộng [${escapeHtml(sg.name || 'Ẩn danh')}]` : `Thu gọn [${escapeHtml(sg.name || 'Ẩn danh')}]`;
                const btnClass = sg.isCollapsed ? 'btn-action' : 'btn-warning';
                return `<button class="${btnClass}" style="margin-right: 5px; margin-bottom: 5px;" onclick="toggleSubgraphFromEditor('${sg.id}')">${btnText}</button>`;
            }).join('');
    } else {
        warningDiv.style.display = 'none';
    }

    updateEdgeControls();
    renderGraphCanvas();
}

function updateActiveNodeTitle() {
    if (activeNodeId && workingGraph.nodes[activeNodeId]) {
        workingGraph.nodes[activeNodeId].title = document.getElementById('node-title-input').value;
        renderGraphCanvas();
        scheduleGraphAutoSave();
    }
}

function saveActiveNodeContent() {
    if (activeNodeId && workingGraph.nodes[activeNodeId]) {
        workingGraph.nodes[activeNodeId].content = serializeEditorHTML(document.getElementById('rte-content').innerHTML);
        scheduleGraphAutoSave();
    }
}

function execCmd(cmd, val = null) {
    initUndoForText();
    document.execCommand(cmd, false, val);
    saveActiveNodeContent();
    commitUndoForText();
}

let savedRange = null;
function saveSelection() {
    const sel = window.getSelection();
    if (sel.getRangeAt && sel.rangeCount) savedRange = sel.getRangeAt(0);
}
function restoreSelection() {
    if (savedRange) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(savedRange);
    }
}

function insertLink() {
    saveSelection();
    openModalPrompt('Nhập Link:', 'https://', (url) => {
        if (url) {
            restoreSelection();
            execCmd('createLink', url);
        }
    });
}

function insertMediaImgToEditor(mediaId, blobUrl) {
    initUndoForText();
    restoreSelection();
    const imgHtml = `<img src="${blobUrl}" data-media-id="${mediaId}" alt="image">`;
    document.execCommand('insertHTML', false, imgHtml);
    saveActiveNodeContent();
    commitUndoForText();
}

function insertImageToEditor() {
    saveSelection();
    const picker = document.getElementById('imagePicker');
    picker.onchange = async function (e) {
        const file = e.target.files[0];
        if (!file) return;
        try {
            const { mediaId, blobUrl } = await resizeAndStoreImageFile(file, 1200);
            insertMediaImgToEditor(mediaId, blobUrl);
            showToast('Đã chèn ảnh vào IndexedDB!');
        } catch (err) {
            openModalAlert('Lỗi chèn ảnh: ' + err.message);
        }
        picker.value = '';
    };
    picker.click();
}

// Chặn dán ảnh Base64 trực tiếp (Ctrl+V ảnh chụp màn hình -> chuyển sang Blob IndexedDB)
document.getElementById('rte-content').addEventListener('paste', async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
        if (item.type && item.type.startsWith('image/')) {
            e.preventDefault();
            saveSelection();
            const file = item.getAsFile();
            if (!file) return;
            try {
                const { mediaId, blobUrl } = await resizeAndStoreImageFile(file, 1200);
                insertMediaImgToEditor(mediaId, blobUrl);
                showToast('Đã dán ảnh và tối ưu vào IndexedDB!');
            } catch (err) {
                openModalAlert('Lỗi dán ảnh: ' + err.message);
            }
            return;
        }
    }
});

async function addNode() {
    recordHistory();
    const newId = 'n_' + Date.now();
    const gp = document.getElementById('graph-panel');
    let nx = (gp.scrollLeft + gp.clientWidth / 2) / currentZoom - 65;
    let ny = (gp.scrollTop + gp.clientHeight / 2) / currentZoom - 20;
    nx = Math.max(10, nx);
    ny = Math.max(10, ny);
    workingGraph.nodes[newId] = {
        id: newId,
        title: 'Mới',
        content: '',
        x: nx,
        y: ny,
        subgraphIds: currentActiveSubgraph ? getAllAncestorIds(currentActiveSubgraph) : []
    };
    await selectNodeForEdit(newId);
    toggleEditorPanel(true);
}

function deleteActiveNode() {
    if (!activeNodeId) return;
    recordHistory();
    delete workingGraph.nodes[activeNodeId];
    workingGraph.edges = workingGraph.edges.filter((e) => e.from !== activeNodeId && e.to !== activeNodeId);
    activeNodeId = null;
    document.getElementById('editor-empty').style.display = 'block';
    document.getElementById('editor-active').style.display = 'none';
    renderGraphCanvas();
}

function updateEdgeControls() {
    const sel = document.getElementById('link-target-select');
    sel.innerHTML = '<option value="">-- Chọn --</option>' +
        Object.values(workingGraph.nodes)
            .filter((n) => n.id !== activeNodeId)
            .map((n) => `<option value="${n.id}">${escapeHtml(n.title || '')}</option>`)
            .join('');

    const list = document.getElementById('active-node-edges');
    list.innerHTML = workingGraph.edges
        .filter((e) => e.from === activeNodeId || e.to === activeNodeId)
        .map((e) => {
            const isOut = e.from === activeNodeId;
            const other = workingGraph.nodes[isOut ? e.to : e.from];
            if (!other) return '';
            return `<div class="edge-item"><span>${isOut ? '➡ Đến:' : '⬅ Từ:'} <b>${escapeHtml(other.title || '')}</b> <i>${e.label ? `(${escapeHtml(e.label)})` : ''}</i></span> <button onclick="removeEdge('${e.id}')">Xóa</button></div>`;
        }).join('');
}

function connectToExistingNode() {
    const tId = document.getElementById('link-target-select').value;
    const lbl = document.getElementById('link-label-input').value;
    if (tId) {
        recordHistory();
        workingGraph.edges.push({
            id: 'e_' + Date.now() + '_' + Math.floor(Math.random() * 10000),
            from: activeNodeId,
            to: tId,
            label: lbl
        });
        document.getElementById('link-label-input').value = '';
        updateEdgeControls();
        renderGraphCanvas();
    }
}

async function connectToNewNode() {
    if (!activeNodeId) return;
    recordHistory();
    const current = workingGraph.nodes[activeNodeId];
    const lbl = document.getElementById('link-label-input').value;
    const nId = 'n_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    const branchCount = workingGraph.edges.filter((e) => e.from === activeNodeId).length;
    workingGraph.nodes[nId] = {
        id: nId,
        title: 'Nhánh mới',
        content: '',
        x: current.x + 240,
        y: current.y + (branchCount * 80),
        subgraphIds: currentActiveSubgraph ? getAllAncestorIds(currentActiveSubgraph) : []
    };
    workingGraph.edges.push({
        id: 'e_' + Date.now() + '_' + Math.floor(Math.random() * 10000),
        from: activeNodeId,
        to: nId,
        label: lbl
    });
    document.getElementById('link-label-input').value = '';
    await selectNodeForEdit(nId);
}

function removeEdge(eId) {
    recordHistory();
    workingGraph.edges = workingGraph.edges.filter((e) => e.id !== eId);
    updateEdgeControls();
    renderGraphCanvas();
}

async function saveCurrentGraph(silent = false) {
    if (!currentFileId || !workingGraphMeta) return;
    if (autoSaveTimer) { clearTimeout(autoSaveTimer); autoSaveTimer = null; }
    const now = Date.now();
    const graphRecord = {
        id: workingGraphMeta.id,
        folderId: workingGraphMeta.folderId,
        name: workingGraphMeta.name,
        thumb: workingGraphMeta.thumb || '',
        order: workingGraphMeta.order ?? 0,
        updatedAt: now,
        nodes: JSON.parse(JSON.stringify(workingGraph.nodes)),
        edges: JSON.parse(JSON.stringify(workingGraph.edges)),
        subgraphs: JSON.parse(JSON.stringify(workingGraph.subgraphs || {}))
    };
    await MindGraphDB.putGraph(graphRecord);

    const meta = filesList.find((x) => x.id === currentFileId);
    if (meta) {
        meta.updatedAt = now;
        meta.nodeCount = Object.keys(graphRecord.nodes).length;
    }
    workingGraphMeta.updatedAt = now;
    setSaveStatus(false);
    if (!silent) showToast('Đã lưu đồ thị vào IndexedDB!');
}

function splitSelectedNodes() {
    if (selectedForSplit.size === 0) return;
    openModalPrompt('Nhập tên file Đồ thị mới:', '', async (name) => {
        if (!name || !name.trim()) return;
        recordHistory();
        const subNodes = {};
        const subEdges = []; // Đã sửa lỗi từ {} -> []
        const subSgs = {};
        selectedForSplit.forEach((id) => {
            if (workingGraph.nodes[id]) {
                subNodes[id] = JSON.parse(JSON.stringify(workingGraph.nodes[id]));
                if (subNodes[id].subgraphIds) {
                    subNodes[id].subgraphIds.forEach((sgId) => {
                        if (workingGraph.subgraphs[sgId]) {
                            subSgs[sgId] = JSON.parse(JSON.stringify(workingGraph.subgraphs[sgId]));
                        }
                    });
                }
            }
        });
        workingGraph.edges.forEach((e) => {
            if (selectedForSplit.has(e.from) && selectedForSplit.has(e.to)) {
                subEdges.push(JSON.parse(JSON.stringify(e)));
            }
        });

        const now = Date.now();
        const folderCount = filesList.filter((x) => x.folderId === currentFolderId).length;
        const newGraph = {
            id: 'file_' + now,
            folderId: currentFolderId,
            name: name.trim(),
            thumb: '',
            order: folderCount,
            updatedAt: now,
            nodes: subNodes,
            edges: subEdges,
            subgraphs: subSgs
        };
        await MindGraphDB.putGraph(newGraph);
        filesList.push({
            id: newGraph.id,
            folderId: newGraph.folderId,
            name: newGraph.name,
            thumb: '',
            order: newGraph.order,
            updatedAt: now,
            nodeCount: Object.keys(subNodes).length
        });

        openModalConfirm('Đã tách sang Đồ thị mới! Xóa các điểm này khỏi Đồ thị hiện tại?', async (ok) => {
            if (ok) {
                selectedForSplit.forEach((id) => delete workingGraph.nodes[id]);
                workingGraph.edges = workingGraph.edges.filter((e) => !selectedForSplit.has(e.from) && !selectedForSplit.has(e.to));
                activeNodeId = null;
                document.getElementById('editor-empty').style.display = 'block';
                document.getElementById('editor-active').style.display = 'none';
            }
            selectedForSplit.clear();
            disableAllModes();
            await saveCurrentGraph(true);
            renderGraphCanvas();
            showToast('Tách đồ thị thành công!');
        });
    });
}

/* ==============================================
   14. SAO LƯU (.ZIP) & KHÔI PHỤC (.ZIP / .JSON CŨ)
   ============================================== */
async function exportFullBackup() {
    try {
        if (currentFileId && isGraphDirty) {
            await saveCurrentGraph(true);
        }
        showToast('Đang đóng gói file .zip...');

        const [folders, graphs, allMedia] = await Promise.all([
            MindGraphDB.getAllFolders(),
            MindGraphDB.getAllGraphs(),
            MindGraphDB.getAllMedia()
        ]);

        const mediaMeta = [];
        const entries = [];

        for (const item of allMedia) {
            const buf = await item.blob.arrayBuffer();
            const entryPath = 'media/' + item.id;
            entries.push({ name: entryPath, data: new Uint8Array(buf) });
            mediaMeta.push({
                id: item.id,
                mimeType: item.mimeType || item.blob.type || 'application/octet-stream',
                createdAt: item.createdAt || Date.now()
            });
        }

        const payload = {
            formatVersion: 2,
            exportedAt: Date.now(),
            settings: appSettings,
            glossary: appGlossary,
            folders,
            graphs,
            mediaMeta
        };

        const jsonBytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));
        entries.unshift({ name: 'data.json', data: jsonBytes });

        const zipBlob = ZipUtils.createZipBlob(entries);
        const url = URL.createObjectURL(zipBlob);
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;

        const a = document.createElement('a');
        a.href = url;
        a.download = `MindGraph_Backup_${stamp}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        showToast(`Đã xuất sao lưu (${formatBytes(zipBlob.size)})!`);
    } catch (err) {
        openModalAlert('Lỗi khi sao lưu: ' + err.message);
    }
}

function extractBase64FromLegacyData(raw) {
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

    const settings = JSON.parse(JSON.stringify(raw.settings || {}));
    ['avatar', 'banner', 'mainBg', 'folderPanelBg', 'graphBg', 'editorBg'].forEach((k) => {
        if (settings[k]) settings[k] = convertDataUrl(settings[k]);
    });

    const folders = JSON.parse(JSON.stringify(raw.folders || [])).map((f, idx) => {
        if (f.icon) f.icon = convertDataUrl(f.icon);
        if (f.fileBg) f.fileBg = convertDataUrl(f.fileBg);
        if (f.order === undefined) f.order = idx;
        return f;
    });

    const graphs = JSON.parse(JSON.stringify(raw.files || raw.graphs || [])).map((g, idx) => {
        if (g.thumb) g.thumb = convertDataUrl(g.thumb);
        if (g.order === undefined) g.order = idx;
        if (!g.subgraphs) g.subgraphs = {};
        if (!g.edges) g.edges = [];
        Object.values(g.nodes || {}).forEach((n) => {
            if (n.content) n.content = convertHtmlBase64(n.content);
        });
        return g;
    });

    const glossary = raw.glossary || { abbr: [], kw: [] };
    return { settings, glossary, folders, graphs, mediaItems };
}

async function importFullBackup(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;

    openModalConfirm(
        `Khôi phục từ "${file.name}" sẽ GHI ĐÈ toàn bộ dữ liệu hiện tại trên thiết bị này. Bạn có chắc chắn muốn tiếp tục?`,
        async (ok) => {
            if (!ok) return;
            try {
                showToast('Đang khôi phục dữ liệu...');
                const buf = await file.arrayBuffer();
                const headerBytes = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
                const isZip = headerBytes[0] === 0x50 && headerBytes[1] === 0x4B;

                if (isZip) {
                    const filesMap = await ZipUtils.parseZipArrayBuffer(buf);
                    const dataBytes = filesMap.get('data.json');
                    if (!dataBytes) throw new Error('File ZIP thiếu data.json!');
                    const data = JSON.parse(new TextDecoder('utf-8').decode(dataBytes));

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

                    await MindGraphDB.replaceAllData({
                        settings: data.settings || {},
                        glossary: data.glossary || { abbr: [], kw: [] },
                        folders: data.folders || [],
                        graphs: data.graphs || [],
                        mediaItems
                    });
                } else {
                    const text = new TextDecoder('utf-8').decode(buf);
                    const raw = JSON.parse(text);
                    const converted = extractBase64FromLegacyData(raw);
                    await MindGraphDB.replaceAllData(converted);
                }

                showToast('Khôi phục thành công! Đang tải lại...');
                setTimeout(() => location.reload(), 600);
            } catch (err) {
                openModalAlert('Khôi phục thất bại: ' + err.message);
            }
        }
    );
}

/* ==============================================
   15. KHỞI TẠO HỆ THỐNG
   ============================================== */
async function initDummyData() {
    const now = Date.now();
    const fId = 'folder_' + now;
    const fileId = 'file_' + now;
    const nId = 'n_' + now;

    const settings = {
        title: 'Không Gian Đồ Thị',
        themeColor: '#ffffff',
        folderOverlayColor: '#ffffff',
        folderOverlayOpacity: 0.75,
        folderSort: 'manual',
        folderSize: 'lg',
        fileSort: 'manual',
        fileSize: 'lg',
        urlHistory: []
    };
    const glossary = {
        abbr: [{ key: 'ko', val: 'không' }],
        kw: [{ key: 'IndexedDB', val: 'Cơ sở dữ liệu nhị phân dung lượng lớn chạy offline trong trình duyệt' }]
    };
    const folders = [{
        id: fId,
        name: 'Dự án mẫu',
        icon: '',
        fileBg: '',
        fileOverlayColor: '#ffffff',
        fileOverlayOpacity: 0.75,
        order: 0,
        updatedAt: now
    }];
    const graphs = [{
        id: fileId,
        folderId: fId,
        name: 'Đồ thị gốc',
        thumb: '',
        order: 0,
        updatedAt: now,
        nodes: {
            [nId]: {
                id: nId,
                title: 'Khởi đầu',
                content: 'Dữ liệu và hình ảnh của bạn giờ đây được lưu trực tiếp trong IndexedDB (dung lượng lớn, chạy offline). Dùng nút "Sao lưu (.zip)" để chuyển đổi giữa các thiết bị.',
                x: 200,
                y: 180,
                subgraphIds: []
            }
        },
        edges: [],
        subgraphs: {}
    }];

    await MindGraphDB.replaceAllData({ settings, glossary, folders, graphs, mediaItems: [] });
}

async function loadWorkspace() {
    if (location.protocol === 'file:') {
        document.getElementById('file-protocol-warning').style.display = 'block';
    }

    try {
        await MindGraphDB.open();
        MindGraphDB.requestPersistence(); // Xin quyền bền vững âm thầm

        let savedSettings = await MindGraphDB.getSetting('appSettings', null);
        if (!savedSettings) {
            // Tự động di cư dữ liệu nếu cùng nguồn có localStorage bản cũ
            let migrated = false;
            try {
                const legacyStr = localStorage.getItem(LEGACY_STORAGE_KEY);
                if (legacyStr) {
                    const raw = JSON.parse(legacyStr);
                    const converted = extractBase64FromLegacyData(raw);
                    await MindGraphDB.replaceAllData(converted);
                    migrated = true;
                    showToast('Đã tự động chuyển dữ liệu cũ sang IndexedDB!');
                }
            } catch (_) {}
            if (!migrated) {
                await initDummyData();
            }
            savedSettings = await MindGraphDB.getSetting('appSettings', {});
        }

        appSettings = Object.assign({
            title: 'Không Gian Đồ Thị',
            themeColor: '#ffffff',
            folderOverlayColor: '#ffffff',
            folderOverlayOpacity: 0.75,
            folderSort: 'manual',
            folderSize: 'lg',
            fileSort: 'manual',
            fileSize: 'lg',
            urlHistory: []
        }, savedSettings);

        appGlossary = await MindGraphDB.getSetting('glossary', { abbr: [], kw: [] });
        if (!appGlossary.abbr) appGlossary.abbr = [];
        if (!appGlossary.kw) appGlossary.kw = [];

        foldersList = await MindGraphDB.getAllFolders();
        const allGraphs = await MindGraphDB.getAllGraphs();
        filesList = allGraphs.map((g) => ({
            id: g.id,
            folderId: g.folderId,
            name: g.name,
            thumb: g.thumb || '',
            order: g.order ?? 0,
            updatedAt: g.updatedAt || 0,
            nodeCount: Object.keys(g.nodes || {}).length
        }));

        await applyThemeSettings();
        document.getElementById('folder-sort').value = appSettings.folderSort;
        document.getElementById('folder-size').value = appSettings.folderSize;
        document.getElementById('file-sort').value = appSettings.fileSort;
        document.getElementById('file-size').value = appSettings.fileSize;

        await renderFolders();
        if (foldersList.length > 0) {
            await selectFolder(foldersList[0].id);
        }
        await checkClipboard();
    } catch (err) {
        openModalAlert('Không thể khởi tạo IndexedDB: ' + err.message + '\nNếu đang mở ở chế độ Ẩn danh hoặc file://, hãy chuyển sang cửa sổ thường và chạy qua localhost / HTTPS.');
    }
}

window.addEventListener('beforeunload', (e) => {
    if (isGraphDirty) {
        e.preventDefault();
        e.returnValue = '';
    }
});

loadWorkspace();
