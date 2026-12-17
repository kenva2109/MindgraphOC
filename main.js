/* =========================================================
   main.js - Điều hướng SPA, Tiện ích dùng chung, Backup Center & Khởi động
   ========================================================= */

const DEFAULT_AVATAR = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="%23e2e8f0"/></svg>';
const mediaUrlCache = new Map();
let activeSectionName = 'home';

function showToast(msg) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerText = msg;
    container.appendChild(toast);
    setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 2800);
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatBytes(bytes) {
    if (bytes === null || bytes === undefined || isNaN(bytes)) return 'Không rõ';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
    return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function addLight(color, amount) {
    if (!color || !color.startsWith('#')) return '#ffffff';
    if (color.length === 4) {
        color = '#' + color[1] + color[1] + color[2] + color[2] + color[3] + color[3];
    }
    const R = Math.min(255, Math.max(0, parseInt(color.substring(1, 3), 16) + amount));
    const G = Math.min(255, Math.max(0, parseInt(color.substring(3, 5), 16) + amount));
    const B = Math.min(255, Math.max(0, parseInt(color.substring(5, 7), 16) + amount));
    const toHex = (n) => (n.toString(16).length === 1 ? '0' + n.toString(16) : n.toString(16));
    return '#' + toHex(R) + toHex(G) + toHex(B);
}

async function resolveMediaUrl(ref) {
    if (!ref) return '';
    if (typeof ref === 'string' && ref.startsWith('media://')) {
        const mediaId = ref.slice(8);
        if (mediaUrlCache.has(mediaId)) return mediaUrlCache.get(mediaId);
        try {
            const rec = await MindGraphDB.getMedia(mediaId);
            if (!rec || !rec.blob) return '';
            const url = URL.createObjectURL(rec.blob);
            mediaUrlCache.set(mediaId, url);
            return url;
        } catch (_) {
            return '';
        }
    }
    return ref;
}

function revokeMediaCacheIds(ids) {
    ids.forEach((id) => {
        if (mediaUrlCache.has(id)) {
            URL.revokeObjectURL(mediaUrlCache.get(id));
            mediaUrlCache.delete(id);
        }
    });
}

function canvasToBlob(canvas, quality = 0.85, preserveAlpha = false) {
    return new Promise((resolve) => {
        if (preserveAlpha) {
            canvas.toBlob((webpBlob) => {
                if (webpBlob && webpBlob.type === 'image/webp') {
                    resolve(webpBlob);
                } else {
                    canvas.toBlob((pngBlob) => resolve(pngBlob), 'image/png');
                }
            }, 'image/webp', quality);
        } else {
            canvas.toBlob((webpBlob) => {
                if (webpBlob && webpBlob.type === 'image/webp') {
                    resolve(webpBlob);
                } else {
                    canvas.toBlob((jpegBlob) => resolve(jpegBlob), 'image/jpeg', quality);
                }
            }, 'image/webp', quality);
        }
    });
}

function resizeAndStoreImageFile(file, maxWidth = 1200, preserveAlpha = false) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Không đọc được file ảnh'));
        reader.onload = (ev) => {
            const img = new Image();
            img.onerror = () => reject(new Error('File không phải ảnh hợp lệ'));
            img.onload = async () => {
                try {
                    const canvas = document.createElement('canvas');
                    let w = img.width, h = img.height;
                    if (w > maxWidth || (preserveAlpha && h > maxWidth)) {
                        const ratio = Math.min(maxWidth / w, preserveAlpha ? (maxWidth / h) : 1);
                        w = Math.round(w * ratio);
                        h = Math.round(h * ratio);
                    }
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    if (preserveAlpha) {
                        ctx.clearRect(0, 0, w, h);
                    }
                    ctx.drawImage(img, 0, 0, w, h);
                    const blob = await canvasToBlob(canvas, preserveAlpha ? 0.92 : 0.84, preserveAlpha);
                    const mediaId = await MindGraphDB.putMedia(blob);
                    const blobUrl = URL.createObjectURL(blob);
                    mediaUrlCache.set(mediaId, blobUrl);
                    resolve({ mediaId, blobUrl });
                } catch (err) {
                    reject(err);
                }
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    });
}

/* ==============================================
   MODAL DÙNG CHUNG (PROMPT / CONFIRM / ALERT)
   ============================================== */
let modalMode = 'prompt';
let modalCallback = null;

function openModalPrompt(title, defaultVal, callback) {
    document.getElementById('custom-modal').style.display = 'flex';
    document.getElementById('modal-title').innerText = title;
    document.getElementById('modal-msg').style.display = 'none';
    const input = document.getElementById('modal-input');
    input.style.display = 'block';
    input.value = defaultVal || '';
    setTimeout(() => { input.focus(); input.select(); }, 20);
    document.getElementById('btn-modal-cancel').style.display = 'inline-block';
    document.getElementById('btn-modal-ok').innerText = 'Xác nhận';
    modalMode = 'prompt';
    modalCallback = callback;
}

function openModalConfirm(message, callback) {
    document.getElementById('custom-modal').style.display = 'flex';
    document.getElementById('modal-title').innerText = 'Xác nhận';
    const msg = document.getElementById('modal-msg');
    msg.style.display = 'block';
    msg.innerText = message;
    document.getElementById('modal-input').style.display = 'none';
    document.getElementById('btn-modal-cancel').style.display = 'inline-block';
    document.getElementById('btn-modal-ok').innerText = 'Đồng ý';
    modalMode = 'confirm';
    modalCallback = callback;
}

function openModalAlert(message) {
    document.getElementById('custom-modal').style.display = 'flex';
    document.getElementById('modal-title').innerText = 'Thông báo';
    const msg = document.getElementById('modal-msg');
    msg.style.display = 'block';
    msg.innerText = message;
    document.getElementById('modal-input').style.display = 'none';
    document.getElementById('btn-modal-cancel').style.display = 'none';
    document.getElementById('btn-modal-ok').innerText = 'Đã hiểu';
    modalMode = 'alert';
    modalCallback = null;
}

function cancelModal() {
    document.getElementById('custom-modal').style.display = 'none';
    const cb = modalCallback;
    modalCallback = null;
    if (modalMode === 'confirm' && cb) cb(false);
}

function submitModal() {
    document.getElementById('custom-modal').style.display = 'none';
    const cb = modalCallback;
    modalCallback = null;
    if (modalMode === 'prompt' && cb) cb(document.getElementById('modal-input').value);
    else if (modalMode === 'confirm' && cb) cb(true);
}

document.getElementById('modal-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitModal(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelModal(); }
});

/* ==============================================
   ĐIỀU HƯỚNG GIỮA TRANG CHỦ & 3 CHUYÊN MỤC
   ============================================== */
async function flushPendingSaves() {
    if (typeof window.flushMindgraphPendingSave === 'function') {
        await window.flushMindgraphPendingSave();
    }
}

async function navigateTo(sectionName, pushHash = true) {
    const valid = ['home', 'mindgraph', 'mindflow', 'lorenet'];
    const target = valid.includes(sectionName) ? sectionName : 'home';

    if (activeSectionName === 'mindgraph' && target !== 'mindgraph') {
        await flushPendingSaves();
    }

    activeSectionName = target;
    valid.forEach((s) => {
        const el = document.getElementById(s + '-view');
        if (el) el.classList.toggle('active-section', s === target);
    });

    if (pushHash && location.hash !== '#' + target) {
        history.pushState(null, '', '#' + target);
    }

    if (target === 'home') {
        await HomePortal.render();
    } else if (target === 'mindgraph') {
        await applyThemeSettings();
    } else if (target === 'mindflow') {
        await MindflowModule.onEnter();
    } else if (target === 'lorenet') {
        await LorenetModule.onEnter();
    }
}

window.addEventListener('hashchange', () => {
    const h = (location.hash || '#home').replace('#', '');
    if (h !== activeSectionName) {
        navigateTo(h, false);
    }
});

/* ==============================================
   TRUNG TÂM SAO LƯU & KHÔI PHỤC
   ============================================== */
let pendingImportExpectedScope = 'any';

function openBackupCenter(highlightScope = 'full-web') {
    ['full-web', 'core-mindgraph', 'core-mindflow', 'core-lorenet'].forEach((id) => {
        const card = document.getElementById('backup-card-' + id);
        if (card) card.classList.toggle('highlighted', id === highlightScope);
    });
    document.getElementById('backup-center-modal').style.display = 'flex';
}

function closeBackupCenter() {
    document.getElementById('backup-center-modal').style.display = 'none';
}

async function triggerExportBackup(scope) {
    try {
        showToast('Đang đóng gói file sao lưu .zip...');
        let result;
        if (scope === 'full-web') {
            result = await BackupManager.exportFullWebBackup();
        } else if (scope === 'core-mindgraph') {
            const includeGlossary = document.getElementById('chk-mg-include-glossary')?.checked ?? true;
            result = await BackupManager.exportMindgraphCoreBackup(includeGlossary);
        } else if (scope === 'core-mindflow') {
            result = await BackupManager.exportMindflowCoreBackup();
        } else if (scope === 'core-lorenet') {
            result = await BackupManager.exportLorenetCoreBackup();
        }
        showToast(`Đã xuất file sao lưu (${formatBytes(result.size)})!`);
    } catch (err) {
        openModalAlert('Lỗi khi xuất sao lưu: ' + err.message);
    }
}

function triggerImportBackup(expectedScope = 'any') {
    pendingImportExpectedScope = expectedScope;
    const input = document.getElementById('importBackupInput');
    input.value = '';
    input.click();
}

async function handleImportBackupFile(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;

    try {
        showToast('Đang kiểm tra gói sao lưu...');
        const parsed = await BackupManager.inspectBackupFile(file);
        const info = BackupManager.describeBackupSummary(parsed);

        // Kiểm tra trước sự khớp scope nếu người dùng chọn nút riêng từng mục
        if (pendingImportExpectedScope === 'core-mindgraph' && !['core-mindgraph', 'legacy-v1-mindgraph', 'legacy-v2-mindgraph'].includes(parsed.backupType)) {
            openModalAlert(`File "${file.name}" là gói [${info.label}], không phải gói sao lưu riêng của Mindgraph.`);
            return;
        }
        if (pendingImportExpectedScope === 'core-mindflow' && parsed.backupType !== 'core-mindflow') {
            openModalAlert(`File "${file.name}" là gói [${info.label}], không phải gói sao lưu riêng của Mindflow.`);
            return;
        }
        if (pendingImportExpectedScope === 'core-lorenet' && parsed.backupType !== 'core-lorenet') {
            openModalAlert(`File "${file.name}" là gói [${info.label}], không phải gói sao lưu riêng của Lorenet.`);
            return;
        }

        const confirmText =
            `File: ${file.name}\n` +
            `Loại gói: ${info.label}\n\n` +
            `${info.details}\n\n` +
            `⚠️ ${info.warning}\n\nBạn có chắc chắn muốn khôi phục?`;

        openModalConfirm(confirmText, async (ok) => {
            if (!ok) return;
            try {
                showToast('Đang khôi phục dữ liệu...');
                await BackupManager.applyParsedBackup(parsed, pendingImportExpectedScope);
                closeBackupCenter();
                showToast('Khôi phục thành công! Đang tải lại...');
                setTimeout(() => location.reload(), 600);
            } catch (applyErr) {
                openModalAlert('Khôi phục thất bại: ' + applyErr.message);
            }
        });
    } catch (err) {
        openModalAlert('File sao lưu không hợp lệ hoặc bị hỏng:\n' + err.message);
    }
}

/* ==============================================
   QUẢN LÝ BỘ NHỚ INDEXEDDB & GARBAGE COLLECTION
   ============================================== */
async function openStorageModal() {
    document.getElementById('storage-modal').style.display = 'flex';
    await refreshStorageStats();
}

function closeStorageModal() {
    document.getElementById('storage-modal').style.display = 'none';
}

async function refreshStorageStats() {
    const [status, allMedia, folders, graphs, mfItems, mfTags, lnRecords] = await Promise.all([
        MindGraphDB.getStorageStatus(),
        MindGraphDB.getAllMedia(),
        MindGraphDB.getAllFolders(),
        MindGraphDB.getAllGraphs(),
        MindGraphDB.getAllMindflowItems(),
        MindGraphDB.getAllMindflowTags(),
        MindGraphDB.getAllLorenetRecords()
    ]);

    const mediaBytes = allMedia.reduce((sum, m) => sum + (m.size || m.blob?.size || 0), 0);
    document.getElementById('storage-stats-body').innerHTML = `
        <div class="storage-stat-card">
            <small>Dung lượng trình duyệt đang dùng</small>
            <b>${formatBytes(status.usage)} / ${formatBytes(status.quota)}</b>
        </div>
        <div class="storage-stat-card">
            <small>Mindgraph</small>
            <b>${folders.length} thư mục · ${graphs.length} đồ thị</b>
        </div>
        <div class="storage-stat-card">
            <small>Mindflow &amp; Lorenet</small>
            <b>MF: ${mfItems.length} (${mfTags.length} tag) · LN: ${lnRecords.length}</b>
        </div>
        <div class="storage-stat-card">
            <small>Ảnh lưu trong IndexedDB (Blob)</small>
            <b>${allMedia.length} ảnh (${formatBytes(mediaBytes)})</b>
        </div>
    `;
    document.getElementById('storage-persist-note').innerText =
        status.persisted === true
            ? '✅ Trình duyệt đã cấp quyền lưu trữ bền vững. Vẫn nên sao lưu .zip định kỳ.'
            : '⚠️ Chưa cấp quyền bền vững. Hãy bấm "Xin quyền bền vững" và sao lưu .zip thường xuyên để tránh trình duyệt tự dọn dữ liệu khi bộ nhớ máy đầy.';
}

async function requestPersistentStorageUI() {
    const granted = await MindGraphDB.requestPersistence();
    await refreshStorageStats();
    showToast(granted ? 'Đã cấp quyền lưu trữ bền vững!' : 'Trình duyệt chưa cấp tự động (hãy cài PWA hoặc sao lưu .zip định kỳ).');
}

async function runGarbageCollection() {
    const extraGraph = (typeof window.getCurrentWorkingGraph === 'function') ? window.getCurrentWorkingGraph() : null;
    const used = await BackupManager.collectAllReferencedMediaIds(extraGraph);
    const allMedia = await MindGraphDB.getAllMedia();
    const orphanIds = [];
    let freedBytes = 0;

    allMedia.forEach((m) => {
        if (!used.has(m.id)) {
            orphanIds.push(m.id);
            freedBytes += (m.size || m.blob?.size || 0);
        }
    });

    if (orphanIds.length === 0) {
        showToast('Bộ nhớ sạch, không có ảnh rác!');
        return;
    }

    await MindGraphDB.deleteMediaBulk(orphanIds);
    revokeMediaCacheIds(orphanIds);
    await refreshStorageStats();
    showToast(`Đã dọn ${orphanIds.length} ảnh rác (giải phóng ${formatBytes(freedBytes)})!`);
}

/* ==============================================
   KHỞI ĐỘNG HỆ THỐNG
   ============================================== */
async function bootApp() {
    if (location.protocol === 'file:') {
        document.getElementById('file-protocol-warning').style.display = 'block';
    }
    try {
        await MindGraphDB.open();
        MindGraphDB.requestPersistence();

        await HomePortal.load();
        await initMindgraphModule();

        const initialRoute = (location.hash || '#home').replace('#', '');
        await navigateTo(initialRoute, false);
    } catch (err) {
        openModalAlert('Không thể khởi tạo IndexedDB: ' + err.message + '\nHãy mở bằng cửa sổ thường (không ẩn danh) qua localhost hoặc HTTPS.');
    }
}

bootApp();
