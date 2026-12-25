/* =========================================================
   abbreviations.js - Bảng Viết Tắt dùng chung toàn web (v7)
   Khắc phục triệt để lỗi không hoạt động trên điện thoại (Android Gboard /
   Samsung Keyboard / iOS Safari) và vẫn an toàn tuyệt đối với bộ gõ IME:
   - Reset isIMEComposing đồng bộ ngay trong compositionend / blur / focusin
   - Không phụ thuộc e.data (vì di động thường trả e.data === null); luôn đọc
     trực tiếp ký tự ngay trước con trỏ
   - Xử lý cả trường hợp IME chốt từ kèm dấu cách trong compositionend
   - Xử lý cả phím Enter (beforeinput / keydown) trước khi xuống dòng hoặc gửi tin
   - Hỗ trợ đầy đủ <input>, <textarea>, và contenteditable (kể cả NBSP \u00A0)
   ========================================================= */
(function (global) {
    let abbrList = []; // [{ key, val }]
    let abbrMap = new Map();
    let isIMEComposing = false;
    let boundGlobalListeners = false;
    let isExpanding = false;

    const DELIM_RE = /[\s\u00A0.,;!?]/;
    const TOKEN_BOUNDARY_RE = /[\s\u00A0.,;!?()\[\]{}"'<>\/\\\-–—:]/;

    function rebuildIndex() {
        abbrMap = new Map();
        (abbrList || []).forEach((item) => {
            const k = (item?.key || '').trim();
            if (!k) return;
            abbrMap.set(k.toLowerCase(), { key: k, val: item.val || '' });
        });
    }

    function smartCaseReplace(typedKey, originalKey, originalVal) {
        if (!originalVal) return '';
        if (typedKey === originalKey.toUpperCase() && typedKey !== typedKey.toLowerCase()) {
            return originalVal.toUpperCase();
        }
        const firstUpper = originalKey.charAt(0).toUpperCase() + originalKey.slice(1).toLowerCase();
        if (typedKey === firstUpper) {
            if (originalVal !== originalVal.toLowerCase()) return originalVal;
            return originalVal.charAt(0).toUpperCase() + originalVal.slice(1);
        }
        return originalVal;
    }

    async function load() {
        let saved = await MindGraphDB.getSetting('globalAbbr', null);
        if (!Array.isArray(saved)) {
            const abbrSeen = new Map();
            const kwSeen = new Map();
            const collect = (gl) => {
                if (!gl) return;
                (gl.abbr || []).forEach((i) => {
                    const k = (i?.key || '').trim();
                    if (k && !abbrSeen.has(k.toLowerCase())) abbrSeen.set(k.toLowerCase(), { key: k, val: i.val || '' });
                });
                (gl.kw || []).forEach((i) => {
                    const k = (i?.key || '').trim();
                    if (k && !kwSeen.has(k.toLowerCase())) kwSeen.set(k.toLowerCase(), { key: k, val: i.val || '' });
                });
            };
            collect(await MindGraphDB.getSetting('globalGlossary', null));
            collect(await MindGraphDB.getSetting('glossary', null));
            const ous = await MindGraphDB.getAllOUs();
            ous.forEach((o) => collect(o.glossary));

            saved = Array.from(abbrSeen.values());
            if (saved.length === 0) saved = [{ key: 'ko', val: 'không' }];
            await MindGraphDB.setSetting('globalAbbr', saved);

            const existingLegacyKw = await MindGraphDB.getSetting('legacyKeywords', null);
            if (!existingLegacyKw && kwSeen.size > 0) {
                await MindGraphDB.setSetting('legacyKeywords', Array.from(kwSeen.values()));
            }
        }
        abbrList = saved.filter((x) => x && typeof x.key === 'string');
        rebuildIndex();
        bindGlobalTypingHooks();
        return abbrList;
    }

    async function save() {
        await MindGraphDB.setSetting('globalAbbr', abbrList);
        rebuildIndex();
    }

    function getList() { return abbrList; }
    function setList(next) {
        abbrList = Array.isArray(next) ? next.filter((x) => x && typeof x.key === 'string') : [];
        rebuildIndex();
    }

    function isElementEligible(el) {
        if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
        if (el.closest('#abbr-modal') || el.closest('#auth-modal') || el.closest('#image-action-modal')) return false;
        if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
        if (el.tagName === 'INPUT') {
            if (el.readOnly || el.disabled) return false;
            const t = (el.type || 'text').toLowerCase();
            return t === 'text' || t === 'search';
        }
        return Boolean(el.isContentEditable);
    }

    // requireTrailingDelimiter = true khi gõ dấu cách / dấu câu
    // requireTrailingDelimiter = false khi nhấn Enter (từ nằm ngay sát con trỏ)
    function findAbbreviation(textBefore, requireTrailingDelimiter = true) {
        if (!textBefore || abbrMap.size === 0) return null;
        let end = textBefore.length;

        if (requireTrailingDelimiter) {
            if (end < 2 || !DELIM_RE.test(textBefore[end - 1])) return null;
            end = end - 1;
        } else {
            if (end < 1) return null;
            if (DELIM_RE.test(textBefore[end - 1])) end = end - 1;
        }

        let start = end;
        while (start > 0 && !TOKEN_BOUNDARY_RE.test(textBefore[start - 1])) start--;
        if (start === end) return null;
        // Bỏ qua nếu kẹp dấu "/" để thoát viết tắt (VD: /ko/)
        if (start > 0 && textBefore[start - 1] === '/') return null;

        const typedWord = textBefore.slice(start, end);
        const entry = abbrMap.get(typedWord.toLowerCase());
        if (!entry) return null;

        const replacement = smartCaseReplace(typedWord, entry.key, entry.val);
        if (replacement === typedWord) return null;
        return { start, end, typedWord, replacement };
    }

    function tryExpandInInput(input, requireTrailingDelimiter = true) {
        const cursor = input.selectionStart;
        if (cursor === null || cursor === undefined || cursor !== input.selectionEnd) return false;
        const val = input.value;
        const match = findAbbreviation(val.slice(0, cursor), requireTrailingDelimiter);
        if (!match) return false;

        isExpanding = true;
        try {
            const newVal = val.slice(0, match.start) + match.replacement + val.slice(match.end);
            const newCursor = cursor + (match.replacement.length - match.typedWord.length);
            input.value = newVal;
            try { input.setSelectionRange(newCursor, newCursor); } catch (_) {}
            input.dispatchEvent(new CustomEvent('glossary-expanded', { bubbles: true }));
            return true;
        } finally {
            isExpanding = false;
        }
    }

    function resolveCaretTextNode() {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount || !sel.isCollapsed) return null;
        const range = sel.getRangeAt(0);
        let node = range.startContainer;
        let offset = range.startOffset;

        if (node.nodeType === Node.TEXT_NODE) {
            return { sel, node, offset };
        }
        // Khi trình duyệt đặt con trỏ trên Element node ngay sau một TextNode
        if (node.nodeType === Node.ELEMENT_NODE && offset > 0) {
            let candidate = node.childNodes[offset - 1];
            while (candidate && candidate.nodeType === Node.ELEMENT_NODE && candidate.lastChild) {
                candidate = candidate.lastChild;
            }
            if (candidate && candidate.nodeType === Node.TEXT_NODE) {
                return { sel, node: candidate, offset: candidate.data.length };
            }
        }
        return null;
    }

    function tryExpandInContentEditable(hostEl, requireTrailingDelimiter = true) {
        const caret = resolveCaretTextNode();
        if (!caret) return false;
        const { sel, node, offset } = caret;
        const match = findAbbreviation(node.data.slice(0, offset), requireTrailingDelimiter);
        if (!match) return false;

        isExpanding = true;
        try {
            // Sửa trực tiếp trên đúng TextNode bằng replaceData() — tốc độ O(1), không phá DOM
            node.replaceData(match.start, match.end - match.start, match.replacement);
            const newOffset = offset + (match.replacement.length - match.typedWord.length);
            const nextRange = document.createRange();
            nextRange.setStart(node, Math.max(0, Math.min(node.data.length, newOffset)));
            nextRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(nextRange);
            if (hostEl) hostEl.dispatchEvent(new CustomEvent('glossary-expanded', { bubbles: true }));
            return true;
        } finally {
            isExpanding = false;
        }
    }

    function expandTarget(target, requireTrailingDelimiter = true) {
        if (isExpanding || abbrMap.size === 0 || !isElementEligible(target)) return false;
        if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
            return tryExpandInInput(target, requireTrailingDelimiter);
        }
        if (target.isContentEditable) {
            return tryExpandInContentEditable(target, requireTrailingDelimiter);
        }
        return false;
    }

    function bindGlobalTypingHooks() {
        if (boundGlobalListeners) return;
        boundGlobalListeners = true;

        document.addEventListener('compositionstart', () => { isIMEComposing = true; }, true);
        document.addEventListener('compositionend', (e) => {
            // Đặt false NGAY LẬP TỨC (đồng bộ) để không nuốt phím Space liền sau trên Android/iOS!
            isIMEComposing = false;
            const target = e.target;
            if (!isElementEligible(target)) return;
            // Nếu bàn phím di động chốt luôn từ + dấu cách trong compositionend, kiểm tra sau 1 microtask
            setTimeout(() => {
                if (!isIMEComposing) expandTarget(target, true);
            }, 0);
        }, true);

        // Phòng kẹt cờ IME khi người dùng chạm ra ngoài lúc đang ghép chữ
        document.addEventListener('blur', () => { isIMEComposing = false; }, true);
        document.addEventListener('focusin', () => { isIMEComposing = false; }, true);

        // Xử lý Enter trước khi contenteditable tạo dòng mới
        document.addEventListener('beforeinput', (e) => {
            if (isExpanding || isIMEComposing || e.isComposing) return;
            if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
                expandTarget(e.target, false);
            }
        }, true);

        // Xử lý Enter trên input / textarea (ví dụ gửi tin nhắn trong Flow)
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || isExpanding || isIMEComposing || e.isComposing) return;
            const t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) {
                expandTarget(t, false);
            }
        }, true);

        // Sự kiện input chính — kiểm tra trực tiếp ký tự trước con trỏ (không lệ thuộc e.data!)
        document.addEventListener('input', (e) => {
            if (isExpanding || isIMEComposing || e.isComposing) return;
            const it = e.inputType || '';
            if (it === 'insertCompositionText' || it.startsWith('delete') || it.startsWith('history')) return;
            expandTarget(e.target, true);
        }, true);
    }

    // --- Modal UI: Bảng Viết Tắt + Sắp xếp A-Z / Z-A ---
    const ABBR_SORT_LS_KEY = 'MINDHUB_ABBR_SORT_V1';
    let abbrSortOrder = (() => {
        try { return localStorage.getItem(ABBR_SORT_LS_KEY) || 'manual'; } catch (_) { return 'manual'; }
    })();

    function applyAbbrSortInPlace() {
        if (abbrSortOrder === 'manual') return;
        const cmp = global.compareViText || ((a, b) => String(a || '').localeCompare(String(b || ''), 'vi', { numeric: true, sensitivity: 'base' }));
        const nonEmpty = abbrList.filter((i) => (i.key || '').trim() !== '' || (i.val || '').trim() !== '');
        const blanks = abbrList.filter((i) => (i.key || '').trim() === '' && (i.val || '').trim() === '');
        const [field, dir] = abbrSortOrder.split('-');
        const mult = dir === 'desc' ? -1 : 1;
        nonEmpty.sort((a, b) => {
            const va = field === 'val' ? (a.val || a.key || '') : (a.key || '');
            const vb = field === 'val' ? (b.val || b.key || '') : (b.key || '');
            return cmp(va, vb) * mult;
        });
        abbrList = [...nonEmpty, ...blanks];
    }

    function setSortOrder(order) {
        syncInputs();
        abbrSortOrder = order || 'manual';
        try { localStorage.setItem(ABBR_SORT_LS_KEY, abbrSortOrder); } catch (_) {}
        applyAbbrSortInPlace();
        renderList();
    }

    function syncInputs() {
        const items = [];
        document.querySelectorAll('#list-abbr .gl-item').forEach((el) => {
            items.push({
                key: el.querySelector('.gl-key').value,
                val: el.querySelector('.gl-val').value
            });
        });
        abbrList = items;
    }

    function renderList() {
        const list = document.getElementById('list-abbr');
        if (!list) return;
        list.innerHTML = abbrList.map((item, idx) => `
            <div class="gl-item" data-idx="${idx}">
                <input type="text" class="gl-key" value="${global.escapeHtml(item.key)}" placeholder="Viết tắt">
                <input type="text" class="gl-val" value="${global.escapeHtml(item.val)}" placeholder="Từ đầy đủ">
                <button class="btn-danger" onclick="Abbreviations.removeItem(${idx})" style="padding:4px 8px;">Xóa</button>
            </div>
        `).join('');
    }

    function open() {
        const sel = document.getElementById('abbr-sort-select');
        if (sel) sel.value = abbrSortOrder;
        applyAbbrSortInPlace();
        renderList();
        document.getElementById('abbr-modal').style.display = 'flex';
    }
    function close() { document.getElementById('abbr-modal').style.display = 'none'; }
    function addItem() {
        syncInputs();
        abbrList.push({ key: '', val: '' });
        renderList();
        const rows = document.querySelectorAll('#list-abbr .gl-item');
        const last = rows[rows.length - 1];
        if (last) {
            last.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            last.querySelector('.gl-key')?.focus();
        }
    }
    function removeItem(idx) { syncInputs(); abbrList.splice(idx, 1); renderList(); }

    async function saveFromModal() {
        syncInputs();
        abbrList = abbrList.filter((i) => (i.key || '').trim() !== '');
        applyAbbrSortInPlace();
        await save();
        close();
        global.showToast('Đã lưu Bảng Viết Tắt (toàn web)!');
    }

    global.Abbreviations = {
        load, save, getList, setList,
        isComposing: () => isIMEComposing,
        expandTarget,
        setSortOrder,
        open, close, addItem, removeItem, saveFromModal
    };
})(window);
