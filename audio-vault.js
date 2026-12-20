/* =========================================================
   audio-vault.js - Âm thanh Đám mây (Google Drive Resumable) + Tin nhắn thoại ≤ 1 phút (MindHub v17)
   - Không bao giờ nhét file ghi âm nặng vào IndexedDB hay gói mindhub_core_latest.zip
   - Tải file ghi âm lên Drive (MindHub_Backups/audio/<YYYY>/) qua Resumable Upload 2 MB/khúc
   - Tin nhắn thoại trực tiếp: tối đa 60 giây, tối đa 10 lượt/ngày (tự reset 00:00 giờ máy),
     thanh ghi âm nổi KHÔNG chặn gõ chữ hay gửi tin văn bản khác
   - Phát lại đa tầng (Hybrid Fallback): Thư mục ổ cứng (PC/Android) -> Ghim offline ->
     Đệm xoay vòng LRU 100 MB (CacheStorage) -> Google Drive API -> Khôi phục thủ công khi 404
   ========================================================= */
(function (global) {
    const MAX_VOICE_SEC = 60;
    const DAILY_VOICE_LIMIT = 10;
    const LRU_CACHE_NAME = 'mindhub-audio-lru-v1';
    const PIN_CACHE_NAME = 'mindhub-audio-pin-v1';
    const PENDING_CACHE_NAME = 'mindhub-audio-pending-v1';
    const LRU_MAX_BYTES = 100 * 1024 * 1024; // 100 MB trần đệm xoay vòng trên máy
    const LARGE_FILE_HINT_BYTES = 25 * 1024 * 1024; // > 25 MB gợi ý mở trên Drive để stream tức thì

    const VOICE_QUOTA_LS_KEY = 'MINDHUB_VOICE_QUOTA_V1';
    const LRU_META_LS_KEY = 'MINDHUB_AUDIO_LRU_META_V1';
    const PIN_META_LS_KEY = 'MINDHUB_AUDIO_PIN_META_V1';
    const LOCAL_DIR_SETTING_KEY = 'audioLocalDirHandle';

    const AUDIO_EXT_RE = /\.(m4a|mp3|wav|ogg|opus|aac|flac|webm|3gp|amr)$/i;

    // Trạng thái bộ đếm lượt tin thoại trong ngày
    let voiceQuota = { date: '', count: 0 };
    let lruMeta = {}; // { [audioId]: { size, lastUsedAt, name, mimeType } }
    let pinMeta = {}; // { [audioId]: { size, pinnedAt, name, mimeType } }
    let localDirHandle = null;

    // Trạng thái trình ghi âm nổi (Non-blocking)
    let recState = 'idle'; // 'idle' | 'recording' | 'review' | 'sending'
    let recTarget = 'flow'; // 'flow' | 'theme'
    let recStream = null;
    let mediaRecorder = null;
    let recChunks = [];
    let recStartAt = 0;
    let recDurationSec = 0;
    let recTimerId = null;
    let recBlob = null;
    let recMimeType = 'audio/mp4';
    let recPreviewUrl = null;
    let autoSendOnStop = false;

    // Trạng thái upload Resumable
    let isUploadingAudio = false;
    let activeUploadAbort = null;
    let isFlushingPending = false;

    // Quản lý duy nhất 1 Blob URL phát nhạc cùng lúc để giữ RAM điện thoại siêu thấp
    let activePlayObjUrl = null;
    let activePlaySlotId = null;

    let menuTarget = 'flow';

    /* ==============================================
       1. TIỆN ÍCH CƠ BẢN & HẠN MỨC 10 LẦN/NGÀY (RESET 00:00)
       ============================================== */
    function isAudioFile(file) {
        if (!file) return false;
        if (file.type && file.type.toLowerCase().startsWith('audio/')) return true;
        return AUDIO_EXT_RE.test(file.name || '');
    }

    function getTodayLocalKey() {
        const d = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    function formatDuration(sec) {
        const s = Math.max(0, Math.round(Number(sec) || 0));
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const r = s % 60;
        const pad = (n) => String(n).padStart(2, '0');
        return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
    }

    function getAudioExt(mimeType, fallbackName = '') {
        const m = (mimeType || '').toLowerCase();
        if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a';
        if (m.includes('webm')) return 'webm';
        if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
        if (m.includes('ogg') || m.includes('opus')) return 'ogg';
        if (m.includes('wav')) return 'wav';
        if (m.includes('flac')) return 'flac';
        const match = String(fallbackName || '').match(/\.([a-z0-9]{2,5})$/i);
        return match ? match[1].toLowerCase() : 'm4a';
    }

    function sanitizeFilename(name, fallback = 'recording') {
        const clean = String(name || '').replace(/[\\/:*?"<>|]+/g, '_').trim();
        return (clean || fallback).slice(0, 80);
    }

    function readJsonLS(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return (parsed && typeof parsed === 'object') ? parsed : fallback;
        } catch (_) {
            return fallback;
        }
    }

    function writeJsonLS(key, val) {
        try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
    }

    function getVoiceQuota() {
        const today = getTodayLocalKey();
        if (voiceQuota.date !== today) {
            voiceQuota = { date: today, count: 0 };
            writeJsonLS(VOICE_QUOTA_LS_KEY, voiceQuota);
            MindGraphDB.runWithoutDirtyNotify(() => MindGraphDB.setSetting('voiceDailyQuota', voiceQuota)).catch(() => {});
        }
        const used = Math.max(0, Number(voiceQuota.count) || 0);
        return {
            date: today,
            used,
            limit: DAILY_VOICE_LIMIT,
            remaining: Math.max(0, DAILY_VOICE_LIMIT - used)
        };
    }

    async function consumeVoiceQuota() {
        const q = getVoiceQuota();
        voiceQuota = { date: q.date, count: q.used + 1 };
        writeJsonLS(VOICE_QUOTA_LS_KEY, voiceQuota);
        await MindGraphDB.runWithoutDirtyNotify(() => MindGraphDB.setSetting('voiceDailyQuota', voiceQuota)).catch(() => {});
        return getVoiceQuota();
    }

    async function init() {
        // Nạp bộ đếm quota từ localStorage + IndexedDB (chọn số lớn hơn nếu cùng ngày)
        const today = getTodayLocalKey();
        const lsQ = readJsonLS(VOICE_QUOTA_LS_KEY, null);
        const dbQ = await MindGraphDB.getSetting('voiceDailyQuota', null).catch(() => null);
        let bestCount = 0;
        if (lsQ && lsQ.date === today) bestCount = Math.max(bestCount, Number(lsQ.count) || 0);
        if (dbQ && dbQ.date === today) bestCount = Math.max(bestCount, Number(dbQ.count) || 0);
        voiceQuota = { date: today, count: bestCount };
        writeJsonLS(VOICE_QUOTA_LS_KEY, voiceQuota);

        lruMeta = readJsonLS(LRU_META_LS_KEY, {});
        pinMeta = readJsonLS(PIN_META_LS_KEY, {});

        // Khôi phục tham chiếu thư mục ổ cứng cục bộ (nếu trình duyệt hỗ trợ)
        if (supportsLocalDirPicker()) {
            try {
                const h = await MindGraphDB.getSetting(LOCAL_DIR_SETTING_KEY, null);
                if (h && typeof h.getFileHandle === 'function') localDirHandle = h;
            } catch (_) {}
        }

        document.addEventListener('click', (e) => {
            const pop = document.getElementById('mf-audio-menu-pop');
            if (pop && pop.style.display === 'flex' && !pop.contains(e.target) && !e.target.closest('.mf-audio-menu-trigger')) {
                closeAudioMenu();
            }
        });
    }

    /* ==============================================
       2. KHO ĐỆM CỤC BỘ (CACHE STORAGE: LRU / PIN / PENDING) & THƯ MỤC Ổ CỨNG
       ============================================== */
    function cacheUrlFor(bucket, audioId) {
        return `${location.origin}/_mindhub_audio_${bucket}/${encodeURIComponent(audioId)}`;
    }

    function hasCacheAPI() {
        return typeof caches !== 'undefined' && typeof caches.open === 'function';
    }

    function isPinned(audioId) {
        return Boolean(audioId && pinMeta[audioId]);
    }

    function isCachedLru(audioId) {
        return Boolean(audioId && lruMeta[audioId]);
    }

    async function putCacheBlob(cacheName, bucket, audioId, blob) {
        if (!hasCacheAPI() || !audioId || !blob) return false;
        try {
            const cache = await caches.open(cacheName);
            const headers = new Headers({
                'Content-Type': blob.type || 'audio/mp4',
                'X-MindHub-Size': String(blob.size || 0)
            });
            await cache.put(cacheUrlFor(bucket, audioId), new Response(blob, { headers }));
            return true;
        } catch (_) {
            return false;
        }
    }

    async function getCacheBlob(cacheName, bucket, audioId) {
        if (!hasCacheAPI() || !audioId) return null;
        try {
            const cache = await caches.open(cacheName);
            const res = await cache.match(cacheUrlFor(bucket, audioId));
            if (!res) return null;
            return await res.blob();
        } catch (_) {
            return null;
        }
    }

    async function deleteCacheBlob(cacheName, bucket, audioId) {
        if (!hasCacheAPI() || !audioId) return;
        try {
            const cache = await caches.open(cacheName);
            await cache.delete(cacheUrlFor(bucket, audioId));
        } catch (_) {}
    }

    async function putLruBlob(audioId, blob, name = '') {
        if (!blob || !audioId) return;
        // File quá lớn (> 80 MB) không ép nhét vào đệm xoay vòng 100 MB
        if (blob.size > LRU_MAX_BYTES * 0.8) return;
        const ok = await putCacheBlob(LRU_CACHE_NAME, 'lru', audioId, blob);
        if (!ok) return;
        lruMeta[audioId] = { size: blob.size, lastUsedAt: Date.now(), name: name || audioId, mimeType: blob.type || 'audio/mp4' };
        await enforceLruLimit(audioId);
        writeJsonLS(LRU_META_LS_KEY, lruMeta);
    }

    async function enforceLruLimit(keepAudioId = null) {
        const entries = Object.entries(lruMeta);
        let total = entries.reduce((sum, [, m]) => sum + (m.size || 0), 0);
        if (total <= LRU_MAX_BYTES) return;
        entries.sort((a, b) => (a[1].lastUsedAt || 0) - (b[1].lastUsedAt || 0));
        for (const [id, meta] of entries) {
            if (total <= LRU_MAX_BYTES) break;
            if (id === keepAudioId) continue;
            await deleteCacheBlob(LRU_CACHE_NAME, 'lru', id);
            delete lruMeta[id];
            total -= (meta.size || 0);
        }
    }

    async function clearLruCache() {
        if (hasCacheAPI()) {
            try { await caches.delete(LRU_CACHE_NAME); } catch (_) {}
        }
        lruMeta = {};
        writeJsonLS(LRU_META_LS_KEY, lruMeta);
        global.showToast('🧹 Đã xóa đệm tạm âm thanh trên máy (file trên Google Drive vẫn giữ nguyên)!');
        renderVaultModal();
    }

    // --- Thư mục ổ cứng cục bộ (File System Access API: Chrome/Edge PC & Android) ---
    function supportsLocalDirPicker() {
        return typeof window.showDirectoryPicker === 'function';
    }

    async function ensureLocalDirPermission(mode = 'read', requestIfNeeded = false) {
        if (!localDirHandle) return false;
        try {
            if (typeof localDirHandle.queryPermission === 'function') {
                const q = await localDirHandle.queryPermission({ mode });
                if (q === 'granted') return true;
                if (requestIfNeeded && typeof localDirHandle.requestPermission === 'function') {
                    const r = await localDirHandle.requestPermission({ mode });
                    return r === 'granted';
                }
                return false;
            }
            return true;
        } catch (_) {
            return false;
        }
    }

    async function pickLocalAudioFolder() {
        if (!supportsLocalDirPicker()) {
            global.openModalAlert('Trình duyệt trên thiết bị này (như Safari iOS) không hỗ trợ gắn thư mục ổ cứng trực tiếp.\nHãy dùng nút 📌 Ghim offline trên từng bản ghi âm để lưu cục bộ an toàn.');
            return;
        }
        try {
            const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
            localDirHandle = handle;
            await MindGraphDB.runWithoutDirtyNotify(() => MindGraphDB.setSetting(LOCAL_DIR_SETTING_KEY, handle));
            global.showToast(`📁 Đã gắn thư mục ổ cứng "${handle.name}"!`);
            renderVaultModal();
        } catch (err) {
            if (err && err.name !== 'AbortError') {
                global.openModalAlert('Không thể gắn thư mục: ' + err.message);
            }
        }
    }

    async function unlinkLocalAudioFolder() {
        localDirHandle = null;
        await MindGraphDB.runWithoutDirtyNotify(() => MindGraphDB.deleteSetting(LOCAL_DIR_SETTING_KEY)).catch(() => {});
        global.showToast('Đã ngắt liên kết thư mục ổ cứng cục bộ.');
        renderVaultModal();
    }

    function buildLocalDiskFilename(att) {
        const ext = getAudioExt(att.mimeType, att.name);
        const base = sanitizeFilename((att.name || 'audio').replace(/\.[^.]+$/, ''), 'audio');
        return `${att.audioId}__${base}.${ext}`;
    }

    async function readBlobFromLocalFolder(att, interactive = false) {
        if (!localDirHandle || !att) return null;
        const ok = await ensureLocalDirPermission('read', interactive);
        if (!ok) return null;
        // 1. Thử khớp chính xác tên chuẩn `${audioId}__...`
        const preferred = buildLocalDiskFilename(att);
        try {
            const fh = await localDirHandle.getFileHandle(preferred);
            return await fh.getFile();
        } catch (_) {}
        // 2. Thử khớp theo tên gốc hoặc prefix audioId
        try {
            for await (const [fname, handle] of localDirHandle.entries()) {
                if (handle.kind !== 'file') continue;
                if (fname.startsWith(att.audioId + '__') || (att.name && fname === att.name)) {
                    return await handle.getFile();
                }
            }
        } catch (_) {}
        return null;
    }

    async function saveBlobToLocalFolder(att, blob) {
        if (!localDirHandle || !att || !blob) return false;
        const ok = await ensureLocalDirPermission('readwrite', true);
        if (!ok) return false;
        try {
            const fname = buildLocalDiskFilename(att);
            const fh = await localDirHandle.getFileHandle(fname, { create: true });
            const writable = await fh.createWritable();
            await writable.write(blob);
            await writable.close();
            return fname;
        } catch (_) {
            return false;
        }
    }

    /* ==============================================
       3. ĐỌC NHANH THỜI LƯỢNG FILE ÂM THANH (KHÔNG TREO)
       ============================================== */
    function probeAudioDuration(blob) {
        return new Promise((resolve) => {
            const url = URL.createObjectURL(blob);
            const audio = document.createElement('audio');
            audio.preload = 'metadata';
            let settled = false;
            const done = (val) => {
                if (settled) return;
                settled = true;
                URL.revokeObjectURL(url);
                audio.src = '';
                resolve(Number.isFinite(val) && val > 0 ? Math.round(val) : 0);
            };
            const timer = setTimeout(() => done(0), 2500);
            audio.onloadedmetadata = () => { clearTimeout(timer); done(audio.duration); };
            audio.onerror = () => { clearTimeout(timer); done(0); };
            audio.src = url;
        });
    }

    /* ==============================================
       4. TẢI FILE GHI ÂM LÊN GOOGLE DRIVE (ONLINE-ONLY RESUMABLE 2MB)
       ============================================== */
    function showUploadBar(filename, pct, loaded, total) {
        const bar = document.getElementById('mf-audio-upload-bar');
        if (!bar) return;
        bar.style.display = 'flex';
        document.getElementById('mf-au-name').textContent = filename;
        document.getElementById('mf-au-fill').style.width = `${Math.min(100, Math.max(0, pct))}%`;
        document.getElementById('mf-au-stat').textContent = `${pct}% · ${global.formatBytes(loaded)} / ${global.formatBytes(total)}`;
    }

    function hideUploadBar() {
        const bar = document.getElementById('mf-audio-upload-bar');
        if (bar) bar.style.display = 'none';
    }

    function cancelActiveUpload() {
        if (activeUploadAbort) {
            activeUploadAbort.abort();
            activeUploadAbort = null;
        }
    }

    function triggerAudioFileUpload(target = 'flow') {
        closeAudioMenu();
        const picker = document.getElementById('mfAudioPicker');
        if (!picker) return;
        picker.onchange = async (e) => {
            const files = Array.from(e.target.files || []);
            picker.value = '';
            if (files.length === 0) return;
            await uploadAudioFiles(target, files);
        };
        picker.click();
    }

    async function uploadAudioFiles(target, files) {
        if (!files || files.length === 0) return;
        if (isUploadingAudio) {
            global.showToast('Đang có một tiến trình tải file ghi âm khác, vui lòng chờ xong.');
            return;
        }
        if (!navigator.onLine) {
            global.openModalAlert('Tải file ghi âm lên Flow yêu cầu có kết nối mạng (để đẩy trực tiếp lên Google Drive, tránh làm đầy bộ nhớ điện thoại và treo đồng bộ).');
            return;
        }
        if (!global.DriveSync) {
            global.openModalAlert('Mô-đun Google Drive chưa sẵn sàng.');
            return;
        }
        const authed = await DriveSync.ensureAuthenticated(true);
        if (!authed) return;

        isUploadingAudio = true;
        let uploadedCount = 0;

        try {
            const year = new Date().getFullYear();
            const yearFolderId = await DriveSync.ensureAudioYearFolder(year);

            for (let idx = 0; idx < files.length; idx++) {
                const file = files[idx];
                const audioId = 'aud_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
                const ext = getAudioExt(file.type, file.name);
                const origName = file.name || `recording_${audioId}.${ext}`;
                const driveName = `${audioId}_${sanitizeFilename(origName, 'recording.' + ext)}`;
                const mimeType = file.type || (ext === 'mp3' ? 'audio/mpeg' : ext === 'wav' ? 'audio/wav' : ext === 'ogg' ? 'audio/ogg' : 'audio/mp4');

                const durationSec = await probeAudioDuration(file);
                const label = files.length > 1 ? `[${idx + 1}/${files.length}] ${origName}` : origName;

                activeUploadAbort = new AbortController();
                showUploadBar(label, 0, 0, file.size);

                const uploaded = await DriveSync.resumableUploadFile({
                    folderId: yearFolderId,
                    filename: driveName,
                    mimeType,
                    fileBlob: file,
                    abortSignal: activeUploadAbort.signal,
                    onProgress: (loaded, total) => {
                        const pct = total > 0 ? Math.round((loaded / total) * 100) : 100;
                        showUploadBar(label, pct, loaded, total);
                    }
                });

                const attObj = {
                    id: 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                    kind: 'audio-drive',
                    audioId,
                    driveFileId: uploaded.id,
                    driveUrl: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
                    name: origName,
                    mimeType,
                    size: file.size || Number(uploaded.size) || 0,
                    durationSec,
                    year,
                    pendingOffline: false
                };

                // Nếu file nhỏ (≤ 15 MB), lưu luôn vào LRU Cache để nghe lại ngay không tốn mạng
                if (file.size <= 15 * 1024 * 1024) {
                    await putLruBlob(audioId, file, origName);
                }

                // Tự động lưu ngay vào Flow sau khi mỗi file lên Drive xong (chống mất link nếu đóng tab)
                if (global.Mindflow && typeof global.Mindflow.appendAudioMessage === 'function') {
                    await global.Mindflow.appendAudioMessage(target, attObj);
                }
                uploadedCount++;
            }

            global.showToast(uploadedCount > 1
                ? `☁️ Đã tải ${uploadedCount} file ghi âm lên Drive và gửi vào Flow!`
                : `☁️ Đã tải "${files[0].name}" lên Drive và gửi vào Flow!`);
        } catch (err) {
            if (err.message === 'UPLOAD_ABORTED') {
                global.showToast('Đã hủy tải lên file ghi âm.');
            } else if (err.message === 'AUTH_EXPIRED') {
                global.openModalAlert('Phiên Google Drive đã hết hạn. Hãy bấm Gia hạn phiên rồi thử lại.');
            } else {
                global.openModalAlert('Tải file ghi âm lên Drive thất bại:\n' + err.message);
            }
        } finally {
            isUploadingAudio = false;
            activeUploadAbort = null;
            hideUploadBar();
        }
    }

    /* ==============================================
       5. GHI TIN NHẮN THOẠI TRỰC TIẾP (≤ 60 GIÂY · TỐI ĐA 10 LƯỢT/NGÀY · KHÔNG CHẶN GÕ CHỮ)
       ============================================== */
    function pickSupportedVoiceMime() {
        if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
        // Ưu tiên MP4/AAC trước để tương thích chéo 100% giữa iOS Safari, Android Chrome và PC Chrome/Edge!
        const candidates = [
            'audio/mp4;codecs=mp4a.40.2',
            'audio/mp4',
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/ogg;codecs=opus'
        ];
        for (const c of candidates) {
            try { if (MediaRecorder.isTypeSupported(c)) return c; } catch (_) {}
        }
        return '';
    }

    function releaseRecResources(keepBlob = false) {
        if (recTimerId) { clearInterval(recTimerId); recTimerId = null; }
        if (recStream) {
            try { recStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
            recStream = null;
        }
        mediaRecorder = null;
        if (!keepBlob) {
            recChunks = [];
            recBlob = null;
            recDurationSec = 0;
            if (recPreviewUrl) { URL.revokeObjectURL(recPreviewUrl); recPreviewUrl = null; }
        }
    }

    function updateRecBarUI() {
        const bar = document.getElementById('mf-voice-rec-bar');
        if (!bar) return;
        if (recState === 'idle') {
            bar.style.display = 'none';
            return;
        }
        bar.style.display = 'flex';
        const q = getVoiceQuota();
        const statusEl = document.getElementById('mf-vr-status');
        const timerEl = document.getElementById('mf-vr-timer');
        const stopBtn = document.getElementById('mf-vr-stop-btn');
        const previewEl = document.getElementById('mf-vr-preview');
        const sendBtn = document.getElementById('mf-vr-send-btn');
        const cancelBtn = document.getElementById('mf-vr-cancel-btn');

        const targetLabel = recTarget === 'theme' ? 'Theme Flow' : 'Rootflow';

        if (recState === 'recording') {
            statusEl.innerHTML = `<span class="vr-dot"></span> Đang ghi (${targetLabel} · còn ${q.remaining}/${q.limit})`;
            timerEl.textContent = `${formatDuration(recDurationSec)} / 01:00`;
            stopBtn.style.display = 'inline-block';
            previewEl.style.display = 'none';
            previewEl.src = '';
            sendBtn.disabled = false;
            sendBtn.textContent = '➤ Gửi thoại';
            cancelBtn.disabled = false;
        } else if (recState === 'review') {
            statusEl.textContent = `🎙 Đã ghi xong (${formatDuration(recDurationSec)} · ${global.formatBytes(recBlob?.size || 0)})`;
            timerEl.textContent = `${formatDuration(recDurationSec)} / 01:00`;
            stopBtn.style.display = 'none';
            if (recBlob && !recPreviewUrl) recPreviewUrl = URL.createObjectURL(recBlob);
            if (recPreviewUrl) {
                previewEl.src = recPreviewUrl;
                previewEl.style.display = 'block';
            }
            sendBtn.disabled = false;
            sendBtn.textContent = '➤ Gửi thoại';
            cancelBtn.disabled = false;
        } else if (recState === 'sending') {
            statusEl.textContent = '☁️ Đang gửi tin nhắn thoại...';
            stopBtn.style.display = 'none';
            sendBtn.disabled = true;
            cancelBtn.disabled = true;
        }
    }

    async function startVoiceRecording(target = 'flow') {
        closeAudioMenu();
        if (recState !== 'idle') {
            global.showToast('Bạn đang có một đoạn ghi âm chưa gửi ở thanh nổi phía trên.');
            return;
        }

        const q = getVoiceQuota();
        if (q.remaining <= 0) {
            global.openModalAlert(`Bạn đã dùng hết ${q.limit}/${q.limit} lượt tin nhắn thoại hôm nay (${q.date}).\nLượt sẽ tự động đặt lại về 0 vào lúc 00:00 ngày mai.`);
            return;
        }

        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof MediaRecorder === 'undefined') {
            global.openModalAlert('Trình duyệt hiện tại không hỗ trợ ghi âm trực tiếp (MediaRecorder). Hãy ghi bằng app Ghi âm của máy rồi dùng "🎵 Tải file ghi âm lên Drive".');
            return;
        }

        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 }
            });
            recStream = stream;
            recTarget = target;
            recChunks = [];
            recBlob = null;
            autoSendOnStop = false;

            const chosenMime = pickSupportedVoiceMime();
            const opts = { audioBitsPerSecond: 32000 };
            if (chosenMime) opts.mimeType = chosenMime;

            let mr;
            try { mr = new MediaRecorder(stream, opts); }
            catch (_) { mr = new MediaRecorder(stream); }

            mediaRecorder = mr;
            recMimeType = mr.mimeType || chosenMime || 'audio/mp4';

            mr.ondataavailable = (ev) => {
                if (ev.data && ev.data.size > 0) recChunks.push(ev.data);
            };

            mr.onstop = async () => {
                const finalMime = recMimeType || (recChunks[0]?.type) || 'audio/mp4';
                const blob = new Blob(recChunks, { type: finalMime });
                recBlob = blob;
                recDurationSec = Math.min(MAX_VOICE_SEC, Math.max(1, Math.round((Date.now() - recStartAt) / 1000)));
                releaseRecResources(true);

                if (autoSendOnStop) {
                    autoSendOnStop = false;
                    await finalizeSendVoice();
                } else {
                    recState = 'review';
                    updateRecBarUI();
                }
            };

            mr.onerror = () => {
                releaseRecResources(false);
                recState = 'idle';
                updateRecBarUI();
                global.showToast('Ghi âm bị gián đoạn bởi hệ thống.');
            };

            recStartAt = Date.now();
            recDurationSec = 0;
            recState = 'recording';
            mr.start(1000);
            updateRecBarUI();

            // Bộ đếm nhẹ 1 lần/giây — KHÔNG dùng Canvas hay vẽ sóng âm để giữ 100% mượt gõ chữ!
            recTimerId = setInterval(() => {
                if (recState !== 'recording') return;
                const elapsed = Math.floor((Date.now() - recStartAt) / 1000);
                recDurationSec = Math.min(MAX_VOICE_SEC, elapsed);
                const tEl = document.getElementById('mf-vr-timer');
                if (tEl) tEl.textContent = `${formatDuration(recDurationSec)} / 01:00`;
                if (elapsed >= MAX_VOICE_SEC) {
                    stopVoiceRecording(false);
                    global.showToast('Đã chạm giới hạn 1 phút — bấm ➤ Gửi thoại hoặc 🗑 Hủy.');
                }
            }, 1000);
        } catch (err) {
            releaseRecResources(false);
            recState = 'idle';
            updateRecBarUI();
            global.openModalAlert('Không thể truy cập micro:\n' + (err.message || 'Vui lòng cấp quyền Micro trong cài đặt trình duyệt.'));
        }
    }

    function stopVoiceRecording(andSend = false) {
        if (recState !== 'recording' || !mediaRecorder) return;
        autoSendOnStop = Boolean(andSend);
        if (recTimerId) { clearInterval(recTimerId); recTimerId = null; }
        try {
            if (mediaRecorder.state !== 'inactive') mediaRecorder.stop();
        } catch (_) {
            releaseRecResources(false);
            recState = 'idle';
            updateRecBarUI();
        }
    }

    function cancelVoiceRecording() {
        autoSendOnStop = false;
        if (mediaRecorder && mediaRecorder.state !== 'inactive') {
            mediaRecorder.onstop = null;
            try { mediaRecorder.stop(); } catch (_) {}
        }
        releaseRecResources(false);
        recState = 'idle';
        updateRecBarUI();
        global.showToast('Đã hủy đoạn ghi âm (không bị trừ lượt trong ngày).');
    }

    async function sendVoiceRecording() {
        if (recState === 'recording') {
            stopVoiceRecording(true);
            return;
        }
        if (recState === 'review' && recBlob) {
            await finalizeSendVoice();
        }
    }

    async function finalizeSendVoice() {
        if (!recBlob || recBlob.size === 0) {
            cancelVoiceRecording();
            return;
        }
        const q = getVoiceQuota();
        if (q.remaining <= 0) {
            cancelVoiceRecording();
            global.openModalAlert(`Đã hết ${q.limit}/${q.limit} lượt tin nhắn thoại trong ngày (tự reset lúc 00:00).`);
            return;
        }

        recState = 'sending';
        updateRecBarUI();

        const blob = recBlob;
        const durationSec = Math.min(MAX_VOICE_SEC, Math.max(1, recDurationSec));
        const target = recTarget;
        const now = Date.now();
        const year = new Date(now).getFullYear();
        const audioId = 'voice_' + now + '_' + Math.random().toString(36).slice(2, 6);
        const ext = getAudioExt(blob.type, 'voice.m4a');
        const d = new Date(now);
        const pad = (n) => String(n).padStart(2, '0');
        const niceName = `Voice_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
        const mimeType = blob.type || (ext === 'webm' ? 'audio/webm' : 'audio/mp4');

        let attObj = {
            id: 'att_' + now + '_' + Math.random().toString(36).slice(2, 6),
            kind: 'audio-voice',
            audioId,
            driveFileId: '',
            driveUrl: '',
            name: niceName,
            mimeType,
            size: blob.size,
            durationSec,
            year,
            pendingOffline: true
        };

        try {
            // Ưu tiên đẩy thẳng lên Drive nếu đang online + đã có token hợp lệ (~200 KB chỉ mất < 1 giây)
            let uploadedToDrive = false;
            if (navigator.onLine && global.DriveSync?.hasValidToken?.()) {
                try {
                    const yearFolderId = await DriveSync.ensureAudioYearFolder(year);
                    const uploaded = await DriveSync.resumableUploadFile({
                        folderId: yearFolderId,
                        filename: `${audioId}_${niceName}`,
                        mimeType,
                        fileBlob: blob
                    });
                    attObj.driveFileId = uploaded.id;
                    attObj.driveUrl = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
                    attObj.pendingOffline = false;
                    uploadedToDrive = true;
                    await putLruBlob(audioId, blob, niceName);
                } catch (_) {
                    uploadedToDrive = false;
                }
            }

            if (!uploadedToDrive) {
                // Lưu tạm ngoài IndexedDB & ngoài gói .zip (dùng CacheStorage pending) -> tự đẩy lên Drive khi có mạng!
                const cached = await putCacheBlob(PENDING_CACHE_NAME, 'pending', audioId, blob);
                if (!cached) {
                    throw new Error('Không thể lưu tạm tin thoại trên thiết bị (CacheStorage bị chặn). Hãy kết nối Google Drive trước khi gửi.');
                }
            }

            if (global.Mindflow && typeof global.Mindflow.appendAudioMessage === 'function') {
                await global.Mindflow.appendAudioMessage(target, attObj);
            }
            const nextQ = await consumeVoiceQuota();
            releaseRecResources(false);
            recState = 'idle';
            updateRecBarUI();

            global.showToast(uploadedToDrive
                ? `🎙 Đã gửi tin thoại lên Drive! (Còn ${nextQ.remaining}/${nextQ.limit} lượt hôm nay)`
                : `🎙 Đã lưu tin thoại cục bộ (chờ có mạng & Drive để đẩy lên · còn ${nextQ.remaining}/${nextQ.limit} lượt)`);
        } catch (err) {
            recState = 'review';
            updateRecBarUI();
            global.openModalAlert('Lỗi gửi tin nhắn thoại:\n' + err.message);
        }
    }

    // Tự động đẩy các tin thoại ngắn còn nằm trong hàng đợi offline lên Google Drive
    async function flushPendingVoiceUploads(interactive = false) {
        if (isFlushingPending) return 0;
        if (!navigator.onLine) {
            if (interactive) global.openModalAlert('Thiết bị đang offline.');
            return 0;
        }
        if (!global.DriveSync) return 0;
        const okAuth = await DriveSync.ensureAuthenticated(interactive);
        if (!okAuth) return 0;

        isFlushingPending = true;
        let pushed = 0;
        try {
            const allMsgs = await MindGraphDB.getAllMindflowItems();
            const pendingList = [];
            allMsgs.forEach((msg) => {
                (msg.attachments || []).forEach((att) => {
                    if (att && (att.kind === 'audio-voice' || att.kind === 'audio-drive') && att.pendingOffline && att.audioId) {
                        pendingList.push({ msg, att });
                    }
                });
            });

            if (pendingList.length === 0) {
                if (interactive) global.showToast('Không có tin thoại nào đang chờ đẩy lên Drive.');
                return 0;
            }

            if (interactive) global.showToast(`Đang đẩy ${pendingList.length} tin thoại chờ lên Google Drive...`);

            for (const { msg, att } of pendingList) {
                const blob = await getCacheBlob(PENDING_CACHE_NAME, 'pending', att.audioId);
                if (!blob) continue;
                const year = att.year || new Date(msg.createdAt || Date.now()).getFullYear();
                const yearFolderId = await DriveSync.ensureAudioYearFolder(year);
                const uploaded = await DriveSync.resumableUploadFile({
                    folderId: yearFolderId,
                    filename: `${att.audioId}_${sanitizeFilename(att.name || 'voice.m4a', 'voice.m4a')}`,
                    mimeType: att.mimeType || blob.type || 'audio/mp4',
                    fileBlob: blob
                });
                att.driveFileId = uploaded.id;
                att.driveUrl = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
                att.pendingOffline = false;
                await MindGraphDB.putMindflowItem(msg);
                await putLruBlob(att.audioId, blob, att.name);
                await deleteCacheBlob(PENDING_CACHE_NAME, 'pending', att.audioId);
                pushed++;
            }

            if (pushed > 0) {
                if (global.Mindflow?.refreshActiveStreamAfterAudioUpdate) {
                    await global.Mindflow.refreshActiveStreamAfterAudioUpdate();
                }
                global.showToast(`☁️ Đã đẩy ${pushed} tin thoại chờ lên Google Drive!`);
                renderVaultModal();
            }
            return pushed;
        } catch (err) {
            if (interactive) global.openModalAlert('Chưa thể đẩy tin thoại chờ:\n' + err.message);
            return pushed;
        } finally {
            isFlushingPending = false;
        }
    }

    /* ==============================================
       6. PHÁT LẠI ĐA TẦNG (HYBRID FALLBACK) + GHIM OFFLINE + TẢI VỀ + KHÔI PHỤC 404
       ============================================== */
    function stopActivePlayback() {
        if (activePlaySlotId) {
            const oldSlot = document.getElementById(activePlaySlotId);
            if (oldSlot) oldSlot.innerHTML = '';
            activePlaySlotId = null;
        }
        if (activePlayObjUrl) {
            URL.revokeObjectURL(activePlayObjUrl);
            activePlayObjUrl = null;
        }
    }

    function renderAudioCardHTML(msgId, att) {
        const isVoice = att.kind === 'audio-voice';
        const icon = isVoice ? '🎙' : '🎵';
        const durStr = att.durationSec ? ` · ${formatDuration(att.durationSec)}` : '';
        const sizeStr = global.formatBytes(att.size || 0);
        const pinned = isPinned(att.audioId);
        const cached = isCachedLru(att.audioId);
        const isLarge = (att.size || 0) >= LARGE_FILE_HINT_BYTES;

        let badge = '';
        if (att.pendingOffline) {
            badge = `<span class="mf-audio-badge warn">⏳ Chờ đẩy Drive</span>`;
        } else if (pinned) {
            badge = `<span class="mf-audio-badge ok">📌 Đã ghim offline</span>`;
        } else if (cached) {
            badge = `<span class="mf-audio-badge ok">⚡ Sẵn trên máy</span>`;
        } else {
            badge = `<span class="mf-audio-badge">☁️ Google Drive</span>`;
        }

        const slotId = `mf-aud-slot-${msgId}-${att.id}`;
        return `
            <div class="mf-audio-card" data-msg-id="${msgId}" data-att-id="${att.id}" onclick="event.stopPropagation()">
                <div class="mf-audio-top">
                    <div class="mf-audio-title-wrap">
                        <span class="mf-audio-name" title="${global.escapeHtml(att.name || 'Âm thanh')}">${icon} ${global.escapeHtml(att.name || 'Bản ghi âm')}</span>
                        <div class="mf-audio-sub">${sizeStr}${durStr} ${badge}${isLarge && !cached && !pinned ? ' <span class="mf-audio-hint">(File lớn: mở Drive để nghe ngay)</span>' : ''}</div>
                    </div>
                </div>
                <div class="mf-audio-actions">
                    <button class="btn-primary mf-aud-btn" onclick="AudioVault.playAudioCard('${msgId}', '${att.id}')">▶ Nghe</button>
                    ${att.driveUrl && !att.pendingOffline ? `<a class="mf-aud-link-btn" href="${global.escapeHtml(att.driveUrl)}" target="_blank" rel="noopener noreferrer" title="Mở phát trực tiếp trên ứng dụng Google Drive">↗ Drive</a>` : ''}
                    ${att.pendingOffline ? `<button class="btn-action mf-aud-btn" onclick="AudioVault.flushPendingVoiceUploads(true)">⬆ Đẩy Drive</button>` : ''}
                    <button class="mf-aud-btn ${pinned ? 'active-pin' : ''}" onclick="AudioVault.togglePinAudio('${msgId}', '${att.id}')" title="${pinned ? 'Bỏ ghim offline' : 'Ghim offline trên máy (chống mất khi xóa Drive)'}">📌</button>
                    <button class="mf-aud-btn" onclick="AudioVault.downloadAudio('${msgId}', '${att.id}')" title="Tải về máy / Lưu vào thư mục ổ cứng">⬇</button>
                </div>
                <div id="${slotId}" class="mf-audio-player-slot"></div>
            </div>
        `;
    }

    async function resolveAudioBlobHybrid(att, { interactiveDrive = true, onProgress = null } = {}) {
        // 1. Ưu tiên Thư mục ổ cứng cục bộ (PC / Android đã gắn thư mục)
        if (localDirHandle) {
            const diskBlob = await readBlobFromLocalFolder(att, false);
            if (diskBlob) return { blob: diskBlob, source: 'disk' };
        }
        // 2. Hàng đợi tin thoại offline (nếu chưa đẩy lên Drive)
        if (att.pendingOffline) {
            const pendingBlob = await getCacheBlob(PENDING_CACHE_NAME, 'pending', att.audioId);
            if (pendingBlob) return { blob: pendingBlob, source: 'pending' };
        }
        // 3. Kho Ghim offline (chống mất kể cả khi Drive đã xóa vĩnh viễn!)
        const pinnedBlob = await getCacheBlob(PIN_CACHE_NAME, 'pin', att.audioId);
        if (pinnedBlob) return { blob: pinnedBlob, source: 'pin' };
        // 4. Đệm xoay vòng LRU 100 MB
        const lruBlob = await getCacheBlob(LRU_CACHE_NAME, 'lru', att.audioId);
        if (lruBlob) {
            if (lruMeta[att.audioId]) {
                lruMeta[att.audioId].lastUsedAt = Date.now();
                writeJsonLS(LRU_META_LS_KEY, lruMeta);
            }
            return { blob: lruBlob, source: 'lru' };
        }
        // 5. Nếu người dùng đã gắn thư mục ổ cứng nhưng cần xin lại quyền đọc theo phiên trình duyệt
        if (localDirHandle && interactiveDrive) {
            const diskBlobInteractive = await readBlobFromLocalFolder(att, true);
            if (diskBlobInteractive) return { blob: diskBlobInteractive, source: 'disk' };
        }
        // 6. Tải từ Google Drive API
        if (!att.driveFileId) {
            throw new Error('DRIVE_NOT_FOUND');
        }
        if (!navigator.onLine) {
            throw new Error('OFFLINE_NO_CACHE');
        }
        const authed = await DriveSync.ensureAuthenticated(interactiveDrive);
        if (!authed) throw new Error('AUTH_CANCELLED');

        const blob = await DriveSync.downloadFileBlob(att.driveFileId, { onProgress });
        await putLruBlob(att.audioId, blob, att.name);
        return { blob, source: 'drive' };
    }

    async function findMsgAndAtt(msgId, attId) {
        const msg = global.Mindflow?.getLoadedItemById?.(msgId) || await MindGraphDB.getMindflowItem(msgId);
        if (!msg) return null;
        const att = (msg.attachments || []).find((a) => a && a.id === attId);
        if (!att) return null;
        return { msg, att };
    }

    async function playAudioCard(msgId, attId) {
        const found = await findMsgAndAtt(msgId, attId);
        if (!found) return;
        const { att } = found;
        const slotId = `mf-aud-slot-${msgId}-${attId}`;
        const slot = document.getElementById(slotId);
        if (!slot) return;

        // Nếu đang phát đúng thẻ này -> tắt gọn
        if (activePlaySlotId === slotId && slot.querySelector('audio')) {
            stopActivePlayback();
            return;
        }
        stopActivePlayback();

        slot.innerHTML = `<div class="mf-audio-loading">⏳ Đang chuẩn bị phát...</div>`;
        try {
            const { blob, source } = await resolveAudioBlobHybrid(att, {
                interactiveDrive: true,
                onProgress: (loaded, total) => {
                    const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
                    const ld = slot.querySelector('.mf-audio-loading');
                    if (ld) ld.textContent = `⬇ Đang tải từ Drive: ${pct}% (${global.formatBytes(loaded)} / ${global.formatBytes(total)})`;
                }
            });

            activePlayObjUrl = URL.createObjectURL(blob);
            activePlaySlotId = slotId;

            const srcLabel = source === 'disk' ? '💾 Phát từ ổ cứng'
                : source === 'pin' ? '📌 Phát từ bản ghim offline'
                : source === 'lru' ? '⚡ Phát từ đệm tạm'
                : source === 'pending' ? '⏳ Phát từ bản tạm chưa đẩy Drive'
                : '☁️ Đã tải từ Google Drive';

            slot.innerHTML = `
                <div class="mf-audio-player-wrap">
                    <audio controls autoplay playsinline src="${activePlayObjUrl}"></audio>
                    <div class="mf-audio-src-row">
                        <small>${srcLabel}</small>
                        <button class="mf-aud-close-btn" onclick="AudioVault.stopActivePlayback()">✕ Đóng trình phát</button>
                    </div>
                </div>
            `;
        } catch (err) {
            if (err.message === 'AUTH_CANCELLED') {
                slot.innerHTML = '';
                return;
            }
            if (err.message === 'DRIVE_NOT_FOUND') {
                slot.innerHTML = `
                    <div class="mf-audio-error">
                        <div>⚠️ File trên Google Drive đã bị xóa vĩnh viễn (404) và chưa có bản lưu trên máy này.</div>
                        <button class="btn-action" style="padding:4px 8px; font-size:11.5px; margin-top:6px;" onclick="AudioVault.recoverAudioFromLocalFile('${msgId}', '${attId}')">📂 Chọn file từ máy để phát / khôi phục</button>
                    </div>
                `;
                return;
            }
            if (err.message === 'OFFLINE_NO_CACHE') {
                slot.innerHTML = `<div class="mf-audio-error">📴 Đang offline và bản ghi này chưa được ghim/tải về máy. Hãy bật mạng hoặc chọn file từ máy: <button style="padding:3px 7px; font-size:11px; margin-top:4px;" onclick="AudioVault.recoverAudioFromLocalFile('${msgId}', '${attId}')">📂 Mở file trên máy</button></div>`;
                return;
            }
            slot.innerHTML = `<div class="mf-audio-error">Lỗi phát âm thanh: ${global.escapeHtml(err.message)}</div>`;
        }
    }

    async function togglePinAudio(msgId, attId) {
        const found = await findMsgAndAtt(msgId, attId);
        if (!found) return;
        const { att } = found;

        if (isPinned(att.audioId)) {
            await deleteCacheBlob(PIN_CACHE_NAME, 'pin', att.audioId);
            delete pinMeta[att.audioId];
            writeJsonLS(PIN_META_LS_KEY, pinMeta);
            global.showToast('Đã bỏ ghim offline (file gốc trên Drive không bị ảnh hưởng).');
            if (global.Mindflow?.refreshActiveStreamAfterAudioUpdate) await global.Mindflow.refreshActiveStreamAfterAudioUpdate();
            renderVaultModal();
            return;
        }

        try {
            global.showToast('Đang tải & ghim bản ghi âm offline trên thiết bị này...');
            const { blob } = await resolveAudioBlobHybrid(att, { interactiveDrive: true });
            const ok = await putCacheBlob(PIN_CACHE_NAME, 'pin', att.audioId, blob);
            if (!ok) throw new Error('Trình duyệt từ chối lưu CacheStorage (có thể do hết bộ nhớ trống).');
            pinMeta[att.audioId] = { size: blob.size, pinnedAt: Date.now(), name: att.name || att.audioId, mimeType: blob.type || att.mimeType };
            writeJsonLS(PIN_META_LS_KEY, pinMeta);
            global.showToast(`📌 Đã ghim offline "${att.name}" (${global.formatBytes(blob.size)})!`);
            if (global.Mindflow?.refreshActiveStreamAfterAudioUpdate) await global.Mindflow.refreshActiveStreamAfterAudioUpdate();
            renderVaultModal();
        } catch (err) {
            if (err.message !== 'AUTH_CANCELLED') {
                global.openModalAlert('Không thể ghim offline:\n' + err.message);
            }
        }
    }

    async function downloadAudio(msgId, attId) {
        const found = await findMsgAndAtt(msgId, attId);
        if (!found) return;
        const { att } = found;
        try {
            global.showToast('Đang chuẩn bị tải file ghi âm...');
            const { blob } = await resolveAudioBlobHybrid(att, { interactiveDrive: true });

            // Nếu đã gắn thư mục ổ cứng cục bộ (PC/Android Chrome), lưu thẳng vào thư mục đó để lần sau tự nhận diện!
            if (localDirHandle) {
                const savedName = await saveBlobToLocalFolder(att, blob);
                if (savedName) {
                    global.showToast(`💾 Đã lưu vào thư mục "${localDirHandle.name}/${savedName}" (tự phát offline nếu xóa Drive)!`);
                    return;
                }
            }

            const ext = getAudioExt(blob.type || att.mimeType, att.name);
            const filename = sanitizeFilename((att.name || 'recording').replace(/\.[^.]+$/, ''), 'recording') + '.' + ext;
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            global.showToast(`⬇ Đã tải "${filename}" về máy!`);
        } catch (err) {
            if (err.message === 'DRIVE_NOT_FOUND') {
                global.openModalAlert('File trên Google Drive đã bị xóa vĩnh viễn (404) và không có bản đệm trên máy này.');
            } else if (err.message !== 'AUTH_CANCELLED') {
                global.openModalAlert('Lỗi tải file ghi âm:\n' + err.message);
            }
        }
    }

    // Fallback cuối cho mọi thiết bị khi Drive báo 404: chọn file từ ổ cứng để phát ngay & khôi phục link Drive
    function recoverAudioFromLocalFile(msgId, attId) {
        const picker = document.getElementById('mfAudioRecoverPicker');
        if (!picker) return;
        picker.onchange = async (e) => {
            const file = e.target.files?.[0];
            picker.value = '';
            if (!file) return;
            const found = await findMsgAndAtt(msgId, attId);
            if (!found) return;
            const { msg, att } = found;

            // Lưu vào bản ghim offline trên máy để phát ngay và không bị mất nữa
            await putCacheBlob(PIN_CACHE_NAME, 'pin', att.audioId, file);
            pinMeta[att.audioId] = { size: file.size, pinnedAt: Date.now(), name: att.name || file.name, mimeType: file.type || att.mimeType };
            writeJsonLS(PIN_META_LS_KEY, pinMeta);

            const slotId = `mf-aud-slot-${msgId}-${attId}`;
            const slot = document.getElementById(slotId);
            stopActivePlayback();
            activePlayObjUrl = URL.createObjectURL(file);
            activePlaySlotId = slotId;

            if (slot) {
                slot.innerHTML = `
                    <div class="mf-audio-player-wrap">
                        <audio controls autoplay playsinline src="${activePlayObjUrl}"></audio>
                        <div class="mf-audio-src-row">
                            <small>📌 Đã khôi phục cục bộ từ máy</small>
                            <button class="btn-primary" style="padding:3px 8px; font-size:11px;" onclick="AudioVault.reuploadRecoveredAudio('${msgId}', '${attId}')">☁️ Đẩy lại lên Drive</button>
                            <button class="mf-aud-close-btn" onclick="AudioVault.stopActivePlayback()">✕</button>
                        </div>
                    </div>
                `;
            }
            global.showToast('Đã phát file từ máy và ghim offline! Bạn có thể bấm "☁️ Đẩy lại lên Drive" để sửa link.');
        };
        picker.click();
    }

    async function reuploadRecoveredAudio(msgId, attId) {
        const found = await findMsgAndAtt(msgId, attId);
        if (!found) return;
        const { msg, att } = found;
        const blob = await getCacheBlob(PIN_CACHE_NAME, 'pin', att.audioId);
        if (!blob) { global.showToast('Không tìm thấy file cục bộ để đẩy lại.'); return; }
        const authed = await DriveSync.ensureAuthenticated(true);
        if (!authed) return;

        try {
            const year = att.year || new Date().getFullYear();
            const yearFolderId = await DriveSync.ensureAudioYearFolder(year);
            activeUploadAbort = new AbortController();
            showUploadBar(att.name || 'Khôi phục âm thanh', 0, 0, blob.size);
            const uploaded = await DriveSync.resumableUploadFile({
                folderId: yearFolderId,
                filename: `${att.audioId}_${sanitizeFilename(att.name || 'audio.m4a', 'audio.m4a')}`,
                mimeType: blob.type || att.mimeType || 'audio/mp4',
                fileBlob: blob,
                abortSignal: activeUploadAbort.signal,
                onProgress: (loaded, total) => {
                    const pct = total > 0 ? Math.round((loaded / total) * 100) : 100;
                    showUploadBar(att.name || 'Khôi phục âm thanh', pct, loaded, total);
                }
            });
            att.driveFileId = uploaded.id;
            att.driveUrl = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
            att.pendingOffline = false;
            await MindGraphDB.putMindflowItem(msg);
            if (global.Mindflow?.refreshActiveStreamAfterAudioUpdate) await global.Mindflow.refreshActiveStreamAfterAudioUpdate();
            global.showToast('☁️ Đã đẩy lại lên Google Drive và cập nhật link mới thành công!');
        } catch (err) {
            if (err.message !== 'UPLOAD_ABORTED') global.openModalAlert('Lỗi đẩy lại Drive:\n' + err.message);
        } finally {
            activeUploadAbort = null;
            hideUploadBar();
        }
    }

    /* ==============================================
       7. POPOVER MENU NHANH & MODAL QUẢN LÝ KHO ÂM THANH
       ============================================== */
    function toggleAudioMenu(btnEl, target) {
        const pop = document.getElementById('mf-audio-menu-pop');
        if (!pop) return;
        if (pop.style.display === 'flex' && menuTarget === target) {
            closeAudioMenu();
            return;
        }
        menuTarget = target;
        const q = getVoiceQuota();
        pop.innerHTML = `
            <button onclick="AudioVault.startVoiceRecording('${target}')" ${q.remaining <= 0 ? 'disabled' : ''}>
                🎙 Ghi tin thoại (≤ 1p) <b style="margin-left:auto; font-size:11px; color:${q.remaining > 0 ? 'var(--primary)' : '#ef4444'};">${q.remaining}/${q.limit}</b>
            </button>
            <button onclick="AudioVault.triggerAudioFileUpload('${target}')">🎵 Tải file ghi âm lên Drive (Online)</button>
            <hr class="hm-sep">
            <button onclick="AudioVault.openVaultModal()">⚙️ Kho Âm thanh · Ổ cứng · Đệm LRU</button>
        `;
        pop.style.display = 'flex';
        const rect = btnEl.getBoundingClientRect();
        const mw = Math.min(285, window.innerWidth - 16);
        pop.style.width = mw + 'px';
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - mw - 8));
        const popH = pop.offsetHeight || 135;
        const top = Math.max(8, rect.top - popH - 8);
        pop.style.left = left + 'px';
        pop.style.top = top + 'px';
    }

    function closeAudioMenu() {
        const pop = document.getElementById('mf-audio-menu-pop');
        if (pop) pop.style.display = 'none';
    }

    async function openVaultModal() {
        closeAudioMenu();
        await renderVaultModal();
        document.getElementById('audio-vault-modal').style.display = 'flex';
    }

    function closeVaultModal() {
        document.getElementById('audio-vault-modal').style.display = 'none';
    }

    async function renderVaultModal() {
        const modal = document.getElementById('audio-vault-modal');
        if (!modal) return;
        const q = getVoiceQuota();
        const qEl = document.getElementById('av-quota-info');
        if (qEl) qEl.textContent = `Đã dùng ${q.used}/${q.limit} lượt tin thoại hôm nay (${q.date}) · Tự reset lúc 00:00.`;

        // Đếm tin thoại chờ đẩy
        let pendingCount = 0;
        try {
            const allMsgs = await MindGraphDB.getAllMindflowItems();
            allMsgs.forEach((m) => (m.attachments || []).forEach((a) => {
                if (a && (a.kind === 'audio-voice' || a.kind === 'audio-drive') && a.pendingOffline) pendingCount++;
            }));
        } catch (_) {}
        const pendEl = document.getElementById('av-pending-info');
        if (pendEl) pendEl.textContent = pendingCount > 0 ? `${pendingCount} tin thoại đang chờ có mạng & Drive để đẩy lên.` : '0 tin chờ — tất cả đã lên Drive.';
        const pendBtn = document.getElementById('av-flush-pending-btn');
        if (pendBtn) pendBtn.style.display = pendingCount > 0 ? 'inline-block' : 'none';

        // Đệm LRU
        const lruBytes = Object.values(lruMeta).reduce((s, m) => s + (m.size || 0), 0);
        const lruCount = Object.keys(lruMeta).length;
        const lruEl = document.getElementById('av-lru-info');
        if (lruEl) lruEl.textContent = `${lruCount} file · ${global.formatBytes(lruBytes)} / 100 MB (tự dọn file cũ nhất trên máy khi vượt trần)`;

        // Bản ghim offline
        const pinEntries = Object.entries(pinMeta);
        const pinBytes = pinEntries.reduce((s, [, m]) => s + (m.size || 0), 0);
        const pinEl = document.getElementById('av-pin-info');
        if (pinEl) pinEl.textContent = `${pinEntries.length} file · ${global.formatBytes(pinBytes)} (giữ cố định trên máy kể cả khi xóa trên Drive)`;

        const pinListEl = document.getElementById('av-pin-list');
        if (pinListEl) {
            if (pinEntries.length === 0) {
                pinListEl.innerHTML = `<div style="font-size:12px; opacity:0.65; padding:6px 0;">Chưa ghim bản ghi nào.</div>`;
            } else {
                pinListEl.innerHTML = pinEntries.map(([aid, m]) => `
                    <div class="av-pin-row">
                        <span title="${global.escapeHtml(m.name || aid)}">📌 ${global.escapeHtml(m.name || aid)} <small>(${global.formatBytes(m.size || 0)})</small></span>
                        <button class="btn-danger" style="padding:2px 7px; font-size:11px;" onclick="AudioVault.unpinByAudioId('${aid}')">Gỡ ghim</button>
                    </div>
                `).join('');
            }
        }

        // Thư mục ổ cứng cục bộ
        const dirEl = document.getElementById('av-disk-info');
        const dirPickBtn = document.getElementById('av-disk-pick-btn');
        const dirUnlinkBtn = document.getElementById('av-disk-unlink-btn');
        if (dirEl) {
            if (!supportsLocalDirPicker()) {
                dirEl.textContent = 'Trình duyệt trên máy này (VD: Safari iOS) không hỗ trợ gắn thư mục ổ cứng thật. Hãy dùng nút 📌 Ghim offline trên từng file.';
                if (dirPickBtn) dirPickBtn.style.display = 'none';
                if (dirUnlinkBtn) dirUnlinkBtn.style.display = 'none';
            } else if (localDirHandle) {
                dirEl.textContent = `Đang gắn thư mục ổ cứng: "${localDirHandle.name}" — tự ưu tiên phát từ ổ cứng nếu file trên Drive bị xóa.`;
                if (dirPickBtn) { dirPickBtn.style.display = 'inline-block'; dirPickBtn.textContent = '📁 Đổi thư mục'; }
                if (dirUnlinkBtn) dirUnlinkBtn.style.display = 'inline-block';
            } else {
                dirEl.textContent = 'Chưa gắn thư mục ổ cứng (hỗ trợ Chrome/Edge PC & Android). Gắn 1 lần để tự phát file đã lưu nếu Drive bị xóa.';
                if (dirPickBtn) { dirPickBtn.style.display = 'inline-block'; dirPickBtn.textContent = '📁 Chọn thư mục ổ cứng'; }
                if (dirUnlinkBtn) dirUnlinkBtn.style.display = 'none';
            }
        }
    }

    async function unpinByAudioId(audioId) {
        await deleteCacheBlob(PIN_CACHE_NAME, 'pin', audioId);
        delete pinMeta[audioId];
        writeJsonLS(PIN_META_LS_KEY, pinMeta);
        global.showToast('Đã gỡ bản ghim offline.');
        if (global.Mindflow?.refreshActiveStreamAfterAudioUpdate) await global.Mindflow.refreshActiveStreamAfterAudioUpdate();
        renderVaultModal();
    }

    global.AudioVault = {
        init,
        isAudioFile,
        getVoiceQuota,
        toggleAudioMenu,
        closeAudioMenu,
        triggerAudioFileUpload,
        uploadAudioFiles,
        cancelActiveUpload,
        startVoiceRecording,
        stopVoiceRecording,
        cancelVoiceRecording,
        sendVoiceRecording,
        flushPendingVoiceUploads,
        renderAudioCardHTML,
        playAudioCard,
        stopActivePlayback,
        togglePinAudio,
        downloadAudio,
        recoverAudioFromLocalFile,
        reuploadRecoveredAudio,
        openVaultModal,
        closeVaultModal,
        clearLruCache,
        pickLocalAudioFolder,
        unlinkLocalAudioFolder,
        unpinByAudioId
    };
})(window);
