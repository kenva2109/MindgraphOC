/* =========================================================
   zip-utils.js - Tạo & giải nén file .zip chuẩn (Zero-dependency)
   - Ghi: Phương thức STORE (nhanh, nhẹ RAM, tương thích mọi HĐH)
   - Đọc: Hỗ trợ cả STORE (0) và DEFLATE (8 qua DecompressionStream)
   ========================================================= */
(function (global) {
    const CRC_TABLE = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        CRC_TABLE[i] = c >>> 0;
    }

    function crc32(bytes) {
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) {
            crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        }
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    function getDosDateTime(date = new Date()) {
        const year = Math.max(1980, date.getFullYear()) - 1980;
        const dosDate = ((year & 0x7F) << 9) | (((date.getMonth() + 1) & 0x0F) << 5) | (date.getDate() & 0x1F);
        const dosTime = ((date.getHours() & 0x1F) << 11) | ((date.getMinutes() & 0x3F) << 5) | ((date.getSeconds() >> 1) & 0x1F);
        return { dosDate, dosTime };
    }

    function createZipBlob(entries) {
        const encoder = new TextEncoder();
        const { dosDate, dosTime } = getDosDateTime();
        const localParts = [];
        const centralParts = [];
        let offset = 0;

        for (const entry of entries) {
            const nameBytes = encoder.encode(entry.name);
            const dataBytes = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
            const crc = crc32(dataBytes);
            const size = dataBytes.length;

            // Local File Header (30 bytes + name)
            const localHeader = new ArrayBuffer(30 + nameBytes.length);
            const lv = new DataView(localHeader);
            lv.setUint32(0, 0x04034b50, true);
            lv.setUint16(4, 20, true);           // version needed
            lv.setUint16(6, 0x0800, true);       // UTF-8 flag
            lv.setUint16(8, 0, true);            // STORE
            lv.setUint16(10, dosTime, true);
            lv.setUint16(12, dosDate, true);
            lv.setUint32(14, crc, true);
            lv.setUint32(18, size, true);
            lv.setUint32(22, size, true);
            lv.setUint16(26, nameBytes.length, true);
            lv.setUint16(28, 0, true);           // extra len
            new Uint8Array(localHeader, 30).set(nameBytes);

            localParts.push(new Uint8Array(localHeader), dataBytes);

            // Central Directory Header (46 bytes + name)
            const centralHeader = new ArrayBuffer(46 + nameBytes.length);
            const cv = new DataView(centralHeader);
            cv.setUint32(0, 0x02014b50, true);
            cv.setUint16(4, 20, true);           // version made by
            cv.setUint16(6, 20, true);           // version needed
            cv.setUint16(8, 0x0800, true);       // UTF-8 flag
            cv.setUint16(10, 0, true);           // STORE
            cv.setUint16(12, dosTime, true);
            cv.setUint16(14, dosDate, true);
            cv.setUint32(16, crc, true);
            cv.setUint32(20, size, true);
            cv.setUint32(24, size, true);
            cv.setUint16(28, nameBytes.length, true);
            cv.setUint16(30, 0, true);           // extra len
            cv.setUint16(32, 0, true);           // comment len
            cv.setUint16(34, 0, true);           // disk start
            cv.setUint16(36, 0, true);           // internal attr
            cv.setUint32(38, 0, true);           // external attr
            cv.setUint32(42, offset, true);      // relative offset of local header
            new Uint8Array(centralHeader, 46).set(nameBytes);

            centralParts.push(new Uint8Array(centralHeader));
            offset += 30 + nameBytes.length + size;
        }

        let cdSize = 0;
        for (const p of centralParts) cdSize += p.length;

        // End of Central Directory (22 bytes)
        const eocd = new ArrayBuffer(22);
        const ev = new DataView(eocd);
        ev.setUint32(0, 0x06054b50, true);
        ev.setUint16(4, 0, true);
        ev.setUint16(6, 0, true);
        ev.setUint16(8, entries.length, true);
        ev.setUint16(10, entries.length, true);
        ev.setUint32(12, cdSize, true);
        ev.setUint32(16, offset, true);
        ev.setUint16(20, 0, true);

        return new Blob([...localParts, ...centralParts, new Uint8Array(eocd)], { type: 'application/zip' });
    }

    async function inflateRaw(compressedBytes) {
        if (typeof DecompressionStream === 'undefined') {
            throw new Error('Trình duyệt không hỗ trợ giải nén DEFLATE. Hãy dùng file ZIP xuất trực tiếp từ ứng dụng.');
        }
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(compressedBytes);
        writer.close();
        const chunks = [];
        const reader = ds.readable.getReader();
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            chunks.push(value);
        }
        let total = 0;
        for (const c of chunks) total += c.length;
        const out = new Uint8Array(total);
        let pos = 0;
        for (const c of chunks) {
            out.set(c, pos);
            pos += c.length;
        }
        return out;
    }

    async function parseZipArrayBuffer(arrayBuffer) {
        const bytes = new Uint8Array(arrayBuffer);
        const view = new DataView(arrayBuffer);
        const decoder = new TextDecoder('utf-8');

        // Find End of Central Directory (0x06054b50)
        const minOffset = Math.max(0, bytes.length - 65557);
        let eocdOffset = -1;
        for (let i = bytes.length - 22; i >= minOffset; i--) {
            if (view.getUint32(i, true) === 0x06054b50) {
                eocdOffset = i;
                break;
            }
        }
        if (eocdOffset === -1) {
            throw new Error('File ZIP không hợp lệ (không tìm thấy EOCD).');
        }

        const totalEntries = view.getUint16(eocdOffset + 10, true);
        const cdOffset = view.getUint32(eocdOffset + 16, true);

        const files = new Map();
        let ptr = cdOffset;

        for (let i = 0; i < totalEntries; i++) {
            if (view.getUint32(ptr, true) !== 0x02014b50) {
                throw new Error('Cấu trúc Central Directory của file ZIP bị lỗi.');
            }
            const method = view.getUint16(ptr + 10, true);
            const compSize = view.getUint32(ptr + 20, true);
            const nameLen = view.getUint16(ptr + 28, true);
            const extraLen = view.getUint16(ptr + 30, true);
            const commentLen = view.getUint16(ptr + 32, true);
            const localOffset = view.getUint32(ptr + 42, true);

            const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
            ptr += 46 + nameLen + extraLen + commentLen;

            if (name.endsWith('/')) continue;

            if (view.getUint32(localOffset, true) !== 0x04034b50) {
                throw new Error('Local File Header của file ZIP bị lỗi tại: ' + name);
            }
            const lNameLen = view.getUint16(localOffset + 26, true);
            const lExtraLen = view.getUint16(localOffset + 28, true);
            const dataStart = localOffset + 30 + lNameLen + lExtraLen;
            const rawSlice = bytes.subarray(dataStart, dataStart + compSize);

            let content;
            if (method === 0) {
                content = rawSlice.slice();
            } else if (method === 8) {
                content = await inflateRaw(rawSlice);
            } else {
                throw new Error(`Phương thức nén ZIP (${method}) chưa được hỗ trợ ở file: ${name}`);
            }
            files.set(name, content);
        }

        return files;
    }

    global.ZipUtils = {
        createZipBlob,
        parseZipArrayBuffer
    };
})(window);
