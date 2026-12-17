/* =========================================================
   home.js - Quản lý Giao diện Trang chủ (Home Portal)
   - Nền màu / Ảnh nền (Blob IndexedDB) + Độ nhòe (Blur) + Độ mờ ảnh (Opacity) + Lớp phủ
   - Hàng 1: Title 1, Hàng 2: Title 2, Hàng 3: Intro (tùy chỉnh Font, Màu, Cỡ, B/I/U, Căn lề, Bóng)
   - Hàng 4: 3 Biểu tượng chuyên mục chính nền trong suốt (Mindgraph, Mindflow, Lorenet)
   - Dưới hàng 4: 3 ô / hàng ghi chú hoặc trang trí
   ========================================================= */
(function (global) {
    const DEFAULT_MODULE_SVGS = {
        mindgraph: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
            <g stroke="#60a5fa" stroke-width="5" stroke-linecap="round" fill="none">
                <line x1="64" y1="64" x2="28" y2="30"/>
                <line x1="64" y1="64" x2="100" y2="32"/>
                <line x1="64" y1="64" x2="30" y2="98"/>
                <line x1="64" y1="64" x2="98" y2="96"/>
                <line x1="28" y1="30" x2="100" y2="32" stroke-dasharray="4 6" opacity="0.65"/>
            </g>
            <circle cx="64" cy="64" r="18" fill="#2563eb" stroke="#e0f2fe" stroke-width="4"/>
            <circle cx="28" cy="30" r="11" fill="#38bdf8" stroke="#ffffff" stroke-width="3"/>
            <circle cx="100" cy="32" r="11" fill="#818cf8" stroke="#ffffff" stroke-width="3"/>
            <circle cx="30" cy="98" r="11" fill="#34d399" stroke="#ffffff" stroke-width="3"/>
            <circle cx="98" cy="96" r="11" fill="#a78bfa" stroke="#ffffff" stroke-width="3"/>
        </svg>`,
        mindflow: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
            <path d="M16 44 C36 22, 56 66, 76 44 C92 26, 104 38, 112 46" fill="none" stroke="#38bdf8" stroke-width="8" stroke-linecap="round"/>
            <path d="M16 68 C36 46, 56 90, 76 68 C92 50, 104 62, 112 70" fill="none" stroke="#22d3ee" stroke-width="8" stroke-linecap="round"/>
            <path d="M16 92 C36 70, 56 114, 76 92 C92 74, 104 86, 112 94" fill="none" stroke="#818cf8" stroke-width="8" stroke-linecap="round" opacity="0.9"/>
            <circle cx="76" cy="44" r="6" fill="#ffffff"/>
            <circle cx="48" cy="68" r="6" fill="#ffffff"/>
            <circle cx="88" cy="90" r="6" fill="#ffffff"/>
        </svg>`,
        lorenet: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
            <circle cx="64" cy="64" r="44" fill="none" stroke="#c084fc" stroke-width="4" opacity="0.85"/>
            <ellipse cx="64" cy="64" rx="22" ry="44" fill="none" stroke="#a855f7" stroke-width="3.5" opacity="0.8"/>
            <line x1="20" y1="64" x2="108" y2="64" stroke="#e879f9" stroke-width="3.5" opacity="0.75"/>
            <path d="M28 42 Q64 54 100 42" fill="none" stroke="#e879f9" stroke-width="3" opacity="0.7"/>
            <path d="M28 86 Q64 74 100 86" fill="none" stroke="#e879f9" stroke-width="3" opacity="0.7"/>
            <circle cx="64" cy="64" r="9" fill="#f0abfc" stroke="#ffffff" stroke-width="3"/>
            <circle cx="38" cy="45" r="5" fill="#ffffff"/>
            <circle cx="92" cy="83" r="5" fill="#ffffff"/>
        </svg>`
    };

    const MODULE_KEYS = ['mindgraph', 'mindflow', 'lorenet'];

    let homeConfig = MigrationEngine.deepClone(MigrationEngine.DEFAULT_HOME_CONFIG);
    let editMode = false;
    let bgBackupState = null;
    let pendingBgImageRef = null;
    let activeTextKey = null;
    let activeModuleKey = null;
    let pendingModuleIconRef = null;
    let activeNoteIdx = null;

    async function load() {
        const saved = await MindGraphDB.getSetting('homeConfig', null);
        homeConfig = MigrationEngine.normalizeHomeConfig(saved);
        if (!saved) {
            await MindGraphDB.setSetting('homeConfig', homeConfig);
        }
        await render();
    }

    async function saveConfig() {
        await MindGraphDB.setSetting('homeConfig', homeConfig);
    }

    function applyTextStyle(el, block) {
        el.textContent = block.text || '';
        el.style.fontFamily = block.font || 'system-ui, sans-serif';
        el.style.color = block.color || '#f8fafc';
        el.style.fontSize = (block.size || 16) + 'px';
        el.style.fontWeight = block.bold ? '700' : '400';
        el.style.fontStyle = block.italic ? 'italic' : 'normal';
        el.style.textDecoration = block.underline ? 'underline' : 'none';
        el.style.textAlign = block.align || 'center';
        if (block.shadow) el.classList.add('home-text-shadow');
        else el.classList.remove('home-text-shadow');
    }

    async function applyBackgroundLayers(cfg) {
        const view = document.getElementById('home-view');
        const imgLayer = document.getElementById('home-bg-image-layer');
        const ovLayer = document.getElementById('home-bg-overlay-layer');

        view.style.backgroundColor = cfg.bgColor || '#0f172a';
        const bgUrl = await global.resolveMediaUrl(cfg.bgImage);
        imgLayer.style.backgroundImage = bgUrl ? `url('${bgUrl}')` : 'none';
        imgLayer.style.opacity = cfg.bgOpacity ?? 1;
        imgLayer.style.filter = (cfg.bgBlur && cfg.bgBlur > 0) ? `blur(${cfg.bgBlur}px)` : 'none';

        ovLayer.style.backgroundColor = cfg.overlayColor || '#0f172a';
        ovLayer.style.opacity = cfg.overlayOpacity ?? 0.45;
    }

    async function render() {
        await applyBackgroundLayers(homeConfig);

        applyTextStyle(document.getElementById('home-title-1'), homeConfig.title1);
        applyTextStyle(document.getElementById('home-title-2'), homeConfig.title2);
        applyTextStyle(document.getElementById('home-intro'), homeConfig.intro);

        // Render 3 module icons (Row 4 - centered, transparent icon backgrounds)
        const modRow = document.getElementById('home-modules-row');
        const iconSize = homeConfig.modulesIconSize || 112;
        const labelColor = homeConfig.modulesLabelColor || '#f8fafc';

        const iconUrls = await Promise.all(
            MODULE_KEYS.map((k) => global.resolveMediaUrl(homeConfig.modules[k]?.icon))
        );

        modRow.innerHTML = MODULE_KEYS.map((key, idx) => {
            const m = homeConfig.modules[key];
            const iconHtml = iconUrls[idx]
                ? `<img src="${iconUrls[idx]}" alt="${global.escapeHtml(m.label)}">`
                : DEFAULT_MODULE_SVGS[key];
            return `
                <div class="home-module-tile" onclick="HomePortal.onModuleClick('${key}')">
                    <button class="home-inline-edit-btn" onclick="event.stopPropagation(); HomePortal.openModuleModal('${key}')">🖼 Đổi icon / tên</button>
                    <div class="home-module-icon-wrap" style="width:${iconSize}px; height:${iconSize}px;">
                        ${iconHtml}
                    </div>
                    <div class="home-module-label" style="color:${labelColor};">${global.escapeHtml(m.label)}</div>
                    ${m.subtitle ? `<div class="home-module-sub" style="color:${labelColor};">${global.escapeHtml(m.subtitle)}</div>` : ''}
                </div>
            `;
        }).join('');

        // Render 3 note / decoration boxes below Row 4
        const notesGrid = document.getElementById('home-notes-grid');
        notesGrid.className = homeConfig.notesLayout === 'stack' ? 'layout-stack' : 'layout-grid';
        document.getElementById('home-notes-color-input').value = homeConfig.notesTextColor || '#e2e8f0';
        document.getElementById('home-notes-opacity-input').value = homeConfig.notesBgOpacity ?? 0.14;

        const noteTextColor = homeConfig.notesTextColor || '#e2e8f0';
        const noteBgAlpha = homeConfig.notesBgOpacity ?? 0.14;
        notesGrid.innerHTML = homeConfig.notes.map((n, idx) => `
            <div class="home-note-box" style="background: rgba(15, 23, 42, ${noteBgAlpha}); color: ${noteTextColor}; text-align: ${n.align || 'left'};" onclick="HomePortal.onNoteClick(${idx})">
                <button class="home-inline-edit-btn" onclick="event.stopPropagation(); HomePortal.openNoteModal(${idx})">✏️ Sửa ô ${idx + 1}</button>
                ${n.title ? `<div class="home-note-title">${global.escapeHtml(n.title)}</div>` : ''}
                <div class="home-note-content">${global.escapeHtml(n.content || '')}</div>
            </div>
        `).join('');
    }

    function toggleEditMode(forceState = null) {
        editMode = (forceState !== null) ? Boolean(forceState) : !editMode;
        const view = document.getElementById('home-view');
        const btn = document.getElementById('btn-home-edit-toggle');
        if (editMode) {
            view.classList.add('home-edit-mode');
            btn.classList.add('edit-active');
            btn.innerText = '✅ Xong chỉnh sửa';
            global.showToast('Đang bật chế độ chỉnh sửa Trang chủ');
        } else {
            view.classList.remove('home-edit-mode');
            btn.classList.remove('edit-active');
            btn.innerText = '✏️ Chỉnh sửa Trang chủ';
        }
    }

    function onModuleClick(moduleKey) {
        if (editMode) {
            openModuleModal(moduleKey);
            return;
        }
        global.navigateTo(moduleKey);
    }

    function onNoteClick(idx) {
        if (editMode) openNoteModal(idx);
    }

    // --- Modal Nền & Lớp phủ ---
    function openBgModal() {
        bgBackupState = MigrationEngine.deepClone({
            bgColor: homeConfig.bgColor,
            bgImage: homeConfig.bgImage,
            bgBlur: homeConfig.bgBlur,
            bgOpacity: homeConfig.bgOpacity,
            overlayColor: homeConfig.overlayColor,
            overlayOpacity: homeConfig.overlayOpacity
        });
        pendingBgImageRef = homeConfig.bgImage || '';

        document.getElementById('hb-bg-color').value = homeConfig.bgColor || '#0f172a';
        document.getElementById('hb-blur').value = homeConfig.bgBlur ?? 0;
        document.getElementById('hb-blur-val').innerText = (homeConfig.bgBlur ?? 0) + 'px';
        document.getElementById('hb-bg-opacity').value = homeConfig.bgOpacity ?? 1;
        document.getElementById('hb-bg-opacity-val').innerText = Math.round((homeConfig.bgOpacity ?? 1) * 100) + '%';
        document.getElementById('hb-overlay-color').value = homeConfig.overlayColor || '#0f172a';
        document.getElementById('hb-overlay-opacity').value = homeConfig.overlayOpacity ?? 0.45;
        document.getElementById('hb-overlay-opacity-val').innerText = Math.round((homeConfig.overlayOpacity ?? 0.45) * 100) + '%';

        document.getElementById('home-bg-modal').style.display = 'flex';
    }

    async function previewBg() {
        const previewCfg = {
            bgColor: document.getElementById('hb-bg-color').value,
            bgImage: pendingBgImageRef,
            bgBlur: parseFloat(document.getElementById('hb-blur').value),
            bgOpacity: parseFloat(document.getElementById('hb-bg-opacity').value),
            overlayColor: document.getElementById('hb-overlay-color').value,
            overlayOpacity: parseFloat(document.getElementById('hb-overlay-opacity').value)
        };
        document.getElementById('hb-blur-val').innerText = previewCfg.bgBlur + 'px';
        document.getElementById('hb-bg-opacity-val').innerText = Math.round(previewCfg.bgOpacity * 100) + '%';
        document.getElementById('hb-overlay-opacity-val').innerText = Math.round(previewCfg.overlayOpacity * 100) + '%';
        await applyBackgroundLayers(previewCfg);
    }

    function pickBgImage() {
        const picker = document.getElementById('homeImagePicker');
        picker.onchange = async (e) => {
            const file = e.target.files[0];
            picker.value = '';
            if (!file) return;
            try {
                const { mediaId } = await global.resizeAndStoreImageFile(file, 1920, false);
                pendingBgImageRef = 'media://' + mediaId;
                await previewBg();
                global.showToast('Đã tải ảnh nền vào IndexedDB!');
            } catch (err) {
                global.openModalAlert('Lỗi tải ảnh nền: ' + err.message);
            }
        };
        picker.click();
    }

    async function clearBgImage() {
        pendingBgImageRef = '';
        await previewBg();
    }

    async function cancelBgModal() {
        if (bgBackupState) {
            await applyBackgroundLayers(bgBackupState);
        }
        document.getElementById('home-bg-modal').style.display = 'none';
    }

    async function saveBgModal() {
        homeConfig.bgColor = document.getElementById('hb-bg-color').value;
        homeConfig.bgImage = pendingBgImageRef || '';
        homeConfig.bgBlur = parseFloat(document.getElementById('hb-blur').value);
        homeConfig.bgOpacity = parseFloat(document.getElementById('hb-bg-opacity').value);
        homeConfig.overlayColor = document.getElementById('hb-overlay-color').value;
        homeConfig.overlayOpacity = parseFloat(document.getElementById('hb-overlay-opacity').value);
        await saveConfig();
        await applyBackgroundLayers(homeConfig);
        document.getElementById('home-bg-modal').style.display = 'none';
        global.showToast('Đã lưu nền Trang chủ!');
    }

    // --- Modal Sửa Văn Bản (Title 1 / Title 2 / Intro) ---
    function openTextModal(key) {
        activeTextKey = key;
        const block = homeConfig[key];
        const titles = { title1: 'Tiêu đề 1 (Hàng 1)', title2: 'Tiêu đề 2 (Hàng 2)', intro: 'Giới thiệu Web (Hàng 3)' };
        document.getElementById('ht-modal-title').innerText = '✏️ Chỉnh sửa ' + (titles[key] || key);
        document.getElementById('ht-content').value = block.text || '';

        const fontSel = document.getElementById('ht-font');
        const customFont = document.getElementById('ht-custom-font');
        const matchedOption = Array.from(fontSel.options).find((o) => o.value === block.font);
        if (matchedOption) {
            fontSel.value = block.font;
            customFont.value = '';
        } else {
            customFont.value = block.font || '';
        }

        document.getElementById('ht-color').value = block.color || '#f8fafc';
        document.getElementById('ht-size').value = block.size || 24;
        document.getElementById('ht-size-val').innerText = (block.size || 24) + 'px';
        document.getElementById('ht-align').value = block.align || 'center';

        document.getElementById('ht-btn-bold').classList.toggle('active', Boolean(block.bold));
        document.getElementById('ht-btn-italic').classList.toggle('active', Boolean(block.italic));
        document.getElementById('ht-btn-underline').classList.toggle('active', Boolean(block.underline));
        document.getElementById('ht-btn-shadow').classList.toggle('active', Boolean(block.shadow));

        document.getElementById('home-text-modal').style.display = 'flex';
    }

    async function saveTextModal() {
        if (!activeTextKey) return;
        const customFont = document.getElementById('ht-custom-font').value.trim();
        homeConfig[activeTextKey] = {
            text: document.getElementById('ht-content').value,
            font: customFont || document.getElementById('ht-font').value,
            color: document.getElementById('ht-color').value,
            size: parseInt(document.getElementById('ht-size').value, 10) || 20,
            bold: document.getElementById('ht-btn-bold').classList.contains('active'),
            italic: document.getElementById('ht-btn-italic').classList.contains('active'),
            underline: document.getElementById('ht-btn-underline').classList.contains('active'),
            shadow: document.getElementById('ht-btn-shadow').classList.contains('active'),
            align: document.getElementById('ht-align').value
        };
        await saveConfig();
        await render();
        document.getElementById('home-text-modal').style.display = 'none';
        global.showToast('Đã cập nhật văn bản Trang chủ!');
    }

    // --- Modal Biểu tượng Chuyên mục (Giữ nền trong suốt) ---
    async function renderModulePreview() {
        const preview = document.getElementById('hm-icon-preview');
        const url = await global.resolveMediaUrl(pendingModuleIconRef);
        if (url) {
            preview.innerHTML = `<img src="${url}" style="width:100%; height:100%; object-fit:contain;">`;
        } else {
            preview.innerHTML = DEFAULT_MODULE_SVGS[activeModuleKey] || '';
        }
    }

    async function openModuleModal(key) {
        activeModuleKey = key;
        const m = homeConfig.modules[key];
        pendingModuleIconRef = m.icon || '';
        document.getElementById('hm-modal-title').innerText = `🖼 Tùy chỉnh Biểu tượng: ${m.label}`;
        document.getElementById('hm-label').value = m.label || '';
        document.getElementById('hm-subtitle').value = m.subtitle || '';
        document.getElementById('hm-size').value = homeConfig.modulesIconSize || 112;
        document.getElementById('hm-size-val').innerText = (homeConfig.modulesIconSize || 112) + 'px';
        document.getElementById('hm-label-color').value = homeConfig.modulesLabelColor || '#f8fafc';
        await renderModulePreview();
        document.getElementById('home-module-modal').style.display = 'flex';
    }

    function pickModuleIcon() {
        const picker = document.getElementById('homeImagePicker');
        picker.onchange = async (e) => {
            const file = e.target.files[0];
            picker.value = '';
            if (!file) return;
            try {
                let mediaId;
                if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
                    // Lưu trực tiếp file SVG trong suốt sắc nét
                    mediaId = await MindGraphDB.putMedia(file);
                } else {
                    // Giữ kênh Alpha (nền trong suốt) bằng preserveAlpha = true
                    const res = await global.resizeAndStoreImageFile(file, 512, true);
                    mediaId = res.mediaId;
                }
                pendingModuleIconRef = 'media://' + mediaId;
                await renderModulePreview();
                global.showToast('Đã tải icon trong suốt vào IndexedDB!');
            } catch (err) {
                global.openModalAlert('Lỗi tải icon: ' + err.message);
            }
        };
        picker.click();
    }

    async function resetModuleIcon() {
        pendingModuleIconRef = '';
        await renderModulePreview();
    }

    async function saveModuleModal() {
        if (!activeModuleKey) return;
        homeConfig.modules[activeModuleKey] = {
            label: document.getElementById('hm-label').value.trim() || activeModuleKey,
            subtitle: document.getElementById('hm-subtitle').value.trim(),
            icon: pendingModuleIconRef || ''
        };
        homeConfig.modulesIconSize = parseInt(document.getElementById('hm-size').value, 10) || 112;
        homeConfig.modulesLabelColor = document.getElementById('hm-label-color').value;
        await saveConfig();
        await render();
        document.getElementById('home-module-modal').style.display = 'none';
        global.showToast('Đã cập nhật biểu tượng chuyên mục!');
    }

    // --- Modal 3 ô Ghi chú / Trang trí ---
    async function toggleNotesLayout() {
        homeConfig.notesLayout = homeConfig.notesLayout === 'stack' ? 'grid' : 'stack';
        await saveConfig();
        await render();
    }

    async function updateNotesStyle() {
        homeConfig.notesTextColor = document.getElementById('home-notes-color-input').value;
        homeConfig.notesBgOpacity = parseFloat(document.getElementById('home-notes-opacity-input').value);
        await saveConfig();
        await render();
    }

    function openNoteModal(idx) {
        activeNoteIdx = idx;
        const n = homeConfig.notes[idx];
        document.getElementById('hn-modal-title').innerText = `📝 Chỉnh sửa Ô Ghi chú #${idx + 1}`;
        document.getElementById('hn-title').value = n.title || '';
        document.getElementById('hn-content').value = n.content || '';
        document.getElementById('hn-align').value = n.align || 'left';
        document.getElementById('home-note-modal').style.display = 'flex';
    }

    async function saveNoteModal() {
        if (activeNoteIdx === null) return;
        homeConfig.notes[activeNoteIdx] = {
            id: homeConfig.notes[activeNoteIdx].id || ('note_' + (activeNoteIdx + 1)),
            title: document.getElementById('hn-title').value.trim(),
            content: document.getElementById('hn-content').value,
            align: document.getElementById('hn-align').value
        };
        await saveConfig();
        await render();
        document.getElementById('home-note-modal').style.display = 'none';
        global.showToast('Đã lưu ô ghi chú!');
    }

    global.HomePortal = {
        load,
        render,
        toggleEditMode,
        onModuleClick,
        onNoteClick,
        openBgModal,
        previewBg,
        pickBgImage,
        clearBgImage,
        cancelBgModal,
        saveBgModal,
        openTextModal,
        saveTextModal,
        openModuleModal,
        pickModuleIcon,
        resetModuleIcon,
        saveModuleModal,
        toggleNotesLayout,
        updateNotesStyle,
        openNoteModal,
        saveNoteModal
    };
})(window);
