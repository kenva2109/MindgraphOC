/* =========================================================
   drive-sync.js - Đăng nhập Google OAuth 2.0 & Tự động sao lưu Google Drive
   - Scope tối thiểu: https://www.googleapis.com/auth/drive.file
     (Chỉ thấy thư mục MindHub_Backups và file backup do chính web tạo ra)
   - Client ID do người dùng tự dán trong hộp thoại cài đặt (lưu cục bộ trên máy)
   - Hiệu năng là ưu tiên số 1:
     + Không nạp Google Identity Services khi đang offline
     + Không bao giờ nén ZIP / upload khi người dùng đang gõ chữ (defer nếu vừa gõ < 6s)
     + Tự động đồng bộ sau 45s ngừng thao tác (tùy chỉnh được) hoặc khi bật mạng trở lại
     + Dùng PATCH cập nhật đè 1 file mindhub_core_latest.zip để Google Drive tự giữ lịch sử phiên bản
     + Kiểm tra xung đột đa thiết bị bằng file metadata siêu nhẹ (~300 bytes)
   ========================================================= */
(function (global) {
    const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
    const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
    const FOLDER_NAME = 'MindHub_Backups';
    const ZIP_FILENAME = 'mindhub_core_latest.zip';
    const META_FILENAME = 'mindhub_sync_meta.json';

    let config = {
        clientId: '',
        autoSync: true,
        debounceSec: 45,
        deviceName: ''
    };

    let syncState = {
        deviceId: '',
        localUpdatedAt: 0,
        lastSyncedAt: 0,
        lastRemoteMetaAt: 0,
        needsSync: false,
        folderId: '',
        metaFileId: '',
        zipFileId: '',
        userEmail: '',
        userName: ''
    };

    let accessToken = null;
    let tokenExpiresAt = 0;
    let gisLoadPromise = null;
    let tokenClient = null;
    let tokenClientForId = '';
    let pendingTokenResolve = null;
    let pendingTokenReject = null;

    let isSyncing = false;
    let autoSyncTimer = null;
    let statePersistTimer = null;
    let lastTypingActivityAt = 0;
    let pendingConflictRemoteMeta = null;
    let listenersBound = false;

    function detectDefaultDeviceName() {
        const ua = navigator.userAgent || '';
        if (/iPhone/i.test(ua)) return 'iPhone';
        if (/iPad/i.test(ua)) return 'iPad';
        if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? 'Điện thoại Android' : 'Tablet Android';
        if (/Windows/i.test(ua)) return 'PC Windows';
        if (/Macintosh|Mac OS/i.test(ua)) return 'Mac';
        if (/Linux/i.test(ua)) return 'Linux';
        return 'Thiết bị Web';
    }

    function formatShortTime(ts) {
        if (!ts) return 'Chưa từng đồng bộ';
        const d = new Date(ts);
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getHours())}:${pad(d.getMinutes())} · ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
    }

    function hasValidToken() {
        return Boolean(accessToken && Date.now() < tokenExpiresAt);
    }

    function getRemainingMinutes() {
        if (!hasValidToken()) return 0;
        return Math.max(1, Math.round((tokenExpiresAt - Date.now()) / 60000));
    }

    async function persistSyncStateImmediate() {
        if (statePersistTimer) { clearTimeout(statePersistTimer); statePersistTimer = null; }
        await MindGraphDB.setSetting('driveSyncState', syncState);
    }

    function persistSyncStateDebounced() {
        if (statePersistTimer) clearTimeout(statePersistTimer);
        statePersistTimer = setTimeout(() => {
            MindGraphDB.setSetting('driveSyncState', syncState).catch(() => {});
        }, 2500);
    }

    async function saveConfig() {
        await MindGraphDB.setSetting('driveConfig', config);
    }

    /* ==============================================
       1. KHỞI TẠO & THEO DÕI THAY ĐỔI DỮ LIỆU CỐT LÕI
       ============================================== */
    async function init() {
        const [savedCfg, savedState] = await Promise.all([
            MindGraphDB.getSetting('driveConfig', null),
            MindGraphDB.getSetting('driveSyncState', null)
        ]);

        config = Object.assign({
            clientId: '',
            autoSync: true,
            debounceSec: 45,
            deviceName: detectDefaultDeviceName()
        }, savedCfg || {});
        if (!config.deviceName) config.deviceName = detectDefaultDeviceName();

        syncState = Object.assign({
            deviceId: '',
            localUpdatedAt: 0,
            lastSyncedAt: 0,
            lastRemoteMetaAt: 0,
            needsSync: false,
            folderId: '',
            metaFileId: '',
            zipFileId: '',
            userEmail: '',
            userName: ''
        }, savedState || {});

        if (!syncState.deviceId) {
            syncState.deviceId = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
            await persistSyncStateImmediate();
        }

        bindGlobalEventsOnce();
        updateAllStatusUI();

        // Nạp ngầm GIS script khi có mạng và người dùng đã cấu hình Client ID (không chặn khởi động)
        if (navigator.onLine && config.clientId) {
            loadGisScript().catch(() => {});
        }
    }

    function bindGlobalEventsOnce() {
        if (listenersBound) return;
        listenersBound = true;

        // Theo dõi thời điểm gõ phím cực nhẹ (O(1) timestamp) để KHÔNG BAO GIỜ chạy nén ZIP giữa lúc đang gõ
        const markTyping = () => { lastTypingActivityAt = Date.now(); };
        document.addEventListener('keydown', markTyping, { passive: true, capture: true });
        document.addEventListener('input', markTyping, { passive: true, capture: true });

        // Khi có mạng trở lại: tự động đồng bộ nếu còn dữ liệu chờ & phiên token còn hạn
        window.addEventListener('online', () => {
            updateAllStatusUI();
            if (config.clientId) {
                loadGisScript().catch(() => {});
            }
            if (config.autoSync && syncState.needsSync && hasValidToken()) {
                setTimeout(() => {
                    if (navigator.onLine && syncState.needsSync && hasValidToken() && !isSyncing) {
                        syncNow({ interactive: false });
                    }
                    if (navigator.onLine && hasValidToken() && global.AudioVault?.flushPendingVoiceUploads) {
                        global.AudioVault.flushPendingVoiceUploads(false);
                    }
                }, 3000);
            }
        });

        window.addEventListener('offline', () => {
            updateAllStatusUI();
        });

        // Kiểm tra định kỳ mỗi 60s để cập nhật trạng thái hết hạn token trên UI
        setInterval(() => {
            if (accessToken && Date.now() >= tokenExpiresAt) {
                accessToken = null;
                tokenExpiresAt = 0;
                updateAllStatusUI();
            }
        }, 60000);
    }

    // Hook được db.js gọi khi dữ liệu cốt lõi thay đổi (OUS, Mindgraph, Mindflow, Come to live, Lorenet, Viết tắt)
    function markCoreDirty() {
        syncState.needsSync = true;
        syncState.localUpdatedAt = Date.now();
        persistSyncStateDebounced();
        updateAllStatusUI();
        scheduleAutoSync();
    }
    global.onCoreDataMutated = markCoreDirty;

    function scheduleAutoSync(customDelayMs = null) {
        if (autoSyncTimer) { clearTimeout(autoSyncTimer); autoSyncTimer = null; }
        if (!config.autoSync || !config.clientId || !syncState.needsSync) return;
        const sec = Number(config.debounceSec) || 45;
        if (sec <= 0) return; // 0 = chỉ đồng bộ thủ công
        const delayMs = customDelayMs !== null ? customDelayMs : (sec * 1000);

        autoSyncTimer = setTimeout(() => {
            autoSyncTimer = null;
            if (!config.autoSync || !syncState.needsSync || isSyncing) return;
            if (!navigator.onLine || !hasValidToken()) {
                updateAllStatusUI();
                return;
            }
            // Nếu người dùng vừa gõ trong vòng 6 giây gần đây -> hoãn 15 giây để ưu tiên 100% tốc độ gõ!
            if (Date.now() - lastTypingActivityAt < 6000) {
                scheduleAutoSync(15000);
                return;
            }
            syncNow({ interactive: false });
        }, delayMs);
    }

    /* ==============================================
       2. NẠP GOOGLE IDENTITY SERVICES & XÁC THỰC OAUTH 2.0
       ============================================== */
    function loadGisScript() {
        if (global.google?.accounts?.oauth2) return Promise.resolve();
        if (gisLoadPromise) return gisLoadPromise;
        if (!navigator.onLine) return Promise.reject(new Error('Thiết bị đang offline.'));

        gisLoadPromise = new Promise((resolve, reject) => {
            const existing = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`);
            if (existing) {
                if (global.google?.accounts?.oauth2) { resolve(); return; }
                existing.addEventListener('load', () => resolve(), { once: true });
                existing.addEventListener('error', () => { gisLoadPromise = null; reject(new Error('Không thể tải Google Identity Services.')); }, { once: true });
                return;
            }
            const script = document.createElement('script');
            script.src = GIS_SCRIPT_URL;
            script.async = true;
            script.defer = true;
            script.onload = () => resolve();
            script.onerror = () => {
                gisLoadPromise = null;
                reject(new Error('Không thể kết nối tới accounts.google.com. Hãy kiểm tra mạng hoặc trình chặn quảng cáo.'));
            };
            document.head.appendChild(script);
        });
        return gisLoadPromise;
    }

    async function ensureTokenClient() {
        const cid = (config.clientId || '').trim();
        if (!cid) {
            throw new Error('Bạn chưa dán Google OAuth Client ID vào ô cài đặt.');
        }
        await loadGisScript();
        if (!global.google?.accounts?.oauth2) {
            throw new Error('Thư viện Google Identity Services chưa sẵn sàng.');
        }
        if (!tokenClient || tokenClientForId !== cid) {
            tokenClientForId = cid;
            tokenClient = global.google.accounts.oauth2.initTokenClient({
                client_id: cid,
                scope: DRIVE_SCOPE,
                callback: (resp) => {
                    if (resp && resp.error) {
                        const errMsg = resp.error_description || resp.error;
                        if (pendingTokenReject) pendingTokenReject(new Error('Google OAuth lỗi: ' + errMsg));
                        pendingTokenResolve = null; pendingTokenReject = null;
                        return;
                    }
                    if (resp && resp.access_token) {
                        accessToken = resp.access_token;
                        const expiresSec = Number(resp.expires_in) || 3599;
                        tokenExpiresAt = Date.now() + Math.max(60, expiresSec - 60) * 1000;
                        if (pendingTokenResolve) pendingTokenResolve(accessToken);
                        pendingTokenResolve = null; pendingTokenReject = null;
                        updateAllStatusUI();
                    }
                },
                error_callback: (err) => {
                    const msg = err?.type === 'popup_closed'
                        ? 'Bạn đã đóng cửa sổ đăng nhập Google.'
                        : (err?.message || err?.type || 'Không thể mở cửa sổ đăng nhập Google (hãy tắt chặn popup).');
                    if (pendingTokenReject) pendingTokenReject(new Error(msg));
                    pendingTokenResolve = null; pendingTokenReject = null;
                }
            });
        }
        return tokenClient;
    }

    async function requestToken(promptMode = '') {
        const client = await ensureTokenClient();
        return await new Promise((resolve, reject) => {
            pendingTokenResolve = resolve;
            pendingTokenReject = reject;
            try {
                client.requestAccessToken({ prompt: promptMode });
            } catch (err) {
                pendingTokenResolve = null; pendingTokenReject = null;
                reject(err);
            }
        });
    }

    async function fetchDriveUserInfo() {
        if (!hasValidToken()) return;
        try {
            const res = await driveFetch('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)');
            if (res.ok) {
                const json = await res.json();
                if (json?.user) {
                    syncState.userName = json.user.displayName || syncState.userName || 'Google Drive';
                    syncState.userEmail = json.user.emailAddress || syncState.userEmail || '';
                    await persistSyncStateImmediate();
                }
            }
        } catch (_) {}
    }

    /* ==============================================
       3. GOOGLE DRIVE API v3 HELPERS (drive.file)
       ============================================== */
    async function driveFetch(url, options = {}) {
        if (!hasValidToken()) throw new Error('AUTH_EXPIRED');
        const headers = Object.assign({}, options.headers || {}, {
            Authorization: 'Bearer ' + accessToken
        });
        const res = await fetch(url, Object.assign({}, options, { headers }));
        if (res.status === 401) {
            accessToken = null;
            tokenExpiresAt = 0;
            updateAllStatusUI();
            throw new Error('AUTH_EXPIRED');
        }
        return res;
    }

    async function findDriveFileByQuery(q) {
        const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,modifiedTime,size,trashed)&orderBy=modifiedTime%20desc&pageSize=5`;
        const res = await driveFetch(url);
        if (!res.ok) {
            const txt = await res.text().catch(() => '');
            throw new Error(`Drive API lỗi (${res.status}): ${txt.slice(0, 180)}`);
        }
        const data = await res.json();
        return (data.files || []).filter((f) => !f.trashed);
    }

    async function ensureBackupFolder() {
        // Kiểm tra cache folderId trước
        if (syncState.folderId) {
            try {
                const chk = await driveFetch(`https://www.googleapis.com/drive/v3/files/${syncState.folderId}?fields=id,trashed`);
                if (chk.ok) {
                    const info = await chk.json();
                    if (info && !info.trashed) return syncState.folderId;
                }
            } catch (e) {
                if (e.message === 'AUTH_EXPIRED') throw e;
            }
            syncState.folderId = '';
        }

        const existing = await findDriveFileByQuery(
            `name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
        );
        if (existing.length > 0) {
            syncState.folderId = existing[0].id;
            await persistSyncStateImmediate();
            return syncState.folderId;
        }

        const createRes = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: FOLDER_NAME,
                mimeType: 'application/vnd.google-apps.folder'
            })
        });
        if (!createRes.ok) {
            throw new Error(`Không thể tạo thư mục ${FOLDER_NAME} trên Drive (${createRes.status}).`);
        }
        const folder = await createRes.json();
        syncState.folderId = folder.id;
        await persistSyncStateImmediate();
        return folder.id;
    }

    async function findFileInFolder(folderId, filename, cachedId = '') {
        if (cachedId) {
            try {
                const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${cachedId}?fields=id,name,modifiedTime,size,trashed`);
                if (res.ok) {
                    const info = await res.json();
                    if (info && !info.trashed) return info;
                }
            } catch (e) {
                if (e.message === 'AUTH_EXPIRED') throw e;
            }
        }
        const list = await findDriveFileByQuery(`'${folderId}' in parents and name='${filename}' and trashed=false`);
        return list.length > 0 ? list[0] : null;
    }

    async function uploadMultipartFile({ folderId, fileId, filename, mimeType, contentBlob }) {
        const boundary = 'mindhub_mp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        const metadata = fileId
            ? { name: filename, mimeType }
            : { name: filename, mimeType, parents: [folderId] };

        const bodyBlob = new Blob([
            `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
            JSON.stringify(metadata),
            `\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
            contentBlob,
            `\r\n--${boundary}--`
        ]);

        const url = fileId
            ? `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=multipart&fields=id,name,modifiedTime,size`
            : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size`;

        const res = await driveFetch(url, {
            method: fileId ? 'PATCH' : 'POST',
            headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
            body: bodyBlob
        });

        if (res.status === 404 && fileId) {
            // File đã bị xóa tay trên Drive -> tạo lại mới
            return await uploadMultipartFile({ folderId, fileId: '', filename, mimeType, contentBlob });
        }
        if (!res.ok) {
            const txt = await res.text().catch(() => '');
            throw new Error(`Upload "${filename}" thất bại (${res.status}): ${txt.slice(0, 180)}`);
        }
        return await res.json();
    }

    async function fetchRemoteMeta(folderId) {
        const metaFile = await findFileInFolder(folderId, META_FILENAME, syncState.metaFileId);
        if (!metaFile) {
            syncState.metaFileId = '';
            return null;
        }
        syncState.metaFileId = metaFile.id;
        const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${metaFile.id}?alt=media`);
        if (!res.ok) return null;
        try {
            const parsed = await res.json();
            return Object.assign({ fileId: metaFile.id }, parsed);
        } catch (_) {
            return null;
        }
    }

    async function downloadRemoteZipBlob(folderId, remoteMeta = null) {
        const zipIdHint = remoteMeta?.zipFileId || syncState.zipFileId;
        const zipFile = await findFileInFolder(folderId, ZIP_FILENAME, zipIdHint);
        if (!zipFile) {
            throw new Error(`Chưa tìm thấy file sao lưu "${ZIP_FILENAME}" trong thư mục ${FOLDER_NAME} trên Google Drive.`);
        }
        syncState.zipFileId = zipFile.id;
        const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${zipFile.id}?alt=media`);
        if (!res.ok) {
            throw new Error(`Không thể tải file sao lưu từ Drive (${res.status}).`);
        }
        const blob = await res.blob();
        return { blob, zipFile };
    }

    /* ==============================================
       4. LUỒNG ĐỒNG BỘ CHÍNH (CONNECT / PUSH / PULL / CONFLICT)
       ============================================== */

    const subFolderIdCache = new Map(); // "parentId/name" -> folderId
    const RESUMABLE_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB (bội số của 256 KB theo chuẩn Google Drive API v3)

    async function ensureSubFolder(parentId, folderName) {
        const cacheKey = `${parentId}/${folderName}`;
        const cached = subFolderIdCache.get(cacheKey);
        if (cached) {
            try {
                const chk = await driveFetch(`https://www.googleapis.com/drive/v3/files/${cached}?fields=id,trashed`);
                if (chk.ok) {
                    const info = await chk.json();
                    if (info && !info.trashed) return cached;
                }
            } catch (e) {
                if (e.message === 'AUTH_EXPIRED') throw e;
            }
            subFolderIdCache.delete(cacheKey);
        }

        const safeName = String(folderName).replace(/'/g, "\\'");
        const existing = await findDriveFileByQuery(
            `'${parentId}' in parents and name='${safeName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
        );
        if (existing.length > 0) {
            subFolderIdCache.set(cacheKey, existing[0].id);
            return existing[0].id;
        }

        const createRes = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: folderName,
                mimeType: 'application/vnd.google-apps.folder',
                parents: [parentId]
            })
        });
        if (!createRes.ok) {
            const txt = await createRes.text().catch(() => '');
            if (createRes.status === 403 && txt.includes('storageQuotaExceeded')) {
                throw new Error('Google Drive của bạn đã hết dung lượng lưu trữ (storageQuotaExceeded).');
            }
            throw new Error(`Không thể tạo thư mục "${folderName}" trên Drive (${createRes.status}).`);
        }
        const folder = await createRes.json();
        subFolderIdCache.set(cacheKey, folder.id);
        return folder.id;
    }

    async function ensureAudioYearFolder(year = new Date().getFullYear()) {
        const rootId = await ensureBackupFolder();
        const audioRootId = await ensureSubFolder(rootId, 'audio');
        return await ensureSubFolder(audioRootId, String(year));
    }

    async function ensureAuthenticated(interactive = true) {
        if (!config.clientId) {
            if (interactive) {
                openDriveModal();
                global.showToast('Vui lòng dán Google OAuth Client ID rồi bấm Lưu trước.');
            }
            return false;
        }
        if (!navigator.onLine) {
            if (interactive) global.openModalAlert('Thiết bị đang offline. Cần kết nối mạng để tải âm thanh lên Google Drive.');
            return false;
        }
        if (hasValidToken()) return true;
        if (!interactive) return false;
        try {
            await requestToken('');
            await fetchDriveUserInfo();
            updateAllStatusUI();
            return true;
        } catch (err) {
            global.openModalAlert('Cần đăng nhập Google Drive trước:\n' + err.message);
            return false;
        }
    }

    // Tải lên phân đoạn (Resumable Upload, mỗi khúc 2 MB -> chỉ tốn ~2-4 MB RAM, an toàn cho điện thoại)
    async function resumableUploadFile({ folderId, filename, mimeType, fileBlob, onProgress = null, abortSignal = null }) {
        if (!hasValidToken()) throw new Error('AUTH_EXPIRED');
        const total = fileBlob.size;
        const safeMime = mimeType || fileBlob.type || 'application/octet-stream';

        // 1. Khởi tạo phiên Resumable Upload
        const initRes = await driveFetch(
            'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType,webViewLink',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json; charset=UTF-8',
                    'X-Upload-Content-Type': safeMime,
                    'X-Upload-Content-Length': String(total)
                },
                body: JSON.stringify({
                    name: filename,
                    mimeType: safeMime,
                    parents: [folderId]
                }),
                signal: abortSignal || undefined
            }
        );

        if (!initRes.ok) {
            const txt = await initRes.text().catch(() => '');
            if (initRes.status === 403 && txt.includes('storageQuotaExceeded')) {
                throw new Error('Google Drive đã hết dung lượng trống (storageQuotaExceeded). Hãy giải phóng Drive hoặc dùng gói lưu trữ.');
            }
            throw new Error(`Không thể khởi tạo tải lên Drive (${initRes.status}): ${txt.slice(0, 180)}`);
        }

        const uploadUrl = initRes.headers.get('Location');
        if (!uploadUrl) {
            throw new Error('Google Drive không trả về địa chỉ phiên tải lên (Location header).');
        }

        if (total === 0) {
            const emptyRes = await fetch(uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': safeMime, 'Content-Length': '0' },
                body: fileBlob,
                signal: abortSignal || undefined
            });
            if (!emptyRes.ok) throw new Error(`Upload file rỗng thất bại (${emptyRes.status}).`);
            return await emptyRes.json();
        }

        // 2. Gửi lần lượt từng khúc 2 MB bằng Blob.slice (không nạp toàn bộ file vào RAM)
        let offset = 0;
        let retryCount = 0;
        if (onProgress) onProgress(0, total);

        while (offset < total) {
            if (abortSignal?.aborted) throw new Error('UPLOAD_ABORTED');
            const end = Math.min(offset + RESUMABLE_CHUNK_BYTES, total);
            const chunk = fileBlob.slice(offset, end);

            try {
                const putRes = await fetch(uploadUrl, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': safeMime,
                        'Content-Range': `bytes ${offset}-${end - 1}/${total}`
                    },
                    body: chunk,
                    signal: abortSignal || undefined
                });

                if (putRes.status === 200 || putRes.status === 201) {
                    if (onProgress) onProgress(total, total);
                    return await putRes.json();
                }

                if (putRes.status === 308) {
                    retryCount = 0;
                    const rangeHdr = putRes.headers.get('Range');
                    if (rangeHdr) {
                        const m = rangeHdr.match(/bytes=0-(\d+)/i);
                        offset = m ? (parseInt(m[1], 10) + 1) : end;
                    } else {
                        offset = end;
                    }
                    if (onProgress) onProgress(offset, total);
                    continue;
                }

                if (putRes.status === 401) {
                    accessToken = null;
                    tokenExpiresAt = 0;
                    updateAllStatusUI();
                    throw new Error('AUTH_EXPIRED');
                }
                if (putRes.status === 403) {
                    const txt = await putRes.text().catch(() => '');
                    if (txt.includes('storageQuotaExceeded')) {
                        throw new Error('Google Drive đã hết dung lượng lưu trữ (storageQuotaExceeded).');
                    }
                    throw new Error(`Drive từ chối quyền ghi (403): ${txt.slice(0, 140)}`);
                }
                if (putRes.status >= 500 || putRes.status === 429) {
                    throw new Error('RETRYABLE_' + putRes.status);
                }

                const errTxt = await putRes.text().catch(() => '');
                throw new Error(`Tải lên thất bại (${putRes.status}): ${errTxt.slice(0, 160)}`);
            } catch (err) {
                if (err.name === 'AbortError' || err.message === 'UPLOAD_ABORTED') {
                    throw new Error('UPLOAD_ABORTED');
                }
                const canRetry = retryCount < 3 && (
                    err.message.startsWith('RETRYABLE_')
                    || err.name === 'TypeError' // lỗi rớt mạng tạm thời
                );
                if (!canRetry) throw err;
                retryCount++;
                await new Promise((r) => setTimeout(r, 900 * retryCount));

                // Hỏi Google Drive xem đã nhận đến byte thứ mấy để nối tiếp chính xác
                try {
                    const probe = await fetch(uploadUrl, {
                        method: 'PUT',
                        headers: { 'Content-Range': `bytes */${total}` },
                        signal: abortSignal || undefined
                    });
                    if (probe.status === 200 || probe.status === 201) {
                        if (onProgress) onProgress(total, total);
                        return await probe.json();
                    }
                    if (probe.status === 308) {
                        const rh = probe.headers.get('Range');
                        if (rh) {
                            const m = rh.match(/bytes=0-(\d+)/i);
                            if (m) offset = parseInt(m[1], 10) + 1;
                        }
                    }
                } catch (_) {}
            }
        }
        throw new Error('Phiên tải lên kết thúc không hợp lệ.');
    }

    async function downloadFileBlob(driveFileId, { onProgress = null, abortSignal = null } = {}) {
        const res = await driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
            { signal: abortSignal || undefined }
        );
        if (res.status === 404) {
            throw new Error('DRIVE_NOT_FOUND');
        }
        if (!res.ok) {
            const txt = await res.text().catch(() => '');
            throw new Error(`Không thể tải tệp từ Drive (${res.status}): ${txt.slice(0, 140)}`);
        }

        const total = parseInt(res.headers.get('Content-Length') || '0', 10) || 0;
        if (!res.body || !onProgress) {
            const blob = await res.blob();
            if (onProgress) onProgress(blob.size, blob.size);
            return blob;
        }

        const reader = res.body.getReader();
        const chunks = [];
        let received = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.byteLength;
            onProgress(received, total || received);
        }
        const mime = res.headers.get('Content-Type') || 'application/octet-stream';
        return new Blob(chunks, { type: mime });
    }

    async function connectGoogle(switchAccount = false) {
        if (!navigator.onLine) {
            global.openModalAlert('Thiết bị đang offline. Hãy bật mạng để đăng nhập Google Drive.');
            return;
        }
        const inp = document.getElementById('drive-client-id-input');
        if (inp) {
            const typedId = inp.value.trim();
            if (typedId && typedId !== config.clientId) {
                config.clientId = typedId;
                await saveConfig();
            }
        }
        if (!config.clientId) {
            global.openModalAlert('Vui lòng dán Google OAuth Client ID (kết thúc bằng .apps.googleusercontent.com) rồi bấm Lưu trước khi đăng nhập.');
            return;
        }

        try {
            global.showToast('Đang mở đăng nhập Google...');
            await requestToken(switchAccount ? 'select_account' : '');
            await fetchDriveUserInfo();
            updateAllStatusUI();
            global.showToast('Đã kết nối Google Drive!');

            // Sau khi kết nối: đẩy tin thoại đang chờ (nếu có) và kiểm tra bản sao lưu chung
            if (global.AudioVault?.flushPendingVoiceUploads) {
                global.AudioVault.flushPendingVoiceUploads(false).catch(() => {});
            }
            await checkAfterConnect();
        } catch (err) {
            global.openModalAlert('Đăng nhập Google thất bại:\n' + err.message);
            updateAllStatusUI();
        }
    }

    async function checkAfterConnect() {
        if (!hasValidToken() || isSyncing) return;
        isSyncing = true;
        updateAllStatusUI();
        try {
            const folderId = await ensureBackupFolder();
            const remoteMeta = await fetchRemoteMeta(folderId);
            isSyncing = false;
            updateAllStatusUI();

            const remoteIsNewer = Boolean(
                remoteMeta
                && remoteMeta.updatedAt > (syncState.lastRemoteMetaAt || 0)
                && remoteMeta.deviceId !== syncState.deviceId
            );

            if (remoteIsNewer) {
                showConflictModal(remoteMeta);
                return;
            }

            if (syncState.needsSync || !remoteMeta) {
                await syncNow({ interactive: false, forcePush: false });
            }
        } catch (err) {
            isSyncing = false;
            updateAllStatusUI();
            if (err.message !== 'AUTH_EXPIRED') {
                global.showToast('Kiểm tra Drive gặp lỗi: ' + err.message);
            }
        }
    }

    async function syncNow({ interactive = true, forcePush = false } = {}) {
        if (isSyncing) {
            if (interactive) global.showToast('Đang đồng bộ Drive, vui lòng chờ...');
            return false;
        }
        if (!config.clientId) {
            if (interactive) {
                openDriveModal();
                global.showToast('Vui lòng dán Google OAuth Client ID rồi bấm Lưu trước khi sao lưu lên Drive.');
            }
            return false;
        }
        if (!navigator.onLine) {
            if (interactive) global.openModalAlert('Thiết bị đang offline. Dữ liệu đã lưu cục bộ trên máy và sẽ tự đồng bộ khi có mạng.');
            return false;
        }
        if (!hasValidToken()) {
            if (!interactive) {
                updateAllStatusUI();
                return false;
            }
            try {
                await requestToken('');
                await fetchDriveUserInfo();
            } catch (err) {
                global.openModalAlert('Cần kết nối Google Drive trước:\n' + err.message);
                return false;
            }
        }

        isSyncing = true;
        updateAllStatusUI();
        try {
            const folderId = await ensureBackupFolder();

            // 1. Kiểm tra xung đột phiên bản (chỉ đọc file meta ~300 bytes)
            if (!forcePush) {
                const remoteMeta = await fetchRemoteMeta(folderId);
                if (remoteMeta && remoteMeta.updatedAt > (syncState.lastRemoteMetaAt || 0) && remoteMeta.deviceId !== syncState.deviceId) {
                    isSyncing = false;
                    updateAllStatusUI();
                    showConflictModal(remoteMeta);
                    return false;
                }
            }

            if (interactive) global.showToast('Đang đóng gói & tải dữ liệu cốt lõi lên Drive...');

            // 2. Đóng gói gói core-all (KHÔNG giao diện)
            const { blob, size, manifest } = await BackupManager.buildCoreAllBackupBlob();

            // 3. Tìm file zip cũ để PATCH (giữ lịch sử phiên bản tự động trên Google Drive!)
            const existingZip = await findFileInFolder(folderId, ZIP_FILENAME, syncState.zipFileId);
            const uploadedZip = await uploadMultipartFile({
                folderId,
                fileId: existingZip ? existingZip.id : '',
                filename: ZIP_FILENAME,
                mimeType: 'application/zip',
                contentBlob: blob
            });

            const now = Date.now();
            const nextMeta = {
                app: 'MindHub',
                formatVersion: manifest.formatVersion,
                backupType: 'core-all',
                updatedAt: now,
                deviceId: syncState.deviceId,
                deviceName: config.deviceName || detectDefaultDeviceName(),
                zipFileId: uploadedZip.id,
                zipSize: size,
                stats: manifest.stats
            };

            // 4. Cập nhật mindhub_sync_meta.json
            const existingMeta = await findFileInFolder(folderId, META_FILENAME, syncState.metaFileId);
            const uploadedMeta = await uploadMultipartFile({
                folderId,
                fileId: existingMeta ? existingMeta.id : '',
                filename: META_FILENAME,
                mimeType: 'application/json',
                contentBlob: new Blob([JSON.stringify(nextMeta, null, 2)], { type: 'application/json' })
            });

            syncState.zipFileId = uploadedZip.id;
            syncState.metaFileId = uploadedMeta.id;
            syncState.lastSyncedAt = now;
            syncState.lastRemoteMetaAt = now;
            syncState.needsSync = false;
            await persistSyncStateImmediate();

            isSyncing = false;
            updateAllStatusUI();
            global.showToast(`☁️ Đã sao lưu lên Drive (${global.formatBytes(size)})!`);
            return true;
        } catch (err) {
            isSyncing = false;
            updateAllStatusUI();
            if (err.message === 'AUTH_EXPIRED') {
                if (interactive) global.openModalAlert('Phiên đăng nhập Google Drive đã hết hạn (sau ~1 giờ). Hãy bấm "Kết nối lại Drive".');
            } else {
                if (interactive) global.openModalAlert('Đồng bộ lên Drive thất bại:\n' + err.message);
                else global.showToast('Chưa thể tự đồng bộ Drive (sẽ thử lại sau).');
            }
            return false;
        }
    }

    async function pullFromDrive(skipConfirm = false) {
        if (isSyncing) return;
        if (!navigator.onLine) {
            global.openModalAlert('Thiết bị đang offline, không thể tải dữ liệu từ Drive.');
            return;
        }
        if (!hasValidToken()) {
            try {
                await requestToken('');
                await fetchDriveUserInfo();
            } catch (err) {
                global.openModalAlert('Cần đăng nhập Google Drive trước:\n' + err.message);
                return;
            }
        }

        isSyncing = true;
        updateAllStatusUI();
        try {
            global.showToast('Đang tải bản sao lưu từ Google Drive...');
            const folderId = await ensureBackupFolder();
            const remoteMeta = await fetchRemoteMeta(folderId);
            const { blob } = await downloadRemoteZipBlob(folderId, remoteMeta);

            const fakeFile = new File([blob], ZIP_FILENAME, { type: 'application/zip' });
            const parsed = await BackupManager.inspectBackupFile(fakeFile);
            const info = BackupManager.describeBackupSummary(parsed);

            isSyncing = false;
            updateAllStatusUI();

            const executeApply = async () => {
                try {
                    global.showToast('Đang khôi phục dữ liệu từ Drive...');
                    await MindGraphDB.runWithoutDirtyNotify(async () => {
                        await BackupManager.applyParsedBackup(parsed, 'core-all');
                    });
                    const now = Date.now();
                    syncState.lastSyncedAt = now;
                    syncState.lastRemoteMetaAt = remoteMeta?.updatedAt || now;
                    syncState.needsSync = false;
                    await persistSyncStateImmediate();
                    closeConflictModal();
                    document.getElementById('auth-modal').style.display = 'none';
                    global.showToast('☁️ Đã tải dữ liệu từ Drive thành công! Đang tải lại...');
                    setTimeout(() => location.reload(), 600);
                } catch (applyErr) {
                    global.openModalAlert('Lỗi khi nạp dữ liệu từ Drive:\n' + applyErr.message);
                }
            };

            if (skipConfirm) {
                await executeApply();
                return;
            }

            const remoteInfoLine = remoteMeta
                ? `Nguồn: ${remoteMeta.deviceName || 'Thiết bị khác'} · ${formatShortTime(remoteMeta.updatedAt)}\n`
                : '';

            global.openModalConfirm(
                `${remoteInfoLine}Loại gói: ${info.label}\n\n${info.details}\n\n⚠️ ${info.warning}\n\nBạn có chắc chắn muốn tải bản từ Google Drive về máy này?`,
                async (ok) => {
                    if (ok) await executeApply();
                }
            );
        } catch (err) {
            isSyncing = false;
            updateAllStatusUI();
            global.openModalAlert('Không thể tải từ Google Drive:\n' + err.message);
        }
    }

    /* ==============================================
       5. XỬ LÝ XUNG ĐỘT (CONFLICT MODAL) & UI MODAL
       ============================================== */
    function showConflictModal(remoteMeta) {
        pendingConflictRemoteMeta = remoteMeta;
        const st = remoteMeta?.stats || {};
        const remoteSummary =
            `Thiết bị: ${remoteMeta?.deviceName || 'Thiết bị khác'}\n` +
            `Thời gian: ${formatShortTime(remoteMeta?.updatedAt)}\n` +
            `Nội dung: ${st.ous ?? '?'} OU · ${st.graphs ?? '?'} đồ thị · ${st.mindflowItems ?? '?'} tin Flow · ${st.ctlDocs ?? '?'} tài liệu\n` +
            `Kích thước: ${global.formatBytes(remoteMeta?.zipSize)}`;

        const localSummary =
            `Thiết bị: ${config.deviceName || detectDefaultDeviceName()}\n` +
            `Sửa lần cuối: ${formatShortTime(syncState.localUpdatedAt)}\n` +
            `Trạng thái: ${syncState.needsSync ? 'Có thay đổi chưa đẩy lên Drive' : 'Chưa có thay đổi mới trên máy này'}`;

        document.getElementById('drive-conflict-remote').innerText = remoteSummary;
        document.getElementById('drive-conflict-local').innerText = localSummary;
        document.getElementById('drive-conflict-modal').style.display = 'flex';
    }

    function closeConflictModal() {
        pendingConflictRemoteMeta = null;
        document.getElementById('drive-conflict-modal').style.display = 'none';
    }

    async function resolveConflict(choice) {
        if (choice === 'pull') {
            closeConflictModal();
            await pullFromDrive(true);
        } else if (choice === 'push') {
            closeConflictModal();
            await syncNow({ interactive: true, forcePush: true });
        } else if (choice === 'manual-export') {
            try {
                await BackupManager.exportFullWebBackup();
                global.showToast('Đã tải bản .zip dự phòng an toàn về máy!');
            } catch (e) {
                global.openModalAlert('Lỗi xuất dự phòng: ' + e.message);
            }
        } else {
            closeConflictModal();
        }
    }

    function disconnectGoogle() {
        const tok = accessToken;
        accessToken = null;
        tokenExpiresAt = 0;
        if (tok && global.google?.accounts?.oauth2?.revoke) {
            try { global.google.accounts.oauth2.revoke(tok, () => {}); } catch (_) {}
        }
        updateAllStatusUI();
        global.showToast('Đã ngắt kết nối phiên Google Drive trên máy này.');
    }

    async function saveDriveSettingsFromModal() {
        const newId = (document.getElementById('drive-client-id-input')?.value || '').trim();
        const newAuto = Boolean(document.getElementById('drive-auto-sync-chk')?.checked);
        const newDelay = parseInt(document.getElementById('drive-debounce-select')?.value, 10);
        const newDevName = (document.getElementById('drive-device-name-input')?.value || '').trim() || detectDefaultDeviceName();

        if (newId && !newId.includes('.apps.googleusercontent.com')) {
            global.showToast('Lưu ý: Client ID chuẩn của Google thường kết thúc bằng .apps.googleusercontent.com');
        }
        const idChanged = newId !== config.clientId;
        config.clientId = newId;
        config.autoSync = newAuto;
        config.debounceSec = Number.isFinite(newDelay) ? newDelay : 45;
        config.deviceName = newDevName;
        await saveConfig();

        if (idChanged) {
            tokenClient = null;
            tokenClientForId = '';
            accessToken = null;
            tokenExpiresAt = 0;
        }
        updateAllStatusUI();
        if (config.autoSync && syncState.needsSync && hasValidToken()) {
            scheduleAutoSync();
        }
        global.showToast('Đã lưu cài đặt Google Drive!');
    }

    function copyCurrentOrigin() {
        const origin = location.origin;
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(origin).then(() => global.showToast(`Đã copy: ${origin}`)).catch(() => {});
        } else {
            global.openModalPrompt('Copy Origin này dán vào Google Cloud Console:', origin, () => {});
        }
    }

    function openDriveModal() {
        const modal = document.getElementById('auth-modal');
        if (!modal) return;
        document.getElementById('drive-client-id-input').value = config.clientId || '';
        document.getElementById('drive-device-name-input').value = config.deviceName || detectDefaultDeviceName();
        document.getElementById('drive-auto-sync-chk').checked = Boolean(config.autoSync);
        document.getElementById('drive-debounce-select').value = String(config.debounceSec ?? 45);
        const origEl = document.getElementById('drive-current-origin');
        if (origEl) origEl.innerText = location.origin;
        updateAllStatusUI();
        modal.style.display = 'flex';
    }

    function getCompactStatusSummary() {
        if (isSyncing) return { dot: 'syncing', shortLabel: 'Đang đồng bộ...', menuLabel: 'Đang đồng bộ...' };
        if (!navigator.onLine) {
            return syncState.needsSync
                ? { dot: 'warn', shortLabel: 'Offline (Chờ đồng bộ)', menuLabel: 'Offline · có dữ liệu chờ' }
                : { dot: 'off', shortLabel: 'Offline', menuLabel: 'Đang offline' };
        }
        if (!config.clientId) return { dot: 'off', shortLabel: 'Đăng nhập Drive', menuLabel: 'Chưa cài Client ID' };
        if (hasValidToken()) {
            if (syncState.needsSync) return { dot: 'warn', shortLabel: 'Chờ đồng bộ', menuLabel: 'Chờ đồng bộ lên Drive' };
            const name = syncState.userName ? syncState.userName.split(' ').slice(-1)[0] : 'Drive';
            return { dot: 'ok', shortLabel: name, menuLabel: `Đã kết nối (~${getRemainingMinutes()}p)` };
        }
        if (syncState.needsSync) return { dot: 'warn', shortLabel: 'Kết nối lại Drive', menuLabel: 'Hết phiên · cần kết nối lại' };
        return { dot: 'off', shortLabel: 'Đăng nhập Drive', menuLabel: 'Chưa kết nối phiên' };
    }

    function updateAllStatusUI() {
        const info = getCompactStatusSummary();

        // 1. Nút góc trên bên phải Trang chủ
        const authBtn = document.getElementById('btn-home-auth');
        if (authBtn) {
            authBtn.innerHTML = `<span class="drive-dot ${info.dot}"></span> ${global.escapeHtml(info.shortLabel)}`;
        }

        // 2. Bên trong hộp thoại #auth-modal (nếu đang mở hoặc sẵn sàng)
        const banner = document.getElementById('drive-status-banner');
        if (banner) {
            const line1 = isSyncing
                ? '🔄 Đang đóng gói và đồng bộ với Google Drive...'
                : !navigator.onLine
                    ? '📴 Đang Offline — mọi thay đổi đang được lưu an toàn trong IndexedDB.'
                    : !config.clientId
                        ? '⚙️ Chưa nhập OAuth Client ID. Hãy dán Client ID từ Google Cloud Console bên dưới.'
                        : hasValidToken()
                            ? `🟢 Đã kết nối Google Drive${syncState.userEmail ? ` (${syncState.userEmail})` : ''} · Token còn ~${getRemainingMinutes()} phút.`
                            : '🟡 Phiên Drive chưa kết nối (token phía trình duyệt hết hạn sau ~1 giờ). Bấm Đăng nhập / Kết nối lại.';
            const line2 = `Đồng bộ gần nhất: ${formatShortTime(syncState.lastSyncedAt)} · ${syncState.needsSync ? '⚠️ Có thay đổi mới chưa lên Drive' : '✅ Dữ liệu đã khớp'}`;
            banner.innerHTML = `<div style="font-weight:600; margin-bottom:4px;">${global.escapeHtml(line1)}</div><div style="font-size:11.5px; opacity:0.82;">${global.escapeHtml(line2)}</div>`;
        }

        const btnConnect = document.getElementById('btn-drive-connect');
        const btnSwitch = document.getElementById('btn-drive-switch');
        const btnLogout = document.getElementById('btn-drive-logout');
        const btnPush = document.getElementById('btn-drive-push');
        const btnPull = document.getElementById('btn-drive-pull');

        const connected = hasValidToken();
        if (btnConnect) btnConnect.innerText = connected ? '🔄 Gia hạn phiên' : '🔐 Đăng nhập Google Drive';
        if (btnSwitch) btnSwitch.style.display = connected ? 'inline-block' : 'none';
        if (btnLogout) btnLogout.style.display = connected ? 'inline-block' : 'none';
        if (btnPush) btnPush.disabled = isSyncing || !navigator.onLine || !config.clientId;
        if (btnPull) btnPull.disabled = isSyncing || !navigator.onLine || !config.clientId;
    }

    global.DriveSync = {
        init,
        markCoreDirty,
        openDriveModal,
        saveDriveSettingsFromModal,
        copyCurrentOrigin,
        connectGoogle,
        disconnectGoogle,
        syncNow,
        pullFromDrive,
        resolveConflict,
        closeConflictModal,
        getCompactStatusSummary,
        updateAllStatusUI,
        hasValidToken,
        ensureAuthenticated,
        ensureAudioYearFolder,
        resumableUploadFile,
        downloadFileBlob
    };
})(window);
