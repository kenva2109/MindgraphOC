/* =========================================================
   stickers.js - Kho Sticker dùng chung toàn web (MindHub v16)
   - Nền trong suốt (WebP có alpha trên Chrome/Android/PC; PNG thu gọn trên Safari/iOS; SVG nguyên bản)
   - Nén kích cỡ tiêu chuẩn: tối đa 320x320px và ≤ 120 KB
   - Hỗ trợ chèn nội dòng bằng shortcode :ma_sticker: trong <textarea> để giữ 100% độ mượt gõ chữ
   - Tự động lưu alias khi đổi tên để các tin nhắn cũ không bao giờ bị lỗi hiển thị
   ========================================================= */
(function (global) {
    const MAX_STICKER_DIM = 320;
    const MAX_STICKER_BYTES = 120 * 1024;

    let stickersList = []; // [{ id, name, code, aliases:[], mediaId, mimeType, size, createdAt }]
    let codeMap = new Map(); // lowercase code/alias -> sticker object
    let activePickerTarget = null; // 'flow' | 'theme' | null

    // Sticker Creator Modal state
    let crImg = null;
    let crScale = 1, crX = 0, crY = 0, crDragging = false, crStartX = 0, crStartY = 0;
    let crCanvasSize = 320;
    let crRemoveBg = false;
    let crTolerance = 32;
    let crEventsBound = false;

    function slugifyCode(rawName) {
        let s = String(rawName || '')
            .replace(/đ/g, 'd').replace(/Đ/g, 'd')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 28);
        if (!s) s = 'sticker';
        return s;
    }

    function generateUniqueCode(rawName, excludeStickerId = null) {
        const base = slugifyCode(rawName);
        const used = new Set();
        stickersList.forEach((st) => {
            if (excludeStickerId && st.id === excludeStickerId) return;
            if (st.code) used.add(st.code.toLowerCase());
            (st.aliases || []).forEach((a) => used.add(String(a).toLowerCase()));
        });
        if (!used.has(base)) return base;
        let idx = 2;
        while (used.has(`${base}_${idx}`)) idx++;
        return `${base}_${idx}`;
    }

    function rebuildCodeMap() {
        codeMap = new Map();
        stickersList.forEach((st) => {
            if (st.code) codeMap.set(st.code.toLowerCase(), st);
            (st.aliases || []).forEach((al) => {
                const k = String(al || '').trim().toLowerCase();
                if (k && !codeMap.has(k)) codeMap.set(k, st);
            });
        });
    }

    function findByCode(code) {
        if (!code) return null;
        return codeMap.get(String(code).trim().toLowerCase()) || null;
    }

    function extractCodesFromText(text, fallbackSnapshots = []) {
        if (!text || typeof text !== 'string' || text.indexOf(':') === -1) return [];
        const snapMap = new Map();
        (Array.isArray(fallbackSnapshots) ? fallbackSnapshots : []).forEach((sp) => {
            if (sp && sp.code && sp.mediaId) snapMap.set(String(sp.code).toLowerCase(), sp);
        });

        // Bỏ qua URL để không bắt nhầm dấu ":" bên trong đường dẫn
        const clean = text.replace(/https?:\/\/[^\s<>"']+/gi, ' ');
        const found = [];
        const seen = new Set();
        const re = /:([a-z0-9_-]{1,36}):/gi;
        let m;
        while ((m = re.exec(clean)) !== null) {
            const codeLow = m[1].toLowerCase();
            if (seen.has(codeLow)) continue;
            const live = codeMap.get(codeLow);
            if (live) {
                seen.add(codeLow);
                found.push({ code: codeLow, mediaId: live.mediaId, name: live.name || live.code });
            } else if (snapMap.has(codeLow)) {
                seen.add(codeLow);
                const sp = snapMap.get(codeLow);
                found.push({ code: codeLow, mediaId: sp.mediaId, name: sp.name || codeLow });
            }
        }
        return found;
    }

    async function load() {
        const saved = await MindGraphDB.getSetting('globalStickers', []);
        stickersList = Array.isArray(saved) ? saved.filter((s) => s && s.id && s.mediaId) : [];
        let migratedCodes = false;
        const usedCodes = new Set();
        stickersList.forEach((s) => {
            if (!Array.isArray(s.aliases)) s.aliases = [];
            if (!s.code || typeof s.code !== 'string') {
                let base = slugifyCode(s.name || 'sticker');
                let candidate = base, n = 2;
                while (usedCodes.has(candidate)) { candidate = `${base}_${n++}`; }
                s.code = candidate;
                migratedCodes = true;
            }
            usedCodes.add(s.code.toLowerCase());
        });
        rebuildCodeMap();
        if (migratedCodes) {
            await MindGraphDB.runWithoutDirtyNotify(async () => {
                await MindGraphDB.setSetting('globalStickers', stickersList);
            });
        }
        return stickersList;
    }

    async function save() {
        rebuildCodeMap();
        await MindGraphDB.setSetting('globalStickers', stickersList);
    }

    function getList() { return stickersList; }

    async function compressAndStoreStickerFile(file) {
        if (file.type === 'image/svg+xml' || (file.name || '').toLowerCase().endsWith('.svg')) {
            if (file.size <= 150 * 1024) {
                const mediaId = await MindGraphDB.putMedia(file, null, file.name || 'sticker.svg');
                const blobUrl = URL.createObjectURL(file);
                mediaUrlCache.set(mediaId, blobUrl);
                return { mediaId, mimeType: 'image/svg+xml', size: file.size };
            }
        }

        const objUrl = URL.createObjectURL(file);
        try {
            const img = await new Promise((resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = () => reject(new Error('File ảnh không hợp lệ.'));
                el.src = objUrl;
            });

            let w = img.naturalWidth || img.width || 320;
            let h = img.naturalHeight || img.height || 320;
            if (w > MAX_STICKER_DIM || h > MAX_STICKER_DIM) {
                const r = Math.min(MAX_STICKER_DIM / w, MAX_STICKER_DIM / h);
                w = Math.max(1, Math.round(w * r));
                h = Math.max(1, Math.round(h * r));
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);

            const blob = await global.canvasToBlob(canvas, 0.86, true, MAX_STICKER_BYTES);
            const ext = blob.type === 'image/webp' ? 'webp' : 'png';
            const cleanName = ((file.name || 'sticker').replace(/\.[^.]+$/, '') || 'sticker') + '.' + ext;
            const mediaId = await MindGraphDB.putMedia(blob, null, cleanName);
            const blobUrl = URL.createObjectURL(blob);
            mediaUrlCache.set(mediaId, blobUrl);
            return { mediaId, mimeType: blob.type, size: blob.size };
        } finally {
            URL.revokeObjectURL(objUrl);
        }
    }

    function triggerBatchUpload() {
        const picker = document.getElementById('multiStickerPicker');
        if (!picker) return;
        picker.onchange = async (e) => {
            const files = Array.from(e.target.files || []);
            picker.value = '';
            if (files.length === 0) return;
            try {
                global.showToast(`Đang nén ${files.length} sticker (nền trong suốt, ≤ 120KB)...`);
                let added = 0;
                for (const file of files) {
                    const res = await compressAndStoreStickerFile(file);
                    const now = Date.now();
                    const baseName = (file.name || 'Sticker').replace(/\.[^.]+$/, '').slice(0, 40) || 'Sticker';
                    const code = generateUniqueCode(baseName);
                    stickersList.unshift({
                        id: 'stk_' + now + '_' + Math.random().toString(36).slice(2, 6),
                        name: baseName,
                        code,
                        aliases: [],
                        mediaId: res.mediaId,
                        mimeType: res.mimeType,
                        size: res.size,
                        createdAt: now
                    });
                    added++;
                }
                await save();
                await refreshOpenViews();
                global.showToast(`Đã thêm ${added} sticker vào Kho dùng chung!`);
            } catch (err) {
                global.openModalAlert('Lỗi tạo sticker: ' + err.message);
            }
        };
        picker.click();
    }

    /* ==============================================
       TRÌNH TẠO STICKER TÙY CHỈNH (CROP + TÁCH NỀN ĐƠN SẮC)
       ============================================== */
    function bindCreatorEventsOnce() {
        if (crEventsBound) return;
        crEventsBound = true;
        const canvas = document.getElementById('sticker-creator-canvas');
        if (!canvas) return;
        canvas.style.touchAction = 'none';

        canvas.addEventListener('pointerdown', (e) => {
            if (!crImg) return;
            e.preventDefault();
            canvas.setPointerCapture?.(e.pointerId);
            crDragging = true;
            crStartX = e.clientX - crX;
            crStartY = e.clientY - crY;
        });
        canvas.addEventListener('pointermove', (e) => {
            if (!crDragging || !crImg) return;
            crX = e.clientX - crStartX;
            crY = e.clientY - crStartY;
            drawCreatorCanvas();
        });
        const stop = () => { crDragging = false; };
        canvas.addEventListener('pointerup', stop);
        canvas.addEventListener('pointercancel', stop);

        document.getElementById('sticker-cr-zoom')?.addEventListener('input', (e) => {
            if (!crImg) return;
            const prev = crScale;
            crScale = parseFloat(e.target.value);
            const iw = crImg.naturalWidth || crImg.width;
            const ih = crImg.naturalHeight || crImg.height;
            crX -= (iw * crScale - iw * prev) / 2;
            crY -= (ih * crScale - ih * prev) / 2;
            drawCreatorCanvas();
        });
    }

    function applyEdgeFloodRemoveBg(ctx, w, h, tolerance) {
        const imgData = ctx.getImageData(0, 0, w, h);
        const data = imgData.data;
        const visited = new Uint8Array(w * h);

        const sampleCoords = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1], [Math.floor(w / 2), 0], [Math.floor(w / 2), h - 1]];
        const bgColors = [];
        for (const [sx, sy] of sampleCoords) {
            const idx = (sy * w + sx) * 4;
            if (data[idx + 3] > 20) bgColors.push([data[idx], data[idx + 1], data[idx + 2]]);
        }
        if (bgColors.length === 0) return;

        const ref = bgColors[0];
        const tolSq = tolerance * tolerance * 3;
        const softTolSq = (tolerance + 18) * (tolerance + 18) * 3;
        const queue = new Int32Array(w * h);
        let head = 0, tail = 0;

        const enqueueIfMatch = (x, y) => {
            const p = y * w + x;
            if (visited[p]) return;
            const idx = p * 4;
            if (data[idx + 3] === 0) { visited[p] = 1; queue[tail++] = p; return; }
            const dr = data[idx] - ref[0], dg = data[idx + 1] - ref[1], db = data[idx + 2] - ref[2];
            if (dr * dr + dg * dg + db * db <= tolSq) { visited[p] = 1; queue[tail++] = p; }
        };

        for (let x = 0; x < w; x++) { enqueueIfMatch(x, 0); enqueueIfMatch(x, h - 1); }
        for (let y = 0; y < h; y++) { enqueueIfMatch(0, y); enqueueIfMatch(w - 1, y); }

        while (head < tail) {
            const p = queue[head++];
            data[p * 4 + 3] = 0;
            const x = p % w, y = (p - x) / w;
            if (x > 0) enqueueIfMatch(x - 1, y);
            if (x < w - 1) enqueueIfMatch(x + 1, y);
            if (y > 0) enqueueIfMatch(x, y - 1);
            if (y < h - 1) enqueueIfMatch(x, y + 1);
        }

        for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
                const p = y * w + x;
                if (visited[p]) continue;
                if (visited[p - 1] || visited[p + 1] || visited[p - w] || visited[p + w]) {
                    const idx = p * 4;
                    const dr = data[idx] - ref[0], dg = data[idx + 1] - ref[1], db = data[idx + 2] - ref[2];
                    if (dr * dr + dg * dg + db * db <= softTolSq) data[idx + 3] = Math.round(data[idx + 3] * 0.45);
                }
            }
        }
        ctx.putImageData(imgData, 0, 0);
    }

    function drawCreatorCanvas() {
        const canvas = document.getElementById('sticker-creator-canvas');
        if (!canvas) return;
        canvas.width = crCanvasSize;
        canvas.height = crCanvasSize;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, crCanvasSize, crCanvasSize);
        if (!crImg) return;
        const iw = crImg.naturalWidth || crImg.width, ih = crImg.naturalHeight || crImg.height;
        ctx.drawImage(crImg, crX, crY, iw * crScale, ih * crScale);
        if (crRemoveBg) applyEdgeFloodRemoveBg(ctx, crCanvasSize, crCanvasSize, crTolerance);
    }

    function openCreatorModal() {
        bindCreatorEventsOnce();
        crImg = null; crRemoveBg = false; crTolerance = 32;
        document.getElementById('sticker-cr-name').value = '';
        document.getElementById('sticker-cr-removebg').checked = false;
        document.getElementById('sticker-cr-tol').value = 32;
        document.getElementById('sticker-cr-tol-val').innerText = '32';
        document.getElementById('sticker-cr-tol-wrap').style.display = 'none';
        document.getElementById('sticker-cr-save-btn').disabled = true;
        document.getElementById('sticker-cr-empty-hint').style.display = 'flex';
        drawCreatorCanvas();
        document.getElementById('sticker-creator-modal').style.display = 'flex';
    }

    function closeCreatorModal() {
        document.getElementById('sticker-creator-modal').style.display = 'none';
        crImg = null;
    }

    function pickCreatorImage() {
        const picker = document.getElementById('imagePicker');
        picker.onchange = (e) => {
            const file = e.target.files[0]; picker.value = '';
            if (!file) return;
            const objUrl = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
                URL.revokeObjectURL(objUrl);
                crImg = img;
                const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
                crScale = Math.min(crCanvasSize / iw, crCanvasSize / ih);
                crX = (crCanvasSize - iw * crScale) / 2;
                crY = (crCanvasSize - ih * crScale) / 2;
                const z = document.getElementById('sticker-cr-zoom');
                z.min = crScale * 0.35; z.max = crScale * 3.5; z.step = crScale / 60; z.value = crScale;
                const nameInp = document.getElementById('sticker-cr-name');
                if (!nameInp.value.trim()) nameInp.value = (file.name || 'Sticker').replace(/\.[^.]+$/, '').slice(0, 40);
                document.getElementById('sticker-cr-empty-hint').style.display = 'none';
                document.getElementById('sticker-cr-save-btn').disabled = false;
                drawCreatorCanvas();
            };
            img.onerror = () => { URL.revokeObjectURL(objUrl); global.openModalAlert('Không đọc được file ảnh này.'); };
            img.src = objUrl;
        };
        picker.click();
    }

    function onCreatorRemoveBgToggle(checked) {
        crRemoveBg = Boolean(checked);
        document.getElementById('sticker-cr-tol-wrap').style.display = crRemoveBg ? 'flex' : 'none';
        drawCreatorCanvas();
    }

    function onCreatorToleranceChange(val) {
        crTolerance = parseInt(val, 10) || 32;
        document.getElementById('sticker-cr-tol-val').innerText = String(crTolerance);
        drawCreatorCanvas();
    }

    async function saveFromCreator() {
        if (!crImg) return;
        try {
            const canvas = document.getElementById('sticker-creator-canvas');
            drawCreatorCanvas();
            const blob = await global.canvasToBlob(canvas, 0.86, true, MAX_STICKER_BYTES);
            const name = document.getElementById('sticker-cr-name').value.trim() || 'Sticker mới';
            const code = generateUniqueCode(name);
            const ext = blob.type === 'image/webp' ? 'webp' : 'png';
            const mediaId = await MindGraphDB.putMedia(blob, null, `${name}.${ext}`);
            const blobUrl = URL.createObjectURL(blob);
            mediaUrlCache.set(mediaId, blobUrl);

            const now = Date.now();
            stickersList.unshift({
                id: 'stk_' + now + '_' + Math.random().toString(36).slice(2, 6),
                name, code, aliases: [],
                mediaId, mimeType: blob.type, size: blob.size, createdAt: now
            });
            await save();
            closeCreatorModal();
            await refreshOpenViews();
            global.showToast(`Đã tạo Sticker "${name}" (:${code}: · ${global.formatBytes(blob.size)})!`);
        } catch (err) {
            global.openModalAlert('Lỗi lưu Sticker: ' + err.message);
        }
    }

    /* ==============================================
       KHO STICKER DÙNG CHUNG (QUẢN LÝ TOÀN WEB)
       ============================================== */
    const STICKER_SORT_LS_KEY = 'MINDHUB_STICKER_SORT_V1';
    let stickerSortOrder = (() => {
        try { return localStorage.getItem(STICKER_SORT_LS_KEY) || 'created-desc'; } catch (_) { return 'created-desc'; }
    })();

    function setSortOrder(order) {
        stickerSortOrder = order || 'created-desc';
        try { localStorage.setItem(STICKER_SORT_LS_KEY, stickerSortOrder); } catch (_) {}
        renderManagerGrid();
    }

    async function openManagerModal() {
        closePicker();
        document.getElementById('sticker-mgr-search').value = '';
        const sel = document.getElementById('sticker-mgr-sort');
        if (sel) sel.value = stickerSortOrder;
        await renderManagerGrid();
        document.getElementById('sticker-manager-modal').style.display = 'flex';
    }

    function closeManagerModal() { document.getElementById('sticker-manager-modal').style.display = 'none'; }

    async function renderManagerGrid() {
        const grid = document.getElementById('sticker-mgr-grid');
        const statsEl = document.getElementById('sticker-mgr-stats');
        if (!grid) return;

        const q = (document.getElementById('sticker-mgr-search')?.value || '').trim().toLowerCase();
        const totalBytes = stickersList.reduce((s, x) => s + (x.size || 0), 0);
        if (statsEl) statsEl.innerText = `${stickersList.length} sticker · ${global.formatBytes(totalBytes)}`;

        const filtered = stickersList.filter((s) =>
            !q || (s.name || '').toLowerCase().includes(q) || (s.code || '').toLowerCase().includes(q)
        );
        const cmp = global.compareViText || ((a, b) => String(a || '').localeCompare(String(b || ''), 'vi', { numeric: true, sensitivity: 'base' }));
        const [sType, sDir] = String(stickerSortOrder || 'created-desc').split('-');
        const mult = sDir === 'asc' ? 1 : -1;
        filtered.sort((a, b) => {
            if (sType === 'name') return cmp(a.name || a.code || '', b.name || b.code || '') * mult;
            return ((a.createdAt || 0) - (b.createdAt || 0)) * mult;
        });
        if (filtered.length === 0) {
            grid.innerHTML = `<div class="sticker-empty-hint">${
                stickersList.length === 0
                    ? 'Kho Sticker toàn web đang trống.<br>Bấm <b>+ Tạo &amp; Tách nền</b> hoặc <b>⬆ Tải nhanh nhiều ảnh</b> để thêm sticker đầu tiên.'
                    : 'Không tìm thấy sticker nào khớp từ khóa.'
            }</div>`;
            return;
        }

        const urls = await Promise.all(filtered.map((s) => global.resolveMediaUrl('media://' + s.mediaId)));
        grid.innerHTML = filtered.map((s, idx) => `
            <div class="sticker-mgr-card">
                <div class="sticker-thumb-checker">
                    ${urls[idx] ? `<img src="${urls[idx]}" alt="${global.escapeHtml(s.name)}">` : '<span>?</span>'}
                </div>
                <div class="sticker-mgr-name" title="${global.escapeHtml(s.name)}">${global.escapeHtml(s.name)}</div>
                <div class="sticker-mgr-code" title="Mã chèn nhanh">:${global.escapeHtml(s.code)}:</div>
                <div class="sticker-mgr-meta">${global.formatBytes(s.size || 0)}</div>
                <div class="sticker-mgr-actions">
                    <button onclick="Stickers.renameSticker('${s.id}')" title="Đổi tên &amp; mã">✏️</button>
                    <button onclick="Stickers.downloadSticker('${s.id}')" title="Tải về">⬇</button>
                    <button class="btn-danger" onclick="Stickers.deleteSticker('${s.id}')" title="Xóa khỏi kho">🗑</button>
                </div>
            </div>
        `).join('');
    }

    function renameSticker(id) {
        const st = stickersList.find((x) => x.id === id);
        if (!st) return;
        global.openModalPrompt('Đổi tên Sticker (mã cũ vẫn giữ làm alias cho tin cũ):', st.name, async (val) => {
            if (!val || !val.trim()) return;
            const nextName = val.trim().slice(0, 40);
            const oldCode = st.code;
            const nextCode = generateUniqueCode(nextName, st.id);
            st.name = nextName;
            if (oldCode && oldCode !== nextCode) {
                if (!Array.isArray(st.aliases)) st.aliases = [];
                if (!st.aliases.includes(oldCode)) st.aliases.push(oldCode);
                st.code = nextCode;
            }
            await save();
            await refreshOpenViews();
            global.showToast(`Đã đổi tên thành "${st.name}" (:${st.code}:)`);
        });
    }

    async function downloadSticker(id) {
        const st = stickersList.find((x) => x.id === id);
        if (!st) return;
        const ok = await global.downloadMediaById(st.mediaId, st.name);
        if (ok) global.showToast('⬇ Đã tải sticker về máy!');
    }

    function deleteSticker(id) {
        const st = stickersList.find((x) => x.id === id);
        if (!st) return;
        global.openModalConfirm(
            `Xóa sticker "${st.name}" khỏi Kho dùng chung? (Các tin nhắn đã gửi trước đó vẫn giữ nguyên hiển thị sticker)`,
            async (ok) => {
                if (!ok) return;
                stickersList = stickersList.filter((x) => x.id !== id);
                await save();
                await refreshOpenViews();
                global.showToast('Đã xóa sticker khỏi kho!');
            }
        );
    }

    /* ==============================================
       BỘ CHỌN STICKER TRONG FLOW (CHÈN :code: VÀO CON TRỎ)
       ============================================== */
    async function togglePicker(target) {
        const picker = document.getElementById('mf-sticker-picker');
        if (!picker) return;
        if (picker.style.display === 'flex' && activePickerTarget === target) {
            closePicker();
            return;
        }
        activePickerTarget = target;
        const searchInp = document.getElementById('mf-sticker-picker-search');
        if (searchInp) searchInp.value = '';
        await renderPickerGrid();
        picker.style.display = 'flex';
    }

    function closePicker() {
        const picker = document.getElementById('mf-sticker-picker');
        if (picker) picker.style.display = 'none';
        activePickerTarget = null;
    }

    async function renderPickerGrid() {
        const grid = document.getElementById('mf-sticker-picker-grid');
        if (!grid) return;
        const q = (document.getElementById('mf-sticker-picker-search')?.value || '').trim().toLowerCase();
        const filtered = stickersList.filter((s) =>
            !q || (s.name || '').toLowerCase().includes(q) || (s.code || '').toLowerCase().includes(q)
        );

        if (filtered.length === 0) {
            grid.innerHTML = `<div class="sticker-empty-hint">${
                stickersList.length === 0
                    ? 'Chưa có sticker nào. Bấm <b>+ Tạo</b> hoặc <b>⬆</b> ngay phía trên!'
                    : 'Không tìm thấy sticker phù hợp.'
            }</div>`;
            return;
        }

        const urls = await Promise.all(filtered.map((s) => global.resolveMediaUrl('media://' + s.mediaId)));
        grid.innerHTML = filtered.map((s, idx) => `
            <button type="button" class="sticker-pick-item" onclick="Stickers.onPickSticker('${s.id}')" title="${global.escapeHtml(s.name)} (:${global.escapeHtml(s.code)}:)">
                ${urls[idx] ? `<img src="${urls[idx]}" alt="${global.escapeHtml(s.name)}">` : ''}
                <span>:${global.escapeHtml(s.code)}:</span>
            </button>
        `).join('');
    }

    async function onPickSticker(stickerId) {
        const st = stickersList.find((x) => x.id === stickerId);
        if (!st || !activePickerTarget) return;
        const target = activePickerTarget;
        if (global.Mindflow && typeof global.Mindflow.insertStickerShortcode === 'function') {
            global.Mindflow.insertStickerShortcode(target, st);
        }
    }

    async function refreshOpenViews() {
        if (document.getElementById('sticker-manager-modal')?.style.display === 'flex') await renderManagerGrid();
        if (document.getElementById('mf-sticker-picker')?.style.display === 'flex') await renderPickerGrid();
    }

    global.Stickers = {
        load, save, getList, findByCode, extractCodesFromText,
        triggerBatchUpload,
        openCreatorModal, closeCreatorModal, pickCreatorImage, onCreatorRemoveBgToggle, onCreatorToleranceChange, saveFromCreator,
        setSortOrder, openManagerModal, closeManagerModal, renderManagerGrid, renameSticker, downloadSticker, deleteSticker,
        togglePicker, closePicker, renderPickerGrid, onPickSticker
    };
})(window);
