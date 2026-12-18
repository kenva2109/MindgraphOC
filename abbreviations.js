/* =========================================================
   abbreviations.js - Bảng Viết Tắt dùng chung toàn web (Global)
   Tách riêng hoàn toàn khỏi Từ điển Theme (vốn phân tách theo OU)
   - Tra cứu O(1) qua Map
   - An toàn tuyệt đối với bộ gõ tiếng Việt IME (compositionstart/end)
   - Sửa cục bộ bằng Text.replaceData() không gây giật lag di động
   ========================================================= */
(function (global) {
    let abbrList = []; // [{ key, val }]
    let abbrMap = new Map();
    let isIMEComposing = false;
    let boundGlobalListeners = false;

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
            // Di cư tự động từ v1-v5 (globalGlossary / glossary / OU.glossary)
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
            if (saved.length === 0) {
                saved = [{ key: 'ko', val: 'không' }];
            }
            await MindGraphDB.setSetting('globalAbbr', saved);

            // Giữ lại các từ khóa thủ công cũ (nếu có) để người dùng chuyển sang Theme nếu muốn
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
        if (!el) return false;
        if (el.closest('#abbr-modal') || el.closest('#auth-modal') || el.closest('#image-action-modal')) return false;
        if (el.tagName === 'TEXTAREA') return true;
        if (el.tagName === 'INPUT') {
            const t = (el.type || 'text').toLowerCase();
            return t === 'text' || t === 'search';
        }
        return Boolean(el.isContentEditable);
    }

    function findAbbreviationBeforeCursor(textBefore) {
        if (!textBefore || textBefore.length < 2 || abbrMap.size === 0) return null;
        if (!DELIM_RE.test(textBefore[textBefore.length - 1])) return null;

        let end = textBefore.length - 1;
        let start = end;
        while (start > 0 && !TOKEN_BOUNDARY_RE.test(textBefore[start - 1])) start--;
        if (start === end) return null;
        if (start > 0 && textBefore[start - 1] === '/') return null;

        const typedWord = textBefore.slice(start, end);
        const entry = abbrMap.get(typedWord.toLowerCase());
        if (!entry) return null;
        const replacement = smartCaseReplace(typedWord, entry.key, entry.val);
        if (replacement === typedWord) return null;
        return { start, end, typedWord, replacement };
    }

    function tryExpandInInput(input) {
        const cursor = input.selectionStart;
        if (cursor === null || cursor === undefined || cursor !== input.selectionEnd) return false;
        const val = input.value;
        const match = findAbbreviationBeforeCursor(val.slice(0, cursor));
        if (!match) return false;
        input.value = val.slice(0, match.start) + match.replacement + val.slice(match.end);
        const newCursor = cursor + (match.replacement.length - match.typedWord.length);
        try { input.setSelectionRange(newCursor, newCursor); } catch (_) {}
        return true;
    }

    function tryExpandInContentEditable() {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
        const range = sel.getRangeAt(0);
        const node = range.startContainer;
        if (!node || node.nodeType !== Node.TEXT_NODE) return false;
        const offset = range.startOffset;
        const match = findAbbreviationBeforeCursor(node.data.slice(0, offset));
        if (!match) return false;

        node.replaceData(match.start, match.end - match.start, match.replacement);
        const newOffset = offset + (match.replacement.length - match.typedWord.length);
        const nextRange = document.createRange();
        nextRange.setStart(node, newOffset);
        nextRange.setEnd(node, newOffset);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        return true;
    }

    function bindGlobalTypingHooks() {
        if (boundGlobalListeners) return;
        boundGlobalListeners = true;

        document.addEventListener('compositionstart', () => { isIMEComposing = true; }, true);
        document.addEventListener('compositionend', () => {
            setTimeout(() => { isIMEComposing = false; }, 0);
        }, true);

        document.addEventListener('input', (e) => {
            if (isIMEComposing || e.isComposing) return;
            if (e.inputType === 'insertCompositionText' || e.inputType === 'deleteContentBackward' || e.inputType === 'deleteContentForward') return;
            if (abbrMap.size === 0) return;

            const target = e.target;
            if (!isElementEligible(target)) return;

            const data = e.data;
            const isDelimiter = (typeof data === 'string' && data.length > 0 && DELIM_RE.test(data[data.length - 1]))
                || e.inputType === 'insertParagraph'
                || e.inputType === 'insertLineBreak';
            if (!isDelimiter) return;

            if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
                if (tryExpandInInput(target)) {
                    target.dispatchEvent(new CustomEvent('glossary-expanded', { bubbles: true }));
                }
            } else if (target.isContentEditable) {
                if (tryExpandInContentEditable()) {
                    target.dispatchEvent(new CustomEvent('glossary-expanded', { bubbles: true }));
                }
            }
        }, true);
    }

    // --- Modal UI: Bảng Viết Tắt (Toàn web) ---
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
        renderList();
        document.getElementById('abbr-modal').style.display = 'flex';
    }

    function close() {
        document.getElementById('abbr-modal').style.display = 'none';
    }

    function addItem() {
        syncInputs();
        abbrList.push({ key: '', val: '' });
        renderList();
    }

    function removeItem(idx) {
        syncInputs();
        abbrList.splice(idx, 1);
        renderList();
    }

    async function saveFromModal() {
        syncInputs();
        abbrList = abbrList.filter((i) => (i.key || '').trim() !== '');
        await save();
        close();
        global.showToast('Đã lưu Bảng Viết Tắt (toàn web)!');
    }

    global.Abbreviations = {
        load, save, getList, setList,
        isComposing: () => isIMEComposing,
        open, close, addItem, removeItem, saveFromModal
    };
})(window);
