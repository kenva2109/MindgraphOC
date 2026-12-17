/* mindflow.js - Chuyên mục Mindflow (Landing + Rootflow + Theme đồng bộ 2 chiều) */
(function (global) {
    let activeOuId = null, currentSubView = 'landing';
    let mfItems = [], mfThemes = [], mfUI = MigrationEngine.createDefaultMindflowUI();

    let flowFilter = { year: '', month: '', day: '' }, flowDisplayLimit = 100;
    let rootPendingAttachments = [], rootPendingLinks = [];

    let activeThemeId = null, themeFilter = { year: '', month: '', day: '' }, themeDisplayLimit = 100;
    let themePendingAttachments = [], themePendingLinks = [];
    let themeFlowCollapsed = false, themeCoreCollapsed = false, themeCoreDirty = false, themeCoreSaveTimer = null, coreSavedRange = null;

    let ctxMsgId = null, ctxSource = 'flow', longPressTimer = null, touchStartX = 0, touchStartY = 0;
    let editingMsgId = null, addThemeMsgId = null, editingLandingNoteIdx = null;
    let activeAppearTarget = null, appearBackup = null, pendingAppearBgRef = '';

    function getHighlightThemeId() { return 'theme_hl_' + activeOuId; }
    function formatDateTime(ts) {
        const d = new Date(ts || Date.now()), pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }
    function hexToRgba(hex, alpha) {
        if (!hex || !hex.startsWith('#')) return `rgba(30,41,59,${alpha ?? 0.9})`;
        let c = hex.slice(1); if (c.length === 3) c = c[0]+c[0]+c[1]+c[1]+c[2]+c[2];
        return `rgba(${parseInt(c.slice(0,2),16)||0}, ${parseInt(c.slice(2,4),16)||0}, ${parseInt(c.slice(4,6),16)||0}, ${alpha ?? 0.9})`;
    }
    function linkifyText(rawText) {
        return global.escapeHtml(rawText || '').replace(/(https?:\/\/[^\s<>"']+)/gi, (url) =>
            `<a href="${url}" target="_blank" rel="noopener noreferrer" class="mf-auto-link" onclick="event.stopPropagation()">${url}</a>`
        );
    }
    function isVerticalThemeLayout() { return window.innerWidth <= 820; }

    async function saveMindflowUI() {
        if (!activeOuId) return;
        const ou = await MindGraphDB.getOU(activeOuId);
        if (ou) { ou.mindflowUI = mfUI; ou.updatedAt = Date.now(); await MindGraphDB.putOU(ou); if (typeof global.syncCurrentOURecord === 'function') global.syncCurrentOURecord(ou); }
    }

    async function ensureHighlightTheme() {
        const hlId = getHighlightThemeId();
        let hl = mfThemes.find((t) => t.isSystemHighlight || t.id === hlId);
        if (!hl) {
            const now = Date.now();
            hl = { id: hlId, ouId: activeOuId, name: 'Highlight', isSystemHighlight: true, coreTitle: 'Highlight — Core', coreContent: '', createdAt: now, updatedAt: now };
            await MindGraphDB.putMindflowTheme(hl); mfThemes.unshift(hl);
        }
        return hl;
    }

    async function flushSave() { if (themeCoreDirty && activeThemeId) await saveThemeCore(true); }

    async function onEnter(ouId) {
        await flushSave(); hideContextMenu();
        activeOuId = ouId; flowFilter = { year: '', month: '', day: '' }; themeFilter = { year: '', month: '', day: '' };
        flowDisplayLimit = 100; themeDisplayLimit = 100;
        rootPendingAttachments = []; rootPendingLinks = []; themePendingAttachments = []; themePendingLinks = [];
        const ou = await MindGraphDB.getOU(ouId); if (!ou) return;
        const badge = document.getElementById('mf-ou-badge'); if (badge) badge.innerText = ou.name;
        mfUI = MigrationEngine.normalizeMindflowUI(ou.mindflowUI);
        mfItems = await MindGraphDB.getMindflowItemsByOU(ouId);
        mfThemes = await MindGraphDB.getMindflowThemesByOU(ouId);
        await ensureHighlightTheme();
        mfThemes.sort((a, b) => (a.isSystemHighlight ? -1 : b.isSystemHighlight ? 1 : (a.createdAt || 0) - (b.createdAt || 0)));
        activeThemeId = mfThemes[0]?.id || null;
        bindEventsOnce();
        switchSubView('landing');
    }

    async function switchSubView(sub) {
        await flushSave(); hideContextMenu();
        if (global.RichImageTools) global.RichImageTools.deselectRichImage();
        currentSubView = sub;
        document.getElementById('mf-landing-view').style.display = sub === 'landing' ? 'flex' : 'none';
        document.getElementById('mf-flow-view').style.display = sub === 'flow' ? 'flex' : 'none';
        document.getElementById('mf-theme-view').style.display = sub === 'theme' ? 'flex' : 'none';
        document.getElementById('mf-tab-landing').classList.toggle('btn-primary', sub === 'landing');
        document.getElementById('mf-tab-flow').classList.toggle('btn-primary', sub === 'flow');
        document.getElementById('mf-tab-theme').classList.toggle('btn-primary', sub === 'theme');

        if (sub === 'landing') renderLanding();
        else if (sub === 'flow') { await applyPaneAppearance('flowAppearance'); populateTimeFilter('flow'); await renderFlowStream(true); renderPendingChips('flow'); }
        else if (sub === 'theme') {
            renderThemeSelector(); await applyPaneAppearance('themeFlowAppearance'); await applyPaneAppearance('themeCoreAppearance');
            updateSplitPaneVisibility(); await openTheme(activeThemeId || mfThemes[0]?.id); renderPendingChips('theme');
        }
    }

    function renderLanding() {
        const hlCount = mfItems.filter((x) => x.highlighted).length;
        document.getElementById('mf-landing-flow-stat').innerText = `${mfItems.length} tin nhắn · ${hlCount} highlight`;
        document.getElementById('mf-landing-theme-stat').innerText = `${mfThemes.length} Theme (gồm Highlight)`;
        document.getElementById('mf-landing-notes').innerHTML = mfUI.landingNotes.map((n, idx) => `
            <div class="mf-landing-note-card" onclick="Mindflow.openLandingNoteModal(${idx})">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;"><b>${global.escapeHtml(n.title || `Ghi chú #${idx + 1}`)}</b><span style="font-size:11px; opacity:0.65;">✏️ Sửa</span></div>
                <p>${global.escapeHtml(n.content || '')}</p>
            </div>
        `).join('');
    }
    function openLandingNoteModal(idx) {
        editingLandingNoteIdx = idx; const n = mfUI.landingNotes[idx];
        document.getElementById('mf-ln-title').value = n.title || ''; document.getElementById('mf-ln-content').value = n.content || '';
        document.getElementById('mf-landing-note-modal').style.display = 'flex';
    }
    async function saveLandingNoteModal() {
        if (editingLandingNoteIdx === null) return;
        mfUI.landingNotes[editingLandingNoteIdx] = { id: mfUI.landingNotes[editingLandingNoteIdx].id || ('mf_note_' + (editingLandingNoteIdx + 1)), title: document.getElementById('mf-ln-title').value.trim(), content: document.getElementById('mf-ln-content').value };
        await saveMindflowUI(); document.getElementById('mf-landing-note-modal').style.display = 'none'; renderLanding(); global.showToast('Đã lưu ghi chú!');
    }

    function getItemsForTarget(target) {
        if (target === 'flow') return mfItems;
        const theme = mfThemes.find((t) => t.id === activeThemeId);
        if (!theme) return [];
        return theme.isSystemHighlight ? mfItems.filter((m) => m.highlighted) : mfItems.filter((m) => Array.isArray(m.themeIds) && m.themeIds.includes(theme.id));
    }

    function populateTimeFilter(target) {
        const prefix = target === 'flow' ? 'mf-flow' : 'mf-tf', filterObj = target === 'flow' ? flowFilter : themeFilter, items = getItemsForTarget(target);
        const yearSel = document.getElementById(`${prefix}-filter-year`), monthSel = document.getElementById(`${prefix}-filter-month`), daySel = document.getElementById(`${prefix}-filter-day`);
        if (!yearSel || !monthSel || !daySel) return;

        const years = Array.from(new Set(items.map((m) => new Date(m.createdAt || m.timestamp).getFullYear()))).sort((a, b) => b - a);
        yearSel.innerHTML = '<option value="">Tất cả năm</option>' + years.map((y) => `<option value="${y}">${y}</option>`).join('');
        yearSel.value = filterObj.year && years.includes(Number(filterObj.year)) ? filterObj.year : '';
        if (!yearSel.value) { filterObj.year = ''; filterObj.month = ''; filterObj.day = ''; monthSel.innerHTML = '<option value="">Tháng</option>'; monthSel.disabled = true; daySel.innerHTML = '<option value="">Ngày</option>'; daySel.disabled = true; return; }

        const y = Number(filterObj.year);
        const months = Array.from(new Set(items.filter((m) => new Date(m.createdAt || m.timestamp).getFullYear() === y).map((m) => new Date(m.createdAt || m.timestamp).getMonth() + 1))).sort((a, b) => a - b);
        monthSel.disabled = false;
        monthSel.innerHTML = `<option value="">Cả năm ${y}</option>` + months.map((mo) => `<option value="${mo}">Tháng ${mo}</option>`).join('');
        monthSel.value = filterObj.month && months.includes(Number(filterObj.month)) ? filterObj.month : '';
        if (!monthSel.value) { filterObj.month = ''; filterObj.day = ''; daySel.innerHTML = '<option value="">Ngày</option>'; daySel.disabled = true; return; }

        const mo = Number(filterObj.month);
        const days = Array.from(new Set(items.filter((m) => { const d = new Date(m.createdAt || m.timestamp); return d.getFullYear() === y && (d.getMonth() + 1) === mo; }).map((m) => new Date(m.createdAt || m.timestamp).getDate()))).sort((a, b) => a - b);
        daySel.disabled = false;
        daySel.innerHTML = `<option value="">Cả tháng ${mo}</option>` + days.map((da) => `<option value="${da}">${String(da).padStart(2,'0')}/${String(mo).padStart(2,'0')}/${y}</option>`).join('');
        daySel.value = filterObj.day && days.includes(Number(filterObj.day)) ? filterObj.day : '';
        if (!daySel.value) filterObj.day = '';
    }

    function applyCreatedAtFilter(items, f) {
        if (!f.year) return items;
        const y = Number(f.year), mo = f.month ? Number(f.month) : null, da = f.day ? Number(f.day) : null;
        return items.filter((m) => {
            const d = new Date(m.createdAt || m.timestamp);
            return d.getFullYear() === y && (mo === null || (d.getMonth() + 1) === mo) && (da === null || d.getDate() === da);
        });
    }

    async function onTimeFilterChange(target, level, val) {
        const f = target === 'flow' ? flowFilter : themeFilter;
        if (level === 'year') { f.year = val; f.month = ''; f.day = ''; }
        else if (level === 'month') { f.month = val; f.day = ''; }
        else f.day = val;
        populateTimeFilter(target);
        if (target === 'flow') await renderFlowStream(false); else await renderThemeFlowStream(false);
    }

    async function resetTimeFilter(target) {
        if (target === 'flow') { flowFilter = { year: '', month: '', day: '' }; populateTimeFilter('flow'); await renderFlowStream(true); }
        else { themeFilter = { year: '', month: '', day: '' }; populateTimeFilter('theme'); await renderThemeFlowStream(true); }
    }

    function getAppearanceDomIds(key) {
        if (key === 'flowAppearance') return { pane: 'mf-flow-stage', bgLayer: 'mf-flow-bg-layer', ovLayer: 'mf-flow-overlay-layer', zoomLabel: 'mf-flow-zoom-label', zoomTarget: 'mf-flow-stream-inner' };
        if (key === 'themeFlowAppearance') return { pane: 'mf-tf-stage', bgLayer: 'mf-tf-bg-layer', ovLayer: 'mf-tf-overlay-layer', zoomLabel: 'mf-tf-zoom-label', zoomTarget: 'mf-tf-stream-inner' };
        return { pane: 'mf-core-stage', bgLayer: 'mf-core-bg-layer', ovLayer: 'mf-core-overlay-layer', zoomLabel: 'mf-core-zoom-label', zoomTarget: 'mf-core-paper' };
    }

    async function applyPaneAppearance(key, overrideCfg = null) {
        const cfg = overrideCfg || mfUI[key], ids = getAppearanceDomIds(key);
        const pane = document.getElementById(ids.pane); if (!pane) return;
        pane.style.backgroundColor = cfg.bgColor || '#0f172a';
        pane.style.setProperty('--mf-bubble-bg', hexToRgba(cfg.bubbleColor || '#1e293b', cfg.bubbleOpacity ?? 0.92));
        pane.style.setProperty('--mf-text-color', cfg.textColor || '#f1f5f9');
        const bgLayer = document.getElementById(ids.bgLayer), ovLayer = document.getElementById(ids.ovLayer);
        if (bgLayer) { const url = await global.resolveMediaUrl(cfg.bgImage); bgLayer.style.backgroundImage = url ? `url('${url}')` : 'none'; }
        if (ovLayer) { ovLayer.style.backgroundColor = cfg.overlayColor || '#0f172a'; ovLayer.style.opacity = cfg.overlayOpacity ?? 0.35; }
        const zoom = Math.max(50, Math.min(200, cfg.zoom || 100));
        const zl = document.getElementById(ids.zoomLabel), zt = document.getElementById(ids.zoomTarget);
        if (zl) zl.innerText = zoom + '%';
        if (zt) zt.style.fontSize = (14 * (zoom / 100)) + 'px';
    }

    async function changeZoom(key, delta) { mfUI[key].zoom = Math.max(50, Math.min(200, (mfUI[key].zoom || 100) + delta)); await applyPaneAppearance(key); await saveMindflowUI(); }
    async function resetZoom(key) { mfUI[key].zoom = 100; await applyPaneAppearance(key); await saveMindflowUI(); }

    function openAppearanceModal(key) {
        activeAppearTarget = key; const cfg = mfUI[key]; appearBackup = MigrationEngine.deepClone(cfg); pendingAppearBgRef = cfg.bgImage || '';
        document.getElementById('mfa-modal-title').innerText = '🎨 ' + ({ flowAppearance: 'Giao diện Rootflow', themeFlowAppearance: 'Giao diện Theme Flow', themeCoreAppearance: 'Giao diện Core' }[key] || 'Giao diện');
        document.getElementById('mfa-bubble-label').innerText = key === 'themeCoreAppearance' ? 'Màu khung soạn thảo' : 'Màu khung tin nhắn';
        document.getElementById('mfa-bubble-op-label').innerText = key === 'themeCoreAppearance' ? 'Độ mờ khung soạn thảo' : 'Độ mờ khung tin nhắn';
        document.getElementById('mfa-bg-color').value = cfg.bgColor || '#0f172a';
        document.getElementById('mfa-ov-color').value = cfg.overlayColor || '#0f172a';
        document.getElementById('mfa-ov-opacity').value = cfg.overlayOpacity ?? 0.35;
        document.getElementById('mfa-ov-opacity-val').innerText = Math.round((cfg.overlayOpacity ?? 0.35) * 100) + '%';
        document.getElementById('mfa-bubble-color').value = cfg.bubbleColor || '#1e293b';
        document.getElementById('mfa-bubble-opacity').value = cfg.bubbleOpacity ?? 0.92;
        document.getElementById('mfa-bubble-opacity-val').innerText = Math.round((cfg.bubbleOpacity ?? 0.92) * 100) + '%';
        document.getElementById('mfa-text-color').value = cfg.textColor || '#f1f5f9';
        document.getElementById('mf-appearance-modal').style.display = 'flex';
    }

    async function previewAppearance() {
        if (!activeAppearTarget) return;
        const p = {
            bgColor: document.getElementById('mfa-bg-color').value, bgImage: pendingAppearBgRef,
            overlayColor: document.getElementById('mfa-ov-color').value, overlayOpacity: parseFloat(document.getElementById('mfa-ov-opacity').value),
            bubbleColor: document.getElementById('mfa-bubble-color').value, bubbleOpacity: parseFloat(document.getElementById('mfa-bubble-opacity').value),
            textColor: document.getElementById('mfa-text-color').value, zoom: mfUI[activeAppearTarget].zoom || 100
        };
        document.getElementById('mfa-ov-opacity-val').innerText = Math.round(p.overlayOpacity * 100) + '%';
        document.getElementById('mfa-bubble-opacity-val').innerText = Math.round(p.bubbleOpacity * 100) + '%';
        await applyPaneAppearance(activeAppearTarget, p);
    }

    function pickAppearanceBg() {
        const picker = document.getElementById('homeImagePicker');
        picker.onchange = async (e) => {
            const file = e.target.files[0]; picker.value = ''; if (!file) return;
            try { pendingAppearBgRef = 'media://' + (await global.resizeAndStoreImageFile(file, 1920, false)).mediaId; await previewAppearance(); global.showToast('Đã tải ảnh nền!'); }
            catch (err) { global.openModalAlert('Lỗi tải ảnh: ' + err.message); }
        };
        picker.click();
    }
    async function clearAppearanceBg() { pendingAppearBgRef = ''; await previewAppearance(); }
    async function cancelAppearanceModal() { if (activeAppearTarget && appearBackup) await applyPaneAppearance(activeAppearTarget, appearBackup); document.getElementById('mf-appearance-modal').style.display = 'none'; }
    async function saveAppearanceModal() {
        if (!activeAppearTarget) return;
        mfUI[activeAppearTarget] = {
            bgColor: document.getElementById('mfa-bg-color').value, bgImage: pendingAppearBgRef || '',
            overlayColor: document.getElementById('mfa-ov-color').value, overlayOpacity: parseFloat(document.getElementById('mfa-ov-opacity').value),
            bubbleColor: document.getElementById('mfa-bubble-color').value, bubbleOpacity: parseFloat(document.getElementById('mfa-bubble-opacity').value),
            textColor: document.getElementById('mfa-text-color').value, zoom: mfUI[activeAppearTarget].zoom || 100
        };
        await saveMindflowUI(); await applyPaneAppearance(activeAppearTarget);
        document.getElementById('mf-appearance-modal').style.display = 'none'; global.showToast('Đã lưu giao diện!');
    }

    async function buildMessageCardHTML(msg, source) {
        const isHl = Boolean(msg.highlighted), hasHistory = Array.isArray(msg.history) && msg.history.length > 0;
        const themeMap = new Map(mfThemes.map((t) => [t.id, t]));
        const themeBadges = (msg.themeIds || []).map((tid) => themeMap.get(tid)).filter((t) => t && !t.isSystemHighlight)
            .map((t) => `<span class="mf-theme-chip">#${global.escapeHtml(t.name)}</span>`).join('');

        let attachmentsHtml = '';
        if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
            const parts = await Promise.all(msg.attachments.map(async (att) => {
                if (att.kind === 'image') {
                    const url = await global.resolveMediaUrl('media://' + att.mediaId);
                    return url ? `<img class="mf-msg-img" src="${url}" alt="${global.escapeHtml(att.name || 'image')}" onclick="event.stopPropagation(); Mindflow.openImageLightbox('${att.mediaId}')">` : '';
                }
                return `<div class="mf-file-chip" onclick="event.stopPropagation(); Mindflow.downloadAttachment('${att.mediaId}', '${global.escapeHtml(att.name || 'file')}')"><span>📎 ${global.escapeHtml(att.name || 'Tệp')}</span><small>(${global.formatBytes(att.size || 0)}) ⬇</small></div>`;
            }));
            attachmentsHtml = `<div class="mf-msg-attachments">${parts.join('')}</div>`;
        }

        const linksHtml = (Array.isArray(msg.links) && msg.links.length > 0)
            ? `<div class="mf-msg-links">${msg.links.map((lk) => `<a class="mf-link-chip" href="${global.escapeHtml(lk.url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">🔗 ${global.escapeHtml(lk.label || lk.url)}</a>`).join('')}</div>`
            : '';

        const createdStr = formatDateTime(msg.createdAt || msg.timestamp), editedStr = formatDateTime(msg.timestamp || msg.createdAt);
        const timeTitle = hasHistory ? `Tạo gốc: ${createdStr} | Sửa lần cuối: ${editedStr}` : `Tạo lúc: ${createdStr}`;
        return `
            <div class="mf-msg-card ${isHl ? 'mf-highlighted' : ''}" data-msg-id="${msg.id}" data-source="${source}"
                 oncontextmenu="Mindflow.onMsgContextMenu(event, '${msg.id}', '${source}')"
                 ontouchstart="Mindflow.onMsgTouchStart(event, '${msg.id}', '${source}')"
                 ontouchmove="Mindflow.onMsgTouchMove(event)" ontouchend="Mindflow.onMsgTouchEnd()" ontouchcancel="Mindflow.onMsgTouchEnd()">
                <div class="mf-msg-header">
                    <div class="mf-msg-meta" title="${timeTitle}">
                        <span class="mf-msg-time">🕒 ${editedStr}</span>
                        ${hasHistory ? `<span class="mf-edited-tag" title="${timeTitle}">· đã sửa</span>` : ''}
                        ${isHl ? `<span class="mf-hl-badge">⭐ Highlight</span>` : ''}
                    </div>
                    <button class="mf-msg-dots-btn" title="Tùy chọn" onclick="event.stopPropagation(); Mindflow.openContextMenuAtEl(this, '${msg.id}', '${source}')">⋮</button>
                </div>
                ${msg.content ? `<div class="mf-msg-body">${linkifyText(msg.content)}</div>` : ''}
                ${attachmentsHtml}
                ${linksHtml}
                ${themeBadges ? `<div class="mf-msg-themes">${themeBadges}</div>` : ''}
            </div>
        `;
    }

    function updateJumpButton(scrollerId, btnId) {
        const sc = document.getElementById(scrollerId), btn = document.getElementById(btnId);
        if (!sc || !btn) return;
        btn.style.display = (sc.scrollHeight - sc.scrollTop - sc.clientHeight) > 260 ? 'flex' : 'none';
    }
    function scrollToLatest(target) {
        const sc = document.getElementById(target === 'flow' ? 'mf-flow-stream' : 'mf-tf-stream');
        if (sc) sc.scrollTo({ top: sc.scrollHeight, behavior: 'smooth' });
    }

    async function renderFlowStream(scrollToBottom = false) {
        const container = document.getElementById('mf-flow-stream-inner'), sc = document.getElementById('mf-flow-stream');
        if (!container) return;
        const filtered = applyCreatedAtFilter([...mfItems].sort((a, b) => (a.createdAt || a.timestamp || 0) - (b.createdAt || b.timestamp || 0)), flowFilter);
        document.getElementById('mf-flow-count-badge').innerText = `${filtered.length} tin`;
        if (filtered.length === 0) {
            container.innerHTML = `<div class="mf-empty-state">Chưa có tin nhắn nào trong phân khúc thời gian này.<br>Nhập nội dung bên dưới để bắt đầu Rootflow.</div>`;
            updateJumpButton('mf-flow-stream', 'mf-flow-jump-btn'); return;
        }
        const sliceStart = Math.max(0, filtered.length - flowDisplayLimit);
        const visible = filtered.slice(sliceStart);
        const prevH = sc ? sc.scrollHeight : 0, prevTop = sc ? sc.scrollTop : 0;
        const cards = await Promise.all(visible.map((m) => buildMessageCardHTML(m, 'flow')));
        container.innerHTML = (sliceStart > 0 ? `<div style="text-align:center; margin-bottom:10px;"><button onclick="Mindflow.loadMoreMessages('flow')">⬆ Tải thêm tin cũ hơn (còn ${sliceStart} tin)</button></div>` : '') + cards.join('');
        if (sc) {
            requestAnimationFrame(() => {
                if (scrollToBottom) sc.scrollTop = sc.scrollHeight;
                else if (prevH > 0 && prevTop < 120) sc.scrollTop = prevTop + (sc.scrollHeight - prevH);
                updateJumpButton('mf-flow-stream', 'mf-flow-jump-btn');
            });
        }
    }

    async function renderThemeFlowStream(scrollToBottom = false) {
        const container = document.getElementById('mf-tf-stream-inner'), sc = document.getElementById('mf-tf-stream');
        if (!container) return;
        const filtered = applyCreatedAtFilter([...getItemsForTarget('theme')].sort((a, b) => (a.createdAt || a.timestamp || 0) - (b.createdAt || b.timestamp || 0)), themeFilter);
        document.getElementById('mf-tf-count-badge').innerText = `${filtered.length} tin`;
        if (filtered.length === 0) {
            container.innerHTML = `<div class="mf-empty-state">Chưa có tin nhắn nào thuộc Theme này.<br>Gửi trực tiếp bên dưới (tự đồng bộ vào Rootflow) hoặc gắn Theme từ Rootflow.</div>`;
            updateJumpButton('mf-tf-stream', 'mf-tf-jump-btn'); return;
        }
        const sliceStart = Math.max(0, filtered.length - themeDisplayLimit);
        const visible = filtered.slice(sliceStart);
        const cards = await Promise.all(visible.map((m) => buildMessageCardHTML(m, 'theme')));
        container.innerHTML = (sliceStart > 0 ? `<div style="text-align:center; margin-bottom:10px;"><button onclick="Mindflow.loadMoreMessages('theme')">⬆ Tải thêm tin cũ hơn (còn ${sliceStart} tin)</button></div>` : '') + cards.join('');
        if (sc) {
            requestAnimationFrame(() => {
                if (scrollToBottom) sc.scrollTop = sc.scrollHeight;
                updateJumpButton('mf-tf-stream', 'mf-tf-jump-btn');
            });
        }
    }

    async function loadMoreMessages(target) {
        if (target === 'flow') { flowDisplayLimit += 100; await renderFlowStream(false); }
        else { themeDisplayLimit += 100; await renderThemeFlowStream(false); }
    }

    function getPendingArrays(target) {
        return target === 'flow'
            ? { atts: rootPendingAttachments, links: rootPendingLinks, barId: 'mf-pending-bar', inputId: 'mf-compose-input' }
            : { atts: themePendingAttachments, links: themePendingLinks, barId: 'mf-tf-pending-bar', inputId: 'mf-tf-compose-input' };
    }

    function renderPendingChips(target) {
        const { atts, links, barId } = getPendingArrays(target), box = document.getElementById(barId);
        if (!box) return;
        if (atts.length === 0 && links.length === 0) { box.style.display = 'none'; box.innerHTML = ''; return; }
        box.style.display = 'flex';
        box.innerHTML = atts.map((a, i) => `<span class="mf-pending-chip">${a.kind === 'image' ? '🖼' : '📎'} ${global.escapeHtml(a.name)} <button onclick="Mindflow.removePending('${target}', 'att', ${i})">✕</button></span>`).join('') +
            links.map((l, i) => `<span class="mf-pending-chip">🔗 ${global.escapeHtml(l.label || l.url)} <button onclick="Mindflow.removePending('${target}', 'link', ${i})">✕</button></span>`).join('');
    }
    function removePending(target, type, idx) { const p = getPendingArrays(target); if (type === 'att') p.atts.splice(idx, 1); else p.links.splice(idx, 1); renderPendingChips(target); }

    function pickComposerImage(target) {
        const picker = document.getElementById('imagePicker');
        picker.onchange = async (e) => {
            const file = e.target.files[0]; picker.value = ''; if (!file) return;
            try {
                const { mediaId } = await global.resizeAndStoreImageFile(file, 1600, true);
                getPendingArrays(target).atts.push({ id: 'att_' + Date.now(), mediaId, name: file.name || 'image.webp', mimeType: 'image/webp', size: file.size || 0, kind: 'image' });
                renderPendingChips(target);
            } catch (err) { global.openModalAlert('Lỗi đính kèm ảnh: ' + err.message); }
        };
        picker.click();
    }

    function pickComposerFile(target) {
        const picker = document.getElementById('mfFilePicker');
        picker.onchange = async (e) => {
            const file = e.target.files[0]; picker.value = ''; if (!file) return;
            try {
                const isImg = file.type && file.type.startsWith('image/');
                const mediaId = isImg ? (await global.resizeAndStoreImageFile(file, 1600, true)).mediaId : await MindGraphDB.putMedia(file, null, file.name);
                getPendingArrays(target).atts.push({ id: 'att_' + Date.now(), mediaId, name: file.name || 'file', mimeType: file.type || 'application/octet-stream', size: file.size || 0, kind: isImg ? 'image' : 'file' });
                renderPendingChips(target); global.showToast(`Đã đính kèm "${file.name}"`);
            } catch (err) { global.openModalAlert('Lỗi đính kèm tệp: ' + err.message); }
        };
        picker.click();
    }

    function promptComposerLink(target) {
        global.openModalPrompt('Nhập đường dẫn (Link URL):', 'https://', (url) => {
            if (!url || !url.trim()) return;
            const clean = /^https?:\/\//i.test(url.trim()) ? url.trim() : ('https://' + url.trim());
            getPendingArrays(target).links.push({ url: clean, label: clean.replace(/^https?:\/\//i, '').slice(0, 48) });
            renderPendingChips(target);
        });
    }

    async function sendMessage(target = 'flow') {
        const { atts, links, inputId } = getPendingArrays(target), input = document.getElementById(inputId);
        const text = (input.value || '').trim();
        if (!text && atts.length === 0 && links.length === 0) return;
        const now = Date.now();
        let themeIds = [], highlighted = false;
        if (target === 'theme' && activeThemeId) {
            const activeTh = mfThemes.find((t) => t.id === activeThemeId);
            if (activeTh) { themeIds = [activeTh.id]; if (activeTh.isSystemHighlight) highlighted = true; }
        }
        const msg = {
            id: 'mf_' + now + '_' + Math.random().toString(36).slice(2, 6), ouId: activeOuId, content: text,
            attachments: MigrationEngine.deepClone(atts), links: MigrationEngine.deepClone(links),
            themeIds, highlighted, createdAt: now, timestamp: now, updatedAt: now, history: []
        };
        await MindGraphDB.putMindflowItem(msg);
        mfItems.push(msg);
        input.value = ''; atts.length = 0; links.length = 0; renderPendingChips(target);
        if (target === 'flow') { populateTimeFilter('flow'); await renderFlowStream(true); }
        else { renderThemeSelector(); populateTimeFilter('theme'); await renderThemeFlowStream(true); }
    }

    async function openImageLightbox(mediaId) {
        const url = await global.resolveMediaUrl('media://' + mediaId);
        if (!url) return;
        document.getElementById('mf-lightbox-img').src = url;
        document.getElementById('mf-lightbox-modal').style.display = 'flex';
    }
    async function downloadAttachment(mediaId, filename) {
        const rec = await MindGraphDB.getMedia(mediaId);
        if (!rec || !rec.blob) { global.openModalAlert('Không tìm thấy tệp trong IndexedDB.'); return; }
        const url = URL.createObjectURL(rec.blob), a = document.createElement('a');
        a.href = url; a.download = filename || rec.name || 'attachment'; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    function showContextMenu(x, y, msgId, source) {
        const msg = mfItems.find((m) => m.id === msgId); if (!msg) return;
        ctxMsgId = msgId; ctxSource = source;
        const menu = document.getElementById('mf-context-menu');
        menu.innerHTML = source === 'theme'
            ? `<button onclick="Mindflow.openEditMsgModal()">✏️ Chỉnh sửa</button><button onclick="Mindflow.openHistoryModal()">🕘 Xem lịch sử chỉnh sửa (${(msg.history || []).length})</button>`
            : `<button onclick="Mindflow.openAddThemeModal()">🏷 Add theme</button><button onclick="Mindflow.toggleHighlightMsg()">${msg.highlighted ? '☆ Bỏ Highlight' : '⭐ Highlight'}</button><button onclick="Mindflow.openEditMsgModal()">✏️ Chỉnh sửa</button><button onclick="Mindflow.openHistoryModal()">🕘 Xem lịch sử chỉnh sửa (${(msg.history || []).length})</button>`;
        menu.style.display = 'flex';
        menu.style.left = Math.max(8, Math.min(x, window.innerWidth - (menu.offsetWidth || 210) - 12)) + 'px';
        menu.style.top = Math.max(8, Math.min(y, window.innerHeight - (menu.offsetHeight || 160) - 12)) + 'px';
    }
    function hideContextMenu() { const m = document.getElementById('mf-context-menu'); if (m) m.style.display = 'none'; }
    function openContextMenuAtEl(btnEl, msgId, source) { const r = btnEl.getBoundingClientRect(); showContextMenu(r.left - 150, r.bottom + 4, msgId, source); }
    function onMsgContextMenu(e, msgId, source) { e.preventDefault(); showContextMenu(e.clientX, e.clientY, msgId, source); }
    function onMsgTouchStart(e, msgId, source) {
        onMsgTouchEnd(); const t = e.touches && e.touches[0]; if (!t) return;
        touchStartX = t.clientX; touchStartY = t.clientY;
        longPressTimer = setTimeout(() => showContextMenu(touchStartX, touchStartY, msgId, source), 460);
    }
    function onMsgTouchMove(e) { if (!longPressTimer || !e.touches?.[0]) return; if (Math.abs(e.touches[0].clientX - touchStartX) > 10 || Math.abs(e.touches[0].clientY - touchStartY) > 10) onMsgTouchEnd(); }
    function onMsgTouchEnd() { if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; } }

    async function toggleHighlightMsg() {
        hideContextMenu();
        const msg = mfItems.find((m) => m.id === ctxMsgId); if (!msg) return;
        const hlId = getHighlightThemeId();
        msg.highlighted = !msg.highlighted;
        if (!Array.isArray(msg.themeIds)) msg.themeIds = [];
        if (msg.highlighted) { if (!msg.themeIds.includes(hlId)) msg.themeIds.push(hlId); }
        else msg.themeIds = msg.themeIds.filter((id) => id !== hlId);
        await MindGraphDB.putMindflowItem(msg);
        await renderFlowStream(false);
        global.showToast(msg.highlighted ? 'Đã Highlight & đồng bộ vào Theme Highlight!' : 'Đã bỏ Highlight.');
    }

    function openAddThemeModal() {
        hideContextMenu();
        const msg = mfItems.find((m) => m.id === ctxMsgId); if (!msg) return;
        addThemeMsgId = msg.id; renderAddThemeChecklist();
        document.getElementById('mf-new-theme-inline').value = '';
        document.getElementById('mf-add-theme-modal').style.display = 'flex';
    }
    function renderAddThemeChecklist() {
        const msg = mfItems.find((m) => m.id === addThemeMsgId); if (!msg) return;
        const list = document.getElementById('mf-add-theme-list'), userThemes = mfThemes.filter((t) => !t.isSystemHighlight);
        list.innerHTML = userThemes.length === 0
            ? `<p style="font-size:13px; opacity:0.7; margin:8px 0;">Chưa có Theme tùy chọn nào. Tạo mới bên dưới.</p>`
            : userThemes.map((t) => `<label class="mf-theme-check-row"><input type="checkbox" value="${t.id}" ${(msg.themeIds || []).includes(t.id) ? 'checked' : ''}><span>#${global.escapeHtml(t.name)}</span></label>`).join('');
    }
    async function createThemeInlineAndSelect() {
        const inp = document.getElementById('mf-new-theme-inline'), name = inp.value.trim(); if (!name) return;
        const now = Date.now(), th = { id: 'theme_' + now + '_' + Math.random().toString(36).slice(2,5), ouId: activeOuId, name, isSystemHighlight: false, coreTitle: name + ' — Core', coreContent: '', createdAt: now, updatedAt: now };
        await MindGraphDB.putMindflowTheme(th); mfThemes.push(th);
        const msg = mfItems.find((m) => m.id === addThemeMsgId);
        if (msg) { if (!Array.isArray(msg.themeIds)) msg.themeIds = []; msg.themeIds.push(th.id); await MindGraphDB.putMindflowItem(msg); }
        inp.value = ''; renderAddThemeChecklist(); await renderFlowStream(false); global.showToast(`Đã tạo Theme "${name}" & thêm tin!`);
    }
    async function saveAddThemeModal() {
        const msg = mfItems.find((m) => m.id === addThemeMsgId); if (!msg) return;
        const ids = Array.from(document.querySelectorAll('#mf-add-theme-list input[type="checkbox"]:checked')).map((cb) => cb.value);
        const hlId = getHighlightThemeId();
        if (msg.highlighted && !ids.includes(hlId)) ids.push(hlId);
        msg.themeIds = ids; await MindGraphDB.putMindflowItem(msg);
        document.getElementById('mf-add-theme-modal').style.display = 'none'; await renderFlowStream(false);
        global.showToast('Đã đồng bộ Theme cho tin nhắn!');
    }

    function openEditMsgModal() {
        hideContextMenu();
        const msg = mfItems.find((m) => m.id === ctxMsgId); if (!msg) return;
        editingMsgId = msg.id;
        document.getElementById('mf-edit-msg-textarea').value = msg.content || '';
        document.getElementById('mf-edit-msg-modal').style.display = 'flex';
    }
    async function saveEditMsgModal() {
        const msg = mfItems.find((m) => m.id === editingMsgId); if (!msg) return;
        const newContent = document.getElementById('mf-edit-msg-textarea').value.trim();
        if (newContent === (msg.content || '')) { document.getElementById('mf-edit-msg-modal').style.display = 'none'; return; }
        if (!Array.isArray(msg.history)) msg.history = [];
        msg.history.push({ content: msg.content || '', timestamp: msg.timestamp || msg.createdAt });
        const now = Date.now(); msg.content = newContent; msg.timestamp = now; msg.updatedAt = now;
        await MindGraphDB.putMindflowItem(msg);
        document.getElementById('mf-edit-msg-modal').style.display = 'none';
        if (currentSubView === 'flow') await renderFlowStream(false);
        else if (currentSubView === 'theme') await renderThemeFlowStream(false);
        global.showToast('Đã chỉnh sửa & đồng bộ Rootflow ↔ Theme!');
    }
    function openHistoryModal() {
        hideContextMenu();
        const msg = mfItems.find((m) => m.id === ctxMsgId); if (!msg) return;
        const hist = Array.isArray(msg.history) ? msg.history : [];
        let html = `<div class="mf-history-item current"><div class="mf-history-time">✅ Bản hiện tại · ${formatDateTime(msg.timestamp || msg.createdAt)}</div><div class="mf-history-sub">Tạo gốc lúc: ${formatDateTime(msg.createdAt || msg.timestamp)}</div><div class="mf-history-text">${global.escapeHtml(msg.content || '(Không có văn bản)')}</div></div>`;
        html += hist.length === 0 ? `<p style="text-align:center; opacity:0.7; font-size:13px; margin:14px 0;">Tin nhắn này chưa từng được chỉnh sửa.</p>`
            : [...hist].reverse().map((h, i) => `<div class="mf-history-item"><div class="mf-history-time">🕘 Bản trước #${hist.length - i} · ${formatDateTime(h.timestamp)}</div><div class="mf-history-text">${global.escapeHtml(h.content || '(Trống)')}</div></div>`).join('');
        document.getElementById('mf-history-list').innerHTML = html;
        document.getElementById('mf-history-modal').style.display = 'flex';
    }

    function renderThemeSelector() {
        const sel = document.getElementById('mf-theme-select'); if (!sel) return;
        sel.innerHTML = mfThemes.map((t) => {
            const c = t.isSystemHighlight ? mfItems.filter((m) => m.highlighted).length : mfItems.filter((m) => (m.themeIds || []).includes(t.id)).length;
            return `<option value="${t.id}">${t.isSystemHighlight ? '⭐ ' : '# '}${global.escapeHtml(t.name)} (${c})</option>`;
        }).join('');
        if (activeThemeId) sel.value = activeThemeId;
        const isSys = Boolean(mfThemes.find((t) => t.id === activeThemeId)?.isSystemHighlight);
        document.getElementById('mf-btn-rename-theme').disabled = isSys;
        document.getElementById('mf-btn-delete-theme').disabled = isSys;
    }

    async function openTheme(themeId) {
        await flushSave();
        const theme = mfThemes.find((t) => t.id === themeId) || mfThemes[0]; if (!theme) return;
        activeThemeId = theme.id; themeFilter = { year: '', month: '', day: '' }; themeDisplayLimit = 100;
        renderThemeSelector(); populateTimeFilter('theme'); await renderThemeFlowStream(true);
        const tfInp = document.getElementById('mf-tf-compose-input');
        if (tfInp) tfInp.placeholder = theme.isSystemHighlight ? 'Gửi tin trực tiếp vào Highlight (tự đồng bộ Rootflow)...' : `Gửi tin trực tiếp vào #${theme.name} (tự đồng bộ Rootflow)...`;
        document.getElementById('mf-core-title').value = theme.coreTitle || (theme.name + ' — Core');
        const coreEditor = document.getElementById('mf-core-editor');
        coreEditor.innerHTML = await global.hydrateEditorHTML(theme.coreContent || '');
        if (global.RichImageTools) global.RichImageTools.attachImageSelection(coreEditor, () => scheduleCoreAutoSave());
        setCoreSaveBadge(false);
    }

    function createTheme() {
        global.openModalPrompt('Tên Theme mới:', '', async (name) => {
            if (!name || !name.trim()) return;
            const now = Date.now(), th = { id: 'theme_' + now + '_' + Math.random().toString(36).slice(2,5), ouId: activeOuId, name: name.trim(), isSystemHighlight: false, coreTitle: name.trim() + ' — Core', coreContent: '', createdAt: now, updatedAt: now };
            await MindGraphDB.putMindflowTheme(th); mfThemes.push(th); await openTheme(th.id); global.showToast(`Đã tạo Theme "${th.name}"!`);
        });
    }
    function renameCurrentTheme() {
        const th = mfThemes.find((t) => t.id === activeThemeId); if (!th || th.isSystemHighlight) return;
        global.openModalPrompt('Đổi tên Theme:', th.name, async (name) => { if (!name || !name.trim()) return; th.name = name.trim(); th.updatedAt = Date.now(); await MindGraphDB.putMindflowTheme(th); renderThemeSelector(); });
    }
    function deleteCurrentTheme() {
        const th = mfThemes.find((t) => t.id === activeThemeId); if (!th || th.isSystemHighlight) return;
        global.openModalConfirm(`Xóa Theme "${th.name}" và nội dung Core của nó? (Các tin nhắn gốc bên Rootflow vẫn giữ nguyên)`, async (ok) => {
            if (!ok) return;
            await MindGraphDB.deleteMindflowTheme(th.id);
            for (const m of mfItems) { if (Array.isArray(m.themeIds) && m.themeIds.includes(th.id)) { m.themeIds = m.themeIds.filter((id) => id !== th.id); await MindGraphDB.putMindflowItem(m); } }
            mfThemes = mfThemes.filter((t) => t.id !== th.id); await openTheme(mfThemes[0]?.id); global.showToast('Đã xóa Theme!');
        });
    }

    function updateSplitPaneVisibility() {
        const l = document.getElementById('mf-theme-flow-pane'), r = document.getElementById('mf-theme-core-pane'), rz = document.getElementById('mf-theme-resizer');
        const lr = document.getElementById('mf-restore-tf-btn'), rr = document.getElementById('mf-restore-core-btn');
        if (!l || !r) return;
        const vert = isVerticalThemeLayout();
        l.style.display = themeFlowCollapsed ? 'none' : 'flex';
        r.style.display = themeCoreCollapsed ? 'none' : 'flex';
        rz.style.display = (!themeFlowCollapsed && !themeCoreCollapsed) ? 'flex' : 'none';
        lr.style.display = themeFlowCollapsed ? 'flex' : 'none';
        rr.style.display = themeCoreCollapsed ? 'flex' : 'none';
        if (vert) {
            l.style.width = '100%'; r.style.width = '100%';
            if (!themeFlowCollapsed && themeCoreCollapsed) l.style.height = '100%';
            else if (themeFlowCollapsed && !themeCoreCollapsed) r.style.height = '100%';
            else { const p = parseFloat(l.dataset.splitVPct) || 50; l.style.height = p + '%'; r.style.height = (100 - p) + '%'; }
        } else {
            l.style.height = '100%'; r.style.height = '100%';
            if (!themeFlowCollapsed && themeCoreCollapsed) l.style.width = '100%';
            else if (themeFlowCollapsed && !themeCoreCollapsed) r.style.width = '100%';
            else { const p = parseFloat(l.dataset.splitPct) || 50; l.style.width = p + '%'; r.style.width = (100 - p) + '%'; }
        }
    }

    function toggleThemePane(side, show) {
        if (side === 'flow') { if (!show && themeCoreCollapsed) { global.showToast('Không thể đóng cùng lúc cả 2 khung!'); return; } themeFlowCollapsed = !show; }
        else { if (!show && themeFlowCollapsed) { global.showToast('Không thể đóng cùng lúc cả 2 khung!'); return; } themeCoreCollapsed = !show; }
        updateSplitPaneVisibility();
    }
    function toggleFilterBar(target) { document.getElementById(target === 'flow' ? 'mf-flow-filter-bar' : 'mf-tf-filter-bar')?.classList.toggle('filter-collapsed-mobile'); }

    function setCoreSaveBadge(dirty) {
        themeCoreDirty = dirty; const b = document.getElementById('mf-core-save-badge'); if (!b) return;
        b.className = 'save-badge ' + (dirty ? 'dirty' : 'saved'); b.innerText = dirty ? '● Chưa lưu' : '✓ Đã lưu';
    }
    function scheduleCoreAutoSave() { if (!activeThemeId) return; setCoreSaveBadge(true); if (themeCoreSaveTimer) clearTimeout(themeCoreSaveTimer); themeCoreSaveTimer = setTimeout(() => saveThemeCore(true), 700); }
    async function saveThemeCore(silent = false) {
        if (!activeThemeId) return;
        if (themeCoreSaveTimer) { clearTimeout(themeCoreSaveTimer); themeCoreSaveTimer = null; }
        const th = mfThemes.find((t) => t.id === activeThemeId); if (!th) return;
        th.coreTitle = document.getElementById('mf-core-title').value.trim() || (th.name + ' — Core');
        th.coreContent = global.serializeEditorHTML(document.getElementById('mf-core-editor').innerHTML);
        th.updatedAt = Date.now(); await MindGraphDB.putMindflowTheme(th); setCoreSaveBadge(false);
        if (!silent) global.showToast('Đã lưu nội dung Core!');
    }
    function coreExecCmd(cmd, val = null) { document.getElementById('mf-core-editor').focus(); document.execCommand(cmd, false, val); scheduleCoreAutoSave(); }
    function saveCoreSelection() { const sel = window.getSelection(); if (sel.rangeCount > 0) coreSavedRange = sel.getRangeAt(0); }
    function restoreCoreSelection() { document.getElementById('mf-core-editor').focus(); if (coreSavedRange) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(coreSavedRange); } }
    function coreInsertLink() { saveCoreSelection(); global.openModalPrompt('Nhập đường dẫn (URL):', 'https://', (url) => { if (url && url.trim()) { restoreCoreSelection(); document.execCommand('createLink', false, url.trim()); scheduleCoreAutoSave(); } }); }
    function coreInsertImage() {
        saveCoreSelection(); const picker = document.getElementById('imagePicker');
        picker.onchange = async (e) => {
            const file = e.target.files[0]; picker.value = ''; if (!file) return;
            try { const { mediaId, blobUrl } = await global.resizeAndStoreImageFile(file, 1400, true); restoreCoreSelection(); document.execCommand('insertHTML', false, `<img src="${blobUrl}" data-media-id="${mediaId}" style="width:80%; max-width:100%; display:block; margin:8px auto;" alt="image">`); scheduleCoreAutoSave(); }
            catch (err) { global.openModalAlert('Lỗi chèn ảnh: ' + err.message); }
        };
        picker.click();
    }
    async function exportThemeCore(format) {
        await saveThemeCore(true);
        const title = document.getElementById('mf-core-title').value.trim() || 'Mindflow_Core';
        const html = global.serializeEditorHTML(document.getElementById('mf-core-editor').innerHTML);
        try {
            if (format === 'docx') { global.showToast('Đang xuất .docx...'); await DocxUtils.exportDocx(title, html); global.showToast('Đã xuất .docx!'); }
            else if (format === 'txt') { DocxUtils.exportTxt(title, html); global.showToast('Đã xuất .txt!'); }
            else if (format === 'pdf') await DocxUtils.exportPdfPrint(title, html);
        } catch (err) { global.openModalAlert('Lỗi xuất Core: ' + err.message); }
    }
    function triggerImportCore() { const inp = document.getElementById('mfCoreImportInput'); inp.value = ''; inp.click(); }
    async function handleImportCore(e) {
        const file = e.target.files[0]; e.target.value = ''; if (!file) return;
        try {
            const { title, html } = await DocxUtils.importDocumentFile(file);
            global.openModalConfirm(`Nhập "${file.name}" sẽ thay thế nội dung Core hiện tại. Tiếp tục?`, async (ok) => {
                if (!ok) return;
                if (title) document.getElementById('mf-core-title').value = title;
                document.getElementById('mf-core-editor').innerHTML = await global.hydrateEditorHTML(html);
                await saveThemeCore(false);
            });
        } catch (err) { global.openModalAlert('Không thể nhập file:\n' + err.message); }
    }

    let eventsBound = false;
    function bindEventsOnce() {
        if (eventsBound) return;
        eventsBound = true;
        document.addEventListener('click', () => hideContextMenu());
        document.getElementById('mf-flow-stream')?.addEventListener('scroll', () => updateJumpButton('mf-flow-stream', 'mf-flow-jump-btn'), { passive: true });
        document.getElementById('mf-tf-stream')?.addEventListener('scroll', () => updateJumpButton('mf-tf-stream', 'mf-tf-jump-btn'), { passive: true });

        [['mf-compose-input', 'flow'], ['mf-tf-compose-input', 'theme']].forEach(([elId, target]) => {
            const inp = document.getElementById(elId); if (!inp) return;
            inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(target); } });
            inp.addEventListener('paste', async (e) => {
                for (const item of (e.clipboardData?.items || [])) {
                    if (item.type && item.type.startsWith('image/')) {
                        e.preventDefault(); const file = item.getAsFile(); if (!file) return;
                        try {
                            const { mediaId } = await global.resizeAndStoreImageFile(file, 1600, true);
                            getPendingArrays(target).atts.push({ id: 'att_' + Date.now(), mediaId, name: 'pasted_image.webp', mimeType: 'image/webp', size: file.size || 0, kind: 'image' });
                            renderPendingChips(target); global.showToast('Đã đính kèm ảnh từ Clipboard!');
                        } catch (_) {}
                        return;
                    }
                }
            });
        });

        [['mf-flow-stage', 'flowAppearance'], ['mf-tf-stage', 'themeFlowAppearance'], ['mf-core-stage', 'themeCoreAppearance']].forEach(([elId, key]) => {
            document.getElementById(elId)?.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); changeZoom(key, e.deltaY > 0 ? -10 : 10); } }, { passive: false });
        });

        const rz = document.getElementById('mf-theme-resizer'), wrap = document.getElementById('mf-theme-split');
        let resizing = false;
        if (rz && wrap) {
            rz.style.touchAction = 'none';
            rz.addEventListener('pointerdown', (e) => { resizing = true; rz.setPointerCapture?.(e.pointerId); rz.classList.add('active'); e.preventDefault(); });
            rz.addEventListener('pointermove', (e) => {
                if (!resizing) return;
                const rect = wrap.getBoundingClientRect(), l = document.getElementById('mf-theme-flow-pane'), r = document.getElementById('mf-theme-core-pane');
                if (isVerticalThemeLayout()) { const p = Math.max(20, Math.min(80, ((e.clientY - rect.top) / rect.height) * 100)); l.dataset.splitVPct = p; l.style.height = p + '%'; r.style.height = (100 - p) + '%'; }
                else { const p = Math.max(22, Math.min(78, ((e.clientX - rect.left) / rect.width) * 100)); l.dataset.splitPct = p; l.style.width = p + '%'; r.style.width = (100 - p) + '%'; }
            });
            const stop = () => { if (!resizing) return; resizing = false; rz.classList.remove('active'); };
            rz.addEventListener('pointerup', stop); rz.addEventListener('pointercancel', stop);
        }
        window.addEventListener('resize', () => { if (currentSubView === 'theme') updateSplitPaneVisibility(); });

        document.getElementById('mf-core-editor')?.addEventListener('paste', async (e) => {
            for (const item of (e.clipboardData?.items || [])) {
                if (item.type && item.type.startsWith('image/')) {
                    e.preventDefault(); saveCoreSelection(); const file = item.getAsFile(); if (!file) return;
                    try { const { mediaId, blobUrl } = await global.resizeAndStoreImageFile(file, 1400, true); restoreCoreSelection(); document.execCommand('insertHTML', false, `<img src="${blobUrl}" data-media-id="${mediaId}" style="width:80%; max-width:100%; display:block; margin:8px auto;" alt="image">`); scheduleCoreAutoSave(); } catch (_) {}
                    return;
                }
            }
        });
    }

    global.Mindflow = {
        onEnter, flushSave, switchSubView, openLandingNoteModal, saveLandingNoteModal,
        onTimeFilterChange, resetTimeFilter, toggleFilterBar, changeZoom, resetZoom,
        openAppearanceModal, previewAppearance, pickAppearanceBg, clearAppearanceBg, cancelAppearanceModal, saveAppearanceModal,
        loadMoreMessages, scrollToLatest, pickComposerImage, pickComposerFile, promptComposerLink, removePending, sendMessage,
        openImageLightbox, downloadAttachment, openContextMenuAtEl, onMsgContextMenu, onMsgTouchStart, onMsgTouchMove, onMsgTouchEnd,
        toggleHighlightMsg, openAddThemeModal, createThemeInlineAndSelect, saveAddThemeModal,
        openEditMsgModal, saveEditMsgModal, openHistoryModal,
        openTheme, createTheme, renameCurrentTheme, deleteCurrentTheme, toggleThemePane,
        scheduleCoreAutoSave, saveThemeCore, coreExecCmd, coreInsertLink, coreInsertImage,
        exportThemeCore, triggerImportCore, handleImportCore
    };
})(window);
