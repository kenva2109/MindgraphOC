/* cometolive.js - Chuyên mục "Come to live" + Rich Image Inspector & Cropper */
(function (global) {
    let activeOuId = null, ctlFolders = [], ctlDocs = [], activeFolderId = null, activeDocId = null;
    let isDirty = false, saveTimer = null, savedRange = null;

    let selectedImgEl = null, selectedImgCallback = null;
    let rCropImg = new Image(), rCropScale = 1, rCropX = 0, rCropY = 0, rCropDragging = false, rCropStartX = 0, rCropStartY = 0, rCropW = 640, rCropH = 420;

    function attachImageSelection(editorEl, onModified) {
        if (!editorEl || editorEl.dataset.imgToolsAttached) return;
        editorEl.dataset.imgToolsAttached = '1';
        editorEl.addEventListener('click', (e) => {
            if (e.target && e.target.tagName === 'IMG') selectRichImage(e.target, onModified);
            else deselectRichImage();
        });
    }

    function selectRichImage(imgEl, onModified) {
        deselectRichImage();
        selectedImgEl = imgEl; selectedImgCallback = onModified;
        imgEl.classList.add('rich-img-selected');
        const bar = document.getElementById('rich-img-toolbar');
        const clamped = Math.max(15, Math.min(100, parseInt((imgEl.style.width || '').replace('%', ''), 10) || 80));
        document.getElementById('rit-width-slider').value = clamped;
        document.getElementById('rit-width-val').innerText = clamped + '%';
        bar.style.display = 'flex';
    }

    function deselectRichImage() {
        if (selectedImgEl) selectedImgEl.classList.remove('rich-img-selected');
        selectedImgEl = null; selectedImgCallback = null;
        const bar = document.getElementById('rich-img-toolbar');
        if (bar) bar.style.display = 'none';
    }

    function setSelectedImgWidth(pct) {
        if (!selectedImgEl) return;
        const clamped = Math.max(15, Math.min(100, parseInt(pct, 10) || 80));
        selectedImgEl.style.width = clamped + '%'; selectedImgEl.style.height = 'auto';
        document.getElementById('rit-width-slider').value = clamped;
        document.getElementById('rit-width-val').innerText = clamped + '%';
        if (selectedImgCallback) selectedImgCallback();
    }

    function setSelectedImgAlign(align) {
        if (!selectedImgEl) return;
        selectedImgEl.style.display = 'block';
        selectedImgEl.style.marginLeft = align === 'left' ? '0' : 'auto';
        selectedImgEl.style.marginRight = align === 'right' ? '0' : 'auto';
        if (selectedImgCallback) selectedImgCallback();
    }

    async function downloadSelectedImg() {
        if (!selectedImgEl) return;
        const mid = selectedImgEl.getAttribute('data-media-id')
            || (selectedImgEl.getAttribute('src')?.startsWith('media://') ? selectedImgEl.getAttribute('src').slice(8) : '');
        if (mid) {
            const ok = await global.downloadMediaById(mid);
            if (ok) global.showToast('⬇ Đã tải ảnh về máy!');
            return;
        }
        const src = selectedImgEl.getAttribute('src');
        if (src) {
            const a = document.createElement('a');
            a.href = src; a.download = 'mindhub_image.jpg';
            document.body.appendChild(a); a.click(); a.remove();
        }
    }

    function deleteSelectedImg() {
        if (!selectedImgEl) return;
        const cb = selectedImgCallback; selectedImgEl.remove(); deselectRichImage();
        if (cb) cb();
    }

    function updateRichCropAspect(ratioStr) {
        if (ratioStr === '1:1') { rCropW = 520; rCropH = 520; }
        else if (ratioStr === '16:9') { rCropW = 720; rCropH = 405; }
        else if (ratioStr === '4:3') { rCropW = 640; rCropH = 480; }
        else if (ratioStr === '3:4') { rCropW = 450; rCropH = 600; }
        else {
            const natW = rCropImg.naturalWidth || 640, natH = rCropImg.naturalHeight || 420;
            const s = Math.min(720 / natW, 500 / natH, 1);
            rCropW = Math.max(240, Math.round(natW * s)); rCropH = Math.max(180, Math.round(natH * s));
        }
        const canvas = document.getElementById('rich-crop-canvas');
        canvas.width = rCropW; canvas.height = rCropH;
        rCropScale = Math.max(rCropW / (rCropImg.naturalWidth || 1), rCropH / (rCropImg.naturalHeight || 1));
        rCropX = (rCropW - rCropImg.naturalWidth * rCropScale) / 2;
        rCropY = (rCropH - rCropImg.naturalHeight * rCropScale) / 2;
        const z = document.getElementById('rich-crop-zoom');
        z.min = rCropScale * 0.4; z.max = rCropScale * 3.5; z.step = rCropScale / 60; z.value = rCropScale;
        drawRichCrop();
    }

    function drawRichCrop() {
        const canvas = document.getElementById('rich-crop-canvas');
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, rCropW, rCropH);
        ctx.drawImage(rCropImg, rCropX, rCropY, rCropImg.naturalWidth * rCropScale, rCropImg.naturalHeight * rCropScale);
    }

    function openRichImageCropper() {
        if (!selectedImgEl) return;
        const src = selectedImgEl.getAttribute('src'); if (!src) return;
        rCropImg = new Image();
        rCropImg.onload = () => {
            document.getElementById('rich-crop-ratio').value = 'free';
            updateRichCropAspect('free');
            document.getElementById('rich-crop-modal').style.display = 'flex';
        };
        rCropImg.src = src;
    }

    function closeRichImageCropper() { document.getElementById('rich-crop-modal').style.display = 'none'; }

    async function applyRichImageCrop() {
        if (!selectedImgEl) return;
        try {
            const blob = await global.canvasToBlob(document.getElementById('rich-crop-canvas'), 0.84, false);
            const mediaId = await MindGraphDB.putMedia(blob);
            const blobUrl = URL.createObjectURL(blob);
            mediaUrlCache.set(mediaId, blobUrl);
            selectedImgEl.setAttribute('src', blobUrl); selectedImgEl.setAttribute('data-media-id', mediaId);
            document.getElementById('rich-crop-modal').style.display = 'none';
            if (selectedImgCallback) selectedImgCallback();
            global.showToast('Đã cắt ảnh & lưu vào IndexedDB!');
        } catch (err) { global.openModalAlert('Lỗi cắt ảnh: ' + err.message); }
    }

    function initRichCropperEvents() {
        const canvas = document.getElementById('rich-crop-canvas');
        if (!canvas || canvas.dataset.bound) return;
        canvas.dataset.bound = '1'; canvas.style.touchAction = 'none';
        canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); canvas.setPointerCapture?.(e.pointerId); rCropDragging = true; rCropStartX = e.clientX - rCropX; rCropStartY = e.clientY - rCropY; });
        canvas.addEventListener('pointermove', (e) => { if (!rCropDragging) return; rCropX = e.clientX - rCropStartX; rCropY = e.clientY - rCropStartY; drawRichCrop(); });
        const stop = () => { rCropDragging = false; };
        canvas.addEventListener('pointerup', stop); canvas.addEventListener('pointercancel', stop);
        document.getElementById('rich-crop-zoom').addEventListener('input', (e) => {
            const prev = rCropScale; rCropScale = parseFloat(e.target.value);
            rCropX -= (rCropImg.naturalWidth * rCropScale - rCropImg.naturalWidth * prev) / 2;
            rCropY -= (rCropImg.naturalHeight * rCropScale - rCropImg.naturalHeight * prev) / 2;
            drawRichCrop();
        });
    }



    const CTL_SORT_LS_KEY = 'MINDHUB_CTL_SORT_V1';
    let ctlSort = (() => {
        try {
            const raw = localStorage.getItem(CTL_SORT_LS_KEY);
            if (raw) {
                const p = JSON.parse(raw);
                if (p && typeof p === 'object') {
                    return { folderSort: p.folderSort || 'created-asc', docSort: p.docSort || 'modified-desc' };
                }
            }
        } catch (_) {}
        return { folderSort: 'created-asc', docSort: 'modified-desc' };
    })();

    function sortCtlArray(arr, sortKey, isDoc = false) {
        const copy = [...(arr || [])];
        const [type, dir] = String(sortKey || 'modified-desc').split('-');
        const mult = dir === 'asc' ? 1 : -1;
        copy.sort((a, b) => {
            if (type === 'name') {
                const na = isDoc ? (a.title || 'Chưa đặt tên') : (a.name || '');
                const nb = isDoc ? (b.title || 'Chưa đặt tên') : (b.name || '');
                return global.compareViText(na, nb) * mult;
            }
            if (type === 'created') {
                return (resolveDocCreatedAt(a) - resolveDocCreatedAt(b)) * mult;
            }
            if (type === 'modified') {
                const ma = a.updatedAt || resolveDocCreatedAt(a);
                const mb = b.updatedAt || resolveDocCreatedAt(b);
                return (ma - mb) * mult;
            }
            return ((a.order ?? 0) - (b.order ?? 0));
        });
        return copy;
    }

    function setSort(kind, val) {
        if (kind === 'folder') ctlSort.folderSort = val;
        else ctlSort.docSort = val;
        try { localStorage.setItem(CTL_SORT_LS_KEY, JSON.stringify(ctlSort)); } catch (_) {}
        MindGraphDB.runWithoutDirtyNotify(() => MindGraphDB.setSetting('ctlSortSettings', ctlSort)).catch(() => {});
        if (kind === 'folder') renderFolderList();
        else renderDocList();
    }

    async function syncSortControls() {
        try {
            const saved = await MindGraphDB.getSetting('ctlSortSettings', null);
            if (saved && typeof saved === 'object') {
                if (saved.folderSort) ctlSort.folderSort = saved.folderSort;
                if (saved.docSort) ctlSort.docSort = saved.docSort;
            }
        } catch (_) {}
        const fs = document.getElementById('ctl-folder-sort');
        if (fs) fs.value = ctlSort.folderSort;
        const ds = document.getElementById('ctl-doc-sort');
        if (ds) ds.value = ctlSort.docSort;
    }

    function resolveDocCreatedAt(doc) {
        if (doc?.createdAt) return doc.createdAt;
        const m = String(doc?.id || '').match(/_(\d{10,})/);
        if (m) return parseInt(m[1], 10);
        return doc?.updatedAt || Date.now();
    }

    function formatCtlDateTime(ts) {
        if (!ts) return '—';
        const d = new Date(ts);
        if (isNaN(d.getTime())) return '—';
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    function updateDocMetaUI(doc) {
        const el = document.getElementById('ctl-doc-meta');
        if (!el || !doc) return;
        const created = resolveDocCreatedAt(doc);
        const updated = doc.updatedAt || created;
        el.textContent = `Tạo: ${formatCtlDateTime(created)} · Sửa: ${formatCtlDateTime(updated)}`;
    }

    function setSaveBadge(dirty) {
        isDirty = dirty;
        const badge = document.getElementById('ctl-save-badge');
        if (!badge) return;
        badge.className = 'save-badge ' + (dirty ? 'dirty' : 'saved');
        badge.innerText = dirty ? '● Chưa lưu' : '✓ Đã lưu';
    }

    let wordCountTimer = null;
    function updateWordCount() {
        const fast = Boolean(global.isFastTypingMode && global.isFastTypingMode());
        const ta = document.getElementById('ctl-fast-textarea');
        const el = document.getElementById('ctl-editor');
        const counter = document.getElementById('ctl-word-count');
        if (!counter) return;
        const raw = (fast && ta && ta.style.display !== 'none') ? (ta.value || '') : (el?.textContent || '');
        const text = raw.trim();
        counter.textContent = `${text ? text.split(/\s+/).length : 0} từ`;
    }

    function scheduleWordCount() {
        if (wordCountTimer) clearTimeout(wordCountTimer);
        wordCountTimer = setTimeout(updateWordCount, 850);
    }

    function scheduleAutoSave() {
        if (!activeDocId) return;
        if (!isDirty) setSaveBadge(true);
        scheduleWordCount();
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => saveCurrentDoc(true), 2500);
    }

    async function flushSave() { if (activeDocId && isDirty) await saveCurrentDoc(true); }

    async function onEnter(ouId) {
        initRichCropperEvents();
        await flushSave(); deselectRichImage();
        activeOuId = ouId; activeDocId = null;
        const ou = global.getCurrentOU();
        const badge = document.getElementById('ctl-ou-badge'); if (badge && ou) badge.innerText = ou.name;
        applyCtlBg(ou);

        ctlFolders = await MindGraphDB.getCtlFoldersByOU(ouId);
        ctlDocs = await MindGraphDB.getCtlDocsByOU(ouId);
        if (ctlFolders.length === 0) {
            const now = Date.now();
            const defFolder = { id: 'ctlf_' + now, ouId, name: 'Bản thảo chính', order: 0, createdAt: now, updatedAt: now };
            await MindGraphDB.putCtlFolder(defFolder); ctlFolders.push(defFolder);
        }
        activeFolderId = ctlFolders[0]?.id || null;
        await syncSortControls(); renderFolderList(); renderDocList(); showEmptyEditor();
        if (window.innerWidth <= 860) toggleSidebar(true);

        const editorEl = document.getElementById('ctl-editor');
        attachImageSelection(editorEl, () => scheduleAutoSave());
        if (!editorEl.dataset.pasteBound) {
            editorEl.dataset.pasteBound = '1';
            editorEl.addEventListener('paste', async (e) => {
                await global.handleRichEditorPaste(e, {
                    onImageFile: async (file) => {
                        saveSelection();
                        try {
                            const { mediaId, blobUrl } = await global.resizeAndStoreImageFile(file, 1400, false);
                            insertImgHtml(mediaId, blobUrl);
                            global.showToast('Đã dán ảnh!');
                        } catch (err) {
                            global.openModalAlert('Lỗi dán ảnh: ' + err.message);
                        }
                    },
                    onAfterPlainPaste: () => scheduleAutoSave()
                });
            });
        }
    }

    function showEmptyEditor() {
        activeDocId = null;
        document.getElementById('ctl-editor-empty').style.display = 'flex';
        document.getElementById('ctl-editor-active').style.display = 'none';
        setSaveBadge(false);
    }

    function renderFolderList() {
        const el = document.getElementById('ctl-folder-list'); if (!el) return;
        const sortedFolders = sortCtlArray(ctlFolders, ctlSort.folderSort, false);
        el.innerHTML = sortedFolders.map((f) => `
            <div class="ctl-list-item ${f.id === activeFolderId ? 'active' : ''}" onclick="ComeToLive.selectFolder('${f.id}')">
                <span class="ctl-item-name">📁 ${global.escapeHtml(f.name)} <small style="opacity:0.65;">(${ctlDocs.filter((d) => d.folderId === f.id).length})</small></span>
                <div class="ctl-item-actions" onclick="event.stopPropagation()">
                    <button onclick="ComeToLive.renameFolder('${f.id}')">✏️</button>
                    <button onclick="ComeToLive.deleteFolder('${f.id}')">🗑</button>
                </div>
            </div>
        `).join('');
    }

    function renderDocList() {
        const el = document.getElementById('ctl-doc-list'); if (!el) return;
        const docs = sortCtlArray(ctlDocs.filter((d) => d.folderId === activeFolderId), ctlSort.docSort, true);
        if (docs.length === 0) { el.innerHTML = `<div style="padding:14px; text-align:center; font-size:12px; opacity:0.65;">Chưa có tài liệu nào.</div>`; return; }
        el.innerHTML = docs.map((d) => `
            <div class="ctl-list-item ${d.id === activeDocId ? 'active' : ''}" onclick="ComeToLive.openDoc('${d.id}')">
                <div style="min-width:0; flex:1;">
                    <div class="ctl-item-name">📄 ${global.escapeHtml(d.title || 'Chưa đặt tên')}</div>
                    <div class="ctl-item-dates">Tạo: ${formatCtlDateTime(resolveDocCreatedAt(d))} · Sửa: ${formatCtlDateTime(d.updatedAt || resolveDocCreatedAt(d))}</div>
                </div>
                <div class="ctl-item-actions" onclick="event.stopPropagation()">
                    <button onclick="ComeToLive.deleteDoc('${d.id}')">🗑</button>
                </div>
            </div>
        `).join('');
    }

    async function selectFolder(id) { await flushSave(); activeFolderId = id; renderFolderList(); renderDocList(); }
    function createFolder() {
        global.openModalPrompt('Tên thư mục mới (Come to live):', '', async (name) => {
            if (!name || !name.trim()) return;
            const now = Date.now(), f = { id: 'ctlf_' + now, ouId: activeOuId, name: name.trim(), order: ctlFolders.length, createdAt: now, updatedAt: now };
            await MindGraphDB.putCtlFolder(f); ctlFolders.push(f); activeFolderId = f.id; renderFolderList(); renderDocList();
        });
    }
    function renameFolder(id) {
        const f = ctlFolders.find((x) => x.id === id); if (!f) return;
        global.openModalPrompt('Đổi tên thư mục:', f.name, async (name) => { if (!name || !name.trim()) return; f.name = name.trim(); f.updatedAt = Date.now(); await MindGraphDB.putCtlFolder(f); renderFolderList(); });
    }
    function deleteFolder(id) {
        const f = ctlFolders.find((x) => x.id === id); if (!f) return;
        global.openModalConfirm(`Xóa thư mục "${f.name}" và toàn bộ tài liệu bên trong?`, async (ok) => {
            if (!ok) return;
            await MindGraphDB.deleteCtlFolder(id); await MindGraphDB.deleteCtlDocsByFolder(id);
            ctlFolders = ctlFolders.filter((x) => x.id !== id); ctlDocs = ctlDocs.filter((x) => x.folderId !== id);
            if (activeFolderId === id) { activeFolderId = ctlFolders[0]?.id || null; showEmptyEditor(); }
            renderFolderList(); renderDocList();
        });
    }
    function createDoc() {
        if (!activeFolderId) { global.openModalAlert('Hãy tạo hoặc chọn thư mục trước.'); return; }
        global.openModalPrompt('Tên tài liệu mới:', '', async (title) => {
            if (!title || !title.trim()) return;
            await flushSave();
            const now = Date.now();
            const doc = { id: 'ctld_' + now, ouId: activeOuId, folderId: activeFolderId, title: title.trim(), content: '<p><br></p>', order: ctlDocs.filter((d) => d.folderId === activeFolderId).length, createdAt: now, updatedAt: now };
            await MindGraphDB.putCtlDoc(doc); ctlDocs.push(doc); renderFolderList(); renderDocList(); await openDoc(doc.id);
        });
    }
    function syncFastEditorUI(rawHtml = null) {
        const rte = document.getElementById('ctl-editor');
        const ta = document.getElementById('ctl-fast-textarea');
        const bar = document.getElementById('ctl-format-toolbar');
        if (!rte || !ta) return;
        const fast = Boolean(global.isFastTypingMode && global.isFastTypingMode());
        if (fast) {
            const doc = ctlDocs.find((x) => x.id === activeDocId);
            const html = rawHtml !== null ? rawHtml : (doc ? doc.content : global.serializeEditorHTML(rte.innerHTML));
            ta.value = global.htmlToFastText ? global.htmlToFastText(html) : (rte.textContent || '');
            rte.style.display = 'none';
            ta.style.display = 'block';
            if (bar) bar.style.display = 'none';
        } else {
            ta.style.display = 'none';
            rte.style.display = 'block';
            if (bar && bar.dataset.userHidden !== '1') bar.style.display = 'flex';
        }
    }

    async function applyFastModeChange() {
        if (!activeDocId) return;
        await saveCurrentDoc(true);
        const doc = ctlDocs.find((x) => x.id === activeDocId);
        if (!doc) return;
        if (!global.isFastTypingMode?.()) {
            document.getElementById('ctl-editor').innerHTML = await global.hydrateEditorHTML(doc.content || '');
        }
        syncFastEditorUI(doc.content || '');
        updateWordCount();
    }

    async function openDoc(docId, fromHistory = false) {
        if (!fromHistory && activeDocId && activeDocId !== docId && typeof global.pushCurrentStateToHistory === 'function') {
            global.pushCurrentStateToHistory();
        }
        await flushSave(); deselectRichImage();
        const doc = await MindGraphDB.getCtlDoc(docId); if (!doc) return;
        activeDocId = doc.id;
        document.getElementById('ctl-editor-empty').style.display = 'none';
        document.getElementById('ctl-editor-active').style.display = 'flex';
        document.getElementById('ctl-doc-title').value = doc.title || '';
        if (!global.isFastTypingMode?.()) {
            document.getElementById('ctl-editor').innerHTML = await global.hydrateEditorHTML(doc.content || '');
        }
        syncFastEditorUI(doc.content || '');
        setSaveBadge(false); updateWordCount(); updateDocMetaUI(doc); renderDocList();
        if (typeof global.saveLastSessionNow === 'function') global.saveLastSessionNow();
        if (window.innerWidth <= 860) toggleSidebar(false);
    }
    async function saveCurrentDoc(silent = false) {
        if (!activeDocId) return;
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        const doc = ctlDocs.find((x) => x.id === activeDocId); if (!doc) return;
        const newTitle = document.getElementById('ctl-doc-title').value.trim() || 'Chưa đặt tên';
        const titleChanged = newTitle !== doc.title;
        doc.title = newTitle;

        const fast = Boolean(global.isFastTypingMode && global.isFastTypingMode());
        const ta = document.getElementById('ctl-fast-textarea');
        if (fast && ta && ta.style.display !== 'none') {
            doc.content = global.fastTextToHtml(ta.value);
        } else {
            doc.content = global.serializeEditorHTML(document.getElementById('ctl-editor').innerHTML);
        }
        if (!doc.createdAt) doc.createdAt = resolveDocCreatedAt(doc);
        doc.updatedAt = Date.now();
        await MindGraphDB.putCtlDoc(doc);
        setSaveBadge(false);
        updateDocMetaUI(doc);
        // CHỈ vẽ lại danh sách tài liệu khi đổi tên hoặc bấm Lưu thủ công — không rebuild DOM khi đang gõ!
        if (!silent || titleChanged) renderDocList();
        if (!silent) global.showToast('Đã lưu tài liệu!');
    }
    function deleteDoc(docId) {
        const d = ctlDocs.find((x) => x.id === docId); if (!d) return;
        global.openModalConfirm(`Xóa tài liệu "${d.title}"?`, async (ok) => {
            if (!ok) return;
            await MindGraphDB.deleteCtlDoc(docId); ctlDocs = ctlDocs.filter((x) => x.id !== docId);
            if (activeDocId === docId) showEmptyEditor();
            renderFolderList(); renderDocList();
        });
    }

    function saveSelection() { const sel = window.getSelection(); if (sel.rangeCount > 0) savedRange = sel.getRangeAt(0); }
    function restoreSelection() { document.getElementById('ctl-editor').focus(); if (savedRange) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(savedRange); } }
    function execCmd(cmd, val = null) { document.getElementById('ctl-editor').focus(); document.execCommand(cmd, false, val); scheduleAutoSave(); }
    function insertLink() { saveSelection(); global.openModalPrompt('Nhập đường dẫn (URL):', 'https://', (url) => { if (url && url.trim()) { restoreSelection(); document.execCommand('createLink', false, url.trim()); scheduleAutoSave(); } }); }
    function insertImgHtml(mediaId, blobUrl) { restoreSelection(); document.execCommand('insertHTML', false, `<img src="${blobUrl}" data-media-id="${mediaId}" style="width:75%; max-width:100%; display:block; margin:10px auto;" alt="image">`); scheduleAutoSave(); }
    function insertImage() {
        saveSelection();
        const picker = document.getElementById('multiImagePicker');
        picker.onchange = async (e) => {
            const files = Array.from(e.target.files || []);
            picker.value = '';
            if (files.length === 0) return;
            try {
                if (files.length > 1) global.showToast(`Đang nén ${files.length} ảnh (≤ 500KB)...`);
                let inserted = 0;
                for (const file of files) {
                    const { mediaId, blobUrl } = await global.resizeAndStoreImageFile(file, 1400, false);
                    insertImgHtml(mediaId, blobUrl);
                    inserted++;
                }
                global.showToast(`Đã chèn ${inserted} ảnh! Chạm vào ảnh để thu phóng, cắt hoặc tải về.`);
            } catch (err) { global.openModalAlert('Lỗi chèn ảnh: ' + err.message); }
        };
        picker.click();
    }

    async function downloadAllImagesInCurrentDoc() {
        if (!activeDocId) { global.openModalAlert('Hãy mở một tài liệu trước.'); return; }
        await saveCurrentDoc(true);
        const doc = ctlDocs.find((x) => x.id === activeDocId);
        if (!doc) return;
        const ids = Array.from(MigrationEngine.extractMediaIdsDeep(doc.content || ''));
        if (ids.length === 0) { global.showToast('Tài liệu này chưa có ảnh nào.'); return; }
        await global.downloadMediaBatch(ids, doc.title || 'ComeToLive_Images');
    }

    async function exportCurrent(format) {
        if (!activeDocId) { global.openModalAlert('Hãy mở một tài liệu trước khi xuất file.'); return; }
        await saveCurrentDoc(true);
        const title = document.getElementById('ctl-doc-title').value.trim() || 'Tai_lieu';
        const docObj = ctlDocs.find((x) => x.id === activeDocId);
        const html = docObj ? (docObj.content || '') : global.serializeEditorHTML(document.getElementById('ctl-editor').innerHTML);
        try {
            if (format === 'docx') { global.showToast('Đang xuất .docx...'); await DocxUtils.exportDocx(title, html); global.showToast('Đã xuất .docx!'); }
            else if (format === 'txt') { DocxUtils.exportTxt(title, html); global.showToast('Đã xuất .txt!'); }
            else if (format === 'pdf') await DocxUtils.exportPdfPrint(title, html);
        } catch (err) { global.openModalAlert('Lỗi xuất file: ' + err.message); }
    }

    function triggerImportFile() {
        if (!activeFolderId) { global.openModalAlert('Hãy chọn hoặc tạo thư mục trước.'); return; }
        const input = document.getElementById('ctlImportInput'); input.value = ''; input.click();
    }
    async function handleImportFile(e) {
        const file = e.target.files[0]; e.target.value = ''; if (!file) return;
        try {
            global.showToast(`Đang nhập "${file.name}"...`);
            const { title, html } = await DocxUtils.importDocumentFile(file);
            const now = Date.now();
            const doc = { id: 'ctld_' + now, ouId: activeOuId, folderId: activeFolderId, title: title || 'Tài liệu đã nhập', content: html || '<p><br></p>', order: ctlDocs.filter((d) => d.folderId === activeFolderId).length, createdAt: now, updatedAt: now };
            await MindGraphDB.putCtlDoc(doc); ctlDocs.push(doc); renderFolderList(); renderDocList(); await openDoc(doc.id);
            global.showToast(`Đã nhập "${doc.title}"!`);
        } catch (err) { global.openModalAlert('Không thể nhập file:\n' + err.message); }
    }

    function toggleSidebar(show) {
        const sb = document.getElementById('ctl-sidebar'), btn = document.getElementById('ctl-restore-sidebar-btn');
        const wantShow = (show !== undefined) ? show : (sb.style.display === 'none');
        sb.style.display = wantShow ? 'flex' : 'none';
        if (btn) btn.classList.toggle('btn-primary', wantShow);
    }

    global.RichImageTools = { attachImageSelection, deselectRichImage, setSelectedImgWidth, setSelectedImgAlign, downloadSelectedImg, deleteSelectedImg, openRichImageCropper, closeRichImageCropper, updateRichCropAspect, applyRichImageCrop };
    
    function applyCtlBg(ou) {
        const view = document.getElementById('cometolive-view');
        if (!view || !ou) return;
        const ui = ou.ctlUI || { useGlobalBg: true, bgColor: '' };
        if (ui.useGlobalBg !== false || !ui.bgColor) {
            view.style.removeProperty('--bg');
            view.style.removeProperty('--panel');
            view.style.removeProperty('--text');
            view.style.removeProperty('--border');
        } else {
            const tokens = global.computeSurfacePalette(ui.bgColor);
            view.style.setProperty('--bg', tokens.bg);
            view.style.setProperty('--panel', tokens.panel);
            view.style.setProperty('--text', tokens.text);
            view.style.setProperty('--border', tokens.border);
        }
    }

    function openBgPicker() {
        const ou = global.getCurrentOU();
        if (!ou) return;
        const ui = ou.ctlUI || { useGlobalBg: true, bgColor: '' };
        global.openWorkspaceBgModal({
            title: '🎨 Màu nền riêng cho Come to live',
            useGlobal: ui.useGlobalBg !== false,
            color: ui.bgColor || global.HomePortal.getGlobalBgColor(),
            onSave: async (useGlobal, color) => {
                ou.ctlUI = { useGlobalBg: useGlobal, bgColor: useGlobal ? '' : color };
                ou.updatedAt = Date.now();
                await MindGraphDB.putOU(ou);
                global.syncCurrentOURecord(ou);
                applyCtlBg(ou);
                global.showToast(useGlobal ? 'Come to live đã dùng lại Màu nền chung!' : 'Đã đổi màu nền Come to live!');
            }
        });
    }

    function undo() {
        if (!activeDocId) return;
        document.getElementById('ctl-editor')?.focus();
        document.execCommand('undo');
        scheduleAutoSave();
    }

    function redo() {
        if (!activeDocId) return;
        document.getElementById('ctl-editor')?.focus();
        document.execCommand('redo');
        scheduleAutoSave();
    }

    async function applyGlossaryKeywords() {
        const el = document.getElementById('ctl-editor');
        if (!activeDocId || !el || !global.ThemeDictionary) return;
        if (await global.ThemeDictionary.applyToRichEditor(el)) {
            scheduleAutoSave();
            global.showToast('Đã áp dụng Từ điển Theme!');
        } else {
            global.showToast('Không có từ khóa Theme nào khớp.');
        }
    }

    
    function toggleFormatToolbar() {
        const bar = document.getElementById('ctl-format-toolbar');
        if (!bar) return;
        const hidden = bar.style.display === 'none';
        bar.style.display = hidden ? 'flex' : 'none';
        bar.dataset.userHidden = hidden ? '0' : '1';
    }

    function getNavState() {
        return { view: 'cometolive', ouId: activeOuId, folderId: activeFolderId, docId: activeDocId };
    }

    async function restoreNavState(st) {
        await onEnter(st.ouId);
        if (st.folderId && ctlFolders.some((f) => f.id === st.folderId)) {
            activeFolderId = st.folderId;
            renderFolderList(); renderDocList();
        }
        if (st.docId && ctlDocs.some((d) => d.id === st.docId)) {
            await openDoc(st.docId, true);
        }
    }

    document.getElementById('ctl-fast-textarea')?.addEventListener('glossary-expanded', () => scheduleAutoSave());
    document.getElementById('ctl-editor')?.addEventListener('glossary-expanded', () => scheduleAutoSave());
    global.ComeToLive = { onEnter, flushSave, selectFolder, createFolder, renameFolder, deleteFolder, createDoc, openDoc, saveCurrentDoc, deleteDoc, scheduleAutoSave, execCmd, undo, redo, applyGlossaryKeywords, openBgPicker, toggleFormatToolbar, applyFastModeChange, getNavState, restoreNavState, insertLink, insertImage, downloadAllImagesInCurrentDoc, exportCurrent, triggerImportFile, handleImportFile, toggleSidebar };
})(window);
