/* modules-stub.js - Chuyên mục Lorenet (tách dữ liệu theo OU) */
(function (global) {
    global.LorenetModule = {
        async onEnter(ouId) {
            const ou = global.getCurrentOU();
            const badge = document.getElementById('lorenet-ou-badge');
            if (badge && ou) badge.innerText = ou.name;
            const records = await MindGraphDB.getLorenetRecordsByOU(ouId);
            const pill = document.getElementById('lorenet-stats-pill');
            if (pill) pill.innerText = `OU "${ou?.name || ''}" đang lưu: ${records.length} bản ghi Lorenet`;
        }
    };
})(window);
