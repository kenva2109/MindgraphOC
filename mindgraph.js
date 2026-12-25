/* =========================================================
   mindgraph.js - Chuyên mục Mindgraph (Toàn bộ tính năng Đồ thị)
   ========================================================= */

const LEGACY_STORAGE_KEY = 'MIND_GRAPH_WORKSPACE_V1';
let activeMgOuId = null;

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

function serializeEditorHTML(html) {
    if (!html) return '';
    // Fast path O(1): không tạo DOM ảo nếu nội dung không chứa thẻ <img>
    if (html.indexOf('<img') === -1 && html.indexOf('<IMG') === -1) return html;
    return html.replace(/<img\b[^>]*>/gi, (tag) => {
        const midMatch = tag.match(/data-media-id=["']([^"']+)["']/i);
        if (!midMatch) return tag;
        const targetSrc = 'media://' + midMatch[1];
        if (/\bsrc=["'][^"']*["']/i.test(tag)) {
            return tag.replace(/\bsrc=["'][^"']*["']/i, `src="${targetSrc}"`);
        }
        return tag.replace(/<img\b/i, `<img src="${targetSrc}"`);
    });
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

function setSaveStatus(dirty) {
    isGraphDirty = dirty;
    const badge = document.getElementById('save-status-badge');
    if (!badge) return;
    if (dirty) {
        badge.className = 'save-badge dirty';
        badge.innerText = '● Chưa lưu';
    } else {
        badge.className = 'save-badge saved';
        badge.innerText = '✓ Đã lưu';
    }
}

function scheduleGraphAutoSave() {
    if (!currentFileId) return;
    setSaveStatus(true);
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
        saveCurrentGraph(true);
    }, 2500);
}

async function saveAppSettings() {
    if (!activeMgOuId) return;
    const ou = await MindGraphDB.getOU(activeMgOuId);
    if (ou) {
        ou.mindgraphSettings = appSettings; ou.updatedAt = Date.now();
        await MindGraphDB.putOU(ou);
        if (typeof window.syncCurrentOURecord === 'function') window.syncCurrentOURecord(ou);
    }
}

async function saveAppGlossary() { return;
    if (!activeMgOuId) return;
    const ou = await MindGraphDB.getOU(activeMgOuId);
    if (ou) {
        ou.glossary = appGlossary; ou.updatedAt = Date.now();
        await MindGraphDB.putOU(ou);
        if (typeof window.syncCurrentOURecord === 'function') window.syncCurrentOURecord(ou);
    }
}

window.flushMindgraphPendingSave = async function () {
    if (currentFileId && isGraphDirty) {
        await saveCurrentGraph(true);
    }
};

window.getCurrentWorkingGraph = function () {
    return currentFileId ? workingGraph : null;
};

/* ==============================================
   1. GIAO DIỆN & THEME MINDGRAPH
   ============================================== */
function changeWebTitle() {
    openModalPrompt('Đổi tên không gian Mindgraph:', appSettings.title || 'Mindgraph', async (val) => {
        appSettings.title = (val || '').trim() || 'Mindgraph';
        await saveAppSettings();
        if (window.ThemeDictionary) await ThemeDictionary.refreshForOU(ouId);
    await applyThemeSettings();
    });
}

async function changeThemeColor(color) {
    appSettings.useGlobalBg = false;
    appSettings.themeColor = color;
    await saveAppSettings();
    if (window.ThemeDictionary) await ThemeDictionary.refreshForOU(ouId);
    await applyThemeSettings();
}

function openMindgraphBgPicker() {
    window.openWorkspaceBgModal({
        title: '🎨 Màu nền riêng cho Mindgraph',
        useGlobal: appSettings.useGlobalBg !== false,
        color: appSettings.themeColor || (window.HomePortal ? HomePortal.getGlobalBgColor() : '#ffffff'),
        onSave: async (useGlobal, color) => {
            appSettings.useGlobalBg = useGlobal;
            if (!useGlobal) appSettings.themeColor = color;
            await saveAppSettings();
            if (window.ThemeDictionary) await ThemeDictionary.refreshForOU(ouId);
    await applyThemeSettings();
            showToast(useGlobal ? 'Mindgraph đã dùng lại Màu nền chung!' : 'Đã đổi màu nền Mindgraph!');
        }
    });
}

async function mindgraphBack() {
    const inWorkspace = document.getElementById('workspace-view').style.display === 'flex';
    if (inWorkspace) {
        await backToDashboard();
    } else {
        await navigateTo('ou-hub');
    }
}

async function applyThemeSettings() {
    document.getElementById('web-title').innerText = appSettings.title || 'Mindgraph';

    const avatarUrl = await resolveMediaUrl(appSettings.avatar);
    document.getElementById('web-avatar').src = avatarUrl || DEFAULT_AVATAR;

    const mgView = document.getElementById('mindgraph-view');
    const useGlobal = appSettings.useGlobalBg !== false;
    const baseColor = useGlobal
        ? (window.HomePortal ? HomePortal.getGlobalBgColor() : '#f8fafc')
        : (appSettings.themeColor || '#ffffff');
    const tokens = window.computeSurfacePalette(baseColor);
    if (mgView) {
        mgView.style.setProperty('--panel', tokens.panel);
        mgView.style.setProperty('--bg', tokens.bg);
        mgView.style.setProperty('--text', tokens.text);
        mgView.style.setProperty('--border', tokens.border);
        mgView.style.setProperty('--overlay-panel', tokens.overlayPanel);
    }

    const [bannerUrl, mainBgUrl, folderBgUrl, graphBgUrl, editorBgUrl] = await Promise.all([
        resolveMediaUrl(appSettings.banner),
        resolveMediaUrl(appSettings.mainBg),
        resolveMediaUrl(appSettings.folderPanelBg),
        resolveMediaUrl(appSettings.graphBg),
        resolveMediaUrl(appSettings.editorBg)
    ]);

    document.getElementById('app-header').style.backgroundImage = bannerUrl ? `url('${bannerUrl}')` : 'none';
    // Gắn mainBg vào riêng #mindgraph-view để không đè lên Trang chủ / Mindflow / Lorenet
    document.getElementById('mindgraph-view').style.backgroundImage = mainBgUrl ? `url('${mainBgUrl}')` : 'none';

    const fp = document.getElementById('panel-folders');
    fp.style.backgroundImage = folderBgUrl ? `url('${folderBgUrl}')` : 'none';
    folderBgUrl ? fp.classList.add('has-bg') : fp.classList.remove('has-bg');
    fp.style.setProperty('--overlay-color', appSettings.folderOverlayColor || '#ffffff');
    fp.style.setProperty('--overlay-opacity', appSettings.folderOverlayOpacity ?? 0.75);

    document.getElementById('graph-panel').style.backgroundImage = graphBgUrl ? `url('${graphBgUrl}')` : 'none';
    document.getElementById('editor-panel').style.backgroundImage = editorBgUrl ? `url('${editorBgUrl}')` : 'none';
}

/* ==============================================
   2. OVERLAY EDITOR (THƯ MỤC & DANH SÁCH FILE)
   ============================================== */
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
   3. QUẢN LÝ ẢNH & CROPPER MINDGRAPH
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
    if (window.ThemeDictionary) await ThemeDictionary.refreshForOU(ouId);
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
    cropCtx.clearRect(0, 0, canvasW, canvasH);
    cropCtx.drawImage(cropImg, cX, cY, cropImg.width * cScale, cropImg.height * cScale);
}

cropCanvas.style.touchAction = 'none';
cropCanvas.addEventListener('pointerdown', (e) => {
    e.preventDefault(); cropCanvas.setPointerCapture?.(e.pointerId);
    isDraggingCrop = true; dragStartX = e.clientX - cX; dragStartY = e.clientY - cY;
});
cropCanvas.addEventListener('pointermove', (e) => {
    if (isDraggingCrop) { cX = e.clientX - dragStartX; cY = e.clientY - dragStartY; drawCrop(); }
});
const stopCropDrag = () => { isDraggingCrop = false; };
cropCanvas.addEventListener('pointerup', stopCropDrag);
cropCanvas.addEventListener('pointercancel', stopCropDrag);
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
        const keepAlpha = (cropTargetType === 'webAvatar' || cropTargetType === 'folderIcon');
        const blob = await canvasToBlob(cropCanvas, 0.84, keepAlpha);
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
   4. KẾT NỐI TỪ ĐIỂN DÙNG CHUNG & HIỆU NĂNG GÕ CHỮ
   ============================================== */
let rteSyncTimer = null;

function syncMindgraphFastTextarea() {
    const rte = document.getElementById('rte-content');
    const ta = document.getElementById('rte-fast-textarea');
    const bar = document.querySelector('#editor-active .rte-toolbar');
    if (!rte || !ta) return;
    const fast = Boolean(window.isFastTypingMode && window.isFastTypingMode());
    if (fast) {
        const rawHtml = (activeNodeId && workingGraph.nodes[activeNodeId]) ? (workingGraph.nodes[activeNodeId].content || '') : '';
        ta.value = window.htmlToFastText ? window.htmlToFastText(rawHtml) : (rte.textContent || '');
        rte.style.display = 'none';
        ta.style.display = 'block';
        if (bar) bar.style.display = 'none';
    } else {
        ta.style.display = 'none';
        rte.style.display = 'block';
        if (bar) bar.style.display = 'flex';
    }
}
window.syncMindgraphFastTextarea = syncMindgraphFastTextarea;

function flushActiveNodeEditorToMemory() {
    if (rteSyncTimer) { clearTimeout(rteSyncTimer); rteSyncTimer = null; }
    if (activeNodeId && workingGraph.nodes[activeNodeId]) {
        const fast = Boolean(window.isFastTypingMode && window.isFastTypingMode());
        const ta = document.getElementById('rte-fast-textarea');
        const ed = document.getElementById('rte-content');
        if (fast && ta && ta.style.display !== 'none') {
            workingGraph.nodes[activeNodeId].content = window.fastTextToHtml(ta.value);
        } else if (ed) {
            workingGraph.nodes[activeNodeId].content = serializeEditorHTML(ed.innerHTML);
        }
    }
}

function handleInputAbbreviation() {
    // Đã chuyển sang Abbreviations (IME-safe O(1)) lắng nghe toàn web — giữ hàm rỗng cho tương thích
}

function handleEditorInput() {
    // KHÔNG parse innerHTML hay chạy RegEx đồng bộ trên từng phím gõ!
    if (!activeNodeId) return;
    if (!isGraphDirty) setSaveStatus(true);
    if (rteSyncTimer) clearTimeout(rteSyncTimer);
    rteSyncTimer = setTimeout(() => {
        flushActiveNodeEditorToMemory();
        scheduleGraphAutoSave();
    }, 1200);
}

function handleEditorBlur() {
    flushActiveNodeEditorToMemory();
    commitUndoForText();
    if (isGraphDirty) saveCurrentGraph(true);
}

async function formatEditorContent(silent = false) {
    if (!activeNodeId || !window.ThemeDictionary) return;
    if (window.Abbreviations && Abbreviations.isComposing()) return;
    const editor = document.getElementById('rte-content');
    if (!editor) return;
    initUndoForText();
    const changed = await ThemeDictionary.applyToRichEditor(editor);
    if (changed) {
        flushActiveNodeEditorToMemory();
        commitUndoForText();
        scheduleGraphAutoSave();
        if (!silent) showToast('Đã áp dụng Từ điển Theme!');
    } else if (!silent) {
        showToast('Không có từ khóa Theme nào khớp trong nội dung này.');
    }
}

/* ==============================================
   5. UNDO / REDO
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
    flushActiveNodeEditorToMemory();
    const entry = isUndo ? undoStack.pop() : redoStack.pop();
    if (entry && typeof entry === 'object' && entry.__delta === 'node-text') {
        const node = workingGraph.nodes[entry.id];
        if (node) {
            (isUndo ? redoStack : undoStack).push({ __delta: 'node-text', id: node.id, title: node.title || '', content: node.content || '' });
            node.title = entry.title;
            node.content = entry.content;
            if (activeNodeId === node.id) {
                document.getElementById('node-title-input').value = node.title;
                document.getElementById('rte-content').innerHTML = await hydrateEditorHTML(node.content);
                if (window.isFastTypingMode?.()) syncMindgraphFastTextarea();
            }
            const titleEl = document.querySelector(`#nodes-layer .graph-node[data-node-id="${node.id}"] .mg-node-title`);
            if (titleEl) titleEl.textContent = node.title;
        }
        updateUndoRedoBtns();
        scheduleGraphAutoSave();
        return;
    }
    (isUndo ? redoStack : undoStack).push(JSON.stringify(workingGraph));
    workingGraph = JSON.parse(entry);
    if (activeNodeId && !workingGraph.nodes[activeNodeId]) {
        activeNodeId = null;
        document.getElementById('editor-empty').style.display = 'block';
        document.getElementById('editor-active').style.display = 'none';
    } else if (activeNodeId) {
        document.getElementById('node-title-input').value = workingGraph.nodes[activeNodeId].title || '';
        document.getElementById('rte-content').innerHTML = await hydrateEditorHTML(workingGraph.nodes[activeNodeId].content || '');
        if (window.isFastTypingMode?.()) syncMindgraphFastTextarea();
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
    const inMindgraph = activeSectionName === 'mindgraph';
    const inWorkspace = document.getElementById('workspace-view').style.display === 'flex';
    if (!inMindgraph || !inWorkspace) return;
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
    if (!textFocusState && activeNodeId && workingGraph.nodes[activeNodeId]) {
        const n = workingGraph.nodes[activeNodeId];
        textFocusState = { __delta: 'node-text', id: n.id, title: n.title || '', content: n.content || '' };
    }
}
function commitUndoForText() {
    if (textFocusState && activeNodeId === textFocusState.id && workingGraph.nodes[activeNodeId]) {
        const n = workingGraph.nodes[activeNodeId];
        if ((n.title || '') !== textFocusState.title || (n.content || '') !== textFocusState.content) {
            undoStack.push(textFocusState);
            if (undoStack.length > MAX_HISTORY) undoStack.shift();
            redoStack = [];
            updateUndoRedoBtns();
            scheduleGraphAutoSave();
        }
    }
    textFocusState = null;
}

/* ==============================================
   6. DASHBOARD: THƯ MỤC & ĐỒ THỊ
   ============================================== */
async function changeSetting(key, val) {
    appSettings[key] = val;
    await saveAppSettings();
    if (key.includes('folder')) await renderFolders();
    if (key.includes('file')) await renderFiles();
}

function getSortedArray(arr, sortKey) {
    const copy = [...arr];
    if (sortKey === 'manual') return copy.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const [type, dir] = sortKey.split('-');
    const mult = dir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
        if (type === 'name') return window.compareViText(a.name || '', b.name || '') * mult;
        if (type === 'created') return (window.resolveItemCreatedTs(a) - window.resolveItemCreatedTs(b)) * mult;
        if (type === 'modified') return ((a.updatedAt || window.resolveItemCreatedTs(a)) - (b.updatedAt || window.resolveItemCreatedTs(b))) * mult;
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
                if (full) { full.order = idx; updatedFull.push(full); }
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
                ouId: activeMgOuId,
                name: name.trim(),
                icon: '',
                fileBg: '',
                fileOverlayColor: '#ffffff',
                fileOverlayOpacity: 0.75,
                order: foldersList.length,
                createdAt: Date.now(),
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
                ouId: activeMgOuId,
                folderId: currentFolderId,
                name: name.trim(),
                thumb: '',
                order: folderCount,
                createdAt: now,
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

function isCompactViewport() { return window.innerWidth <= 860; }

function toggleFolderPanel(show) {
    const panel = document.getElementById('panel-folders'), resizer = document.getElementById('dashboard-resizer'), btn = document.getElementById('restore-folder-btn');
    if (!show) {
        if (!isCompactViewport() && panel.offsetWidth > 0) panel.dataset.oldWidth = panel.offsetWidth;
        panel.style.display = 'none'; resizer.style.display = 'none'; btn.style.display = 'block';
    } else {
        panel.style.display = 'flex';
        if (isCompactViewport()) { resizer.style.display = 'none'; panel.style.width = ''; }
        else { resizer.style.display = 'flex'; panel.style.width = (panel.dataset.oldWidth || 310) + 'px'; }
        btn.style.display = 'none';
    }
}

function toggleEditorPanel(show) {
    const graph = document.getElementById('graph-wrapper'), editor = document.getElementById('editor-panel'), resizer = document.getElementById('workspace-resizer'), btn = document.getElementById('restore-editor-btn');
    if (!show) {
        if (!isCompactViewport()) editor.dataset.oldWidth = editor.style.width || '45%';
        editor.style.display = 'none'; editor.classList.remove('mobile-editor-open');
        resizer.style.display = 'none'; graph.style.width = '100%'; btn.style.display = 'block';
    } else {
        editor.style.display = 'flex';
        if (isCompactViewport()) { editor.classList.add('mobile-editor-open'); editor.style.width = '100%'; resizer.style.display = 'none'; graph.style.width = '100%'; }
        else { editor.classList.remove('mobile-editor-open'); resizer.style.display = 'flex'; const w = editor.dataset.oldWidth || '45%'; editor.style.width = w; graph.style.width = (100 - parseFloat(w)) + '%'; }
        btn.style.display = 'none';
    }
}

const dashResizer = document.getElementById('dashboard-resizer');
let isResizingDash = false;
dashResizer.style.touchAction = 'none';
dashResizer.addEventListener('pointerdown', (e) => { if (isCompactViewport()) return; isResizingDash = true; dashResizer.setPointerCapture?.(e.pointerId); document.body.style.cursor = 'col-resize'; dashResizer.classList.add('active'); e.preventDefault(); });
dashResizer.addEventListener('pointermove', (e) => { if (!isResizingDash) return; let w = e.clientX - document.getElementById('dashboard-view').getBoundingClientRect().left; document.getElementById('panel-folders').style.width = Math.max(200, Math.min(600, w)) + 'px'; });
const stopDashResize = () => { if (!isResizingDash) return; isResizingDash = false; document.body.style.cursor = 'default'; dashResizer.classList.remove('active'); };
dashResizer.addEventListener('pointerup', stopDashResize); dashResizer.addEventListener('pointercancel', stopDashResize);

const workResizer = document.getElementById('workspace-resizer');
let isResizingWork = false;
workResizer.style.touchAction = 'none';
workResizer.addEventListener('pointerdown', (e) => { if (isCompactViewport()) return; isResizingWork = true; workResizer.setPointerCapture?.(e.pointerId); document.body.style.cursor = 'col-resize'; workResizer.classList.add('active'); e.preventDefault(); });
workResizer.addEventListener('pointermove', (e) => { if (!isResizingWork) return; const r = document.getElementById('workspace-view').getBoundingClientRect(); const p = Math.max(20, Math.min(80, ((e.clientX - r.left) / r.width) * 100)); document.getElementById('graph-wrapper').style.width = p + '%'; document.getElementById('editor-panel').style.width = (100 - p) + '%'; });
const stopWorkResize = () => { if (!isResizingWork) return; isResizingWork = false; document.body.style.cursor = 'default'; workResizer.classList.remove('active'); };
workResizer.addEventListener('pointerup', stopWorkResize); workResizer.addEventListener('pointercancel', stopWorkResize);

let currentZoom = 1;
function changeZoom(delta) { currentZoom = Math.max(0.2, Math.min(3, Math.round((currentZoom + delta) * 100) / 100)); applyZoom(); }
function resetZoom() { currentZoom = 1; applyZoom(); }
function applyZoom() {
    const canvas = document.getElementById('graph-canvas');
    canvas.style.transform = `scale(${currentZoom})`;
    document.getElementById('zoom-display').innerText = Math.round(currentZoom * 100) + '%';
    const w = parseFloat(canvas.style.width || 2400), h = parseFloat(canvas.style.height || 1800);
    const wrapper = document.getElementById('graph-canvas-wrapper');
    wrapper.style.minWidth = (w * currentZoom) + 'px'; wrapper.style.minHeight = (h * currentZoom) + 'px';
}

let isPanning = false, startPanX = 0, startPanY = 0, startScrollLeft = 0, startScrollTop = 0, activePanPointerId = null;
let pinchActive = false, pinchStartDist = 0, pinchStartZoom = 1;
const graphPanel = document.getElementById('graph-panel');
graphPanel.style.touchAction = 'none';

graphPanel.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' && pinchActive) return;
    if (['graph-canvas', 'edges-svg', 'graph-canvas-wrapper', 'graph-panel'].includes(e.target.id)) {
        isPanning = true; activePanPointerId = e.pointerId;
        startPanX = e.clientX; startPanY = e.clientY;
        startScrollLeft = graphPanel.scrollLeft; startScrollTop = graphPanel.scrollTop;
        graphPanel.style.cursor = 'grabbing';
    }
});
window.addEventListener('pointermove', (e) => {
    if (isPanning && !pinchActive && e.pointerId === activePanPointerId) {
        graphPanel.scrollLeft = startScrollLeft - (e.clientX - startPanX);
        graphPanel.scrollTop = startScrollTop - (e.clientY - startPanY);
    }
});
const stopPan = (e) => { if (isPanning && (!e || e.pointerId === activePanPointerId)) { isPanning = false; activePanPointerId = null; graphPanel.style.cursor = 'grab'; } };
window.addEventListener('pointerup', stopPan); window.addEventListener('pointercancel', stopPan);

graphPanel.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
        e.preventDefault(); pinchActive = true; isPanning = false;
        pinchStartDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        pinchStartZoom = currentZoom;
    }
}, { passive: false });
graphPanel.addEventListener('touchmove', (e) => {
    if (pinchActive && e.touches.length === 2) {
        e.preventDefault();
        const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (pinchStartDist > 0) { currentZoom = Math.max(0.2, Math.min(3, Math.round((pinchStartZoom * (dist / pinchStartDist)) * 100) / 100)); applyZoom(); }
    }
}, { passive: false });
graphPanel.addEventListener('touchend', (e) => { if (e.touches.length < 2) pinchActive = false; });
graphPanel.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); changeZoom(e.deltaY > 0 ? -0.1 : 0.1); } }, { passive: false });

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
   8. SUBGRAPHS & CÂY PHÂN CẤP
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
    if (sgSelect.innerHTML !== sgHtml) sgSelect.innerHTML = sgHtml;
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
   9. CỐT LÕI RENDER & KÉO THẢ ĐỒ THỊ
   ============================================== */
async function openGraphFile(fileId, fromHistory = false) {
    if (!fromHistory && typeof window.pushCurrentStateToHistory === 'function') {
        window.pushCurrentStateToHistory();
    }
    const full = await MindGraphDB.getGraph(fileId);
    if (!full) {
        openModalAlert('Không tìm thấy dữ liệu đồ thị trong IndexedDB!');
        return;
    }
    currentFileId = fileId;
    workingGraphMeta = {
        id: full.id,
        ouId: full.ouId || activeMgOuId,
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
    toggleEditorPanel(!isCompactViewport());
    await checkClipboard();

    document.getElementById('dashboard-view').style.display = 'none';
    document.getElementById('workspace-view').style.display = 'flex';
    const wsCtrls = document.getElementById('mg-header-ws-controls'); if (wsCtrls) wsCtrls.style.display = 'inline-flex';
    if (typeof window.updateNavButtonsUI === 'function') window.updateNavButtonsUI();
    if (typeof window.saveLastSessionNow === 'function') window.saveLastSessionNow();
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
    const wsCtrls = document.getElementById('mg-header-ws-controls'); if (wsCtrls) wsCtrls.style.display = 'none';
    if (typeof window.updateNavButtonsUI === 'function') window.updateNavButtonsUI();
    if (typeof window.saveLastSessionNow === 'function') window.saveLastSessionNow();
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
        el.dataset.nodeId = node.id;
        const span = document.createElement('span');
        span.className = 'mg-node-title';
        span.textContent = node.title || '';
        el.appendChild(span);
        el.style.touchAction = 'none';
        el.onpointerdown = (e) => startDragNode(e, node.id);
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
        document.removeEventListener('pointermove', moveHandler);
        document.removeEventListener('pointerup', upHandler);
        document.removeEventListener('pointercancel', upHandler);
    };

    document.addEventListener('pointermove', moveHandler);
    document.addEventListener('pointerup', upHandler);
    document.addEventListener('pointercancel', upHandler);
}

/* ==============================================
   10. SOẠN THẢO NODE & RẼ NHÁNH
   ============================================== */
async function selectNodeForEdit(id) {
    activeNodeId = id;
    const node = workingGraph.nodes[id];
    if (!node) return;
    document.getElementById('editor-empty').style.display = 'none';
    document.getElementById('editor-active').style.display = 'flex';
    document.getElementById('node-title-input').value = node.title || '';
    const rteEl = document.getElementById('rte-content');
    rteEl.innerHTML = await hydrateEditorHTML(node.content || '');
    if (window.RichImageTools) RichImageTools.attachImageSelection(rteEl, () => handleEditorInput());
    syncMindgraphFastTextarea();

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
    if (typeof window.saveLastSessionNow === 'function') window.saveLastSessionNow();
}

function updateActiveNodeTitle() {
    if (activeNodeId && workingGraph.nodes[activeNodeId]) {
        const val = document.getElementById('node-title-input').value;
        workingGraph.nodes[activeNodeId].title = val;
        // Cập nhật trực tiếp 1 node DOM (O(1)) thay vì render lại toàn bộ đồ thị & SVG mỗi phím gõ!
        const nodeEl = document.querySelector(`#nodes-layer .graph-node[data-node-id="${activeNodeId}"] .mg-node-title`);
        if (nodeEl) nodeEl.textContent = val;
        scheduleGraphAutoSave();
    }
}

function saveActiveNodeContent() {
    flushActiveNodeEditorToMemory();
    scheduleGraphAutoSave();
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
    const picker = document.getElementById('multiImagePicker');
    picker.onchange = async function (e) {
        const files = Array.from(e.target.files || []);
        picker.value = '';
        if (files.length === 0) return;
        try {
            if (files.length > 1) showToast(`Đang nén ${files.length} ảnh (≤ 500KB)...`);
            for (const file of files) {
                const { mediaId, blobUrl } = await resizeAndStoreImageFile(file, 1400, false);
                insertMediaImgToEditor(mediaId, blobUrl);
            }
            showToast(`Đã chèn ${files.length} ảnh vào IndexedDB!`);
        } catch (err) {
            openModalAlert('Lỗi chèn ảnh: ' + err.message);
        }
    };
    picker.click();
}

async function downloadActiveNodeImages() {
    flushActiveNodeEditorToMemory();
    if (!activeNodeId || !workingGraph.nodes[activeNodeId]) {
        showToast('Hãy mở một Điểm trước.');
        return;
    }
    const node = workingGraph.nodes[activeNodeId];
    const ids = Array.from(MigrationEngine.extractMediaIdsDeep(node.content || ''));
    if (ids.length === 0) { showToast('Điểm này chưa có ảnh nào.'); return; }
    await downloadMediaBatch(ids, node.title || 'Mindgraph_Node_Images');
}
window.downloadActiveNodeImages = downloadActiveNodeImages;

document.getElementById('rte-content').addEventListener('paste', async (e) => {
    await window.handleRichEditorPaste(e, {
        onImageFile: async (file) => {
            saveSelection();
            try {
                const { mediaId, blobUrl } = await resizeAndStoreImageFile(file, 1400, false);
                insertMediaImgToEditor(mediaId, blobUrl);
                showToast('Đã dán ảnh và tối ưu vào IndexedDB!');
            } catch (err) {
                openModalAlert('Lỗi dán ảnh: ' + err.message);
            }
        },
        onAfterPlainPaste: () => handleEditorInput()
    });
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
    if (typeof window.saveLastSessionNow === 'function') window.saveLastSessionNow();
}

async function saveCurrentGraph(silent = false) {
    flushActiveNodeEditorToMemory();
    if (!currentFileId || !workingGraphMeta) return;
    if (autoSaveTimer) { clearTimeout(autoSaveTimer); autoSaveTimer = null; }
    const now = Date.now();
    const graphRecord = {
        id: workingGraphMeta.id,
        ouId: workingGraphMeta.ouId || activeMgOuId,
        folderId: workingGraphMeta.folderId,
        name: workingGraphMeta.name,
        thumb: workingGraphMeta.thumb || '',
        order: workingGraphMeta.order ?? 0,
        createdAt: workingGraphMeta.createdAt || window.resolveItemCreatedTs(workingGraphMeta),
        updatedAt: now,
        nodes: workingGraph.nodes,
        edges: workingGraph.edges,
        subgraphs: workingGraph.subgraphs || {}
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
        const subEdges = [];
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
            ouId: activeMgOuId,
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

/* 11. NẠP CHUYÊN MỤC MINDGRAPH THEO OU */
async function loadMindgraphForOU(ouId) {
    if (currentFileId && isGraphDirty) await saveCurrentGraph(true);
    activeMgOuId = ouId; currentFileId = null; workingGraphMeta = null; activeNodeId = null;
    selectedForSplit.clear(); disableAllModes(); undoStack = []; redoStack = []; setSaveStatus(false);

    document.getElementById('workspace-view').style.display = 'none';
    document.getElementById('dashboard-view').style.display = 'flex';
    const wsCtrls = document.getElementById('mg-header-ws-controls'); if (wsCtrls) wsCtrls.style.display = 'none';
    if (typeof window.updateNavButtonsUI === 'function') window.updateNavButtonsUI();
    if (typeof window.saveLastSessionNow === 'function') window.saveLastSessionNow();
    toggleFolderPanel(true);

    const ou = await MindGraphDB.getOU(ouId); if (!ou) return;
    const badge = document.getElementById('mg-ou-badge'); if (badge) badge.innerText = ou.name;

    appSettings = MigrationEngine.normalizeMindgraphSettings(ou.mindgraphSettings);
    appGlossary = MigrationEngine.normalizeGlossary(ou.glossary);
    foldersList = await MindGraphDB.getFoldersByOU(ouId);
    const allGraphs = await MindGraphDB.getGraphsByOU(ouId);
    filesList = allGraphs.map((g) => ({ id: g.id, ouId: g.ouId || ouId, folderId: g.folderId, name: g.name, thumb: g.thumb || '', order: g.order ?? 0, createdAt: g.createdAt || window.resolveItemCreatedTs(g), updatedAt: g.updatedAt || 0, nodeCount: Object.keys(g.nodes || {}).length }));

    if (window.ThemeDictionary) await ThemeDictionary.refreshForOU(ouId);
    await applyThemeSettings();
    document.getElementById('folder-sort').value = appSettings.folderSort;
    document.getElementById('folder-size').value = appSettings.folderSize;
    document.getElementById('file-sort').value = appSettings.fileSort;
    document.getElementById('file-size').value = appSettings.fileSize;

    currentFolderId = foldersList.length > 0 ? foldersList[0].id : null;
    await renderFolders(); await selectFolder(currentFolderId); await checkClipboard();
}
document.getElementById('node-title-input')?.addEventListener('glossary-expanded', () => updateActiveNodeTitle());
window.loadMindgraphForOU = loadMindgraphForOU;
window.addEventListener('beforeunload', (e) => { if (isGraphDirty) { e.preventDefault(); e.returnValue = ''; } });

window.getMindgraphNavState = function () {
    const inWs = document.getElementById('workspace-view')?.style.display === 'flex';
    return {
        view: 'mindgraph',
        ouId: activeMgOuId,
        sub: inWs && currentFileId ? 'workspace' : 'dashboard',
        folderId: currentFolderId,
        fileId: inWs ? currentFileId : null,
        nodeId: inWs ? activeNodeId : null
    };
};

window.restoreMindgraphNavState = async function (st) {
    await loadMindgraphForOU(st.ouId);
    if (st.folderId && foldersList.some((f) => f.id === st.folderId)) {
        await selectFolder(st.folderId);
    }
    if (st.sub === 'workspace' && st.fileId) {
        await openGraphFile(st.fileId, true);
        if (st.nodeId && workingGraph.nodes[st.nodeId]) {
            await selectNodeForEdit(st.nodeId);
            if (!isCompactViewport()) toggleEditorPanel(true);
        }
    }
};

document.getElementById('rte-fast-textarea')?.addEventListener('glossary-expanded', () => handleEditorInput());
document.getElementById('rte-content')?.addEventListener('glossary-expanded', () => handleEditorInput());
