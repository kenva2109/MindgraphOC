/* =========================================================
   dictionary.js - Từ Điển Khái Niệm Đồng Bộ Trực Tiếp Với Theme (Theo OU)
   - Single Source of Truth: Đọc trực tiếp từ mindflow_themes của OU đang mở
   - Định nghĩa = danh sách tóm tắt các Component trong Core của Theme tương ứng
   - Rê chuột (PC) hoặc Chạm (Mobile/PC) vào từ khóa highlight (.kw-hl) -> hiện
     thẻ Popover xem nhanh các Component + nút "↗ Xem chi tiết Theme" nhảy thẳng
     sang Mindflow -> Theme tương ứng!
   ========================================================= */
(function (global) {
    let cachedOuId = null;
    let cachedThemes = [];
    let themeById = new Map();
    let popoverPinned = false;
    let hoverHideTimer = null;
    let listenersBound = false;

    function isDictEligibleTheme(th) {
        return th && !th.isSystemHighlight && (th.name || '').trim().length > 0;
    }

    function getThemeComponentSummaries(th) {
        if (!th) return [];
        const comps = Array.isArray(th.coreComponents) ? th.coreComponents : [];
        return comps
            .map((c) => (c?.title || '').trim())
            .filter(Boolean);
    }

    function buildTooltipPlainText(th) {
        const items = getThemeComponentSummaries(th);
        if (items.length === 0) return `${th.name}: (Chưa có component nào trong Core)`;
        return `${th.name}:\n` + items.map((s) => `• ${s}`).join('\n');
    }

    async function refreshForOU(ouId = null) {
        const targetOuId = ouId || (global.getCurrentOUId ? global.getCurrentOUId() : null);
        cachedOuId = targetOuId;
        if (!targetOuId) {
            cachedThemes = [];
            themeById = new Map();
            return [];
        }
        const raw = await MindGraphDB.getMindflowThemesByOU(targetOuId);
        cachedThemes = raw
            .filter(isDictEligibleTheme)
            .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        themeById = new Map(raw.map((t) => [t.id, t]));
        bindPopoverEventsOnce();
        return cachedThemes;
    }

    // Tạo danh sách từ khóa khớp (Tên Theme + Aliases), sắp xếp dài -> ngắn để tránh đè từ con
    function getMatchEntries() {
        const entries = [];
        cachedThemes.forEach((th) => {
            const terms = [th.name, ...(Array.isArray(th.aliases) ? th.aliases : [])];
            const seen = new Set();
            terms.forEach((rawTerm) => {
                const term = String(rawTerm || '').trim();
                if (!term) return;
                const low = term.toLowerCase();
                if (seen.has(low)) return;
                seen.add(low);
                entries.push({ term, theme: th });
            });
        });
        entries.sort((a, b) => b.term.length - a.term.length);
        return entries;
    }

    // Áp dụng highlight từ điển lên trình soạn thảo bằng TreeWalker (an toàn với ảnh & DOM)
    async function applyToRichEditor(editorEl) {
        if (!editorEl) return false;
        if (global.Abbreviations && global.Abbreviations.isComposing()) return false;

        await refreshForOU();
        let changed = false;

        // 1. Gỡ các span.kw-hl cũ
        editorEl.querySelectorAll('span.kw-hl').forEach((sp) => {
            sp.replaceWith(document.createTextNode(sp.textContent || ''));
            changed = true;
        });
        editorEl.normalize();

        const entries = getMatchEntries();
        if (entries.length === 0) return changed;

        const textNodes = [];
        const walker = document.createTreeWalker(editorEl, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                if (!node.data || !node.data.trim()) return NodeFilter.FILTER_REJECT;
                const p = node.parentElement;
                if (p && (p.closest('.escaped-text') || p.tagName === 'SCRIPT' || p.tagName === 'STYLE')) {
                    return NodeFilter.FILTER_REJECT;
                }
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        let cur;
        while ((cur = walker.nextNode())) textNodes.push(cur);

        const escapeRegex = /\/([^/<>]+)\//g;
        const patterns = entries.map((en) => ({
            term: en.term,
            theme: en.theme,
            re: new RegExp(
                `(^|[\\s\\u00A0.,;!?()\\[\\]{}"'<>\\-:])(${en.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=[\\s\\u00A0.,;!?()\\[\\]{}"'<>\\-:]|$)`,
                'gi'
            )
        }));

        textNodes.forEach((node) => {
            let text = node.data;
            let localChanged = false;
            const escapes = [];
            text = text.replace(escapeRegex, (m, p1) => {
                escapes.push(p1);
                localChanged = true;
                return `%%ESC${escapes.length - 1}%%`;
            });

            // Bảo vệ các thẻ kw-hl đã chèn ở lượt từ dài hơn bằng token tạm
            const matchedTokens = [];
            let working = text;

            patterns.forEach(({ theme, re }) => {
                re.lastIndex = 0;
                working = working.replace(re, (m, p1, p2) => {
                    localChanged = true;
                    const idx = matchedTokens.length;
                    matchedTokens.push({ text: p2, theme });
                    return `${p1}%%KW${idx}%%`;
                });
            });

            if (!localChanged) return;

            let html = global.escapeHtml(working);
            matchedTokens.forEach(({ text: matchedText, theme }, i) => {
                const tip = global.escapeHtml(buildTooltipPlainText(theme));
                html = html.replace(
                    `%%KW${i}%%`,
                    `<span class="kw-hl" data-theme-id="${theme.id}" title="${tip}">${global.escapeHtml(matchedText)}</span>`
                );
            });
            escapes.forEach((t, i) => {
                html = html.replace(`%%ESC${i}%%`, `<span class="escaped-text">${global.escapeHtml(t)}</span>`);
            });

            const temp = document.createElement('span');
            temp.innerHTML = html;
            const frag = document.createDocumentFragment();
            while (temp.firstChild) frag.appendChild(temp.firstChild);
            node.replaceWith(frag);
            changed = true;
        });

        return changed;
    }

    // --- Popover xem nhanh (Hover trên PC + Chạm trên Mobile/PC) ---
    async function showPopoverForEl(el, pin = false) {
        const themeId = el?.getAttribute('data-theme-id');
        if (!themeId) return;
        const pop = document.getElementById('dict-hover-popover');
        if (!pop) return;

        // Lấy bản mới nhất từ IndexedDB (hoặc cache) để định nghĩa luôn đồng bộ 100%
        let th = await MindGraphDB.getMindflowTheme(themeId);
        if (!th) th = themeById.get(themeId);
        if (!th) {
            hidePopover(true);
            return;
        }

        if (hoverHideTimer) { clearTimeout(hoverHideTimer); hoverHideTimer = null; }
        popoverPinned = pin;

        const comps = getThemeComponentSummaries(th);
        const compHtml = comps.length > 0
            ? `<ul class="dict-pop-list">${comps.map((c) => `<li>${global.escapeHtml(c)}</li>`).join('')}</ul>`
            : `<div class="dict-pop-empty">Theme này chưa có Component nào trong Core.</div>`;

        pop.innerHTML = `
            <div class="dict-pop-header">
                <b>🏷 ${global.escapeHtml(th.name)}</b>
                <button class="dict-pop-close" onclick="ThemeDictionary.hidePopover(true)" title="Đóng">✕</button>
            </div>
            <div class="dict-pop-body custom-scroll">${compHtml}</div>
            <div class="dict-pop-footer">
                <span style="font-size:11px; opacity:0.7;">${comps.length} component</span>
                <button class="btn-primary" style="padding:4px 10px; font-size:12px;" onclick="ThemeDictionary.jumpToTheme('${th.id}')">↗ Mở chi tiết Theme</button>
            </div>
        `;
        pop.style.display = 'flex';

        const rect = el.getBoundingClientRect();
        const pw = Math.min(340, window.innerWidth - 16);
        pop.style.width = pw + 'px';
        const ph = pop.offsetHeight || 180;
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - pw - 8));
        const spaceBelow = window.innerHeight - rect.bottom;
        const top = (spaceBelow > ph + 14)
            ? (rect.bottom + 8)
            : Math.max(8, rect.top - ph - 8);
        pop.style.left = left + 'px';
        pop.style.top = top + 'px';
    }

    function scheduleHidePopover() {
        if (popoverPinned) return;
        if (hoverHideTimer) clearTimeout(hoverHideTimer);
        hoverHideTimer = setTimeout(() => {
            if (!popoverPinned) hidePopover(true);
        }, 260);
    }

    function hidePopover(force = false) {
        if (!force && popoverPinned) return;
        popoverPinned = false;
        if (hoverHideTimer) { clearTimeout(hoverHideTimer); hoverHideTimer = null; }
        const pop = document.getElementById('dict-hover-popover');
        if (pop) pop.style.display = 'none';
    }

    function bindPopoverEventsOnce() {
        if (listenersBound) return;
        listenersBound = true;

        // PC Hover: rê chuột vào .kw-hl mở ngay Popover xem nhanh Component
        document.addEventListener('mouseover', (e) => {
            const kw = e.target?.closest?.('.kw-hl[data-theme-id]');
            if (kw && !popoverPinned) {
                showPopoverForEl(kw, false);
            }
        });
        document.addEventListener('mouseout', (e) => {
            const kw = e.target?.closest?.('.kw-hl[data-theme-id]');
            if (kw && !popoverPinned) {
                scheduleHidePopover();
            }
        });

        // Giữ Popover mở khi chuột di chuyển từ từ khóa sang nút "Mở chi tiết Theme" bên trong Popover
        const pop = document.getElementById('dict-hover-popover');
        if (pop) {
            pop.addEventListener('mouseenter', () => {
                if (hoverHideTimer) { clearTimeout(hoverHideTimer); hoverHideTimer = null; }
            });
            pop.addEventListener('mouseleave', () => scheduleHidePopover());
        }

        // Click / Chạm vào .kw-hl:
        // - Ctrl+Click (PC): nhảy thẳng sang Theme
        // - Click/Tap thường: ghim Popover xem tóm tắt Component + nút nhảy sang Theme (tránh nhảy nhầm trên điện thoại)
        document.addEventListener('click', (e) => {
            const kw = e.target?.closest?.('.kw-hl[data-theme-id]');
            if (kw) {
                const tid = kw.getAttribute('data-theme-id');
                if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    jumpToTheme(tid);
                } else {
                    showPopoverForEl(kw, true);
                }
                return;
            }
            const p = document.getElementById('dict-hover-popover');
            if (p && p.style.display === 'flex' && !p.contains(e.target)) {
                hidePopover(true);
            }
        });
    }

    // Nhảy thẳng từ bất kỳ đâu (Mindgraph / Come to live / Modal Từ điển) sang Mindflow -> đúng Theme
    async function jumpToTheme(themeId) {
        hidePopover(true);
        close();
        const th = await MindGraphDB.getMindflowTheme(themeId);
        if (!th) {
            global.openModalAlert('Theme này không còn tồn tại.');
            return;
        }
        if (typeof global.navigateToState === 'function') {
            await global.navigateToState({
                view: 'mindflow',
                ouId: th.ouId || global.getCurrentOUId(),
                sub: 'theme',
                themeId: th.id
            }, true);
        } else {
            await global.navigateTo('mindflow');
            if (global.Mindflow?.openThemeDirect) await global.Mindflow.openThemeDirect(themeId);
        }
    }

    // --- Modal UI: Từ điển Theme (Đồng bộ theo OU) ---
    const DICT_SORT_LS_KEY = 'MINDHUB_DICT_SORT_V1';
    let dictSortOrder = (() => {
        try { return localStorage.getItem(DICT_SORT_LS_KEY) || 'name-asc'; } catch (_) { return 'name-asc'; }
    })();

    function setSortOrder(order) {
        dictSortOrder = order || 'name-asc';
        try { localStorage.setItem(DICT_SORT_LS_KEY, dictSortOrder); } catch (_) {}
        renderModalList();
    }

    async function open(searchQuery = '') {
        const ou = global.getCurrentOU ? global.getCurrentOU() : null;
        if (!ou) {
            global.openModalAlert('Hãy mở một OU trước để xem Từ điển Theme của OU đó.');
            return;
        }
        await refreshForOU(ou.id);
        document.getElementById('dict-ou-name').innerText = ou.name;
        const searchInp = document.getElementById('dict-search-input');
        if (searchInp) searchInp.value = searchQuery || '';
        const sortSel = document.getElementById('dict-sort-select');
        if (sortSel) sortSel.value = dictSortOrder;
        await renderModalList();
        document.getElementById('dictionary-modal').style.display = 'flex';
    }

    function close() {
        document.getElementById('dictionary-modal').style.display = 'none';
    }

    async function renderModalList() {
        const q = (document.getElementById('dict-search-input')?.value || '').trim().toLowerCase();
        const listEl = document.getElementById('dict-theme-list');
        if (!listEl) return;

        const filtered = cachedThemes.filter((th) => {
            if (!q) return true;
            if ((th.name || '').toLowerCase().includes(q)) return true;
            if ((th.aliases || []).some((a) => a.toLowerCase().includes(q))) return true;
            return getThemeComponentSummaries(th).some((c) => c.toLowerCase().includes(q));
        });

        const cmp = global.compareViText || ((a, b) => String(a || '').localeCompare(String(b || ''), 'vi', { numeric: true, sensitivity: 'base' }));
        const getCreated = global.resolveItemCreatedTs || ((x) => x.createdAt || x.updatedAt || 0);
        const [sType, sDir] = String(dictSortOrder || 'name-asc').split('-');
        const mult = sDir === 'desc' ? -1 : 1;
        filtered.sort((a, b) => {
            if (sType === 'name') return cmp(a.name || '', b.name || '') * mult;
            if (sType === 'created') return (getCreated(a) - getCreated(b)) * mult;
            if (sType === 'modified') return ((a.updatedAt || getCreated(a)) - (b.updatedAt || getCreated(b))) * mult;
            return 0;
        });

        if (filtered.length === 0) {
            listEl.innerHTML = `<div style="text-align:center; padding:24px; opacity:0.75; font-size:13px;">
                ${cachedThemes.length === 0
                    ? 'OU này chưa có Theme nào (ngoài Highlight). Bấm <b>+ Tạo Theme mới</b> để bắt đầu xây Từ điển.'
                    : 'Không tìm thấy khái niệm/Theme nào khớp từ khóa tìm kiếm.'}
            </div>`;
        } else {
            listEl.innerHTML = filtered.map((th) => {
                const comps = getThemeComponentSummaries(th);
                const aliasesHtml = (th.aliases && th.aliases.length > 0)
                    ? `<div class="dict-aliases">Tên gọi khác: ${th.aliases.map((a) => `<span>${global.escapeHtml(a)}</span>`).join('')}</div>`
                    : '';
                const bodyHtml = comps.length > 0
                    ? `<ul class="dict-card-comps">${comps.map((c) => `<li>${global.escapeHtml(c)}</li>`).join('')}</ul>`
                    : `<div style="font-size:12px; opacity:0.65; font-style:italic;">Chưa có Component nào trong Core.</div>`;
                return `
                    <div class="dict-card">
                        <div class="dict-card-head">
                            <div>
                                <b style="font-size:15px;">🏷 ${global.escapeHtml(th.name)}</b>
                                ${aliasesHtml}
                            </div>
                            <button class="btn-primary" style="padding:5px 10px; font-size:12px; flex-shrink:0;" onclick="ThemeDictionary.jumpToTheme('${th.id}')">↗ Chi tiết Theme</button>
                        </div>
                        ${bodyHtml}
                    </div>
                `;
            }).join('');
        }

        // Kiểm tra từ khóa thủ công cũ (v1-v5) nếu có để cho phép chuyển sang Theme 1 chạm
        const legacyBox = document.getElementById('dict-legacy-box');
        const legacyList = await MindGraphDB.getSetting('legacyKeywords', []);
        if (legacyBox && Array.isArray(legacyList) && legacyList.length > 0) {
            legacyBox.style.display = 'block';
            document.getElementById('dict-legacy-list').innerHTML = legacyList.map((lk, idx) => `
                <div class="dict-legacy-row">
                    <div style="flex:1; min-width:0;">
                        <b>${global.escapeHtml(lk.key)}</b>: <span style="opacity:0.8;">${global.escapeHtml(lk.val)}</span>
                    </div>
                    <button class="btn-action" style="padding:3px 8px; font-size:11px;" onclick="ThemeDictionary.convertLegacyKwToTheme(${idx})">+ Thành Theme</button>
                    <button class="btn-danger" style="padding:3px 7px; font-size:11px;" onclick="ThemeDictionary.dismissLegacyKw(${idx})">✕</button>
                </div>
            `).join('');
        } else if (legacyBox) {
            legacyBox.style.display = 'none';
        }
    }

    function createThemeFromDict() {
        const ouId = global.getCurrentOUId ? global.getCurrentOUId() : null;
        if (!ouId) return;
        global.openModalPrompt('Tên Theme / Khái niệm mới:', '', async (name) => {
            if (!name || !name.trim()) return;
            const now = Date.now();
            const th = {
                id: 'theme_' + now + '_' + Math.random().toString(36).slice(2, 5),
                ouId,
                name: name.trim(),
                aliases: [],
                isSystemHighlight: false,
                coreTitle: name.trim() + ' — Core',
                coreComponents: [],
                coreContent: '',
                createdAt: now,
                updatedAt: now
            };
            await MindGraphDB.putMindflowTheme(th);
            await refreshForOU(ouId);
            await renderModalList();
            global.showToast(`Đã tạo Theme "${th.name}"! Bấm "Chi tiết Theme" để thêm Component.`);
        });
    }

    async function convertLegacyKwToTheme(idx) {
        const ouId = global.getCurrentOUId ? global.getCurrentOUId() : null;
        if (!ouId) return;
        const legacyList = await MindGraphDB.getSetting('legacyKeywords', []);
        const item = legacyList[idx];
        if (!item) return;
        const now = Date.now();
        const th = {
            id: 'theme_' + now + '_' + Math.random().toString(36).slice(2, 5),
            ouId,
            name: (item.key || 'Khái niệm').trim(),
            aliases: [],
            isSystemHighlight: false,
            coreTitle: (item.key || 'Khái niệm').trim() + ' — Core',
            coreComponents: item.val ? [{
                id: 'comp_' + now,
                title: item.val.trim(),
                description: '',
                createdAt: now,
                updatedAt: now
            }] : [],
            coreContent: '',
            createdAt: now,
            updatedAt: now
        };
        await MindGraphDB.putMindflowTheme(th);
        legacyList.splice(idx, 1);
        await MindGraphDB.setSetting('legacyKeywords', legacyList);
        await refreshForOU(ouId);
        await renderModalList();
        global.showToast(`Đã chuyển "${th.name}" thành Theme!`);
    }

    async function dismissLegacyKw(idx) {
        const legacyList = await MindGraphDB.getSetting('legacyKeywords', []);
        legacyList.splice(idx, 1);
        await MindGraphDB.setSetting('legacyKeywords', legacyList);
        await renderModalList();
    }

    global.ThemeDictionary = {
        refreshForOU,
        applyToRichEditor,
        showPopoverForEl,
        hidePopover,
        jumpToTheme,
        open,
        close,
        setSortOrder,
        renderModalList,
        createThemeFromDict,
        convertLegacyKwToTheme,
        dismissLegacyKw
    };
})(window);
