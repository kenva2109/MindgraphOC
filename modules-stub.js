/* =========================================================
   modules-stub.js - Khu vực chờ mở rộng cho Mindflow & Lorenet
   ========================================================= */
(function (global) {
    const MindflowModule = {
        async onEnter() {
            const [items, tags] = await Promise.all([
                MindGraphDB.getAllMindflowItems(),
                MindGraphDB.getAllMindflowTags()
            ]);
            const pill = document.getElementById('mindflow-stats-pill');
            if (pill) {
                pill.innerText = `Dữ liệu hiện lưu: ${items.length} nội dung · ${tags.length} tag`;
            }
        }
    };

    const LorenetModule = {
        async onEnter() {
            const records = await MindGraphDB.getAllLorenetRecords();
            const pill = document.getElementById('lorenet-stats-pill');
            if (pill) {
                pill.innerText = `Dữ liệu hiện lưu: ${records.length} bản ghi`;
            }
        }
    };

    global.MindflowModule = MindflowModule;
    global.LorenetModule = LorenetModule;
})(window);
