/* mindflow.js - Chuyên mục Mindflow (Landing + Rootflow + Theme đồng bộ 2 chiều) */
(function (global) {
    let activeOuId = null, currentSubView = 'landing';
    let mfItems = [], mfThemes = [], mfUI = MigrationEngine.createDefaultMindflowUI();

    let flowFilter = { year: '', month: '', day: '' }, flowDisplayLimit = 100;
    let rootPendingAttachments = [], rootPendingLinks = [], rootPendingStickers = [];

    let activeThemeId = null, themeFilter = { year: '', month: '', day: '' }, themeDisplayLimit = 100;
    let themePendingAttachments = [], themePendingLinks = [], themePendingStickers = [];
    let themeFlowCollapsed = false, themeCoreCollapsed = false, themeCoreDirty = false, themeCoreSaveTimer = null, coreSavedRange = null;
    let expandedComponentIds = new Set(), activeCoreCompId = null;
    let flowFilterVisible = false, themeFilterVisible = false, coreFormatBarVisible = false;
    let flowSearchVisible = false, themeSearchVisible = false;
    let flowSearchQuery = '', themeSearchQuery = '';
    let flowSearchMatchIds = [], themeSearchMatchIds = [];
    let flowSearchIdx = -1, themeSearchIdx = -1;
    let searchDebounceTimer = null;
    let rootPendingReply = null, themePendingReply = null;

    let ctxMsgId = null, ctxSource = 'flow', longPressTimer = null, touchStartX = 0, touchStartY = 0;
    let isBulkSelectMode = false, bulkSelectTarget = 'flow', selectedMsgIds = new Set(), bulkModalMode = 'add';
    let composeResizeRaf = null;

    const FLOW_DRAFTS_LS_KEY = 'MINDHUB_FLOW_DRAFTS_V1';
    // Nạp đồng bộ ngay từ localStorage lúc khởi tạo module -> KHÔNG BAO GIỜ ghi đè rỗng {}!
    let flowDrafts = (() => {
        try {
            const raw = localStorage.getItem(FLOW_DRAFTS_LS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') return parsed;
            }
        } catch (_) {}
        return {};
    })();
    let draftsDbMerged = false;
    let draftsLsDirty = false;
    let draftsDbDirty = false;
    let draftLsTimer = null;
    let draftDbTimer = null;
    let lastCaretPos = { flow: null, theme: null };

    function isTouchDevice() {
        return (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
            || /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent || '');
    }

    function getDraftKey(target) {
        if (!activeOuId) return null;
        if (target === 'flow') return `flow:${activeOuId}`;
        if (target === 'theme' && activeThemeId) return `theme:${activeOuId}:${activeThemeId}`;
        return null;
    }

    async function loadFlowDraftsOnce() {
        if (draftsDbMerged) return;
        draftsDbMerged = true;
        try {
            const dbDrafts = await MindGraphDB.getSetting('flowDrafts', null);
            if (dbDrafts && typeof dbDrafts === 'object') {
                Object.keys(dbDrafts).forEach((k) => {
                    if (flowDrafts[k] === undefined && typeof dbDrafts[k] === 'string' && dbDrafts[k]) {
                        flowDrafts[k] = dbDrafts[k];
                    }
                });
            }
        } catch (_) {}
    }

    function getComposerEl(target) {
        return document.getElementById(target === 'flow' ? 'mf-compose-input' : 'mf-tf-compose-input');
    }

    // CHỈ lưu nháp vào đúng khóa đã gắn trên phần tử <textarea> (inp.dataset.draftKey)
    // -> Tuyệt đối không bao giờ rò rỉ nháp từ Flow/Theme/OU này sang Flow/Theme/OU khác!
    function syncComposerByBoundKey(target) {
        const inp = getComposerEl(target);
        if (!inp) return;
        const boundKey = inp.dataset.draftKey || '';
        if (!boundKey) return;
        const val = inp.value || '';
        if ((flowDrafts[boundKey] || '') !== val) {
            if (val) flowDrafts[boundKey] = val;
            else delete flowDrafts[boundKey];
            draftsLsDirty = true;
            draftsDbDirty = true;
        }
    }

    function detachComposerDraft(target) {
        const inp = getComposerEl(target);
        if (!inp) return;
        syncComposerByBoundKey(target);
        inp.dataset.draftKey = '';
        inp.value = '';
        inp.style.height = '';
        inp.style.overflowY = 'hidden';
        lastCaretPos[target] = 0;
    }

    function syncVisibleComposerToDraftObj() {
        syncComposerByBoundKey('flow');
        syncComposerByBoundKey('theme');
    }

    function persistFlowDraftsNow(syncOnly = false, force = false) {
        if (draftLsTimer) { clearTimeout(draftLsTimer); draftLsTimer = null; }
        if (!syncOnly && draftDbTimer) { clearTimeout(draftDbTimer); draftDbTimer = null; }

        if (draftsLsDirty || force) {
            try { localStorage.setItem(FLOW_DRAFTS_LS_KEY, JSON.stringify(flowDrafts)); } catch (_) {}
            draftsLsDirty = false;
        }
        if (!syncOnly && (draftsDbDirty || force)) {
            draftsDbDirty = false;
            MindGraphDB.runWithoutDirtyNotify(() => MindGraphDB.setSetting('flowDrafts', flowDrafts)).catch(() => {});
        }
    }

    function schedulePersistFlowDrafts() {
        draftsLsDirty = true;
        draftsDbDirty = true;
        if (draftLsTimer) clearTimeout(draftLsTimer);
        draftLsTimer = setTimeout(() => {
            draftLsTimer = null;
            persistFlowDraftsNow(true);
        }, 350);
        if (draftDbTimer) clearTimeout(draftDbTimer);
        draftDbTimer = setTimeout(() => {
            draftDbTimer = null;
            persistFlowDraftsNow(false);
        }, 1500);
    }

    function updateDraftFromComposer(target, inputEl) {
        if (!inputEl) return;
        const key = inputEl.dataset.draftKey || '';
        if (!key) return;
        const val = inputEl.value || '';
        if ((flowDrafts[key] || '') === val) return;
        if (val) flowDrafts[key] = val;
        else delete flowDrafts[key];
        schedulePersistFlowDrafts();
    }

    function restoreDraftToComposer(target) {
        const inp = getComposerEl(target);
        if (!inp) return;
        const newKey = getDraftKey(target) || '';
        // Nếu ô đang giữ khóa cũ khác khóa mới -> lưu nốt khóa cũ trước khi đổi khóa
        if (inp.dataset.draftKey && inp.dataset.draftKey !== newKey) {
            syncComposerByBoundKey(target);
        }
        inp.dataset.draftKey = newKey;
        const draftText = (newKey && typeof flowDrafts[newKey] === 'string') ? flowDrafts[newKey] : '';
        inp.value = draftText;
        lastCaretPos[target] = draftText.length;
        if (draftText) scheduleAutoResizeCompose(inp);
        else { inp.style.height = ''; inp.style.overflowY = 'hidden'; }
    }

    function clearDraftForTarget(target) {
        const inp = getComposerEl(target);
        const key = (inp && inp.dataset.draftKey) ? inp.dataset.draftKey : getDraftKey(target);
        if (!key) return;
        if (flowDrafts[key] !== undefined) {
            delete flowDrafts[key];
            draftsLsDirty = true;
            draftsDbDirty = true;
            persistFlowDraftsNow(false, true);
        }
    }

    function deleteDraftByKey(key) {
        if (!key) return;
        if (flowDrafts[key] !== undefined) {
            delete flowDrafts[key];
            draftsLsDirty = true;
            draftsDbDirty = true;
            persistFlowDraftsNow(false, true);
        }
    }

    // Đăng ký sớm ngay khi nạp file (bắt cả trước khi người dùng mở Mindflow lần 2)
    window.addEventListener('pagehide', () => { syncVisibleComposerToDraftObj(); persistFlowDraftsNow(true); });
    window.addEventListener('beforeunload', () => { syncVisibleComposerToDraftObj(); persistFlowDraftsNow(true); });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            syncVisibleComposerToDraftObj();
            persistFlowDraftsNow(true);
        }
    });

    // Chèn shortcode :code: vào đúng vị trí con trỏ của <textarea>
    function insertStickerShortcode(target, stickerRec) {
        if (!stickerRec || !stickerRec.code) return;
        const inp = document.getElementById(target === 'flow' ? 'mf-compose-input' : 'mf-tf-compose-input');
        if (!inp) return;
        const val = inp.value || '';
        let start = (typeof inp.selectionStart === 'number' && document.activeElement === inp)
            ? inp.selectionStart
            : (lastCaretPos[target] !== null ? Math.min(lastCaretPos[target], val.length) : val.length);
        let end = (typeof inp.selectionEnd === 'number' && document.activeElement === inp)
            ? inp.selectionEnd
            : start;

        const before = val.slice(0, start);
        const after = val.slice(end);
        const needSpaceBefore = before.length > 0 && !/[\s\n]$/.test(before);
        const needSpaceAfter = after.length > 0 && !/^[\s\n.,;!?)]/.test(after);
        const insertStr = `${needSpaceBefore ? ' ' : ''}:${stickerRec.code}:${needSpaceAfter ? ' ' : ' '}`;

        if (typeof inp.setRangeText === 'function') {
            inp.setRangeText(insertStr, start, end, 'end');
        } else {
            inp.value = before + insertStr + after;
        }
        const nextPos = start + insertStr.length;
        lastCaretPos[target] = nextPos;
        try { inp.setSelectionRange(nextPos, nextPos); } catch (_) {}

        updateDraftFromComposer(target, inp);
        scheduleAutoResizeCompose(inp);
        global.showToast(`Đã chèn :${stickerRec.code}: — bấm ➤ để gửi`);
    }

    let editingMsgId = null, addThemeMsgId = null, editingLandingNoteIdx = null;
    let activeAppearTarget = null, appearBackup = null, pendingAppearBgRef = '';
    let activeLightboxMediaId = null, activeLightboxName = '';


    function autoResizeComposeEl(el) {
        if (!el) return;
        if (!el.value) {
            el.style.height = '';
            el.style.overflowY = 'hidden';
            return;
        }
        if (!el.dataset.maxH) {
            const cs = getComputedStyle(el);
            const lh = parseFloat(cs.lineHeight) || ((parseFloat(cs.fontSize) || 14) * 1.45);
            const padV = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
            const borderV = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
            el.dataset.maxH = String(Math.ceil(lh * 5 + padV + borderV));
        }
        const maxH = parseFloat(el.dataset.maxH) || 122;
        el.style.height = 'auto';
        const sh = el.scrollHeight;
        if (sh >= maxH) {
            el.style.height = maxH + 'px';
            el.style.overflowY = 'auto';
        } else {
            el.style.height = sh + 'px';
            el.style.overflowY = 'hidden';
        }
    }

    function scheduleAutoResizeCompose(el) {
        if (!el) return;
        if (!el.value) {
            el.style.height = '';
            el.style.overflowY = 'hidden';
            return;
        }
        if (composeResizeRaf) cancelAnimationFrame(composeResizeRaf);
        composeResizeRaf = requestAnimationFrame(() => {
            composeResizeRaf = null;
            autoResizeComposeEl(el);
        });
    }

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
            hl = { id: hlId, ouId: activeOuId, name: 'Highlight', isSystemHighlight: true, aliases: [], coreTitle: 'Highlight — Core', coreComponents: [], coreContent: '', createdAt: now, updatedAt: now };
            await MindGraphDB.putMindflowTheme(hl); mfThemes.unshift(hl);
        }
        return hl;
    }

    async function flushSave() {
        syncVisibleComposerToDraftObj();
        persistFlowDraftsNow(false);
        if (themeCoreDirty && activeThemeId) await saveThemeCore(true);
    }

    async function onEnter(ouId) {
        await loadFlowDraftsOnce();
        detachComposerDraft('flow');
        detachComposerDraft('theme');
        await flushSave(); hideContextMenu(); exitBulkSelectMode(true); if (global.Stickers) global.Stickers.closePicker(); if (global.AudioVault) { global.AudioVault.closeAudioMenu(); global.AudioVault.stopActivePlayback(); }
        activeOuId = ouId; flowFilter = { year: '', month: '', day: '' }; themeFilter = { year: '', month: '', day: '' };
        flowDisplayLimit = 100; themeDisplayLimit = 100;
        rootPendingAttachments = []; rootPendingLinks = []; rootPendingStickers = []; themePendingAttachments = []; themePendingLinks = []; themePendingStickers = [];
        rootPendingReply = null; themePendingReply = null;
        flowSearchQuery = ''; themeSearchQuery = ''; flowSearchMatchIds = []; themeSearchMatchIds = []; flowSearchIdx = -1; themeSearchIdx = -1;
        renderReplyBar('flow'); renderReplyBar('theme');
        const ou = await MindGraphDB.getOU(ouId); if (!ou) return;
        const badge = document.getElementById('mf-ou-badge'); if (badge) badge.innerText = ou.name;
        await loadFlowDraftsOnce();
        mfUI = MigrationEngine.normalizeMindflowUI(ou.mindflowUI);
        mfItems = await MindGraphDB.getMindflowItemsByOU(ouId);
        mfThemes = await MindGraphDB.getMindflowThemesByOU(ouId);
        for (const th of mfThemes) {
            const hadLegacy = !Array.isArray(th.coreComponents) && MigrationEngine.hasMeaningfulHtml(th.coreContent);
            th.coreComponents = MigrationEngine.normalizeCoreComponents(th);
            th.aliases = MigrationEngine.normalizeThemeAliases(th.aliases);
            if (hadLegacy) {
                th.coreContent = '';
                await MindGraphDB.putMindflowTheme(th);
            }
        }
        await ensureHighlightTheme();
        mfThemes.sort((a, b) => (a.isSystemHighlight ? -1 : b.isSystemHighlight ? 1 : (a.createdAt || 0) - (b.createdAt || 0)));
        activeThemeId = mfThemes[0]?.id || null;
        bindEventsOnce();
        await switchSubView('landing', true);
    }

    async function switchSubView(sub, fromHistory = false, targetThemeId = null) {
        if (!fromHistory && currentSubView !== sub && typeof global.pushCurrentStateToHistory === 'function') {
            global.pushCurrentStateToHistory();
        }
        detachComposerDraft('flow');
        detachComposerDraft('theme');
        await flushSave(); hideContextMenu(); exitBulkSelectMode(true); if (global.Stickers) global.Stickers.closePicker(); if (global.AudioVault) { global.AudioVault.closeAudioMenu(); global.AudioVault.stopActivePlayback(); }
        if (global.RichImageTools) global.RichImageTools.deselectRichImage();
        currentSubView = sub;

        document.getElementById('mf-landing-view').style.display = sub === 'landing' ? 'flex' : 'none';
        document.getElementById('mf-flow-view').style.display = sub === 'flow' ? 'flex' : 'none';
        document.getElementById('mf-theme-view').style.display = sub === 'theme' ? 'flex' : 'none';

        const subTitle = document.getElementById('mf-header-title');
        const themeSel = document.getElementById('mf-theme-select');
        const coreCtrls = document.getElementById('mf-header-core-controls');
        if (subTitle) {
            subTitle.style.display = sub === 'theme' ? 'none' : 'block';
            subTitle.innerText = sub === 'landing' ? '🌊 Mindflow' : '💬 Rootflow';
        }
        if (themeSel) themeSel.style.display = sub === 'theme' ? 'inline-block' : 'none';
        if (coreCtrls) coreCtrls.style.display = sub === 'theme' ? 'inline-flex' : 'none';
        if (typeof global.updateNavButtonsUI === 'function') global.updateNavButtonsUI();
        if (typeof global.saveLastSessionNow === 'function') global.saveLastSessionNow();

        if (sub === 'landing') renderLanding();
        else if (sub === 'flow') {
            await applyPaneAppearance('flowAppearance');
            populateTimeFilter('flow');
            await renderFlowStream(true);
            restoreDraftToComposer('flow');
            renderPendingChips('flow');
        } else if (sub === 'theme') {
            renderThemeSelector();
            await applyPaneAppearance('themeFlowAppearance');
            await applyPaneAppearance('themeCoreAppearance');
            updateSplitPaneVisibility();
            await openTheme(targetThemeId || activeThemeId || mfThemes[0]?.id, true);
            renderPendingChips('theme');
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


    /* ==============================================
       TÌM KIẾM TIN NHẮN THEO TỪ KHÓA (HỖ TRỢ TIẾNG VIỆT CÓ/KHÔNG DẤU)
       ============================================== */
    function stripDiacriticsLower(str) {
        return String(str || '')
            .replace(/đ/g, 'd').replace(/Đ/g, 'd')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
    }

    function prepareSearchSpec(rawQuery) {
        const trimmed = String(rawQuery || '').trim();
        if (!trimmed) return null;
        const lower = trimmed.toLowerCase();
        const stripped = stripDiacriticsLower(trimmed);
        // Nếu người dùng gõ có dấu -> khớp đúng dấu (không phân biệt hoa/thường); gõ không dấu -> khớp cả có dấu lẫn không dấu
        const accentSensitive = lower !== stripped;
        return {
            raw: trimmed,
            needle: accentSensitive ? lower : stripped,
            accentSensitive
        };
    }

    function messageMatchesSearch(msg, spec) {
        if (!spec) return true;
        const parts = [];
        if (msg.content) parts.push(msg.content);
        if (Array.isArray(msg.attachments)) {
            msg.attachments.forEach((a) => { if (a && a.name) parts.push(a.name); });
        }
        if (Array.isArray(msg.links)) {
            msg.links.forEach((lk) => {
                if (lk && lk.label) parts.push(lk.label);
                if (lk && lk.url) parts.push(lk.url);
            });
        }
        if (Array.isArray(msg.stickers)) {
            msg.stickers.forEach((st) => { if (st && st.name) parts.push(st.name); });
        }
        if (Array.isArray(msg.inlineStickers)) {
            msg.inlineStickers.forEach((st) => {
                if (st && st.name) parts.push(st.name);
                if (st && st.code) parts.push(st.code);
            });
        }
        const hay = parts.join('\n');
        if (!hay) return false;
        const normHay = spec.accentSensitive ? hay.toLowerCase() : stripDiacriticsLower(hay);
        return normHay.indexOf(spec.needle) !== -1;
    }

    // Tô sáng <mark class="mf-search-hl"> an toàn trên chuỗi văn bản thuần (hỗ trợ cả khớp không dấu!)
    function escapeAndHighlightSegment(rawSeg, spec) {
        if (!rawSeg) return '';
        if (!spec || !spec.needle) return global.escapeHtml(rawSeg);

        const needle = spec.needle;
        const nLen = needle.length;
        const ranges = [];

        if (spec.accentSensitive) {
            const low = rawSeg.toLowerCase();
            let pos = 0;
            while (pos < low.length) {
                const idx = low.indexOf(needle, pos);
                if (idx === -1) break;
                ranges.push([idx, idx + nLen]);
                pos = idx + nLen;
            }
        } else {
            // Xây bản đồ ánh xạ vị trí từ chuỗi không dấu -> chuỗi gốc
            let normStr = '';
            const mapStart = [];
            const mapEnd = [];
            for (let i = 0; i < rawSeg.length; i++) {
                const ch = rawSeg[i];
                const stripped = stripDiacriticsLower(ch);
                if (!stripped) {
                    // Ký tự dấu tổ hợp (combining mark): mở rộng mapEnd của ký tự trước đó
                    if (mapEnd.length > 0) mapEnd[mapEnd.length - 1] = i + 1;
                    continue;
                }
                for (let k = 0; k < stripped.length; k++) {
                    normStr += stripped[k];
                    mapStart.push(i);
                    mapEnd.push(i + 1);
                }
            }
            let pos = 0;
            while (pos < normStr.length) {
                const idx = normStr.indexOf(needle, pos);
                if (idx === -1) break;
                const origS = mapStart[idx];
                const origE = mapEnd[idx + nLen - 1];
                if (origS !== undefined && origE !== undefined && origE > origS) {
                    ranges.push([origS, origE]);
                }
                pos = idx + nLen;
            }
        }

        if (ranges.length === 0) return global.escapeHtml(rawSeg);
        let out = '';
        let cursor = 0;
        for (const [s, e] of ranges) {
            if (s < cursor) continue;
            if (s > cursor) out += global.escapeHtml(rawSeg.slice(cursor, s));
            out += `<mark class="mf-search-hl">${global.escapeHtml(rawSeg.slice(s, e))}</mark>`;
            cursor = e;
        }
        if (cursor < rawSeg.length) out += global.escapeHtml(rawSeg.slice(cursor));
        return out;
    }

    function updateSearchStatUI(target) {
        const isFlow = target === 'flow';
        const q = isFlow ? flowSearchQuery : themeSearchQuery;
        const ids = isFlow ? flowSearchMatchIds : themeSearchMatchIds;
        const idx = isFlow ? flowSearchIdx : themeSearchIdx;
        const statEl = document.getElementById(isFlow ? 'mf-flow-search-stat' : 'mf-tf-search-stat');
        const prevBtn = document.getElementById(isFlow ? 'mf-flow-search-prev' : 'mf-tf-search-prev');
        const nextBtn = document.getElementById(isFlow ? 'mf-flow-search-next' : 'mf-tf-search-next');
        if (statEl) {
            if (!q.trim()) statEl.textContent = '';
            else if (ids.length === 0) statEl.textContent = '0 tin';
            else statEl.textContent = `${(idx >= 0 ? idx + 1 : ids.length)}/${ids.length}`;
        }
        const disabled = !q.trim() || ids.length === 0;
        if (prevBtn) prevBtn.disabled = disabled;
        if (nextBtn) nextBtn.disabled = disabled;
    }

    function toggleSearchBar(target, forceState = null) {
        const isFlow = target === 'flow';
        const wrap = document.getElementById(isFlow ? 'mf-flow-search-wrap' : 'mf-tf-search-wrap');
        const inp = document.getElementById(isFlow ? 'mf-flow-search-input' : 'mf-tf-search-input');
        if (!wrap) return;
        const isOpen = wrap.style.display === 'flex';
        const next = (forceState !== null) ? Boolean(forceState) : !isOpen;
        wrap.style.display = next ? 'flex' : 'none';
        if (isFlow) flowSearchVisible = next; else themeSearchVisible = next;

        if (next) {
            if (inp) {
                inp.value = isFlow ? flowSearchQuery : themeSearchQuery;
                setTimeout(() => { try { inp.focus(); inp.select(); } catch (_) {} }, 30);
            }
            updateSearchStatUI(target);
        } else {
            const hadQuery = Boolean((isFlow ? flowSearchQuery : themeSearchQuery).trim());
            if (isFlow) { flowSearchQuery = ''; flowSearchMatchIds = []; flowSearchIdx = -1; }
            else { themeSearchQuery = ''; themeSearchMatchIds = []; themeSearchIdx = -1; }
            if (inp) inp.value = '';
            updateSearchStatUI(target);
            if (hadQuery) {
                if (isFlow) renderFlowStream(true);
                else renderThemeFlowStream(true);
            }
        }
    }

    function onSearchInput(target, val) {
        const isFlow = target === 'flow';
        if (isFlow) flowSearchQuery = val || '';
        else themeSearchQuery = val || '';
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(async () => {
            searchDebounceTimer = null;
            if (isFlow) {
                flowSearchIdx = -1;
                await renderFlowStream(true);
            } else {
                themeSearchIdx = -1;
                await renderThemeFlowStream(true);
            }
        }, 220);
    }

    function onSearchKeydown(e, target) {
        if (e.key === 'Enter') {
            e.preventDefault();
            stepSearchMatch(target, e.shiftKey ? -1 : 1);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            toggleSearchBar(target, false);
        }
    }

    async function stepSearchMatch(target, delta = -1) {
        const isFlow = target === 'flow';
        const ids = isFlow ? flowSearchMatchIds : themeSearchMatchIds;
        if (!ids || ids.length === 0) return;

        let cur = isFlow ? flowSearchIdx : themeSearchIdx;
        if (cur < 0 || cur >= ids.length) {
            cur = delta < 0 ? ids.length - 1 : 0;
        } else {
            cur = (cur + delta + ids.length) % ids.length;
        }
        if (isFlow) flowSearchIdx = cur; else themeSearchIdx = cur;
        updateSearchStatUI(target);

        const targetId = ids[cur];
        // Bảo đảm tin kết quả nằm trong displayLimit đang hiển thị
        const distFromEnd = ids.length - cur;
        if (isFlow && distFromEnd > flowDisplayLimit) {
            flowDisplayLimit = distFromEnd + 20;
            await renderFlowStream(false);
        } else if (!isFlow && distFromEnd > themeDisplayLimit) {
            themeDisplayLimit = distFromEnd + 20;
            await renderThemeFlowStream(false);
        }

        const streamId = isFlow ? 'mf-flow-stream-inner' : 'mf-tf-stream-inner';
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const card = document.querySelector(`#${streamId} .mf-msg-card[data-msg-id="${targetId}"]`);
            if (card) {
                card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                flashMessageCard(card);
            }
        }));
    }

    function flashMessageCard(cardEl) {
        if (!cardEl) return;
        cardEl.classList.remove('mf-jump-flash');
        void cardEl.offsetWidth;
        cardEl.classList.add('mf-jump-flash');
        setTimeout(() => cardEl.classList.remove('mf-jump-flash'), 1900);
    }

    /* ==============================================
       NHẮC LẠI / TRẢ LỜI TIN NHẮN (REPLY / QUOTE) & NHẢY TỚI TIN GỐC
       ============================================== */
    function buildReplySnippet(msg) {
        if (!msg) return 'Tin nhắn';
        const rawText = String(msg.content || '').replace(/\s+/g, ' ').trim();
        if (rawText) {
            return rawText.length > 130 ? (rawText.slice(0, 129) + '…') : rawText;
        }
        const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
        const imgs = atts.filter((a) => a && a.kind === 'image');
        const voices = atts.filter((a) => a && a.kind === 'audio-voice');
        const audios = atts.filter((a) => a && a.kind === 'audio-drive');
        const files = atts.filter((a) => a && a.kind !== 'image' && a.kind !== 'audio-voice' && a.kind !== 'audio-drive');
        const sts = Array.isArray(msg.stickers) ? msg.stickers : [];
        const links = Array.isArray(msg.links) ? msg.links : [];

        const badges = [];
        if (voices.length > 0) badges.push(`🎙 Tin nhắn thoại${voices[0].durationSec ? ` (${voices[0].durationSec}s)` : ''}`);
        if (audios.length > 0) badges.push(`🎵 ${audios[0].name || 'File ghi âm'}`);
        if (imgs.length > 0) badges.push(imgs.length === 1 ? '🖼 1 ảnh' : `🖼 ${imgs.length} ảnh`);
        if (sts.length > 0) badges.push(`😊 ${sts[0].name || 'Sticker'}`);
        if (files.length > 0) badges.push(`📎 ${files[0].name || 'Tệp đính kèm'}`);
        if (links.length > 0) badges.push(`🔗 ${links[0].label || links[0].url || 'Liên kết'}`);
        return badges.join(' · ') || 'Tin nhắn';
    }

    function getPendingReply(target) {
        return target === 'flow' ? rootPendingReply : themePendingReply;
    }

    function setPendingReply(target, replyObj) {
        if (target === 'flow') rootPendingReply = replyObj;
        else themePendingReply = replyObj;
        renderReplyBar(target);
    }

    function renderReplyBar(target) {
        const isFlow = target === 'flow';
        const bar = document.getElementById(isFlow ? 'mf-flow-reply-bar' : 'mf-tf-reply-bar');
        if (!bar) return;
        const rep = getPendingReply(target);
        if (!rep) {
            bar.style.display = 'none';
            bar.innerHTML = '';
            return;
        }
        const tsStr = rep.createdAt ? formatDateTime(rep.createdAt) : '';
        bar.style.display = 'flex';
        bar.innerHTML = `
            <div class="mf-reply-bar-body">
                <div class="mf-reply-bar-title">↩ Trả lời tin nhắn${tsStr ? ` lúc ${global.escapeHtml(tsStr)}` : ''}</div>
                <div class="mf-reply-bar-snippet">${global.escapeHtml(rep.snippet || '')}</div>
            </div>
            <button class="mf-reply-bar-close" onclick="Mindflow.cancelReply('${target}')" title="Hủy trả lời">✕</button>
        `;
    }

    function startReply(target, msgId) {
        hideContextMenu();
        const msg = mfItems.find((m) => m.id === msgId);
        if (!msg) return;
        setPendingReply(target, {
            msgId: msg.id,
            snippet: buildReplySnippet(msg),
            createdAt: msg.createdAt || msg.timestamp || Date.now()
        });
        const inp = document.getElementById(target === 'flow' ? 'mf-compose-input' : 'mf-tf-compose-input');
        if (inp) setTimeout(() => { try { inp.focus(); } catch (_) {} }, 20);
    }

    function startReplyFromContext() {
        if (!ctxMsgId) return;
        startReply(ctxSource, ctxMsgId);
    }

    function cancelReply(target) {
        setPendingReply(target, null);
    }

    // Nhảy mượt tới một tin nhắn cụ thể (dùng khi bấm khung trích dẫn Reply hoặc bấm "📍 Ngữ cảnh" từ kết quả tìm kiếm)
    async function jumpToMessage(target, msgId, exitSearch = false) {
        if (!msgId) return;
        const isFlow = target === 'flow';
        const existsGlobally = mfItems.some((m) => m.id === msgId);
        if (!existsGlobally) {
            global.showToast('Tin nhắn gốc đã bị xóa khỏi Rootflow.');
            return;
        }

        const baseItems = isFlow ? [...mfItems] : [...getItemsForTarget('theme')];
        if (!baseItems.some((m) => m.id === msgId)) {
            global.showToast('Tin nhắn gốc nằm ở Rootflow (chưa gắn vào Theme này).');
            return;
        }

        // Thoát tìm kiếm nếu được yêu cầu hoặc nếu tin gốc không nằm trong tập kết quả tìm kiếm hiện tại
        const curQ = (isFlow ? flowSearchQuery : themeSearchQuery).trim();
        const curMatchIds = isFlow ? flowSearchMatchIds : themeSearchMatchIds;
        if (curQ && (exitSearch || !curMatchIds.includes(msgId))) {
            if (isFlow) { flowSearchQuery = ''; flowSearchMatchIds = []; flowSearchIdx = -1; }
            else { themeSearchQuery = ''; themeSearchMatchIds = []; themeSearchIdx = -1; }
            const inp = document.getElementById(isFlow ? 'mf-flow-search-input' : 'mf-tf-search-input');
            if (inp) inp.value = '';
            const wrap = document.getElementById(isFlow ? 'mf-flow-search-wrap' : 'mf-tf-search-wrap');
            if (wrap) wrap.style.display = 'none';
            if (isFlow) flowSearchVisible = false; else themeSearchVisible = false;
            updateSearchStatUI(target);
        }

        // Kiểm tra xem bộ lọc ngày có đang ẩn tin gốc không
        const f = isFlow ? flowFilter : themeFilter;
        const sortedAll = baseItems.sort((a, b) => (a.createdAt || a.timestamp || 0) - (b.createdAt || b.timestamp || 0));
        let filtered = applyCreatedAtFilter(sortedAll, f);
        let idx = filtered.findIndex((m) => m.id === msgId);
        if (idx === -1 && f.year) {
            if (isFlow) flowFilter = { year: '', month: '', day: '' };
            else themeFilter = { year: '', month: '', day: '' };
            populateTimeFilter(target);
            filtered = sortedAll;
            idx = filtered.findIndex((m) => m.id === msgId);
            global.showToast('Đã bỏ lọc thời gian để nhảy tới tin gốc.');
        }
        if (idx === -1) return;

        // Tự động mở rộng displayLimit nếu tin gốc nằm xa phía trên
        const needLimit = filtered.length - idx + 15;
        if (isFlow && needLimit > flowDisplayLimit) flowDisplayLimit = needLimit;
        if (!isFlow && needLimit > themeDisplayLimit) themeDisplayLimit = needLimit;

        if (isFlow) await renderFlowStream(false);
        else await renderThemeFlowStream(false);

        const streamId = isFlow ? 'mf-flow-stream-inner' : 'mf-tf-stream-inner';
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const card = document.querySelector(`#${streamId} .mf-msg-card[data-msg-id="${msgId}"]`);
            if (card) {
                card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                flashMessageCard(card);
            }
        }));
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
        const useGlobal = cfg.useGlobalBg !== false && !cfg.bgImage;
        if (useGlobal) {
            const gCol = window.HomePortal ? HomePortal.getGlobalBgColor() : '#f8fafc';
            const tok = window.computeSurfacePalette(gCol);
            pane.style.backgroundColor = tok.bg;
            pane.style.setProperty('--mf-bubble-bg', hexToRgba(tok.panel, cfg.bubbleOpacity ?? 0.94));
            pane.style.setProperty('--mf-text-color', tok.text);
        } else {
            pane.style.backgroundColor = cfg.bgColor || '#0f172a';
            pane.style.setProperty('--mf-bubble-bg', hexToRgba(cfg.bubbleColor || '#1e293b', cfg.bubbleOpacity ?? 0.92));
            pane.style.setProperty('--mf-text-color', cfg.textColor || '#f1f5f9');
        }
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
        const gChk = document.getElementById('mfa-use-global'); if (gChk) gChk.checked = (cfg.useGlobalBg !== false && !cfg.bgImage);
        document.getElementById('mfa-bg-color').value = (cfg.useGlobalBg !== false ? (window.HomePortal ? HomePortal.getGlobalBgColor() : '#f8fafc') : (cfg.bgColor || '#0f172a'));
        document.getElementById('mfa-ov-color').value = cfg.overlayColor || '#0f172a';
        document.getElementById('mfa-ov-opacity').value = cfg.overlayOpacity ?? 0.35;
        document.getElementById('mfa-ov-opacity-val').innerText = Math.round((cfg.overlayOpacity ?? 0.35) * 100) + '%';
        document.getElementById('mfa-bubble-color').value = cfg.bubbleColor || '#1e293b';
        document.getElementById('mfa-bubble-opacity').value = cfg.bubbleOpacity ?? 0.92;
        document.getElementById('mfa-bubble-opacity-val').innerText = Math.round((cfg.bubbleOpacity ?? 0.92) * 100) + '%';
        document.getElementById('mfa-text-color').value = cfg.textColor || '#f1f5f9';
        document.getElementById('mf-appearance-modal').style.display = 'flex';
    }

    async function previewAppearance(fromManualColor = false) {
        if (fromManualColor) { const g = document.getElementById('mfa-use-global'); if (g) g.checked = false; }
        if (!activeAppearTarget) return;
        const p = {
            useGlobalBg: Boolean(document.getElementById('mfa-use-global')?.checked && !pendingAppearBgRef),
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
            try { pendingAppearBgRef = 'media://' + (await global.resizeAndStoreImageFile(file, 1920, false)).mediaId; const g = document.getElementById('mfa-use-global'); if (g) g.checked = false; await previewAppearance(); global.showToast('Đã tải ảnh nền!'); }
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

    async function buildMessageCardHTML(msg, source, opts = {}) {
        const searchSpec = opts.searchSpec || null;
        const msgByIdMap = opts.msgByIdMap || null;
        const isHl = Boolean(msg.highlighted), hasHistory = Array.isArray(msg.history) && msg.history.length > 0;
        const themeMap = new Map(mfThemes.map((t) => [t.id, t]));
        const themeBadges = (msg.themeIds || []).map((tid) => themeMap.get(tid)).filter((t) => t && !t.isSystemHighlight)
            .map((t) => `<span class="mf-theme-chip">#${global.escapeHtml(t.name)}</span>`).join('');


        let stickersHtml = '';
        if (Array.isArray(msg.stickers) && msg.stickers.length > 0) {
            const stParts = await Promise.all(msg.stickers.map(async (st) => {
                if (!st || !st.mediaId) return '';
                const url = await global.resolveMediaUrl('media://' + st.mediaId);
                return url
                    ? `<img class="mf-msg-sticker" src="${url}" alt="${global.escapeHtml(st.name || 'sticker')}" title="${global.escapeHtml(st.name || 'Sticker')}" onclick="event.stopPropagation(); Mindflow.openImageLightbox('${st.mediaId}', '${global.escapeHtml(st.name || 'sticker')}')">`
                    : '';
            }));
            const validSt = stParts.filter(Boolean).join('');
            if (validSt) stickersHtml = `<div class="mf-msg-stickers ${msg.content && msg.content.trim() ? 'mf-stickers-with-text' : 'mf-stickers-standalone'}">${validSt}</div>`;
        }

        let attachmentsHtml = '';
        if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
            const parts = await Promise.all(msg.attachments.map(async (att) => {
                if (!att) return '';
                if (att.kind === 'audio-drive' || att.kind === 'audio-voice') {
                    return global.AudioVault ? global.AudioVault.renderAudioCardHTML(msg.id, att) : '';
                }
                if (att.kind === 'image') {
                    const url = await global.resolveMediaUrl('media://' + att.mediaId);
                    return url ? `<img class="mf-msg-img" src="${url}" alt="${global.escapeHtml(att.name || 'image')}" onclick="event.stopPropagation(); Mindflow.openImageLightbox('${att.mediaId}', '${global.escapeHtml(att.name || '')}')">` : '';
                }
                return `<div class="mf-file-chip" onclick="event.stopPropagation(); Mindflow.downloadAttachment('${att.mediaId}', '${global.escapeHtml(att.name || 'file')}')"><span>📎 ${global.escapeHtml(att.name || 'Tệp')}</span><small>(${global.formatBytes(att.size || 0)}) ⬇</small></div>`;
            }));
            attachmentsHtml = `<div class="mf-msg-attachments">${parts.join('')}</div>`;
        }

        const linksHtml = (Array.isArray(msg.links) && msg.links.length > 0)
            ? `<div class="mf-msg-links">${msg.links.map((lk) => `<a class="mf-link-chip" href="${global.escapeHtml(lk.url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">🔗 ${global.escapeHtml(lk.label || lk.url)}</a>`).join('')}</div>`
            : '';

        // Xử lý sticker nội dòng (:code:) — nếu chỉ có sticker (không có chữ) -> hiển thị cỡ lớn 4 hàng; nếu xen giữa chữ -> hiển thị như icon!
        let renderedBodyHtml = '';
        if (msg.content) {
            const snapMap = new Map();
            (Array.isArray(msg.inlineStickers) ? msg.inlineStickers : []).forEach((sp) => {
                if (sp && sp.code && sp.mediaId) snapMap.set(String(sp.code).toLowerCase(), sp);
            });
            const resolveCodeSticker = (codeLow) => {
                const live = global.Stickers ? global.Stickers.findByCode(codeLow) : null;
                if (live && live.mediaId) return { code: codeLow, mediaId: live.mediaId, name: live.name || live.code };
                return snapMap.get(codeLow) || null;
            };

            // Tách bảo vệ URL trước khi quét :code:
            const urlHolders = [];
            const masked = String(msg.content).replace(/(https?:\/\/[^\s<>"']+)/gi, (u) => {
                const idx = urlHolders.length;
                urlHolders.push(u);
                return `%%MFURL_${idx}%%`;
            });

            const matchedStickers = [];
            const withTokens = masked.replace(/:([a-z0-9_-]{1,36}):/gi, (full, rawCode) => {
                const st = resolveCodeSticker(rawCode.toLowerCase());
                if (!st) return full;
                const idx = matchedStickers.length;
                matchedStickers.push(st);
                return `%%MFSTK_${idx}%%`;
            });

            const renderTokensWithHighlight = (tokenStr, resolvedUrls) => {
                const chunks = tokenStr.split(/(%%MF(?:URL|STK)_\d+%%)/g);
                return chunks.map((part) => {
                    const urlM = part.match(/^%%MFURL_(\d+)%%$/);
                    if (urlM) {
                        const u = urlHolders[Number(urlM[1])];
                        const safeHref = global.escapeHtml(u);
                        const labelHtml = searchSpec ? escapeAndHighlightSegment(u, searchSpec) : safeHref;
                        return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" class="mf-auto-link" onclick="event.stopPropagation()">${labelHtml}</a>`;
                    }
                    const stkM = part.match(/^%%MFSTK_(\d+)%%$/);
                    if (stkM) {
                        const i = Number(stkM[1]);
                        const st = matchedStickers[i];
                        return resolvedUrls[i]
                            ? `<img class="mf-inline-sticker" src="${resolvedUrls[i]}" alt=":${global.escapeHtml(st.code)}:" title="${global.escapeHtml(st.name)}" onclick="event.stopPropagation(); Mindflow.openImageLightbox('${st.mediaId}', '${global.escapeHtml(st.name)}')">`
                            : `:${global.escapeHtml(st.code)}:`;
                    }
                    return escapeAndHighlightSegment(part, searchSpec);
                }).join('');
            };

            if (matchedStickers.length === 0) {
                renderedBodyHtml = `<div class="mf-msg-body">${renderTokensWithHighlight(withTokens, [])}</div>`;
            } else {
                const nonStickerText = withTokens.replace(/%%MFSTK_\d+%%/g, '').trim();
                const resolvedUrls = await Promise.all(matchedStickers.map((st) => global.resolveMediaUrl('media://' + st.mediaId)));

                if (!nonStickerText && urlHolders.length === 0) {
                    const bigImgs = matchedStickers.map((st, idx) =>
                        resolvedUrls[idx]
                            ? `<img class="mf-msg-sticker" src="${resolvedUrls[idx]}" alt=":${global.escapeHtml(st.code)}:" title="${global.escapeHtml(st.name)}" onclick="event.stopPropagation(); Mindflow.openImageLightbox('${st.mediaId}', '${global.escapeHtml(st.name)}')">`
                            : `:${global.escapeHtml(st.code)}:`
                    ).join('');
                    stickersHtml = `<div class="mf-msg-stickers mf-stickers-standalone">${bigImgs}</div>` + stickersHtml;
                    renderedBodyHtml = '';
                } else {
                    renderedBodyHtml = `<div class="mf-msg-body">${renderTokensWithHighlight(withTokens, resolvedUrls)}</div>`;
                }
            }
        }


        let replyQuoteHtml = '';
        if (msg.replyTo && msg.replyTo.msgId) {
            const liveTarget = msgByIdMap ? msgByIdMap.get(msg.replyTo.msgId) : mfItems.find((x) => x.id === msg.replyTo.msgId);
            const qSnippet = liveTarget ? buildReplySnippet(liveTarget) : (msg.replyTo.snippet || 'Tin nhắn gốc');
            const qTime = liveTarget ? formatDateTime(liveTarget.createdAt || liveTarget.timestamp) : (msg.replyTo.createdAt ? formatDateTime(msg.replyTo.createdAt) : '');
            const deletedTag = liveTarget ? '' : ' <span class="mf-reply-deleted">(tin gốc đã xóa)</span>';
            replyQuoteHtml = `
                <div class="mf-reply-quote ${liveTarget ? '' : 'is-deleted'}" onclick="event.stopPropagation(); Mindflow.jumpToMessage('${source}', '${msg.replyTo.msgId}')" title="${liveTarget ? 'Chạm để nhảy tới tin nhắn gốc' : 'Tin nhắn gốc đã bị xóa'}">
                    <div class="mf-reply-quote-meta">↩ ${qTime ? global.escapeHtml(qTime) : 'Tin gốc'}${deletedTag}</div>
                    <div class="mf-reply-quote-text">${global.escapeHtml(qSnippet)}</div>
                </div>
            `;
        }

        const createdStr = formatDateTime(msg.createdAt || msg.timestamp), editedStr = formatDateTime(msg.timestamp || msg.createdAt);
        const timeTitle = hasHistory ? `Tạo gốc: ${createdStr} | Sửa lần cuối: ${editedStr}` : `Tạo lúc: ${createdStr}`;
        const isSelected = isBulkSelectMode && bulkSelectTarget === source && selectedMsgIds.has(msg.id);
        return `
            <div class="mf-msg-card ${isHl ? 'mf-highlighted' : ''} ${isSelected ? 'mf-msg-selected' : ''}" data-msg-id="${msg.id}" data-source="${source}"
                 onclick="Mindflow.onMsgCardClick(event, '${msg.id}', '${source}')"
                 oncontextmenu="Mindflow.onMsgContextMenu(event, '${msg.id}', '${source}')"
                 ontouchstart="Mindflow.onMsgTouchStart(event, '${msg.id}', '${source}')"
                 ontouchmove="Mindflow.onMsgTouchMove(event)" ontouchend="Mindflow.onMsgTouchEnd()" ontouchcancel="Mindflow.onMsgTouchEnd()">
                <div class="mf-msg-header">
                    <div class="mf-msg-meta" title="${timeTitle}">
                        <span class="mf-select-check" aria-hidden="true">${isSelected ? '✓' : ''}</span>
                        <span class="mf-msg-time">🕒 ${editedStr}</span>
                        ${hasHistory ? `<span class="mf-edited-tag" title="${timeTitle}">· đã sửa</span>` : ''}
                        ${isHl ? `<span class="mf-hl-badge">⭐ Highlight</span>` : ''}
                    </div>
                    <div class="mf-msg-head-actions">
                        ${searchSpec ? `<button class="mf-ctx-jump-btn" title="Đóng tìm kiếm và nhảy tới đúng vị trí tin này trong dòng thời gian" onclick="event.stopPropagation(); Mindflow.jumpToMessage('${source}', '${msg.id}', true)">📍 Ngữ cảnh</button>` : ''}
                        <button class="mf-msg-reply-btn" title="Trả lời / Nhắc lại tin nhắn này" onclick="event.stopPropagation(); Mindflow.startReply('${source}', '${msg.id}')">↩</button>
                        <button class="mf-msg-dots-btn" title="Tùy chọn" onclick="event.stopPropagation(); Mindflow.openContextMenuAtEl(this, '${msg.id}', '${source}')">⋮</button>
                    </div>
                </div>
                ${replyQuoteHtml}
                ${renderedBodyHtml}
                ${stickersHtml}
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
        const msgByIdMap = new Map(mfItems.map((m) => [m.id, m]));
        const searchSpec = prepareSearchSpec(flowSearchQuery);
        let filtered = applyCreatedAtFilter([...mfItems].sort((a, b) => (a.createdAt || a.timestamp || 0) - (b.createdAt || b.timestamp || 0)), flowFilter);
        if (searchSpec) {
            filtered = filtered.filter((m) => messageMatchesSearch(m, searchSpec));
            flowSearchMatchIds = filtered.map((m) => m.id);
            if (flowSearchIdx >= flowSearchMatchIds.length) flowSearchIdx = flowSearchMatchIds.length - 1;
        } else {
            flowSearchMatchIds = [];
            flowSearchIdx = -1;
        }
        updateSearchStatUI('flow');
        const fc = document.getElementById('mf-flow-count-badge'); if (fc) fc.innerText = `${filtered.length} tin`;
        if (filtered.length === 0) {
            container.innerHTML = searchSpec
                ? `<div class="mf-empty-state">Không tìm thấy tin nhắn nào khớp từ khóa "<b>${global.escapeHtml(searchSpec.raw)}</b>".</div>`
                : `<div class="mf-empty-state">Chưa có tin nhắn nào trong phân khúc thời gian này.<br>Nhập nội dung bên dưới để bắt đầu Rootflow.</div>`;
            updateJumpButton('mf-flow-stream', 'mf-flow-jump-btn'); return;
        }
        const sliceStart = Math.max(0, filtered.length - flowDisplayLimit);
        const visible = filtered.slice(sliceStart);
        const prevH = sc ? sc.scrollHeight : 0, prevTop = sc ? sc.scrollTop : 0;
        const cards = await Promise.all(visible.map((m) => buildMessageCardHTML(m, 'flow', { searchSpec, msgByIdMap })));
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
        const msgByIdMap = new Map(mfItems.map((m) => [m.id, m]));
        const searchSpec = prepareSearchSpec(themeSearchQuery);
        let filtered = applyCreatedAtFilter([...getItemsForTarget('theme')].sort((a, b) => (a.createdAt || a.timestamp || 0) - (b.createdAt || b.timestamp || 0)), themeFilter);
        if (searchSpec) {
            filtered = filtered.filter((m) => messageMatchesSearch(m, searchSpec));
            themeSearchMatchIds = filtered.map((m) => m.id);
            if (themeSearchIdx >= themeSearchMatchIds.length) themeSearchIdx = themeSearchMatchIds.length - 1;
        } else {
            themeSearchMatchIds = [];
            themeSearchIdx = -1;
        }
        updateSearchStatUI('theme');
        const tc = document.getElementById('mf-tf-count-badge'); if (tc) tc.innerText = `${filtered.length} tin`;
        if (filtered.length === 0) {
            container.innerHTML = searchSpec
                ? `<div class="mf-empty-state">Không tìm thấy tin nào trong Theme này khớp từ khóa "<b>${global.escapeHtml(searchSpec.raw)}</b>".</div>`
                : `<div class="mf-empty-state">Chưa có tin nhắn nào thuộc Theme này.<br>Gửi trực tiếp bên dưới (tự đồng bộ vào Rootflow) hoặc gắn Theme từ Rootflow.</div>`;
            updateJumpButton('mf-tf-stream', 'mf-tf-jump-btn'); return;
        }
        const sliceStart = Math.max(0, filtered.length - themeDisplayLimit);
        const visible = filtered.slice(sliceStart);
        const cards = await Promise.all(visible.map((m) => buildMessageCardHTML(m, 'theme', { searchSpec, msgByIdMap })));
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
            ? { atts: rootPendingAttachments, links: rootPendingLinks, stickers: rootPendingStickers, barId: 'mf-pending-bar', inputId: 'mf-compose-input' }
            : { atts: themePendingAttachments, links: themePendingLinks, stickers: themePendingStickers, barId: 'mf-tf-pending-bar', inputId: 'mf-tf-compose-input' };
    }

    async function renderPendingChips(target) {
        const { atts, links, stickers, barId } = getPendingArrays(target), box = document.getElementById(barId);
        if (!box) return;
        if (atts.length === 0 && links.length === 0 && stickers.length === 0) { box.style.display = 'none'; box.innerHTML = ''; return; }
        box.style.display = 'flex';
        const stUrls = await Promise.all(stickers.map((s) => global.resolveMediaUrl('media://' + s.mediaId)));
        box.innerHTML =
            stickers.map((s, i) => `<span class="mf-pending-chip mf-pending-sticker-chip">${stUrls[i] ? `<img src="${stUrls[i]}" class="mf-pending-sticker-thumb" alt="">` : '😊'}<span>${global.escapeHtml(s.name || 'Sticker')}</span><button onclick="Mindflow.removePending('${target}', 'sticker', ${i})">✕</button></span>`).join('') +
            atts.map((a, i) => `<span class="mf-pending-chip">${a.kind === 'image' ? '🖼' : '📎'} ${global.escapeHtml(a.name)} <button onclick="Mindflow.removePending('${target}', 'att', ${i})">✕</button></span>`).join('') +
            links.map((l, i) => `<span class="mf-pending-chip">🔗 ${global.escapeHtml(l.label || l.url)} <button onclick="Mindflow.removePending('${target}', 'link', ${i})">✕</button></span>`).join('');
    }

    function removePending(target, type, idx) {
        const p = getPendingArrays(target);
        if (type === 'att') p.atts.splice(idx, 1);
        else if (type === 'sticker') p.stickers.splice(idx, 1);
        else p.links.splice(idx, 1);
        renderPendingChips(target);
    }

    function addPendingSticker(target, stickerPayload) {
        getPendingArrays(target).stickers.push(stickerPayload);
        renderPendingChips(target);
    }

    async function sendStickerMessage(target, stickerPayload) {
        const now = Date.now();
        let themeIds = [], highlighted = false;
        if (target === 'theme' && activeThemeId) {
            const activeTh = mfThemes.find((t) => t.id === activeThemeId);
            if (activeTh) { themeIds = [activeTh.id]; if (activeTh.isSystemHighlight) highlighted = true; }
        }
        const msg = {
            id: 'mf_' + now + '_' + Math.random().toString(36).slice(2, 6),
            ouId: activeOuId,
            content: '',
            stickers: [MigrationEngine.deepClone(stickerPayload)],
            attachments: [],
            links: [],
            themeIds, highlighted,
            createdAt: now, timestamp: now, updatedAt: now, history: []
        };
        await MindGraphDB.putMindflowItem(msg);
        mfItems.push(msg);
        if (target === 'flow') { populateTimeFilter('flow'); await renderFlowStream(true); }
        else { renderThemeSelector(); populateTimeFilter('theme'); await renderThemeFlowStream(true); }
    }

    function pickComposerImage(target) {
        const picker = document.getElementById('multiImagePicker');
        picker.onchange = async (e) => {
            const files = Array.from(e.target.files || []);
            picker.value = '';
            if (files.length === 0) return;
            try {
                if (files.length > 1) global.showToast(`Đang nén ${files.length} ảnh (≤ 500KB)...`);
                const targetAtts = getPendingArrays(target).atts;
                let added = 0;
                for (const file of files) {
                    const res = await global.resizeAndStoreImageFile(file, 1600, false);
                    targetAtts.push({
                        id: 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                        mediaId: res.mediaId,
                        name: res.name || file.name || 'image.jpg',
                        mimeType: res.mimeType || 'image/jpeg',
                        size: res.size || 0,
                        kind: 'image'
                    });
                    added++;
                }
                renderPendingChips(target);
                if (added > 1) global.showToast(`Đã thêm ${added} ảnh (đã nén ≤ 500KB)!`);
            } catch (err) { global.openModalAlert('Lỗi đính kèm ảnh: ' + err.message); }
        };
        picker.click();
    }

    function pickComposerFile(target) {
        const picker = document.getElementById('mfFilePicker');
        picker.onchange = async (e) => {
            const files = Array.from(e.target.files || []);
            picker.value = '';
            if (files.length === 0) return;
            try {
                if (files.length > 1) global.showToast(`Đang xử lý ${files.length} tệp...`);
                const audioFiles = files.filter((f) => global.AudioVault && global.AudioVault.isAudioFile(f));
                const otherFiles = files.filter((f) => !(global.AudioVault && global.AudioVault.isAudioFile(f)));
                if (audioFiles.length > 0) {
                    global.AudioVault.uploadAudioFiles(target, audioFiles);
                }
                if (otherFiles.length === 0) return;

                const targetAtts = getPendingArrays(target).atts;
                for (const file of otherFiles) {
                    const isImg = file.type && file.type.startsWith('image/');
                    if (isImg) {
                        const res = await global.resizeAndStoreImageFile(file, 1600, false);
                        targetAtts.push({
                            id: 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                            mediaId: res.mediaId,
                            name: res.name || file.name || 'image.jpg',
                            mimeType: res.mimeType || 'image/jpeg',
                            size: res.size || 0,
                            kind: 'image'
                        });
                    } else {
                        const mediaId = await MindGraphDB.putMedia(file, null, file.name);
                        targetAtts.push({
                            id: 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                            mediaId,
                            name: file.name || 'file',
                            mimeType: file.type || 'application/octet-stream',
                            size: file.size || 0,
                            kind: 'file'
                        });
                    }
                }
                renderPendingChips(target);
                global.showToast(otherFiles.length > 1 ? `Đã đính kèm ${otherFiles.length} tệp!` : `Đã đính kèm "${otherFiles[0].name}"`);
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


    async function appendAudioMessage(target = 'flow', audioAtt) {
        if (!audioAtt || !activeOuId) return null;
        const now = Date.now();
        let themeIds = [], highlighted = false;
        if (target === 'theme' && activeThemeId) {
            const activeTh = mfThemes.find((t) => t.id === activeThemeId);
            if (activeTh) {
                themeIds = [activeTh.id];
                if (activeTh.isSystemHighlight) highlighted = true;
            }
        }
        const rep = getPendingReply(target);
        const msg = {
            id: 'mf_' + now + '_' + Math.random().toString(36).slice(2, 6),
            ouId: activeOuId,
            content: '',
            stickers: [],
            inlineStickers: [],
            attachments: [MigrationEngine.deepClone(audioAtt)],
            links: [],
            replyTo: rep ? { msgId: rep.msgId, snippet: rep.snippet, createdAt: rep.createdAt } : null,
            themeIds, highlighted,
            createdAt: now, timestamp: now, updatedAt: now, history: []
        };
        await MindGraphDB.putMindflowItem(msg);
        mfItems.push(msg);
        setPendingReply(target, null);
        if (currentSubView === 'flow') {
            populateTimeFilter('flow');
            await renderFlowStream(true);
        } else if (currentSubView === 'theme') {
            renderThemeSelector();
            populateTimeFilter('theme');
            await renderThemeFlowStream(true);
        }
        return msg;
    }

    function getLoadedItemById(msgId) {
        return mfItems.find((m) => m.id === msgId) || null;
    }

    async function refreshActiveStreamAfterAudioUpdate() {
        if (!activeOuId) return;
        mfItems = await MindGraphDB.getMindflowItemsByOU(activeOuId);
        if (currentSubView === 'flow') await renderFlowStream(false);
        else if (currentSubView === 'theme') await renderThemeFlowStream(false);
    }

    async function sendMessage(target = 'flow') {
        const { atts, links, stickers, inputId } = getPendingArrays(target), input = document.getElementById(inputId);
        const text = (input.value || '').trim();
        if (!text && atts.length === 0 && links.length === 0 && stickers.length === 0) return;
        if (global.Stickers) global.Stickers.closePicker(); if (global.AudioVault) { global.AudioVault.closeAudioMenu(); global.AudioVault.stopActivePlayback(); }
        const now = Date.now();
        let themeIds = [], highlighted = false;
        if (target === 'theme' && activeThemeId) {
            const activeTh = mfThemes.find((t) => t.id === activeThemeId);
            if (activeTh) { themeIds = [activeTh.id]; if (activeTh.isSystemHighlight) highlighted = true; }
        }
        const inlineStickers = global.Stickers ? global.Stickers.extractCodesFromText(text) : [];
        const rep = getPendingReply(target);
        const msg = {
            id: 'mf_' + now + '_' + Math.random().toString(36).slice(2, 6), ouId: activeOuId, content: text,
            stickers: MigrationEngine.deepClone(stickers),
            inlineStickers,
            attachments: MigrationEngine.deepClone(atts), links: MigrationEngine.deepClone(links),
            replyTo: rep ? { msgId: rep.msgId, snippet: rep.snippet, createdAt: rep.createdAt } : null,
            themeIds, highlighted, createdAt: now, timestamp: now, updatedAt: now, history: []
        };
        await MindGraphDB.putMindflowItem(msg);
        mfItems.push(msg);
        input.value = ''; input.style.height = ''; input.style.overflowY = 'hidden'; clearDraftForTarget(target); setPendingReply(target, null); atts.length = 0; links.length = 0; stickers.length = 0; renderPendingChips(target);
        if (target === 'flow') { populateTimeFilter('flow'); await renderFlowStream(true); }
        else { renderThemeSelector(); populateTimeFilter('theme'); await renderThemeFlowStream(true); }
    }

    async function openImageLightbox(mediaId, name = '') {
        const url = await global.resolveMediaUrl('media://' + mediaId);
        if (!url) return;
        activeLightboxMediaId = mediaId;
        activeLightboxName = name || '';
        document.getElementById('mf-lightbox-img').src = url;
        document.getElementById('mf-lightbox-modal').style.display = 'flex';
    }

    async function downloadLightboxImage() {
        if (!activeLightboxMediaId) return;
        const ok = await global.downloadMediaById(activeLightboxMediaId, activeLightboxName);
        if (ok) global.showToast('⬇ Đã tải ảnh về máy!');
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
        const imgAtts = (msg.attachments || []).filter((a) => a && a.kind === 'image');
        const stAtts = [
            ...(msg.stickers || []).filter((s) => s && s.mediaId),
            ...(global.Stickers ? global.Stickers.extractCodesFromText(msg.content || '', msg.inlineStickers || []) : (msg.inlineStickers || []))
        ];
        const totalVisual = imgAtts.length + stAtts.length;
        const dlImgBtn = totalVisual > 0
            ? `<button onclick="Mindflow.downloadMsgImages()">⬇ ${totalVisual === 1 ? (stAtts.length === 1 ? 'Tải sticker này' : 'Tải ảnh này') : `Tải toàn bộ ảnh/sticker (${totalVisual})`}</button>`
            : '';
        menu.innerHTML = source === 'theme'
            ? `<button onclick="Mindflow.startReplyFromContext()">↩ Trả lời / Nhắc lại</button><button onclick="Mindflow.copyMsgContent()">📋 Sao chép nội dung</button>${dlImgBtn}<button onclick="Mindflow.enterBulkSelectMode('theme', '${msg.id}')">☑️ Chọn nhiều tin</button><button onclick="Mindflow.openEditMsgModal()">✏️ Chỉnh sửa</button><button onclick="Mindflow.openHistoryModal()">🕘 Xem lịch sử chỉnh sửa (${(msg.history || []).length})</button><hr class="hm-sep"><button style="color:#ef4444;" onclick="Mindflow.deleteMsgFromContext()">🗑 Xóa khỏi Theme này</button>`
            : `<button onclick="Mindflow.startReplyFromContext()">↩ Trả lời / Nhắc lại</button><button onclick="Mindflow.copyMsgContent()">📋 Sao chép nội dung</button>${dlImgBtn}<button onclick="Mindflow.enterBulkSelectMode('flow', '${msg.id}')">☑️ Chọn nhiều tin</button><button onclick="Mindflow.openAddThemeModal()">🏷 Add theme</button><button onclick="Mindflow.toggleHighlightMsg()">${msg.highlighted ? '☆ Bỏ Highlight' : '⭐ Highlight'}</button><button onclick="Mindflow.openEditMsgModal()">✏️ Chỉnh sửa</button><button onclick="Mindflow.openHistoryModal()">🕘 Xem lịch sử chỉnh sửa (${(msg.history || []).length})</button><hr class="hm-sep"><button style="color:#ef4444;" onclick="Mindflow.deleteMsgFromContext()">🗑 Xóa tin nhắn</button>`;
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


    async function copyTextSafe(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext) {
            try {
                await navigator.clipboard.writeText(text);
                return true;
            } catch (_) {}
        }
        // Fallback tương thích iOS Safari / HTTP local / trình duyệt chặn Clipboard API
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.left = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        try { ta.setSelectionRange(0, ta.value.length); } catch (_) {}
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
        ta.remove();
        return ok;
    }


    async function downloadMsgImages() {
        hideContextMenu();
        const msg = mfItems.find((m) => m.id === ctxMsgId);
        if (!msg) return;
        const imgAtts = (msg.attachments || []).filter((a) => a && a.kind === 'image' && a.mediaId)
            .map((a) => ({ mediaId: a.mediaId, name: a.name || '' }));
        const stAtts = [
            ...(msg.stickers || []).filter((s) => s && s.mediaId),
            ...(global.Stickers ? global.Stickers.extractCodesFromText(msg.content || '', msg.inlineStickers || []) : (msg.inlineStickers || []))
        ].map((s) => ({ mediaId: s.mediaId, name: s.name || s.code || 'sticker' }));
        const allItems = [...stAtts, ...imgAtts];
        if (allItems.length === 0) {
            global.showToast('Tin nhắn này không có ảnh hoặc sticker nào.');
            return;
        }
        await global.downloadMediaBatch(allItems, 'Flow_Images_Stickers');
    }

    async function deleteMsgFromContext() {
        hideContextMenu();
        const msg = mfItems.find((m) => m.id === ctxMsgId);
        if (!msg) return;

        if (ctxSource === 'theme') {
            const th = getActiveTheme();
            if (!th) return;
            const hlId = getHighlightThemeId();
            const isHl = Boolean(th.isSystemHighlight || th.id === hlId);
            if (Array.isArray(msg.themeIds)) {
                msg.themeIds = msg.themeIds.filter((id) => id !== th.id);
            }
            if (isHl) {
                msg.highlighted = false;
                if (Array.isArray(msg.themeIds)) msg.themeIds = msg.themeIds.filter((id) => id !== hlId);
            }
            await MindGraphDB.putMindflowItem(msg);
            renderThemeSelector();
            populateTimeFilter('theme');
            await renderThemeFlowStream(false);
            global.showToast(`Đã xóa khỏi "${th.name}" (tin vẫn còn ở Rootflow).`);
            return;
        }

        const targetId = msg.id;
        global.openModalConfirm(
            'Xóa tin nhắn này khỏi Rootflow? Tin nhắn cũng sẽ bị xóa khỏi tất cả các Theme liên quan (không thể hoàn tác).',
            async (ok) => {
                if (!ok) return;
                await MindGraphDB.deleteMindflowItem(targetId);
                mfItems = mfItems.filter((m) => m.id !== targetId);
                populateTimeFilter('flow');
                await renderFlowStream(false);
                global.showToast('Đã xóa tin nhắn khỏi Rootflow và mọi Theme!');
            }
        );
    }

    function deleteSelectedFromRootflow() {
        if (!isBulkSelectMode || bulkSelectTarget !== 'flow' || selectedMsgIds.size === 0) return;
        const idsToDelete = Array.from(selectedMsgIds);
        global.openModalConfirm(
            `Xóa vĩnh viễn ${idsToDelete.length} tin nhắn đã chọn khỏi Rootflow và tất cả các Theme liên quan?`,
            async (ok) => {
                if (!ok) return;
                await MindGraphDB.deleteMindflowItemsBulk(idsToDelete);
                const delSet = new Set(idsToDelete);
                mfItems = mfItems.filter((m) => !delSet.has(m.id));
                exitBulkSelectMode(true);
                populateTimeFilter('flow');
                await renderFlowStream(false);
                global.showToast(`Đã xóa ${idsToDelete.length} tin nhắn!`);
            }
        );
    }

    async function copyMsgContent() {
        hideContextMenu();
        const msg = mfItems.find((m) => m.id === ctxMsgId);
        if (!msg) return;
        const parts = [];
        if (msg.content && msg.content.trim()) parts.push(msg.content);
        if (Array.isArray(msg.links) && msg.links.length > 0) {
            const linkLines = msg.links.map((lk) => lk.url).filter(Boolean);
            if (linkLines.length > 0) {
                // Chỉ nối thêm link nếu chưa xuất hiện trong nội dung văn bản
                const extraLinks = linkLines.filter((u) => !(msg.content || '').includes(u));
                if (extraLinks.length > 0) parts.push(extraLinks.join('\n'));
            }
        }
        const textToCopy = parts.join('\n').trim();
        if (!textToCopy) {
            global.showToast('Tin nhắn này không có nội dung văn bản để sao chép.');
            return;
        }
        const ok = await copyTextSafe(textToCopy);
        if (ok) global.showToast('📋 Đã sao chép nội dung tin nhắn!');
        else global.openModalAlert('Trình duyệt chặn tự động sao chép. Hãy chọn chữ trực tiếp để copy.');
    }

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


    /* ==============================================
       CHỌN NHIỀU TIN NHẮN (BULK ADD / REMOVE THEMES)
       ============================================== */
    function getBulkDomIds(target) {
        return target === 'flow'
            ? { stage: 'mf-flow-stage', stream: 'mf-flow-stream-inner', composerWrap: 'mf-flow-composer-wrap', bulkBar: 'mf-flow-bulk-bar', countEl: 'mf-flow-bulk-count', selectAllBtn: 'mf-flow-bulk-all-btn', addBtn: 'mf-flow-bulk-add-btn', remBtn: 'mf-flow-bulk-rem-btn', delBtn: 'mf-flow-bulk-del-btn' }
            : { stage: 'mf-tf-stage', stream: 'mf-tf-stream-inner', composerWrap: 'mf-tf-composer-wrap', bulkBar: 'mf-tf-bulk-bar', countEl: 'mf-tf-bulk-count', selectAllBtn: 'mf-tf-bulk-all-btn', addBtn: 'mf-tf-bulk-add-btn', remBtn: 'mf-tf-bulk-rem-btn', quickRemBtn: 'mf-tf-bulk-quick-rem-btn' };
    }

    function updateBulkBarUI() {
        const ids = getBulkDomIds(bulkSelectTarget);
        const stageEl = document.getElementById(ids.stage);
        const compWrap = document.getElementById(ids.composerWrap);
        const bar = document.getElementById(ids.bulkBar);
        if (stageEl) stageEl.classList.toggle('mf-bulk-selecting', isBulkSelectMode);
        if (compWrap) compWrap.style.display = isBulkSelectMode ? 'none' : 'flex';
        if (bar) bar.style.display = isBulkSelectMode ? 'flex' : 'none';
        if (!isBulkSelectMode) return;

        const cnt = selectedMsgIds.size;
        const cntEl = document.getElementById(ids.countEl);
        if (cntEl) cntEl.innerText = `Đã chọn ${cnt} tin`;

        const addBtn = document.getElementById(ids.addBtn);
        const remBtn = document.getElementById(ids.remBtn);
        const quickBtn = ids.quickRemBtn ? document.getElementById(ids.quickRemBtn) : null;
        if (addBtn) addBtn.disabled = cnt === 0;
        if (remBtn) remBtn.disabled = cnt === 0;
        if (quickBtn) quickBtn.disabled = cnt === 0;
        const delBtn = ids.delBtn ? document.getElementById(ids.delBtn) : null;
        if (delBtn) delBtn.disabled = cnt === 0;

        // Cập nhật nhãn nút Chọn hết / Bỏ chọn
        const visibleCards = Array.from(document.querySelectorAll(`#${ids.stream} .mf-msg-card[data-msg-id]`));
        const allVisibleSelected = visibleCards.length > 0 && visibleCards.every((c) => selectedMsgIds.has(c.getAttribute('data-msg-id')));
        const allBtn = document.getElementById(ids.selectAllBtn);
        if (allBtn) allBtn.innerText = allVisibleSelected ? 'Bỏ chọn' : 'Chọn hết';
    }

    function enterBulkSelectMode(target = null, initialMsgId = null) {
        hideContextMenu();
        const t = target || (currentSubView === 'theme' ? 'theme' : 'flow');
        if (isBulkSelectMode && bulkSelectTarget !== t) {
            exitBulkSelectMode(true);
        }
        isBulkSelectMode = true;
        bulkSelectTarget = t;
        selectedMsgIds = new Set();
        if (initialMsgId) selectedMsgIds.add(initialMsgId);

        // Cập nhật trực tiếp trên DOM hiện tại (O(N) class toggle, không cần re-render ảnh/HTML!)
        const ids = getBulkDomIds(t);
        document.querySelectorAll(`#${ids.stream} .mf-msg-card[data-msg-id]`).forEach((card) => {
            const id = card.getAttribute('data-msg-id');
            const sel = selectedMsgIds.has(id);
            card.classList.toggle('mf-msg-selected', sel);
            const chk = card.querySelector('.mf-select-check');
            if (chk) chk.textContent = sel ? '✓' : '';
        });
        updateBulkBarUI();
    }

    function exitBulkSelectMode(silent = false) {
        if (!isBulkSelectMode && selectedMsgIds.size === 0) return;
        const prevTarget = bulkSelectTarget;
        isBulkSelectMode = false;
        selectedMsgIds.clear();
        const ids = getBulkDomIds(prevTarget);
        const stageEl = document.getElementById(ids.stage);
        const compWrap = document.getElementById(ids.composerWrap);
        const bar = document.getElementById(ids.bulkBar);
        if (stageEl) stageEl.classList.remove('mf-bulk-selecting');
        if (compWrap) compWrap.style.display = 'flex';
        if (bar) bar.style.display = 'none';
        document.querySelectorAll(`#${ids.stream} .mf-msg-card.mf-msg-selected`).forEach((card) => {
            card.classList.remove('mf-msg-selected');
            const chk = card.querySelector('.mf-select-check');
            if (chk) chk.textContent = '';
        });
        if (!silent) global.showToast('Đã thoát chế độ chọn nhiều tin.');
    }

    function onMsgCardClick(e, msgId, source) {
        if (!isBulkSelectMode || bulkSelectTarget !== source) return;
        e.preventDefault();
        e.stopPropagation();
        toggleSelectMsg(msgId, source);
    }

    function toggleSelectMsg(msgId, source) {
        if (!isBulkSelectMode || bulkSelectTarget !== source) return;
        const willSelect = !selectedMsgIds.has(msgId);
        if (willSelect) selectedMsgIds.add(msgId);
        else selectedMsgIds.delete(msgId);

        const ids = getBulkDomIds(source);
        const card = document.querySelector(`#${ids.stream} .mf-msg-card[data-msg-id="${msgId}"]`);
        if (card) {
            card.classList.toggle('mf-msg-selected', willSelect);
            const chk = card.querySelector('.mf-select-check');
            if (chk) chk.textContent = willSelect ? '✓' : '';
        }
        updateBulkBarUI();
    }

    function toggleSelectAllVisible(target) {
        if (!isBulkSelectMode || bulkSelectTarget !== target) return;
        const ids = getBulkDomIds(target);
        const cards = Array.from(document.querySelectorAll(`#${ids.stream} .mf-msg-card[data-msg-id]`));
        if (cards.length === 0) return;
        const allSelected = cards.every((c) => selectedMsgIds.has(c.getAttribute('data-msg-id')));
        cards.forEach((card) => {
            const id = card.getAttribute('data-msg-id');
            if (allSelected) selectedMsgIds.delete(id);
            else selectedMsgIds.add(id);
            card.classList.toggle('mf-msg-selected', !allSelected);
            const chk = card.querySelector('.mf-select-check');
            if (chk) chk.textContent = !allSelected ? '✓' : '';
        });
        updateBulkBarUI();
    }

    // Mở hộp thoại Gắn / Gỡ Theme hàng loạt (tách rõ Tab Thêm và Tab Xóa để không bao giờ ghi đè nhầm Theme khác!)
    function openBulkThemeModal(mode = 'add') {
        if (selectedMsgIds.size === 0) {
            global.showToast('Hãy chọn ít nhất 1 tin nhắn trước.');
            return;
        }
        bulkModalMode = mode === 'remove' ? 'remove' : 'add';
        document.getElementById('mf-bulk-new-theme-inline').value = '';
        renderBulkThemeModal();
        document.getElementById('mf-bulk-theme-modal').style.display = 'flex';
    }

    function switchBulkThemeTab(mode) {
        bulkModalMode = mode === 'remove' ? 'remove' : 'add';
        renderBulkThemeModal();
    }

    function renderBulkThemeModal() {
        const selectedMsgs = mfItems.filter((m) => selectedMsgIds.has(m.id));
        const total = selectedMsgs.length;
        const hlId = getHighlightThemeId();

        document.getElementById('mf-bulk-modal-count').innerText = `${total} tin nhắn đã chọn`;
        document.getElementById('mf-bulk-tab-add').classList.toggle('active', bulkModalMode === 'add');
        document.getElementById('mf-bulk-tab-remove').classList.toggle('active', bulkModalMode === 'remove');
        document.getElementById('mf-bulk-create-row').style.display = bulkModalMode === 'add' ? 'flex' : 'none';

        const applyBtn = document.getElementById('mf-bulk-apply-btn');
        if (applyBtn) {
            applyBtn.innerText = bulkModalMode === 'add' ? `➕ Thêm ${total} tin vào Theme đã chọn` : `➖ Xóa ${total} tin khỏi Theme đã chọn`;
            applyBtn.className = bulkModalMode === 'add' ? 'btn-primary' : 'btn-danger';
        }

        const hint = document.getElementById('mf-bulk-modal-hint');
        if (hint) {
            hint.innerText = bulkModalMode === 'add'
                ? 'Các Theme bạn tích sẽ được THÊM vào toàn bộ tin đã chọn (giữ nguyên mọi Theme khác đang có của từng tin).'
                : 'Các Theme bạn tích sẽ được GỠ khỏi các tin đã chọn (chỉ gỡ liên kết Theme, KHÔNG xóa tin gốc bên Rootflow).';
        }

        const listEl = document.getElementById('mf-bulk-theme-list');
        if (!listEl) return;

        // Tính số lượng tin đang thuộc mỗi Theme (bao gồm Highlight)
        const countMap = new Map();
        mfThemes.forEach((t) => countMap.set(t.id, 0));
        selectedMsgs.forEach((m) => {
            if (m.highlighted) countMap.set(hlId, (countMap.get(hlId) || 0) + 1);
            (m.themeIds || []).forEach((tid) => {
                if (tid !== hlId && countMap.has(tid)) countMap.set(tid, (countMap.get(tid) || 0) + 1);
            });
        });

        const rows = [];
        mfThemes.forEach((t) => {
            const c = countMap.get(t.id) || 0;
            if (bulkModalMode === 'remove' && c === 0) return;
            const icon = t.isSystemHighlight ? '⭐' : '#';
            const badgeText = c === total
                ? `cả ${total}/${total} tin`
                : (c > 0 ? `đang có ${c}/${total} tin` : 'chưa có');
            rows.push(`
                <label class="mf-theme-check-row" style="justify-content:space-between;">
                    <span style="display:flex; align-items:center; gap:8px; min-width:0;">
                        <input type="checkbox" value="${t.id}" data-is-hl="${t.isSystemHighlight ? '1' : '0'}">
                        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${icon} ${global.escapeHtml(t.name)}</span>
                    </span>
                    <small style="opacity:0.72; flex-shrink:0;">${badgeText}</small>
                </label>
            `);
        });

        if (rows.length === 0) {
            listEl.innerHTML = `<p style="font-size:13px; opacity:0.75; text-align:center; padding:14px 6px;">${
                bulkModalMode === 'remove'
                    ? 'Các tin nhắn bạn chọn hiện chưa thuộc Theme nào.'
                    : 'Chưa có Theme nào. Hãy tạo Theme mới ở ô bên dưới.'
            }</p>`;
        } else {
            listEl.innerHTML = rows.join('');
        }
    }

    async function createThemeInlineForBulk() {
        const inp = document.getElementById('mf-bulk-new-theme-inline');
        const name = (inp?.value || '').trim();
        if (!name) return;
        const now = Date.now();
        const th = {
            id: 'theme_' + now + '_' + Math.random().toString(36).slice(2, 5),
            ouId: activeOuId, name, aliases: [], isSystemHighlight: false,
            coreTitle: name + ' — Core', coreComponents: [], coreContent: '',
            createdAt: now, updatedAt: now
        };
        await MindGraphDB.putMindflowTheme(th);
        mfThemes.push(th);
        if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
        inp.value = '';

        // Giữ lại các checkbox đang tích trước khi vẽ lại danh sách + tự tích Theme vừa tạo
        const checkedBefore = new Set(Array.from(document.querySelectorAll('#mf-bulk-theme-list input[type="checkbox"]:checked')).map((cb) => cb.value));
        checkedBefore.add(th.id);
        renderBulkThemeModal();
        document.querySelectorAll('#mf-bulk-theme-list input[type="checkbox"]').forEach((cb) => {
            if (checkedBefore.has(cb.value)) cb.checked = true;
        });
        global.showToast(`Đã tạo Theme "${name}" và tự động tích chọn!`);
    }

    async function applyBulkThemeModal() {
        const checkedBoxes = Array.from(document.querySelectorAll('#mf-bulk-theme-list input[type="checkbox"]:checked'));
        if (checkedBoxes.length === 0) {
            global.showToast('Vui lòng tích chọn ít nhất 1 Theme.');
            return;
        }
        const targetThemeIds = checkedBoxes.map((cb) => cb.value);
        const hlId = getHighlightThemeId();
        const includesHl = targetThemeIds.includes(hlId);

        const changed = [];
        mfItems.forEach((msg) => {
            if (!selectedMsgIds.has(msg.id)) return;
            if (!Array.isArray(msg.themeIds)) msg.themeIds = [];
            let dirty = false;

            if (bulkModalMode === 'add') {
                targetThemeIds.forEach((tid) => {
                    if (!msg.themeIds.includes(tid)) {
                        msg.themeIds.push(tid);
                        dirty = true;
                    }
                });
                if (includesHl && !msg.highlighted) {
                    msg.highlighted = true;
                    dirty = true;
                }
            } else {
                const removeSet = new Set(targetThemeIds);
                const beforeLen = msg.themeIds.length;
                msg.themeIds = msg.themeIds.filter((tid) => !removeSet.has(tid));
                if (msg.themeIds.length !== beforeLen) dirty = true;
                if (includesHl && msg.highlighted) {
                    msg.highlighted = false;
                    dirty = true;
                }
            }

            if (dirty) changed.push(msg);
        });

        document.getElementById('mf-bulk-theme-modal').style.display = 'none';
        const totalSelected = selectedMsgIds.size;

        if (changed.length > 0) {
            await MindGraphDB.putMindflowItemsBulk(changed);
        }

        const prevTarget = bulkSelectTarget;
        exitBulkSelectMode(true);

        if (prevTarget === 'flow') {
            await renderFlowStream(false);
        } else {
            renderThemeSelector();
            populateTimeFilter('theme');
            await renderThemeFlowStream(false);
        }

        global.showToast(
            bulkModalMode === 'add'
                ? `Đã thêm ${changed.length}/${totalSelected} tin vào ${targetThemeIds.length} Theme!`
                : `Đã gỡ ${changed.length}/${totalSelected} tin khỏi ${targetThemeIds.length} Theme!`
        );
    }

    // Nút nhanh 1 chạm ngay trong Theme Flow: gỡ toàn bộ tin đã chọn khỏi Theme đang mở
    async function quickRemoveSelectedFromCurrentTheme() {
        if (!activeThemeId || selectedMsgIds.size === 0) return;
        const th = getActiveTheme();
        if (!th) return;
        const hlId = getHighlightThemeId();
        const isHl = Boolean(th.isSystemHighlight || th.id === hlId);

        const changed = [];
        mfItems.forEach((msg) => {
            if (!selectedMsgIds.has(msg.id)) return;
            let dirty = false;
            if (Array.isArray(msg.themeIds) && msg.themeIds.includes(th.id)) {
                msg.themeIds = msg.themeIds.filter((id) => id !== th.id);
                dirty = true;
            }
            if (isHl && msg.highlighted) {
                msg.highlighted = false;
                msg.themeIds = (msg.themeIds || []).filter((id) => id !== hlId);
                dirty = true;
            }
            if (dirty) changed.push(msg);
        });

        if (changed.length > 0) {
            await MindGraphDB.putMindflowItemsBulk(changed);
        }
        exitBulkSelectMode(true);
        renderThemeSelector();
        populateTimeFilter('theme');
        await renderThemeFlowStream(false);
        global.showToast(`Đã gỡ ${changed.length} tin khỏi "${th.name}" (vẫn giữ nguyên ở Rootflow)!`);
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
        const now = Date.now(), th = { id: 'theme_' + now + '_' + Math.random().toString(36).slice(2,5), ouId: activeOuId, name, isSystemHighlight: false, aliases: [], coreTitle: name + ' — Core', coreComponents: [], coreContent: '', createdAt: now, updatedAt: now };
        await MindGraphDB.putMindflowTheme(th); mfThemes.push(th); if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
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
        if (global.Stickers) msg.inlineStickers = global.Stickers.extractCodesFromText(newContent, msg.inlineStickers || []);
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
        const br = document.getElementById('mf-btn-rename-theme'); if (br) br.disabled = isSys;
        const bd = document.getElementById('mf-btn-delete-theme'); if (bd) bd.disabled = isSys;
    }

    async function openThemeDirect(themeId, fromHistory = true) {
        await switchSubView('theme', fromHistory, themeId);
    }

    async function openTheme(themeId, fromHistory = false) {
        if (!fromHistory && currentSubView === 'theme' && activeThemeId && activeThemeId !== themeId && typeof global.pushCurrentStateToHistory === 'function') {
            global.pushCurrentStateToHistory();
        }
        detachComposerDraft('theme');
        await flushSave();
        const theme = mfThemes.find((t) => t.id === themeId) || mfThemes[0];
        if (!theme) return;
        exitBulkSelectMode(true);
        themePendingReply = null; renderReplyBar('theme');
        themeSearchQuery = ''; themeSearchMatchIds = []; themeSearchIdx = -1;
        const tfSearchInp = document.getElementById('mf-tf-search-input'); if (tfSearchInp) tfSearchInp.value = '';
        updateSearchStatUI('theme');
        activeThemeId = theme.id;
        themeFilter = { year: '', month: '', day: '' };
        themeDisplayLimit = 100;
        expandedComponentIds = new Set();
        activeCoreCompId = null;

        // Đảm bảo dữ liệu Core đã chuẩn hóa sang coreComponents
        if (!Array.isArray(theme.coreComponents)) {
            theme.coreComponents = MigrationEngine.normalizeCoreComponents(theme);
            theme.coreContent = '';
            await MindGraphDB.putMindflowTheme(theme);
        }
        theme.aliases = MigrationEngine.normalizeThemeAliases(theme.aliases);

        renderThemeSelector();
        populateTimeFilter('theme');
        await renderThemeFlowStream(true);

        const tfInp = document.getElementById('mf-tf-compose-input');
        if (tfInp) {
            tfInp.placeholder = theme.isSystemHighlight
                ? 'Gửi tin trực tiếp vào Highlight (tự đồng bộ Rootflow)...'
                : `Gửi tin trực tiếp vào #${theme.name} (tự đồng bộ Rootflow)...`;
        }
        restoreDraftToComposer('theme');

        const ct = document.getElementById('mf-core-title'); if (ct) ct.value = theme.coreTitle || (theme.name + ' — Core');
        const aliasInput = document.getElementById('mf-core-aliases');
        const aliasRow = document.getElementById('mf-core-aliases-row');
        if (aliasRow) aliasRow.style.display = theme.isSystemHighlight ? 'none' : 'flex';
        if (aliasInput) aliasInput.value = (theme.aliases || []).join(', ');

        await renderCoreComponents();
        setCoreSaveBadge(false);
        if (typeof global.saveLastSessionNow === 'function') global.saveLastSessionNow();
    }

    function createTheme() {
        global.openModalPrompt('Tên Theme mới:', '', async (name) => {
            if (!name || !name.trim()) return;
            const now = Date.now();
            const th = {
                id: 'theme_' + now + '_' + Math.random().toString(36).slice(2, 5),
                ouId: activeOuId, name: name.trim(), aliases: [], isSystemHighlight: false,
                coreTitle: name.trim() + ' — Core', coreComponents: [], coreContent: '',
                createdAt: now, updatedAt: now
            };
            await MindGraphDB.putMindflowTheme(th);
            mfThemes.push(th);
            if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
            await openTheme(th.id);
            global.showToast(`Đã tạo Theme "${th.name}"!`);
        });
    }

    function renameCurrentTheme() {
        const th = mfThemes.find((t) => t.id === activeThemeId);
        if (!th || th.isSystemHighlight) return;
        global.openModalPrompt('Đổi tên Theme:', th.name, async (name) => {
            if (!name || !name.trim()) return;
            th.name = name.trim();
            th.updatedAt = Date.now();
            await MindGraphDB.putMindflowTheme(th);
            if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
            renderThemeSelector();
            global.showToast('Đã đổi tên Theme (đồng bộ sang Từ điển)!');
        });
    }

    function deleteCurrentTheme() {
        const th = mfThemes.find((t) => t.id === activeThemeId);
        if (!th || th.isSystemHighlight) return;
        global.openModalConfirm(`Xóa Theme "${th.name}" và toàn bộ Component trong Core? (Các tin nhắn gốc bên Rootflow vẫn giữ nguyên)`, async (ok) => {
            if (!ok) return;
            await MindGraphDB.deleteMindflowTheme(th.id);
            for (const m of mfItems) {
                if (Array.isArray(m.themeIds) && m.themeIds.includes(th.id)) {
                    m.themeIds = m.themeIds.filter((id) => id !== th.id);
                    await MindGraphDB.putMindflowItem(m);
                }
            }
            const deletedDraftKey = `theme:${activeOuId}:${th.id}`;
            const tfInp = getComposerEl('theme');
            if (tfInp && tfInp.dataset.draftKey === deletedDraftKey) {
                tfInp.dataset.draftKey = '';
                tfInp.value = '';
                tfInp.style.height = '';
            }
            deleteDraftByKey(deletedDraftKey);
            mfThemes = mfThemes.filter((t) => t.id !== th.id);
            if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
            await openTheme(mfThemes[0]?.id, true);
            global.showToast('Đã xóa Theme!');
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
    function toggleFilterBar(target, forceState = null) {
        const bar = document.getElementById(target === 'flow' ? 'mf-flow-filter-wrap' : 'mf-tf-filter-wrap');
        if (!bar) return;
        const isOpen = bar.style.display === 'flex';
        const next = (forceState !== null) ? Boolean(forceState) : !isOpen;
        bar.style.display = next ? 'flex' : 'none';
        if (target === 'flow') flowFilterVisible = next;
        else themeFilterVisible = next;
    }

    function toggleCoreFormatBar(forceState = null) {
        const bar = document.getElementById('mf-core-format-bar');
        if (!bar) return;
        const next = (forceState !== null) ? Boolean(forceState) : (bar.style.display === 'none' || !bar.style.display);
        coreFormatBarVisible = next;
        bar.style.display = next ? 'flex' : 'none';
    }

    function openCoreMetaModal() {
        const th = getActiveTheme();
        if (!th) return;
        document.getElementById('mf-cm-title').value = th.coreTitle || (th.name + ' — Core');
        const aliasRow = document.getElementById('mf-cm-aliases-group');
        if (aliasRow) aliasRow.style.display = th.isSystemHighlight ? 'none' : 'flex';
        document.getElementById('mf-cm-aliases').value = (th.aliases || []).join(', ');
        document.getElementById('mf-core-meta-modal').style.display = 'flex';
    }

    async function saveCoreMetaModal() {
        const th = getActiveTheme();
        if (!th) return;
        th.coreTitle = document.getElementById('mf-cm-title').value.trim() || (th.name + ' — Core');
        if (!th.isSystemHighlight) {
            th.aliases = document.getElementById('mf-cm-aliases').value.split(',').map((s) => s.trim()).filter(Boolean);
        }
        th.updatedAt = Date.now();
        await MindGraphDB.putMindflowTheme(th);
        if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
        document.getElementById('mf-core-meta-modal').style.display = 'none';
        global.showToast('Đã lưu Tiêu đề Core & Từ đồng nghĩa!');
    }

    /* ==============================================
       CORE v6: DANH SÁCH COMPONENT & DESCRIPTION
       ============================================== */
    function getActiveTheme() {
        return mfThemes.find((t) => t.id === activeThemeId) || null;
    }

    function getActiveDescriptionEditor() {
        if (activeCoreCompId) {
            const el = document.querySelector(`.mf-comp-desc-editor[data-comp-id="${activeCoreCompId}"]`);
            if (el) return el;
        }
        return document.querySelector('.mf-comp-desc-editor');
    }

    function syncExpandedEditorsToMemory() {
        const th = getActiveTheme();
        if (!th || !Array.isArray(th.coreComponents)) return;
        document.querySelectorAll('.mf-comp-desc-editor').forEach((ed) => {
            const cid = ed.getAttribute('data-comp-id');
            const comp = th.coreComponents.find((c) => c.id === cid);
            if (!comp) return;
            if (ed.tagName === 'TEXTAREA') {
                comp.description = global.fastTextToHtml(ed.value);
            } else {
                comp.description = global.serializeEditorHTML(ed.innerHTML);
            }
            comp.updatedAt = Date.now();
        });
    }

    async function renderCoreComponents() {
        const listEl = document.getElementById('mf-core-components-list');
        const th = getActiveTheme();
        if (!listEl || !th) return;
        const comps = Array.isArray(th.coreComponents) ? th.coreComponents : [];

        if (comps.length === 0) {
            listEl.innerHTML = `<div class="mf-core-empty">Chưa có Component nào trong Core.<br>Nhập tóm tắt bên dưới để thêm Component đầu tiên (tự động đồng bộ sang Từ điển).</div>`;
            return;
        }

        const hydratedDescMap = new Map();
        for (const c of comps) {
            if (expandedComponentIds.has(c.id)) {
                hydratedDescMap.set(c.id, await global.hydrateEditorHTML(c.description || ''));
            }
        }

        listEl.innerHTML = comps.map((c, idx) => {
            const isExpanded = expandedComponentIds.has(c.id);
            const hasDesc = MigrationEngine.hasMeaningfulHtml(c.description);
            return `
                <div class="mf-comp-card ${isExpanded ? 'expanded' : ''}" data-comp-id="${c.id}">
                    <div class="mf-comp-box" onclick="Mindflow.toggleComponent('${c.id}')">
                        <div class="mf-comp-box-main">
                            <span class="mf-comp-chevron">${isExpanded ? '▾' : '▸'}</span>
                            <div class="mf-comp-title-text">${global.escapeHtml(c.title || '(Chưa đặt tên Component)')}</div>
                        </div>
                        <div class="mf-comp-actions" onclick="event.stopPropagation()">
                            ${hasDesc && !isExpanded ? `<span class="mf-comp-has-desc" title="Có mô tả chi tiết">📝</span>` : ''}
                            <button onclick="Mindflow.moveComponent('${c.id}', -1)" ${idx === 0 ? 'disabled' : ''} title="Đưa lên">↑</button>
                            <button onclick="Mindflow.moveComponent('${c.id}', 1)" ${idx === comps.length - 1 ? 'disabled' : ''} title="Đưa xuống">↓</button>
                            <button onclick="Mindflow.editComponentTitle('${c.id}')" title="Sửa nội dung Component">✏️</button>
                            <button class="btn-danger" onclick="Mindflow.deleteComponent('${c.id}')" title="Xóa Component">🗑</button>
                        </div>
                    </div>
                    ${isExpanded ? `
                        <div class="mf-comp-desc-wrap">
                            ${global.isFastTypingMode?.()
                                ? `<textarea class="mf-comp-desc-editor mf-comp-desc-textarea custom-scroll" data-comp-id="${c.id}" spellcheck="false" autocomplete="off" autocorrect="off" placeholder="Nhập mô tả chi tiết (Chế độ gõ nhanh)..." onfocus="Mindflow.onCoreDescFocus('${c.id}')" oninput="Mindflow.onCoreDescInput('${c.id}')" onblur="Mindflow.flushSave()">${global.escapeHtml(global.htmlToFastText(c.description || ''))}</textarea>`
                                : `<div class="mf-comp-desc-editor custom-scroll" data-comp-id="${c.id}" contenteditable="true" spellcheck="false" autocorrect="off" onfocus="Mindflow.onCoreDescFocus('${c.id}')" oninput="Mindflow.onCoreDescInput('${c.id}')" onblur="Mindflow.flushSave()">${hydratedDescMap.get(c.id) || ''}</div>`
                            }
                        </div>
                    ` : ''}
                </div>
            `;
        }).join('');

        // Gắn RichImageTools + paste ảnh cho các ô Description đang mở
        listEl.querySelectorAll('.mf-comp-desc-editor').forEach((ed) => {
            const cid = ed.getAttribute('data-comp-id');
            ed.addEventListener('glossary-expanded', () => onCoreDescInput(cid));
            if (ed.tagName === 'TEXTAREA') return;
            if (global.RichImageTools) {
                global.RichImageTools.attachImageSelection(ed, () => onCoreDescInput(cid));
            }
            if (!ed.dataset.pasteBound) {
                ed.dataset.pasteBound = '1';
                ed.addEventListener('paste', async (e) => {
                    await global.handleRichEditorPaste(e, {
                        onImageFile: async (file) => {
                            activeCoreCompId = cid;
                            saveCoreSelection();
                            try {
                                const { mediaId, blobUrl } = await global.resizeAndStoreImageFile(file, 1400, false);
                                restoreCoreSelection();
                                document.execCommand('insertHTML', false, `<img src="${blobUrl}" data-media-id="${mediaId}" style="width:80%; max-width:100%; display:block; margin:8px auto;" alt="image">`);
                                onCoreDescInput(cid);
                                global.showToast('Đã dán ảnh vào Description!');
                            } catch (_) {}
                        },
                        onAfterPlainPaste: () => onCoreDescInput(cid)
                    });
                });
            }
        });
    }

    async function toggleComponent(compId) {
        syncExpandedEditorsToMemory();
        if (global.RichImageTools) global.RichImageTools.deselectRichImage();
        if (expandedComponentIds.has(compId)) {
            expandedComponentIds.delete(compId);
            if (activeCoreCompId === compId) activeCoreCompId = null;
        } else {
            expandedComponentIds.add(compId);
            activeCoreCompId = compId;
        }
        await renderCoreComponents();
    }

    async function addComponentFromInput() {
        const th = getActiveTheme();
        if (!th) return;
        const inp = document.getElementById('mf-core-new-comp-input');
        const title = (inp?.value || '').trim();
        if (!title) {
            global.openModalPrompt('Nội dung tóm tắt Component mới:', '', async (val) => {
                if (!val || !val.trim()) return;
                await insertNewComponent(val.trim());
            });
            return;
        }
        inp.value = '';
        await insertNewComponent(title);
    }

    async function insertNewComponent(title, descriptionHtml = '') {
        const th = getActiveTheme();
        if (!th) return;
        syncExpandedEditorsToMemory();
        const now = Date.now();
        const comp = {
            id: 'comp_' + now + '_' + Math.random().toString(36).slice(2, 5),
            title,
            description: descriptionHtml,
            createdAt: now,
            updatedAt: now
        };
        if (!Array.isArray(th.coreComponents)) th.coreComponents = [];
        th.coreComponents.push(comp);
        expandedComponentIds.add(comp.id);
        activeCoreCompId = comp.id;
        await saveThemeCore(true);
        await renderCoreComponents();
        if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
        global.showToast('Đã thêm Component (đã đồng bộ sang Từ điển)!');
    }

    function editComponentTitle(compId) {
        const th = getActiveTheme();
        if (!th) return;
        const comp = (th.coreComponents || []).find((c) => c.id === compId);
        if (!comp) return;
        global.openModalPrompt('Sửa nội dung Component:', comp.title, async (val) => {
            if (!val || !val.trim()) return;
            syncExpandedEditorsToMemory();
            comp.title = val.trim();
            comp.updatedAt = Date.now();
            await saveThemeCore(true);
            await renderCoreComponents();
            if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
        });
    }

    async function moveComponent(compId, delta) {
        const th = getActiveTheme();
        if (!th || !Array.isArray(th.coreComponents)) return;
        syncExpandedEditorsToMemory();
        const idx = th.coreComponents.findIndex((c) => c.id === compId);
        const targetIdx = idx + delta;
        if (idx < 0 || targetIdx < 0 || targetIdx >= th.coreComponents.length) return;
        const [item] = th.coreComponents.splice(idx, 1);
        th.coreComponents.splice(targetIdx, 0, item);
        await saveThemeCore(true);
        await renderCoreComponents();
        if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
    }

    function deleteComponent(compId) {
        const th = getActiveTheme();
        if (!th) return;
        const comp = (th.coreComponents || []).find((c) => c.id === compId);
        if (!comp) return;
        global.openModalConfirm(`Xóa Component "${comp.title}" và mô tả chi tiết bên trong?`, async (ok) => {
            if (!ok) return;
            syncExpandedEditorsToMemory();
            th.coreComponents = th.coreComponents.filter((c) => c.id !== compId);
            expandedComponentIds.delete(compId);
            if (activeCoreCompId === compId) activeCoreCompId = null;
            await saveThemeCore(true);
            await renderCoreComponents();
            if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
            global.showToast('Đã xóa Component!');
        });
    }

    function onCoreDescFocus(compId) {
        activeCoreCompId = compId;
    }

    function onCoreDescInput(compId) {
        activeCoreCompId = compId;
        scheduleCoreAutoSave();
    }

    function setCoreSaveBadge(dirty) {
        themeCoreDirty = dirty;
        const b = document.getElementById('mf-core-save-badge');
        if (!b) return;
        b.className = 'save-badge ' + (dirty ? 'dirty' : 'saved');
        b.innerText = dirty ? '●' : '✓';
    }

    function scheduleCoreAutoSave() {
        if (!activeThemeId) return;
        if (!themeCoreDirty) setCoreSaveBadge(true);
        if (themeCoreSaveTimer) clearTimeout(themeCoreSaveTimer);
        themeCoreSaveTimer = setTimeout(() => saveThemeCore(true), 2500);
    }

    async function saveThemeCore(silent = false) {
        if (!activeThemeId) return;
        if (themeCoreSaveTimer) { clearTimeout(themeCoreSaveTimer); themeCoreSaveTimer = null; }
        const th = getActiveTheme();
        if (!th) return;
        syncExpandedEditorsToMemory();
        const titleEl = document.getElementById('mf-core-title');
        if (titleEl) th.coreTitle = titleEl.value.trim() || (th.name + ' — Core');
        const aliasEl = document.getElementById('mf-core-aliases');
        if (aliasEl && !th.isSystemHighlight) {
            th.aliases = aliasEl.value.split(',').map((s) => s.trim()).filter(Boolean);
        }
        th.coreContent = '';
        th.updatedAt = Date.now();
        await MindGraphDB.putMindflowTheme(th);
        setCoreSaveBadge(false);
        if (!silent) {
            if (global.ThemeDictionary) await global.ThemeDictionary.refreshForOU(activeOuId);
            global.showToast('Đã lưu Core!');
        }
    }

    function coreExecCmd(cmd, val = null) {
        const ed = getActiveDescriptionEditor();
        if (!ed) { global.showToast('Hãy bấm mở 1 Component để soạn thảo Description trước.'); return; }
        ed.focus();
        document.execCommand(cmd, false, val);
        scheduleCoreAutoSave();
    }

    function saveCoreSelection() {
        const sel = window.getSelection();
        if (sel.rangeCount > 0) coreSavedRange = sel.getRangeAt(0);
    }

    function restoreCoreSelection() {
        const ed = getActiveDescriptionEditor();
        if (!ed) return false;
        ed.focus();
        if (coreSavedRange && ed.contains(coreSavedRange.commonAncestorContainer)) {
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(coreSavedRange);
        }
        return true;
    }

    function coreInsertLink() {
        const ed = getActiveDescriptionEditor();
        if (!ed) { global.showToast('Hãy mở 1 Component trước khi chèn Link.'); return; }
        saveCoreSelection();
        global.openModalPrompt('Nhập đường dẫn (URL):', 'https://', (url) => {
            if (url && url.trim() && restoreCoreSelection()) {
                document.execCommand('createLink', false, url.trim());
                scheduleCoreAutoSave();
            }
        });
    }

    function coreInsertImage() {
        const ed = getActiveDescriptionEditor();
        if (!ed) { global.showToast('Hãy mở 1 Component trước khi chèn Ảnh.'); return; }
        saveCoreSelection();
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
                    if (restoreCoreSelection()) {
                        document.execCommand('insertHTML', false, `<img src="${blobUrl}" data-media-id="${mediaId}" style="width:80%; max-width:100%; display:block; margin:8px auto;" alt="image">`);
                        inserted++;
                    }
                }
                scheduleCoreAutoSave();
                global.showToast(`Đã chèn ${inserted} ảnh! Chạm vào ảnh để thu phóng, cắt hoặc tải về.`);
            } catch (err) { global.openModalAlert('Lỗi chèn ảnh: ' + err.message); }
        };
        picker.click();
    }

    async function downloadAllImagesInCurrentCore() {
        await saveThemeCore(true);
        const th = getActiveTheme();
        if (!th) return;
        const ids = Array.from(MigrationEngine.extractMediaIdsDeep(th.coreComponents || []));
        if (ids.length === 0) { global.showToast('Core của Theme này chưa có ảnh nào.'); return; }
        await global.downloadMediaBatch(ids, (th.name || 'Theme') + '_Core_Images');
    }

    function buildStructuredCoreHtmlForExport(th) {
        const comps = Array.isArray(th?.coreComponents) ? th.coreComponents : [];
        if (comps.length === 0) return '<p>(Chưa có Component nào)</p>';
        return comps.map((c) => `<h2>${global.escapeHtml(c.title || 'Component')}</h2>${c.description || '<p><br></p>'}`).join('');
    }

    async function exportThemeCore(format) {
        await saveThemeCore(true);
        const th = getActiveTheme();
        if (!th) return;
        const title = th.coreTitle || (th.name + ' — Core');
        const html = buildStructuredCoreHtmlForExport(th);
        try {
            if (format === 'docx') { global.showToast('Đang xuất .docx...'); await DocxUtils.exportDocx(title, html); global.showToast('Đã xuất .docx!'); }
            else if (format === 'txt') { DocxUtils.exportTxt(title, html); global.showToast('Đã xuất .txt!'); }
            else if (format === 'pdf') await DocxUtils.exportPdfPrint(title, html);
        } catch (err) { global.openModalAlert('Lỗi xuất Core: ' + err.message); }
    }

    function triggerImportCore() { const inp = document.getElementById('mfCoreImportInput'); inp.value = ''; inp.click(); }

    function parseImportedHtmlToComponents(fallbackTitle, html) {
        const div = document.createElement('div');
        div.innerHTML = html || '';
        const headings = div.querySelectorAll('h1, h2, h3');
        if (headings.length === 0) {
            return [{ title: fallbackTitle || 'Tài liệu đã nhập', description: html || '' }];
        }
        const comps = [];
        let curTitle = null;
        let curParts = [];
        Array.from(div.childNodes).forEach((node) => {
            if (node.nodeType === Node.ELEMENT_NODE && ['H1', 'H2', 'H3'].includes(node.tagName)) {
                if (curTitle !== null || curParts.length > 0) {
                    comps.push({ title: curTitle || fallbackTitle || 'Mở đầu', description: curParts.join('') });
                }
                curTitle = (node.textContent || '').trim() || 'Component';
                curParts = [];
            } else {
                curParts.push(node.nodeType === Node.ELEMENT_NODE ? node.outerHTML : global.escapeHtml(node.textContent || ''));
            }
        });
        if (curTitle !== null || curParts.length > 0) {
            comps.push({ title: curTitle || fallbackTitle || 'Component', description: curParts.join('') });
        }
        return comps.length > 0 ? comps : [{ title: fallbackTitle || 'Tài liệu đã nhập', description: html || '' }];
    }

    async function handleImportCore(e) {
        const file = e.target.files[0]; e.target.value = ''; if (!file) return;
        const th = getActiveTheme();
        if (!th) return;
        try {
            const { title, html } = await DocxUtils.importDocumentFile(file);
            const importedComps = parseImportedHtmlToComponents(title, html);
            global.openModalConfirm(
                `Nhập "${file.name}" sẽ thêm ${importedComps.length} Component mới vào Core của Theme "${th.name}". Tiếp tục?`,
                async (ok) => {
                    if (!ok) return;
                    syncExpandedEditorsToMemory();
                    const now = Date.now();
                    if (!Array.isArray(th.coreComponents)) th.coreComponents = [];
                    importedComps.forEach((ic, idx) => {
                        th.coreComponents.push({
                            id: 'comp_imp_' + now + '_' + idx,
                            title: ic.title,
                            description: ic.description,
                            createdAt: now + idx,
                            updatedAt: now + idx
                        });
                    });
                    await saveThemeCore(false);
                    await renderCoreComponents();
                }
            );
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
            inp.addEventListener('input', () => {
                updateDraftFromComposer(target, inp);
                scheduleAutoResizeCompose(inp);
            }, { passive: true });
            inp.addEventListener('glossary-expanded', () => {
                updateDraftFromComposer(target, inp);
                scheduleAutoResizeCompose(inp);
            });
            const trackCaret = () => {
                if (typeof inp.selectionStart === 'number') lastCaretPos[target] = inp.selectionStart;
            };
            inp.addEventListener('keyup', trackCaret, { passive: true });
            inp.addEventListener('click', trackCaret, { passive: true });
            inp.addEventListener('blur', () => {
                trackCaret();
                updateDraftFromComposer(target, inp);
                persistFlowDraftsNow(true);
            });
            inp.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey && !isTouchDevice()) {
                    e.preventDefault();
                    sendMessage(target);
                }
            });
            inp.addEventListener('paste', async (e) => {
                for (const item of (e.clipboardData?.items || [])) {
                    if (item.type && item.type.startsWith('image/')) {
                        e.preventDefault(); const file = item.getAsFile(); if (!file) return;
                        try {
                            const res = await global.resizeAndStoreImageFile(file, 1600, false);
                            getPendingArrays(target).atts.push({ id: 'att_' + Date.now(), mediaId: res.mediaId, name: res.name || 'pasted_image.jpg', mimeType: res.mimeType || 'image/jpeg', size: res.size || 0, kind: 'image' });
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
        window.addEventListener('resize', () => {
            ['mf-compose-input', 'mf-tf-compose-input'].forEach((id) => {
                const el = document.getElementById(id);
                if (el) { delete el.dataset.maxH; if (el.value) scheduleAutoResizeCompose(el); }
            });
            if (currentSubView === 'theme') updateSplitPaneVisibility();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                if (isBulkSelectMode) exitBulkSelectMode();
                else if (currentSubView === 'flow' && rootPendingReply) cancelReply('flow');
                else if (currentSubView === 'theme' && themePendingReply) cancelReply('theme');
            }
        });

        document.getElementById('mf-core-new-comp-input')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                addComponentFromInput();
            }
        });
    }



    function resetThemeSplit50() {
        themeFlowCollapsed = false;
        themeCoreCollapsed = false;
        const l = document.getElementById('mf-theme-flow-pane');
        if (l) { l.dataset.splitPct = 50; l.dataset.splitVPct = 50; }
        updateSplitPaneVisibility();
    }

    function getPaneZoom(key) {
        return mfUI[key]?.zoom || 100;
    }

    function getPaneCollapseStates() {
        return { flowCollapsed: themeFlowCollapsed, coreCollapsed: themeCoreCollapsed, isSysTheme: Boolean(getActiveTheme()?.isSystemHighlight) };
    }

    async function applyFastModeChange() {
        if (currentSubView === 'theme') {
            await saveThemeCore(true);
            await renderCoreComponents();
        }
    }

    function getNavState() {
        return {
            view: 'mindflow',
            ouId: activeOuId,
            sub: currentSubView,
            themeId: currentSubView === 'theme' ? activeThemeId : null
        };
    }

    async function restoreNavState(st) {
        await onEnter(st.ouId);
        if (st.sub === 'flow') {
            await switchSubView('flow', true);
        } else if (st.sub === 'theme') {
            await switchSubView('theme', true, st.themeId || activeThemeId);
        }
    }

    function mindflowBack() {
        if (currentSubView !== 'landing') switchSubView('landing');
        else global.navigateTo('ou-hub');
    }

    function getSubView() { return currentSubView; }

    function coreUndo() {
        const ed = getActiveDescriptionEditor();
        if (!ed) return;
        ed.focus();
        document.execCommand('undo');
        scheduleCoreAutoSave();
    }

    function coreRedo() {
        const ed = getActiveDescriptionEditor();
        if (!ed) return;
        ed.focus();
        document.execCommand('redo');
        scheduleCoreAutoSave();
    }

    async function coreApplyKeywords() {
        const ed = getActiveDescriptionEditor();
        if (!ed || !global.ThemeDictionary) {
            global.showToast('Hãy bấm mở 1 Component trước.');
            return;
        }
        if (await global.ThemeDictionary.applyToRichEditor(ed)) {
            scheduleCoreAutoSave();
            global.showToast('Đã áp dụng Từ điển Theme cho Description!');
        } else {
            global.showToast('Không có từ khóa Theme nào khớp trong Description này.');
        }
    }

    global.Mindflow = {
        onEnter, flushSave, switchSubView, mindflowBack, getSubView, getNavState, restoreNavState, applyFastModeChange, toggleCoreFormatBar, openCoreMetaModal, saveCoreMetaModal, resetThemeSplit50, getPaneZoom, getPaneCollapseStates, coreUndo, coreRedo, coreApplyKeywords, openLandingNoteModal, saveLandingNoteModal,
        onTimeFilterChange, resetTimeFilter, toggleFilterBar, toggleSearchBar, onSearchInput, onSearchKeydown, stepSearchMatch, startReply, startReplyFromContext, cancelReply, jumpToMessage, changeZoom, resetZoom,
        openAppearanceModal, previewAppearance, pickAppearanceBg, clearAppearanceBg, cancelAppearanceModal, saveAppearanceModal,
        loadMoreMessages, scrollToLatest, pickComposerImage, pickComposerFile, promptComposerLink, removePending, insertStickerShortcode, addPendingSticker, sendStickerMessage, appendAudioMessage, getLoadedItemById, refreshActiveStreamAfterAudioUpdate, sendMessage,
        openImageLightbox, downloadLightboxImage, downloadAttachment, downloadMsgImages, deleteMsgFromContext, deleteSelectedFromRootflow, downloadAllImagesInCurrentCore, openContextMenuAtEl, onMsgContextMenu, onMsgTouchStart, onMsgTouchMove, onMsgTouchEnd,
        enterBulkSelectMode, exitBulkSelectMode, onMsgCardClick, toggleSelectAllVisible, openBulkThemeModal, switchBulkThemeTab, createThemeInlineForBulk, applyBulkThemeModal, quickRemoveSelectedFromCurrentTheme, copyMsgContent, toggleHighlightMsg, openAddThemeModal, createThemeInlineAndSelect, saveAddThemeModal,
        openEditMsgModal, saveEditMsgModal, openHistoryModal,
        openTheme, openThemeDirect, createTheme, renameCurrentTheme, deleteCurrentTheme, toggleThemePane, toggleComponent, addComponentFromInput, editComponentTitle, moveComponent, deleteComponent, onCoreDescFocus, onCoreDescInput,
        scheduleCoreAutoSave, saveThemeCore, coreExecCmd, coreInsertLink, coreInsertImage,
        exportThemeCore, triggerImportCore, handleImportCore
    };
})(window);
