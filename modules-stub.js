/* modules-stub.js - Chuyên mục Lorenet (tách dữ liệu theo OU + hỗ trợ màu nền riêng/chung) */
(function (global) {
    async function applyLorenetBg(ou) {
        const view = document.getElementById('lorenet-view');
        if (!view || !ou) return;
        const ui = ou.lorenetUI || { useGlobalBg: true, bgColor: '' };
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

    global.LorenetModule = {
        async onEnter(ouId) {
            const ou = global.getCurrentOU();
            const badge = document.getElementById('lorenet-ou-badge');
            if (badge && ou) badge.innerText = ou.name;
            await applyLorenetBg(ou);
            const records = await MindGraphDB.getLorenetRecordsByOU(ouId);
            const pill = document.getElementById('lorenet-stats-pill');
            if (pill) pill.innerText = `OU "${ou?.name || ''}" đang lưu: ${records.length} bản ghi Lorenet`;
        },
        openBgPicker() {
            const ou = global.getCurrentOU();
            if (!ou) return;
            const ui = ou.lorenetUI || { useGlobalBg: true, bgColor: '' };
            global.openWorkspaceBgModal({
                title: '🎨 Màu nền riêng cho Lorenet',
                useGlobal: ui.useGlobalBg !== false,
                color: ui.bgColor || global.HomePortal.getGlobalBgColor(),
                onSave: async (useGlobal, color) => {
                    ou.lorenetUI = { useGlobalBg: useGlobal, bgColor: useGlobal ? '' : color };
                    ou.updatedAt = Date.now();
                    await MindGraphDB.putOU(ou);
                    global.syncCurrentOURecord(ou);
                    await applyLorenetBg(ou);
                    global.showToast(useGlobal ? 'Lorenet đã dùng lại Màu nền chung!' : 'Đã đổi màu nền Lorenet!');
                }
            });
        }
    };
})(window);
