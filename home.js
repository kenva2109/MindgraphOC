/* home.js - Trang chủ (OU + Đăng nhập tượng trưng) & Trung tâm từng OU */
(function (global) {
    const DEFAULT_OU_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><circle cx="64" cy="64" r="54" fill="rgba(15,23,42,0.58)" stroke="rgba(255,255,255,0.22)" stroke-width="3"/><circle cx="64" cy="64" r="24" fill="none" stroke="#60a5fa" stroke-width="4"/><ellipse cx="64" cy="64" rx="40" ry="15" transform="rotate(-24 64 64)" fill="none" stroke="#a78bfa" stroke-width="3.5"/><circle cx="64" cy="64" r="9" fill="#f8fafc"/></svg>`;
    const DEFAULT_MORE_OUS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><circle cx="64" cy="64" r="54" fill="rgba(15,23,42,0.58)" stroke="rgba(255,255,255,0.25)" stroke-width="3"/><circle cx="42" cy="48" r="7" fill="#e2e8f0"/><circle cx="64" cy="48" r="7" fill="#e2e8f0"/><circle cx="86" cy="48" r="7" fill="#e2e8f0"/><circle cx="42" cy="76" r="7" fill="#94a3b8"/><circle cx="64" cy="76" r="7" fill="#94a3b8"/><circle cx="86" cy="76" r="7" fill="#94a3b8"/></svg>`;
    const DEFAULT_ADD_OU_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><circle cx="64" cy="64" r="54" fill="rgba(15,23,42,0.58)" stroke="rgba(255,255,255,0.28)" stroke-width="3" stroke-dasharray="6 5"/><line x1="64" y1="38" x2="64" y2="90" stroke="#f8fafc" stroke-width="7" stroke-linecap="round"/><line x1="38" y1="64" x2="90" y2="64" stroke="#f8fafc" stroke-width="7" stroke-linecap="round"/></svg>`;

    const DEFAULT_MODULE_SVGS = {
        mindgraph: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><g stroke="#60a5fa" stroke-width="5" stroke-linecap="round" fill="none"><line x1="64" y1="64" x2="28" y2="30"/><line x1="64" y1="64" x2="100" y2="32"/><line x1="64" y1="64" x2="30" y2="98"/><line x1="64" y1="64" x2="98" y2="96"/><line x1="28" y1="30" x2="100" y2="32" stroke-dasharray="4 6" opacity="0.65"/></g><circle cx="64" cy="64" r="18" fill="#2563eb" stroke="#e0f2fe" stroke-width="4"/><circle cx="28" cy="30" r="11" fill="#38bdf8" stroke="#ffffff" stroke-width="3"/><circle cx="100" cy="32" r="11" fill="#818cf8" stroke="#ffffff" stroke-width="3"/><circle cx="30" cy="98" r="11" fill="#34d399" stroke="#ffffff" stroke-width="3"/><circle cx="98" cy="96" r="11" fill="#a78bfa" stroke="#ffffff" stroke-width="3"/></svg>`,
        mindflow: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><path d="M16 44 C36 22, 56 66, 76 44 C92 26, 104 38, 112 46" fill="none" stroke="#38bdf8" stroke-width="8" stroke-linecap="round"/><path d="M16 68 C36 46, 56 90, 76 68 C92 50, 104 62, 112 70" fill="none" stroke="#22d3ee" stroke-width="8" stroke-linecap="round"/><path d="M16 92 C36 70, 56 114, 76 92 C92 74, 104 86, 112 94" fill="none" stroke="#818cf8" stroke-width="8" stroke-linecap="round" opacity="0.9"/><circle cx="76" cy="44" r="6" fill="#ffffff"/><circle cx="48" cy="68" r="6" fill="#ffffff"/><circle cx="88" cy="90" r="6" fill="#ffffff"/></svg>`,
        cometolive: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect x="26" y="18" width="76" height="92" rx="12" fill="rgba(16,185,129,0.22)" stroke="#34d399" stroke-width="4.5"/><line x1="42" y1="42" x2="86" y2="42" stroke="#ecfdf5" stroke-width="5" stroke-linecap="round"/><line x1="42" y1="58" x2="86" y2="58" stroke="#a7f3d0" stroke-width="5" stroke-linecap="round"/><line x1="42" y1="74" x2="72" y2="74" stroke="#a7f3d0" stroke-width="5" stroke-linecap="round"/><path d="M74 96 L96 74 L106 84 L84 106 L70 110 Z" fill="#fbbf24" stroke="#ffffff" stroke-width="2.5"/></svg>`,
        lorenet: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><circle cx="64" cy="64" r="44" fill="none" stroke="#c084fc" stroke-width="4" opacity="0.85"/><ellipse cx="64" cy="64" rx="22" ry="44" fill="none" stroke="#a855f7" stroke-width="3.5" opacity="0.8"/><line x1="20" y1="64" x2="108" y2="64" stroke="#e879f9" stroke-width="3.5" opacity="0.75"/><path d="M28 42 Q64 54 100 42" fill="none" stroke="#e879f9" stroke-width="3" opacity="0.7"/><path d="M28 86 Q64 74 100 86" fill="none" stroke="#e879f9" stroke-width="3" opacity="0.7"/><circle cx="64" cy="64" r="9" fill="#f0abfc" stroke="#ffffff" stroke-width="3"/><circle cx="38" cy="45" r="5" fill="#ffffff"/><circle cx="92" cy="83" r="5" fill="#ffffff"/></svg>`
    };

    const OU_MODULE_KEYS = ['mindgraph', 'mindflow', 'cometolive', 'lorenet'];
    let homeConfig = MigrationEngine.deepClone(MigrationEngine.DEFAULT_HOME_CONFIG);
    let userProfile = MigrationEngine.deepClone(MigrationEngine.DEFAULT_USER_PROFILE);
    let ousList = [];
    let homeEditMode = false, ouEditMode = false;
    let activePortalScope = 'home', bgBackupState = null, pendingBgImageRef = null;
    let activeTextKey = null, activeNoteIdx = null, editingOuId = null, pendingOuIconRef = '';
    const MAX_HOME_OUS = 20;
    let activeModuleKey = null, pendingModuleIconRef = '';
    let ouDragEventsBound = false;
    let ouDragState = null;
    let suppressNextOuClickUntil = 0;

    function getActivePortalConfig(scope) {
        if (scope === 'home') return homeConfig;
        const ou = global.getCurrentOU ? global.getCurrentOU() : null;
        return ou ? ou.hubConfig : homeConfig;
    }

    async function savePortalConfig(scope) {
        if (scope === 'home') { await MindGraphDB.setSetting('homeConfig', homeConfig); }
        else { const ou = global.getCurrentOU ? global.getCurrentOU() : null; if (ou) { ou.updatedAt = Date.now(); await MindGraphDB.putOU(ou); } }
    }

    function applyTextStyle(el, block) {
        if (!el || !block) return;
        el.textContent = block.text || '';
        el.style.fontFamily = block.font || 'system-ui, sans-serif';
        el.style.color = block.color || '#f8fafc';
        el.style.fontSize = (block.size || 16) + 'px';
        el.style.fontWeight = block.bold ? '700' : '400';
        el.style.fontStyle = block.italic ? 'italic' : 'normal';
        el.style.textDecoration = block.underline ? 'underline' : 'none';
        el.style.textAlign = block.align || 'center';
        el.classList.toggle('home-text-shadow', Boolean(block.shadow));
    }

    async function applyBackgroundLayers(scope, cfg) {
        const prefix = scope === 'home' ? 'home' : 'ou-hub';
        const view = document.getElementById(`${prefix}-view`);
        const imgLayer = document.getElementById(`${prefix}-bg-image-layer`);
        const ovLayer = document.getElementById(`${prefix}-bg-overlay-layer`);
        if (!view || !imgLayer || !ovLayer) return;
        view.style.backgroundColor = cfg.bgColor || '#0f172a';
        const bgUrl = await global.resolveMediaUrl(cfg.bgImage);
        imgLayer.style.backgroundImage = bgUrl ? `url('${bgUrl}')` : 'none';
        imgLayer.style.opacity = cfg.bgOpacity ?? 1;
        imgLayer.style.filter = (cfg.bgBlur && cfg.bgBlur > 0) ? `blur(${cfg.bgBlur}px)` : 'none';
        ovLayer.style.backgroundColor = cfg.overlayColor || '#0f172a';
        ovLayer.style.opacity = cfg.overlayOpacity ?? 0.45;
    }

    async function load() {
        const [savedHome, savedUser, loadedOUs] = await Promise.all([
            MindGraphDB.getSetting('homeConfig', null), MindGraphDB.getSetting('userProfile', null), MindGraphDB.getAllOUs()
        ]);
        homeConfig = MigrationEngine.normalizeHomeConfig(savedHome);
        if (!savedHome) await MindGraphDB.setSetting('homeConfig', homeConfig);
        userProfile = Object.assign(MigrationEngine.deepClone(MigrationEngine.DEFAULT_USER_PROFILE), savedUser || {});
        ousList = loadedOUs.map((o, i) => MigrationEngine.normalizeOU(o, i));
        renderAuthButton();
        if (typeof global.applyGlobalWorkspaceTheme === 'function') global.applyGlobalWorkspaceTheme(homeConfig.globalBgColor || '#f8fafc');
        await renderHome();
    }

    async function reloadOUs() {
        ousList = (await MindGraphDB.getAllOUs()).map((o, i) => MigrationEngine.normalizeOU(o, i));
        await renderHome();
    }

    function renderAuthButton() {
        if (global.DriveSync) global.DriveSync.updateAllStatusUI();
    }

    function openAuthModal() {
        if (global.DriveSync) global.DriveSync.openDriveModal();
    }

    async function saveAuthDemo() {
        if (global.DriveSync) await global.DriveSync.saveDriveSettingsFromModal();
    }

    async function logoutAuthDemo() {
        if (global.DriveSync) global.DriveSync.disconnectGoogle();
    }

    function getOrderedOUs() {
        const pinned = ousList.filter((o) => o.pinned).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        const unpinned = ousList.filter((o) => !o.pinned).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        return [...pinned, ...unpinned];
    }

    function getPinnedAndOtherOUs() {
        const ordered = getOrderedOUs();
        if (ordered.length <= MAX_HOME_OUS) return { displayed: ordered, others: [] };
        return {
            displayed: ordered.slice(0, MAX_HOME_OUS),
            others: ordered.slice(MAX_HOME_OUS)
        };
    }

    async function renderHome() {
        await applyBackgroundLayers('home', homeConfig);
        applyTextStyle(document.getElementById('home-title-1'), homeConfig.title1);
        applyTextStyle(document.getElementById('home-title-2'), homeConfig.title2);
        applyTextStyle(document.getElementById('home-intro'), homeConfig.intro);

        const grid = document.getElementById('home-ou-grid');
        if (!grid) return;
        const { displayed, others } = getPinnedAndOtherOUs();
        const iconSize = homeConfig.ouIconSize || 88;
        const labelColor = homeConfig.ouLabelColor || '#f8fafc';
        const iconUrls = await Promise.all(displayed.map((o) => global.resolveMediaUrl(o.icon)));

        let tilesHtml = displayed.map((ou, idx) => `
            <div class="ou-shortcut-tile ${ou.pinned ? 'is-pinned-ou' : ''}" data-ou-id="${ou.id}" onclick="HomePortal.onOUClick('${ou.id}')" title="Mở OU: ${global.escapeHtml(ou.name)} (Kéo thả để đổi vị trí)">
                <button type="button" class="ou-quick-pin-btn ${ou.pinned ? 'is-pinned' : ''}" onclick="event.stopPropagation(); HomePortal.togglePinOU('${ou.id}')" title="${ou.pinned ? 'Bỏ ghim OU này' : 'Ghim OU này lên đầu'}">📌</button>
                <button type="button" class="ou-drag-handle" data-ou-id="${ou.id}" onclick="event.stopPropagation()" title="Giữ và kéo để sắp xếp thứ tự OU" aria-label="Kéo để sắp xếp OU">⋮⋮</button>
                <button type="button" class="home-inline-edit-btn ou-tile-edit-btn" onclick="event.stopPropagation(); HomePortal.openOUModal('${ou.id}')">✏️ Sửa</button>
                <div class="ou-shortcut-icon" style="--ou-icon-sz:${iconSize}px; width:${iconSize}px; height:${iconSize}px;">${iconUrls[idx] ? `<img src="${iconUrls[idx]}" alt="${global.escapeHtml(ou.name)}" draggable="false">` : DEFAULT_OU_SVG}</div>
                <div class="ou-shortcut-label" style="color:${labelColor};">${global.escapeHtml(ou.name)}</div>
            </div>
        `).join('');

        if (others.length > 0) {
            tilesHtml += `<div class="ou-shortcut-tile ou-action-tile" onclick="HomePortal.openMoreOUsModal()" title="Xem ${others.length} OU còn lại"><div class="ou-shortcut-icon" style="--ou-icon-sz:${iconSize}px; width:${iconSize}px; height:${iconSize}px;">${DEFAULT_MORE_OUS_SVG}</div><div class="ou-shortcut-label" style="color:${labelColor};">Các OU khác (${others.length})</div></div>`;
        }
        tilesHtml += `<div class="ou-shortcut-tile ou-action-tile" onclick="HomePortal.openOUModal(null)" title="Tạo OU mới"><div class="ou-shortcut-icon" style="--ou-icon-sz:${iconSize}px; width:${iconSize}px; height:${iconSize}px;">${DEFAULT_ADD_OU_SVG}</div><div class="ou-shortcut-label" style="color:${labelColor};">Thêm OU</div></div>`;

        const totalTiles = displayed.length + (others.length > 0 ? 1 : 0) + 1;
        const colClass = totalTiles <= 1 ? 'cols-1' : (totalTiles === 2 ? 'cols-2' : (totalTiles === 3 ? 'cols-3' : 'cols-4'));
        grid.className = `ou-grid ${colClass}`;
        grid.innerHTML = tilesHtml;
        bindOUDragEventsOnce();
        renderNotesBlock('home', homeConfig);
    }

    /* ==============================================
       KÉO THẢ SẮP XẾP OU TRỰC TIẾP (PC CHUỘT + MOBILE/TABLET CẢM ỨNG)
       ============================================== */
    function cleanupOUDragVisuals() {
        if (!ouDragState) return;
        if (ouDragState.ghostEl) ouDragState.ghostEl.remove();
        if (ouDragState.sourceTile) ouDragState.sourceTile.classList.remove('ou-dragging-source');
        document.querySelectorAll('#home-ou-grid .ou-shortcut-tile.ou-drop-target').forEach((el) => el.classList.remove('ou-drop-target'));
        document.body.classList.remove('ou-dragging-active');
        ouDragState = null;
    }

    function createDragGhostFromTile(tile, clientX, clientY) {
        const rect = tile.getBoundingClientRect();
        const ghost = tile.cloneNode(true);
        ghost.className = 'ou-shortcut-tile ou-drag-ghost';
        ghost.style.width = rect.width + 'px';
        ghost.style.height = rect.height + 'px';
        ghost.style.left = '0px';
        ghost.style.top = '0px';
        const offsetX = clientX - rect.left;
        const offsetY = clientY - rect.top;
        ghost.style.transform = `translate3d(${clientX - offsetX}px, ${clientY - offsetY}px, 0) scale(1.04)`;
        document.body.appendChild(ghost);
        return { ghost, offsetX, offsetY };
    }

    function findDropTargetTile(clientX, clientY, srcOuId) {
        const tiles = document.querySelectorAll('#home-ou-grid .ou-shortcut-tile[data-ou-id]');
        for (const t of tiles) {
            if (t.dataset.ouId === srcOuId) continue;
            const r = t.getBoundingClientRect();
            if (clientX >= r.left - 6 && clientX <= r.right + 6 && clientY >= r.top - 6 && clientY <= r.bottom + 6) {
                return t;
            }
        }
        return null;
    }

    async function reorderOUByDrag(srcOuId, targetOuId) {
        if (!srcOuId || !targetOuId || srcOuId === targetOuId) return;
        const ordered = getOrderedOUs();
        const fromIdx = ordered.findIndex((o) => o.id === srcOuId);
        const toIdx = ordered.findIndex((o) => o.id === targetOuId);
        if (fromIdx === -1 || toIdx === -1) return;

        const srcOu = ordered[fromIdx];
        const targetOu = ordered[toIdx];
        let pinToastNote = '';

        // Đồng bộ trạng thái ghim nếu người dùng kéo sang vùng ghim / chưa ghim để OU luôn rơi đúng vị trí thả!
        if (!srcOu.pinned && targetOu.pinned) {
            const pinnedCount = ordered.filter((o) => o.pinned).length;
            if (pinnedCount < MAX_HOME_OUS) {
                srcOu.pinned = true;
                pinToastNote = ' & đã ghim';
            }
        } else if (srcOu.pinned && !targetOu.pinned) {
            srcOu.pinned = false;
            pinToastNote = ' & bỏ ghim';
        }

        ordered.splice(fromIdx, 1);
        const newTargetIdx = ordered.findIndex((o) => o.id === targetOuId);
        const insertAt = fromIdx < toIdx ? newTargetIdx + 1 : newTargetIdx;
        ordered.splice(insertAt, 0, srcOu);

        // Giữ nguyên quy tắc: toàn bộ OU đã ghim ở trước, chưa ghim ở sau, theo đúng thứ tự mới
        const finalPinned = ordered.filter((o) => o.pinned);
        const finalUnpinned = ordered.filter((o) => !o.pinned);
        const finalList = [...finalPinned, ...finalUnpinned];
        const now = Date.now();
        finalList.forEach((o, i) => {
            o.order = i;
            o.updatedAt = now;
        });

        ousList = finalList;
        await MindGraphDB.putOUsBulk(ousList);
        await renderHome();
        if (document.getElementById('more-ous-modal')?.style.display === 'flex') await renderMoreOUsList();
        global.showToast(`Đã sắp xếp "${srcOu.name}"${pinToastNote}!`);
    }

    function bindOUDragEventsOnce() {
        if (ouDragEventsBound) return;
        ouDragEventsBound = true;
        const grid = document.getElementById('home-ou-grid');
        if (!grid) return;

        grid.addEventListener('pointerdown', (e) => {
            if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
            const handle = e.target.closest('.ou-drag-handle');
            const tile = e.target.closest('.ou-shortcut-tile[data-ou-id]');
            if (!tile) return;

            // Trên cảm ứng (điện thoại / máy tính bảng): chỉ kéo bằng nút ⋮⋮ để không cản trở cuộn trang & chạm mở OU
            // Trên chuột máy tính: kéo được bằng cả nút ⋮⋮ lẫn kéo trực tiếp trên ô OU (sau khi di chuyển > 7px)
            if (!handle) {
                if (e.pointerType !== 'mouse') return;
                if (e.target.closest('button')) return;
            } else {
                e.preventDefault();
            }

            const ouId = tile.dataset.ouId;
            if (!ouId) return;

            ouDragState = {
                pointerId: e.pointerId,
                pointerType: e.pointerType,
                ouId,
                sourceTile: tile,
                fromHandle: Boolean(handle),
                startX: e.clientX,
                startY: e.clientY,
                active: false,
                ghostEl: null,
                offsetX: 0,
                offsetY: 0,
                hoverOuId: null
            };
        });

        window.addEventListener('pointermove', (e) => {
            if (!ouDragState || e.pointerId !== ouDragState.pointerId) return;
            const dx = e.clientX - ouDragState.startX;
            const dy = e.clientY - ouDragState.startY;
            const threshold = ouDragState.fromHandle ? 3 : 8;

            if (!ouDragState.active) {
                if (Math.hypot(dx, dy) < threshold) return;
                ouDragState.active = true;
                const { ghost, offsetX, offsetY } = createDragGhostFromTile(ouDragState.sourceTile, e.clientX, e.clientY);
                ouDragState.ghostEl = ghost;
                ouDragState.offsetX = offsetX;
                ouDragState.offsetY = offsetY;
                ouDragState.sourceTile.classList.add('ou-dragging-source');
                document.body.classList.add('ou-dragging-active');
            }

            if (ouDragState.active) {
                if (e.cancelable) e.preventDefault();
                ouDragState.ghostEl.style.transform = `translate3d(${e.clientX - ouDragState.offsetX}px, ${e.clientY - ouDragState.offsetY}px, 0) scale(1.04)`;

                // Cuộn nhẹ nếu kéo sát mép trên/dưới khi có nhiều OU
                const homeScroller = document.querySelector('#home-view .portal-scroll');
                if (homeScroller) {
                    const vh = window.innerHeight;
                    if (e.clientY < 72) homeScroller.scrollTop -= 14;
                    else if (e.clientY > vh - 72) homeScroller.scrollTop += 14;
                }

                const targetTile = findDropTargetTile(e.clientX, e.clientY, ouDragState.ouId);
                const nextHoverId = targetTile ? targetTile.dataset.ouId : null;
                if (nextHoverId !== ouDragState.hoverOuId) {
                    document.querySelectorAll('#home-ou-grid .ou-shortcut-tile.ou-drop-target').forEach((el) => el.classList.remove('ou-drop-target'));
                    if (targetTile) targetTile.classList.add('ou-drop-target');
                    ouDragState.hoverOuId = nextHoverId;
                }
            }
        }, { passive: false });

        const finishDrag = async (e) => {
            if (!ouDragState || e.pointerId !== ouDragState.pointerId) return;
            const wasActive = ouDragState.active;
            const srcId = ouDragState.ouId;
            const targetId = ouDragState.hoverOuId;
            cleanupOUDragVisuals();
            if (wasActive) {
                suppressNextOuClickUntil = Date.now() + 320;
                if (targetId && targetId !== srcId) {
                    await reorderOUByDrag(srcId, targetId);
                }
            }
        };

        window.addEventListener('pointerup', finishDrag);
        window.addEventListener('pointercancel', finishDrag);
    }

    function renderNotesBlock(scope, cfg) {
        const prefix = scope === 'home' ? 'home' : 'ou-hub';
        const notesGrid = document.getElementById(`${prefix}-notes-grid`);
        if (!notesGrid) return;
        notesGrid.className = cfg.notesLayout === 'stack' ? 'portal-notes-grid layout-stack' : 'portal-notes-grid layout-grid';
        const colorInput = document.getElementById(`${prefix}-notes-color-input`);
        const opInput = document.getElementById(`${prefix}-notes-opacity-input`);
        if (colorInput) colorInput.value = cfg.notesTextColor || '#e2e8f0';
        if (opInput) opInput.value = cfg.notesBgOpacity ?? 0.14;
        const textColor = cfg.notesTextColor || '#e2e8f0', alpha = cfg.notesBgOpacity ?? 0.14;
        notesGrid.innerHTML = (cfg.notes || []).map((n, idx) => `
            <div class="home-note-box" style="background: rgba(15, 23, 42, ${alpha}); color: ${textColor}; text-align: ${n.align || 'left'};" onclick="HomePortal.onNoteClick('${scope}', ${idx})">
                <button class="home-inline-edit-btn" onclick="event.stopPropagation(); HomePortal.openNoteModal('${scope}', ${idx})">✏️ Sửa ô ${idx + 1}</button>
                ${n.title ? `<div class="home-note-title">${global.escapeHtml(n.title)}</div>` : ''}
                <div class="home-note-content">${global.escapeHtml(n.content || '')}</div>
            </div>
        `).join('');
    }

    async function renderOUHub(ou) {
        if (!ou) return;
        const cfg = ou.hubConfig;
        await applyBackgroundLayers('ou', cfg);
        applyTextStyle(document.getElementById('ou-hub-title-1'), cfg.title1);
        applyTextStyle(document.getElementById('ou-hub-title-2'), cfg.title2);
        applyTextStyle(document.getElementById('ou-hub-intro'), cfg.intro);

        const modRow = document.getElementById('ou-hub-modules-row');
        const iconSize = cfg.modulesIconSize || 104, labelColor = cfg.modulesLabelColor || '#f8fafc';
        const iconUrls = await Promise.all(OU_MODULE_KEYS.map((k) => global.resolveMediaUrl(cfg.modules[k]?.icon)));
        modRow.innerHTML = OU_MODULE_KEYS.map((key, idx) => {
            const m = cfg.modules[key];
            return `
                <div class="home-module-tile" onclick="HomePortal.onOUModuleClick('${key}')">
                    <button class="home-inline-edit-btn" onclick="event.stopPropagation(); HomePortal.openModuleModal('${key}')">🖼 Sửa icon</button>
                    <div class="home-module-icon-wrap" style="width:${iconSize}px; height:${iconSize}px;">${iconUrls[idx] ? `<img src="${iconUrls[idx]}" alt="${global.escapeHtml(m.label)}">` : DEFAULT_MODULE_SVGS[key]}</div>
                    <div class="home-module-label" style="color:${labelColor};">${global.escapeHtml(m.label)}</div>
                    ${m.subtitle ? `<div class="home-module-sub" style="color:${labelColor};">${global.escapeHtml(m.subtitle)}</div>` : ''}
                </div>
            `;
        }).join('');
        renderNotesBlock('ou', cfg);
    }

    function toggleEditMode(scope = 'home', forceState = null) {
        if (scope === 'home') {
            homeEditMode = (forceState !== null) ? Boolean(forceState) : !homeEditMode;
            document.getElementById('home-view').classList.toggle('home-edit-mode', homeEditMode);
            const btn = document.getElementById('btn-home-edit-done');
            if (btn) btn.style.display = homeEditMode ? 'inline-block' : 'none';
        } else {
            ouEditMode = (forceState !== null) ? Boolean(forceState) : !ouEditMode;
            document.getElementById('ou-hub-view').classList.toggle('home-edit-mode', ouEditMode);
            const btn = document.getElementById('btn-ou-edit-done');
            if (btn) btn.style.display = ouEditMode ? 'inline-block' : 'none';
        }
    }

    function onOUClick(ouId) { if (Date.now() < suppressNextOuClickUntil) return; if (homeEditMode) openOUModal(ouId); else global.openOU(ouId); }
    function onOUModuleClick(moduleKey) { if (ouEditMode) openModuleModal(moduleKey); else global.navigateTo(moduleKey); }
    function onNoteClick(scope, idx) { if ((scope === 'home' && homeEditMode) || (scope === 'ou' && ouEditMode)) openNoteModal(scope, idx); }

    async function renderOUIconPreview() {
        const url = await global.resolveMediaUrl(pendingOuIconRef);
        document.getElementById('ou-icon-preview').innerHTML = url ? `<img src="${url}" style="width:100%; height:100%; object-fit:contain;">` : DEFAULT_OU_SVG;
    }

    async function openOUModal(ouId = null) {
        editingOuId = ouId;
        const ou = ouId ? ousList.find((x) => x.id === ouId) : null;
        pendingOuIconRef = ou ? (ou.icon || '') : '';
        document.getElementById('ou-modal-title').innerText = ou ? `✏️ Chỉnh sửa OU: ${ou.name}` : '➕ Tạo OU mới';
        document.getElementById('ou-name-input').value = ou ? ou.name : '';
        document.getElementById('ou-pinned-input').checked = ou ? Boolean(ou.pinned) : (ousList.filter((x) => x.pinned).length < MAX_HOME_OUS);
        document.getElementById('ou-icon-size-input').value = homeConfig.ouIconSize || 88;
        document.getElementById('ou-icon-size-val').innerText = (homeConfig.ouIconSize || 88) + 'px';
        document.getElementById('btn-ou-delete').style.display = ou ? 'inline-block' : 'none';
        await renderOUIconPreview();
        document.getElementById('ou-editor-modal').style.display = 'flex';
    }

    function pickOUIcon() {
        const picker = document.getElementById('homeImagePicker');
        picker.onchange = async (e) => {
            const file = e.target.files[0]; picker.value = '';
            if (!file) return;
            try {
                const mediaId = (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg'))
                    ? await MindGraphDB.putMedia(file)
                    : (await global.resizeAndStoreImageFile(file, 512, true)).mediaId;
                pendingOuIconRef = 'media://' + mediaId;
                await renderOUIconPreview();
                global.showToast('Đã tải icon trong suốt!');
            } catch (err) { global.openModalAlert('Lỗi tải icon: ' + err.message); }
        };
        picker.click();
    }

    async function resetOUIcon() { pendingOuIconRef = ''; await renderOUIconPreview(); }

    async function saveOUModal() {
        const name = document.getElementById('ou-name-input').value.trim();
        if (!name) { global.openModalAlert('Vui lòng nhập tên OU!'); return; }
        let pinned = document.getElementById('ou-pinned-input').checked;
        if (pinned && ousList.filter((x) => x.pinned && x.id !== editingOuId).length >= MAX_HOME_OUS) {
            global.openModalAlert(`Trang chủ chỉ ghim tối đa ${MAX_HOME_OUS} OU. Hãy bỏ ghim 1 OU khác trước.`);
            pinned = false;
        }
        homeConfig.ouIconSize = parseInt(document.getElementById('ou-icon-size-input').value, 10) || 88;
        await MindGraphDB.setSetting('homeConfig', homeConfig);
        const now = Date.now();
        if (editingOuId) {
            const ou = ousList.find((x) => x.id === editingOuId);
            if (ou) { ou.name = name; ou.icon = pendingOuIconRef || ''; ou.pinned = pinned; ou.updatedAt = now; await MindGraphDB.putOU(ou); }
        } else {
            const newId = 'ou_' + now;
            const newOU = MigrationEngine.normalizeOU({ id: newId, name, icon: pendingOuIconRef || '', pinned, order: ousList.length, createdAt: now, updatedAt: now }, ousList.length);
            await MindGraphDB.putOU(newOU);
            await MindGraphDB.putMindflowTheme({ id: 'theme_hl_' + newId, ouId: newId, name: 'Highlight', isSystemHighlight: true, coreTitle: 'Highlight — Core', coreContent: '', createdAt: now, updatedAt: now });
            ousList.push(newOU);
        }
        document.getElementById('ou-editor-modal').style.display = 'none';
        await reloadOUs();
        if (document.getElementById('more-ous-modal').style.display === 'flex') await renderMoreOUsList();
        global.showToast(editingOuId ? 'Đã cập nhật OU!' : `Đã tạo OU "${name}"!`);
    }

    function deleteEditingOU() {
        if (!editingOuId) return;
        if (ousList.length <= 1) { global.openModalAlert('Cần giữ lại ít nhất 1 OU.'); return; }
        const ou = ousList.find((x) => x.id === editingOuId);
        global.openModalConfirm(`Xóa OU "${ou?.name}" sẽ XÓA SẠCH toàn bộ Mindgraph, Mindflow, Come to live và Lorenet của OU này. Tiếp tục?`, async (ok) => {
            if (!ok) return;
            await MindGraphDB.deleteOUCascade(editingOuId);
            document.getElementById('ou-editor-modal').style.display = 'none';
            await reloadOUs();
            if (document.getElementById('more-ous-modal').style.display === 'flex') await renderMoreOUsList();
            global.showToast('Đã xóa OU!');
        });
    }

    async function renderMoreOUsList() {
        const container = document.getElementById('more-ous-list');
        const { others } = getPinnedAndOtherOUs();
        const list = document.getElementById('chk-show-all-ous')?.checked ? ousList : others;
        if (list.length === 0) { container.innerHTML = `<p style="text-align:center; opacity:0.7; padding:18px;">Không còn OU ẩn nào khác.</p>`; return; }
        const urls = await Promise.all(list.map((o) => global.resolveMediaUrl(o.icon)));
        container.innerHTML = list.map((ou, idx) => `
            <div class="more-ou-row" onclick="HomePortal.openOUFromMore('${ou.id}')">
                <div style="display:flex; align-items:center; gap:12px; flex:1; min-width:0;">
                    ${urls[idx] ? `<img src="${urls[idx]}" style="width:40px; height:40px; object-fit:contain;">` : `<div style="width:40px; height:40px;">${DEFAULT_OU_SVG}</div>`}
                    <div style="min-width:0;">
                        <div style="font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${global.escapeHtml(ou.name)}</div>
                        <small style="opacity:0.7;">${ou.pinned ? '📌 Đang ghim ở Trang chủ' : 'Chưa ghim'}</small>
                    </div>
                </div>
                <div style="display:flex; gap:6px;" onclick="event.stopPropagation()">
                    <button onclick="HomePortal.togglePinOU('${ou.id}')">${ou.pinned ? 'Bỏ ghim' : '📌 Ghim'}</button>
                    <button onclick="HomePortal.openOUModal('${ou.id}')">✏️</button>
                </div>
            </div>
        `).join('');
    }

    async function openMoreOUsModal() { document.getElementById('more-ous-modal').style.display = 'flex'; await renderMoreOUsList(); }
    function openOUFromMore(ouId) { document.getElementById('more-ous-modal').style.display = 'none'; global.openOU(ouId); }
    async function togglePinOU(ouId) {
        const ou = ousList.find((x) => x.id === ouId);
        if (!ou) return;
        if (!ou.pinned && ousList.filter((x) => x.pinned).length >= MAX_HOME_OUS) {
            global.openModalAlert(`Đã ghim đủ ${MAX_HOME_OUS} OU. Hãy bỏ ghim 1 OU khác trước.`);
            return;
        }
        ou.pinned = !ou.pinned;
        ou.updatedAt = Date.now();
        await MindGraphDB.putOU(ou);
        await renderHome();
        if (document.getElementById('more-ous-modal')?.style.display === 'flex') await renderMoreOUsList();
        global.showToast(ou.pinned ? `📌 Đã ghim "${ou.name}" lên đầu Trang chủ` : `Đã bỏ ghim "${ou.name}"`);
    }

    function openBgModal(scope = 'home') {
        activePortalScope = scope;
        const cfg = getActivePortalConfig(scope);
        bgBackupState = MigrationEngine.deepClone({ bgColor: cfg.bgColor, bgImage: cfg.bgImage, bgBlur: cfg.bgBlur, bgOpacity: cfg.bgOpacity, overlayColor: cfg.overlayColor, overlayOpacity: cfg.overlayOpacity });
        pendingBgImageRef = cfg.bgImage || '';
        document.getElementById('hb-bg-color').value = cfg.bgColor || '#0f172a';
        document.getElementById('hb-blur').value = cfg.bgBlur ?? 0;
        document.getElementById('hb-blur-val').innerText = (cfg.bgBlur ?? 0) + 'px';
        document.getElementById('hb-bg-opacity').value = cfg.bgOpacity ?? 1;
        document.getElementById('hb-bg-opacity-val').innerText = Math.round((cfg.bgOpacity ?? 1) * 100) + '%';
        document.getElementById('hb-overlay-color').value = cfg.overlayColor || '#0f172a';
        document.getElementById('hb-overlay-opacity').value = cfg.overlayOpacity ?? 0.45;
        document.getElementById('hb-overlay-opacity-val').innerText = Math.round((cfg.overlayOpacity ?? 0.45) * 100) + '%';
        document.getElementById('home-bg-modal').style.display = 'flex';
    }

    async function previewBg() {
        const p = {
            bgColor: document.getElementById('hb-bg-color').value, bgImage: pendingBgImageRef,
            bgBlur: parseFloat(document.getElementById('hb-blur').value), bgOpacity: parseFloat(document.getElementById('hb-bg-opacity').value),
            overlayColor: document.getElementById('hb-overlay-color').value, overlayOpacity: parseFloat(document.getElementById('hb-overlay-opacity').value)
        };
        document.getElementById('hb-blur-val').innerText = p.bgBlur + 'px';
        document.getElementById('hb-bg-opacity-val').innerText = Math.round(p.bgOpacity * 100) + '%';
        document.getElementById('hb-overlay-opacity-val').innerText = Math.round(p.overlayOpacity * 100) + '%';
        await applyBackgroundLayers(activePortalScope, p);
    }

    function pickBgImage() {
        const picker = document.getElementById('homeImagePicker');
        picker.onchange = async (e) => {
            const file = e.target.files[0]; picker.value = '';
            if (!file) return;
            try { pendingBgImageRef = 'media://' + (await global.resizeAndStoreImageFile(file, 1920, false)).mediaId; await previewBg(); global.showToast('Đã tải ảnh nền!'); }
            catch (err) { global.openModalAlert('Lỗi tải ảnh: ' + err.message); }
        };
        picker.click();
    }

    async function clearBgImage() { pendingBgImageRef = ''; await previewBg(); }
    async function cancelBgModal() { if (bgBackupState) await applyBackgroundLayers(activePortalScope, bgBackupState); document.getElementById('home-bg-modal').style.display = 'none'; }
    async function saveBgModal() {
        const cfg = getActivePortalConfig(activePortalScope);
        cfg.bgColor = document.getElementById('hb-bg-color').value; cfg.bgImage = pendingBgImageRef || '';
        cfg.bgBlur = parseFloat(document.getElementById('hb-blur').value); cfg.bgOpacity = parseFloat(document.getElementById('hb-bg-opacity').value);
        cfg.overlayColor = document.getElementById('hb-overlay-color').value; cfg.overlayOpacity = parseFloat(document.getElementById('hb-overlay-opacity').value);
        await savePortalConfig(activePortalScope); await applyBackgroundLayers(activePortalScope, cfg);
        document.getElementById('home-bg-modal').style.display = 'none'; global.showToast('Đã lưu nền & lớp phủ!');
    }

    function openTextModal(scope, key) {
        activePortalScope = scope; activeTextKey = key;
        const block = getActivePortalConfig(scope)[key];
        document.getElementById('ht-modal-title').innerText = '✏️ Chỉnh sửa ' + ({ title1: 'Tiêu đề 1', title2: 'Tiêu đề 2', intro: 'Nội dung Giới thiệu' }[key] || key);
        document.getElementById('ht-content').value = block.text || '';
        const fontSel = document.getElementById('ht-font'), customFont = document.getElementById('ht-custom-font');
        if (Array.from(fontSel.options).some((o) => o.value === block.font)) { fontSel.value = block.font; customFont.value = ''; }
        else customFont.value = block.font || '';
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
        const cfg = getActivePortalConfig(activePortalScope);
        if (!activeTextKey || !cfg) return;
        cfg[activeTextKey] = {
            text: document.getElementById('ht-content').value,
            font: document.getElementById('ht-custom-font').value.trim() || document.getElementById('ht-font').value,
            color: document.getElementById('ht-color').value,
            size: parseInt(document.getElementById('ht-size').value, 10) || 20,
            bold: document.getElementById('ht-btn-bold').classList.contains('active'),
            italic: document.getElementById('ht-btn-italic').classList.contains('active'),
            underline: document.getElementById('ht-btn-underline').classList.contains('active'),
            shadow: document.getElementById('ht-btn-shadow').classList.contains('active'),
            align: document.getElementById('ht-align').value
        };
        await savePortalConfig(activePortalScope);
        if (activePortalScope === 'home') await renderHome(); else await renderOUHub(global.getCurrentOU());
        document.getElementById('home-text-modal').style.display = 'none'; global.showToast('Đã cập nhật văn bản!');
    }

    async function renderModulePreview() {
        const url = await global.resolveMediaUrl(pendingModuleIconRef);
        document.getElementById('hm-icon-preview').innerHTML = url ? `<img src="${url}" style="width:100%; height:100%; object-fit:contain;">` : (DEFAULT_MODULE_SVGS[activeModuleKey] || '');
    }

    async function openModuleModal(key) {
        const ou = global.getCurrentOU(); if (!ou) return;
        activeModuleKey = key; const m = ou.hubConfig.modules[key]; pendingModuleIconRef = m.icon || '';
        document.getElementById('hm-modal-title').innerText = `🖼 Tùy chỉnh Biểu tượng: ${m.label}`;
        document.getElementById('hm-label').value = m.label || ''; document.getElementById('hm-subtitle').value = m.subtitle || '';
        document.getElementById('hm-size').value = ou.hubConfig.modulesIconSize || 104;
        document.getElementById('hm-size-val').innerText = (ou.hubConfig.modulesIconSize || 104) + 'px';
        document.getElementById('hm-label-color').value = ou.hubConfig.modulesLabelColor || '#f8fafc';
        await renderModulePreview();
        document.getElementById('home-module-modal').style.display = 'flex';
    }

    function pickModuleIcon() {
        const picker = document.getElementById('homeImagePicker');
        picker.onchange = async (e) => {
            const file = e.target.files[0]; picker.value = ''; if (!file) return;
            try {
                const mediaId = (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg'))
                    ? await MindGraphDB.putMedia(file)
                    : (await global.resizeAndStoreImageFile(file, 512, true)).mediaId;
                pendingModuleIconRef = 'media://' + mediaId; await renderModulePreview(); global.showToast('Đã tải icon trong suốt!');
            } catch (err) { global.openModalAlert('Lỗi tải icon: ' + err.message); }
        };
        picker.click();
    }

    async function resetModuleIcon() { pendingModuleIconRef = ''; await renderModulePreview(); }
    async function saveModuleModal() {
        const ou = global.getCurrentOU(); if (!ou || !activeModuleKey) return;
        ou.hubConfig.modules[activeModuleKey] = { label: document.getElementById('hm-label').value.trim() || activeModuleKey, subtitle: document.getElementById('hm-subtitle').value.trim(), icon: pendingModuleIconRef || '' };
        ou.hubConfig.modulesIconSize = parseInt(document.getElementById('hm-size').value, 10) || 104;
        ou.hubConfig.modulesLabelColor = document.getElementById('hm-label-color').value;
        ou.updatedAt = Date.now(); await MindGraphDB.putOU(ou); await renderOUHub(ou);
        document.getElementById('home-module-modal').style.display = 'none'; global.showToast('Đã cập nhật biểu tượng!');
    }

    async function toggleNotesLayout(scope) { const cfg = getActivePortalConfig(scope); cfg.notesLayout = cfg.notesLayout === 'stack' ? 'grid' : 'stack'; await savePortalConfig(scope); renderNotesBlock(scope, cfg); }
    async function updateNotesStyle(scope) {
        const prefix = scope === 'home' ? 'home' : 'ou-hub', cfg = getActivePortalConfig(scope);
        cfg.notesTextColor = document.getElementById(`${prefix}-notes-color-input`).value;
        cfg.notesBgOpacity = parseFloat(document.getElementById(`${prefix}-notes-opacity-input`).value);
        await savePortalConfig(scope); renderNotesBlock(scope, cfg);
    }
    function openNoteModal(scope, idx) {
        activePortalScope = scope; activeNoteIdx = idx; const n = getActivePortalConfig(scope).notes[idx];
        document.getElementById('hn-modal-title').innerText = `📝 Chỉnh sửa Ô Ghi chú #${idx + 1}`;
        document.getElementById('hn-title').value = n.title || ''; document.getElementById('hn-content').value = n.content || '';
        document.getElementById('hn-align').value = n.align || 'left';
        document.getElementById('home-note-modal').style.display = 'flex';
    }
    async function saveNoteModal() {
        const cfg = getActivePortalConfig(activePortalScope); if (activeNoteIdx === null || !cfg) return;
        cfg.notes[activeNoteIdx] = { id: cfg.notes[activeNoteIdx].id || ('note_' + (activeNoteIdx + 1)), title: document.getElementById('hn-title').value.trim(), content: document.getElementById('hn-content').value, align: document.getElementById('hn-align').value };
        await savePortalConfig(activePortalScope); renderNotesBlock(activePortalScope, cfg);
        document.getElementById('home-note-modal').style.display = 'none'; global.showToast('Đã lưu ô ghi chú!');
    }

    
    function getGlobalBgColor() {
        return homeConfig.globalBgColor || '#f8fafc';
    }

    function openGlobalBgModal() {
        const cur = getGlobalBgColor();
        document.getElementById('global-bg-color-input').value = cur;
        document.getElementById('global-bg-hex-label').innerText = cur.toUpperCase();
        document.getElementById('global-bg-modal').style.display = 'flex';
    }

    function previewGlobalBgColor(val) {
        document.getElementById('global-bg-hex-label').innerText = (val || '#f8fafc').toUpperCase();
        if (typeof global.applyGlobalWorkspaceTheme === 'function') {
            global.applyGlobalWorkspaceTheme(val);
        }
    }

    function cancelGlobalBgModal() {
        if (typeof global.applyGlobalWorkspaceTheme === 'function') {
            global.applyGlobalWorkspaceTheme(getGlobalBgColor());
        }
        document.getElementById('global-bg-modal').style.display = 'none';
    }

    async function saveGlobalBgModal(alsoApplyHome = false) {
        const val = document.getElementById('global-bg-color-input').value || '#f8fafc';
        homeConfig.globalBgColor = val;
        if (alsoApplyHome) {
            homeConfig.bgColor = val;
        }
        await MindGraphDB.setSetting('homeConfig', homeConfig);
        if (typeof global.applyGlobalWorkspaceTheme === 'function') {
            global.applyGlobalWorkspaceTheme(val);
        }
        if (alsoApplyHome) await renderHome();
        document.getElementById('global-bg-modal').style.display = 'none';
        global.showToast('Đã cập nhật Màu nền chung cho toàn web!');
    }

    global.HomePortal = {
        load, reloadOUs, renderHome, getGlobalBgColor, openGlobalBgModal, previewGlobalBgColor, cancelGlobalBgModal, saveGlobalBgModal, renderOUHub, openAuthModal, saveAuthDemo, logoutAuthDemo,
        toggleEditMode, onOUClick, onOUModuleClick, onNoteClick, openOUModal, pickOUIcon, resetOUIcon, saveOUModal, deleteEditingOU,
        openMoreOUsModal, renderMoreOUsList, openOUFromMore, togglePinOU,
        openBgModal, previewBg, pickBgImage, clearBgImage, cancelBgModal, saveBgModal,
        openTextModal, saveTextModal, openModuleModal, pickModuleIcon, resetModuleIcon, saveModuleModal,
        toggleNotesLayout, updateNotesStyle, openNoteModal, saveNoteModal
    };
})(window);
