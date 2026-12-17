/* docx-utils.js - Xuất / Nhập tài liệu Offline (DOCX, TXT, HTML, PDF Print) */
(function (global) {
    function xmlEscape(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    }

    function sanitizeFilename(name) {
        return (String(name || 'document').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'document').slice(0, 80);
    }

    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = filename;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    function cssColorToHex(colorStr) {
        if (!colorStr) return null;
        const s = colorStr.trim();
        if (/^#[0-9a-f]{6}$/i.test(s)) return s.slice(1).toUpperCase();
        if (/^#[0-9a-f]{3}$/i.test(s)) return (s[1]+s[1]+s[2]+s[2]+s[3]+s[3]).toUpperCase();
        const m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
        if (m) {
            const h = (n) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0');
            return (h(m[1]) + h(m[2]) + h(m[3])).toUpperCase();
        }
        return null;
    }

    async function loadImageAsPngData(imgEl) {
        try {
            let blob = null;
            const mid = imgEl.getAttribute('data-media-id');
            const src = imgEl.getAttribute('src') || '';
            if (mid && global.MindGraphDB) {
                const rec = await global.MindGraphDB.getMedia(mid);
                if (rec && rec.blob) blob = rec.blob;
            } else if (src.startsWith('media://') && global.MindGraphDB) {
                const rec = await global.MindGraphDB.getMedia(src.slice(8));
                if (rec && rec.blob) blob = rec.blob;
            } else if (src.startsWith('blob:') || src.startsWith('data:')) {
                blob = await (await fetch(src)).blob();
            }
            if (!blob) return null;

            const bitmapUrl = URL.createObjectURL(blob);
            try {
                const img = await new Promise((resolve, reject) => {
                    const el = new Image();
                    el.onload = () => resolve(el);
                    el.onerror = reject;
                    el.src = bitmapUrl;
                });
                const canvas = document.createElement('canvas');
                let w = img.naturalWidth || 400, h = img.naturalHeight || 300;
                if (w > 1400) { h = Math.round(h * (1400 / w)); w = 1400; }
                canvas.width = w; canvas.height = h;
                canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
                const bytes = new Uint8Array(await pngBlob.arrayBuffer());

                const widthStyle = imgEl.style.width || '';
                let scalePct = 100;
                const pctMatch = widthStyle.match(/(\d+(?:\.\d+)?)%/);
                if (pctMatch) scalePct = Math.max(10, Math.min(100, parseFloat(pctMatch[1])));
                else if (imgEl.width && imgEl.width < 600) scalePct = Math.max(15, Math.min(100, (imgEl.width / 620) * 100));

                const cx = Math.round(5486400 * (scalePct / 100));
                const cy = Math.round(cx * (h / w));
                return { bytes, cx, cy };
            } finally {
                URL.revokeObjectURL(bitmapUrl);
            }
        } catch (_) { return null; }
    }

    function buildDrawingXml(rId, imgIndex, cx, cy) {
        const nsA = 'http://schemas.openxmlformats.org/drawingml/2006/main';
        const nsP = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
        return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
            `<wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${imgIndex}" name="Picture ${imgIndex}"/>` +
            `<a:graphic xmlns:a="${nsA}"><a:graphicData uri="${nsP}">` +
            `<pic:pic xmlns:pic="${nsP}"><pic:nvPicPr><pic:cNvPr id="${imgIndex}" name="image${imgIndex}.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
            `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
            `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
            `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    }

    function buildRunXml(text, fmt) {
        if (!text) return '';
        let rPr = '';
        if (fmt.bold) rPr += '<w:b/>';
        if (fmt.italic) rPr += '<w:i/>';
        if (fmt.underline) rPr += '<w:u w:val="single"/>';
        if (fmt.strike) rPr += '<w:strike/>';
        if (fmt.color) rPr += `<w:color w:val="${fmt.color}"/>`;
        if (fmt.sizeHalfPt) rPr += `<w:sz w:val="${fmt.sizeHalfPt}"/><w:szCs w:val="${fmt.sizeHalfPt}"/>`;
        return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
    }

    async function exportDocx(title, htmlContent) {
        const container = document.createElement('div');
        container.innerHTML = htmlContent || '';
        const paragraphsXml = [], mediaEntries = [], relsEntries = [];
        let imgCounter = 0;

        if (title && title.trim()) {
            paragraphsXml.push(
                `<w:p><w:pPr><w:jc w:val="left"/><w:spacing w:after="200"/></w:pPr>` +
                `<w:r><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr>` +
                `<w:t xml:space="preserve">${xmlEscape(title.trim())}</w:t></w:r></w:p>`
            );
        }

        async function collectRunsFromNode(node, fmt, runsOut) {
            if (node.nodeType === Node.TEXT_NODE) {
                if (node.textContent) runsOut.push(buildRunXml(node.textContent, fmt));
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            const tag = node.tagName.toLowerCase();
            if (tag === 'br') { runsOut.push('<w:r><w:br/></w:r>'); return; }
            if (tag === 'img') {
                const imgData = await loadImageAsPngData(node);
                if (imgData) {
                    imgCounter++;
                    const rId = 'rIdImg' + imgCounter;
                    mediaEntries.push({ name: `word/media/image${imgCounter}.png`, data: imgData.bytes });
                    relsEntries.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${imgCounter}.png"/>`);
                    runsOut.push(buildDrawingXml(rId, imgCounter, imgData.cx, imgData.cy));
                }
                return;
            }
            const nextFmt = Object.assign({}, fmt);
            if (tag === 'b' || tag === 'strong' || (node.style && (node.style.fontWeight === 'bold' || parseInt(node.style.fontWeight, 10) >= 600))) nextFmt.bold = true;
            if (tag === 'i' || tag === 'em' || (node.style && node.style.fontStyle === 'italic')) nextFmt.italic = true;
            if (tag === 'u' || (node.style && (node.style.textDecoration || '').includes('underline'))) nextFmt.underline = true;
            if (tag === 's' || tag === 'strike' || tag === 'del' || (node.style && (node.style.textDecoration || '').includes('line-through'))) nextFmt.strike = true;
            const hex = cssColorToHex(node.getAttribute('color') || node.style?.color);
            if (hex) nextFmt.color = hex;
            for (const child of Array.from(node.childNodes)) await collectRunsFromNode(child, nextFmt, runsOut);
        }

        function mapAlignment(el) {
            const a = (el.style?.textAlign || el.getAttribute?.('align') || '').toLowerCase();
            if (a === 'center') return 'center';
            if (a === 'right') return 'right';
            if (a === 'justify') return 'both';
            return 'left';
        }

        async function processBlockElement(el, listPrefix = '') {
            const tag = el.tagName.toLowerCase();
            const baseFmt = {};
            let spacingAfter = 120;
            if (tag === 'h1') { baseFmt.bold = true; baseFmt.sizeHalfPt = 36; spacingAfter = 180; }
            else if (tag === 'h2') { baseFmt.bold = true; baseFmt.sizeHalfPt = 30; spacingAfter = 160; }
            else if (tag === 'h3') { baseFmt.bold = true; baseFmt.sizeHalfPt = 26; spacingAfter = 140; }

            const runs = [];
            if (listPrefix) runs.push(buildRunXml(listPrefix, {}));
            for (const child of Array.from(el.childNodes)) {
                if (child.nodeType === Node.ELEMENT_NODE && ['p', 'div', 'h1', 'h2', 'h3', 'ul', 'ol', 'blockquote'].includes(child.tagName.toLowerCase())) {
                    if (runs.length > 0) {
                        paragraphsXml.push(`<w:p><w:pPr><w:jc w:val="${mapAlignment(el)}"/><w:spacing w:after="${spacingAfter}"/></w:pPr>${runs.join('')}</w:p>`);
                        runs.length = 0;
                    }
                    await walkTopNode(child);
                } else {
                    await collectRunsFromNode(child, baseFmt, runs);
                }
            }
            if (runs.length > 0 || tag === 'p' || tag === 'div') {
                paragraphsXml.push(`<w:p><w:pPr><w:jc w:val="${mapAlignment(el)}"/><w:spacing w:after="${spacingAfter}"/></w:pPr>${runs.join('')}</w:p>`);
            }
        }

        async function walkTopNode(node) {
            if (node.nodeType === Node.TEXT_NODE) {
                if (node.textContent.trim()) paragraphsXml.push(`<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>${buildRunXml(node.textContent, {})}</w:p>`);
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            const tag = node.tagName.toLowerCase();
            if (tag === 'ul') { for (const li of Array.from(node.children)) await processBlockElement(li, '• '); return; }
            if (tag === 'ol') { let i = 1; for (const li of Array.from(node.children)) await processBlockElement(li, `${i++}. `); return; }
            if (['p', 'div', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'li'].includes(tag)) { await processBlockElement(node); return; }
            const runs = [];
            await collectRunsFromNode(node, {}, runs);
            if (runs.length) paragraphsXml.push(`<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>${runs.join('')}</w:p>`);
        }

        for (const child of Array.from(container.childNodes)) await walkTopNode(child);
        if (paragraphsXml.length === 0) paragraphsXml.push('<w:p/>');

        const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
        const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
        const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsEntries.join('\n')}</Relationships>`;
        const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>${paragraphsXml.join('\n')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body>
</w:document>`;

        const encoder = new TextEncoder();
        const zipBlob = ZipUtils.createZipBlob([
            { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
            { name: '_rels/.rels', data: encoder.encode(rootRelsXml) },
            { name: 'word/_rels/document.xml.rels', data: encoder.encode(docRelsXml) },
            { name: 'word/document.xml', data: encoder.encode(documentXml) },
            ...mediaEntries
        ]);
        downloadBlob(new Blob([zipBlob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), `${sanitizeFilename(title)}.docx`);
    }

    function htmlToPlainText(htmlContent) {
        const div = document.createElement('div');
        div.innerHTML = htmlContent || '';
        div.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
        div.querySelectorAll('p, div, h1, h2, h3, h4, li').forEach((el) => el.insertAdjacentText('afterend', '\n'));
        return (div.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
    }

    function exportTxt(title, htmlContent) {
        const text = (title ? title + '\n' + '='.repeat(Math.min(40, title.length)) + '\n\n' : '') + htmlToPlainText(htmlContent);
        downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${sanitizeFilename(title)}.txt`);
    }

    async function exportPdfPrint(title, htmlContent) {
        const area = document.getElementById('print-export-area');
        if (!area) { window.print(); return; }
        const hydrated = (typeof global.hydrateEditorHTML === 'function') ? await global.hydrateEditorHTML(htmlContent || '') : (htmlContent || '');
        area.innerHTML = `<div class="print-doc-wrapper">${title ? `<h1 class="print-doc-title">${global.escapeHtml(title)}</h1>` : ''}<div class="print-doc-body">${hydrated}</div></div>`;
        const prevTitle = document.title;
        if (title) document.title = title;
        await new Promise((r) => setTimeout(r, 140));
        window.print();
        setTimeout(() => { document.title = prevTitle; area.innerHTML = ''; }, 500);
    }

    function escapeHtmlInline(s) {
        return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    async function importDocxArrayBuffer(arrayBuffer) {
        const filesMap = await ZipUtils.parseZipArrayBuffer(arrayBuffer);
        const docXmlBytes = filesMap.get('word/document.xml');
        if (!docXmlBytes) throw new Error('File .docx không hợp lệ (thiếu word/document.xml).');

        const decoder = new TextDecoder('utf-8');
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(decoder.decode(docXmlBytes), 'application/xml');

        const relMap = new Map();
        const relBytes = filesMap.get('word/_rels/document.xml.rels');
        if (relBytes) {
            const relDoc = parser.parseFromString(decoder.decode(relBytes), 'application/xml');
            Array.from(relDoc.getElementsByTagName('Relationship')).forEach((r) => relMap.set(r.getAttribute('Id'), r.getAttribute('Target')));
        }

        const importedMediaMap = new Map();
        async function getImportedMediaHtml(rId) {
            const target = relMap.get(rId);
            if (!target) return '';
            const fullPath = target.startsWith('word/') ? target : ('word/' + target.replace(/^\/+/, ''));
            const bytes = filesMap.get(fullPath);
            if (!bytes) return '';
            if (!importedMediaMap.has(rId)) {
                const ext = (fullPath.split('.').pop() || 'png').toLowerCase();
                const mime = (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/png';
                importedMediaMap.set(rId, await MindGraphDB.putMedia(new Blob([bytes], { type: mime })));
            }
            const mid = importedMediaMap.get(rId);
            return `<img src="media://${mid}" data-media-id="${mid}" style="width:80%; max-width:100%; display:block; margin:8px auto;" alt="imported">`;
        }

        const paragraphs = Array.from(xmlDoc.getElementsByTagNameNS('*', 'p'));
        const htmlParts = [];
        for (const p of paragraphs) {
            const pPr = p.getElementsByTagNameNS('*', 'pPr')[0];
            let tag = 'p', align = '';
            if (pPr) {
                const pStyle = pPr.getElementsByTagNameNS('*', 'pStyle')[0];
                const sv = (pStyle?.getAttribute('w:val') || pStyle?.getAttribute('val') || '').toLowerCase();
                if (sv.includes('heading1') || sv === 'title') tag = 'h1';
                else if (sv.includes('heading2')) tag = 'h2';
                else if (sv.includes('heading3')) tag = 'h3';
                const jc = pPr.getElementsByTagNameNS('*', 'jc')[0];
                const jv = (jc?.getAttribute('w:val') || jc?.getAttribute('val') || '').toLowerCase();
                if (jv === 'center') align = 'center';
                else if (jv === 'right') align = 'right';
                else if (jv === 'both') align = 'justify';
            }
            let inner = '';
            const runs = Array.from(p.childNodes).filter((n) => n.localName === 'r' || n.localName === 'hyperlink');
            for (const node of runs) {
                const runList = node.localName === 'hyperlink' ? Array.from(node.childNodes).filter((c) => c.localName === 'r') : [node];
                for (const r of runList) {
                    const rPr = r.getElementsByTagNameNS('*', 'rPr')[0];
                    const isBold = Boolean(rPr?.getElementsByTagNameNS('*', 'b')[0]);
                    const isItalic = Boolean(rPr?.getElementsByTagNameNS('*', 'i')[0]);
                    const isUnder = Boolean(rPr?.getElementsByTagNameNS('*', 'u')[0]);
                    const isStrike = Boolean(rPr?.getElementsByTagNameNS('*', 'strike')[0]);
                    const colorEl = rPr?.getElementsByTagNameNS('*', 'color')[0];
                    const colorHex = colorEl?.getAttribute('w:val') || colorEl?.getAttribute('val') || '';

                    for (const blip of Array.from(r.getElementsByTagNameNS('*', 'blip'))) {
                        const rId = blip.getAttribute('r:embed') || blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');
                        if (rId) inner += await getImportedMediaHtml(rId);
                    }
                    let chunk = '';
                    for (const child of Array.from(r.childNodes)) {
                        if (child.localName === 't') chunk += escapeHtmlInline(child.textContent);
                        else if (child.localName === 'br') chunk += '<br>';
                        else if (child.localName === 'tab') chunk += '&nbsp;&nbsp;&nbsp;&nbsp;';
                    }
                    if (!chunk) continue;
                    if (isBold) chunk = `<b>${chunk}</b>`;
                    if (isItalic) chunk = `<i>${chunk}</i>`;
                    if (isUnder) chunk = `<u>${chunk}</u>`;
                    if (isStrike) chunk = `<s>${chunk}</s>`;
                    if (colorHex && /^[0-9a-f]{6}$/i.test(colorHex) && colorHex.toLowerCase() !== '000000') chunk = `<span style="color:#${colorHex};">${chunk}</span>`;
                    inner += chunk;
                }
            }
            htmlParts.push(`<${tag}${align ? ` style="text-align:${align};"` : ''}>${inner || '<br>'}</${tag}>`);
        }
        return htmlParts.join('');
    }

    function importTxtToHtml(text) {
        return String(text || '').replace(/\r\n/g, '\n').split('\n').map((l) => `<p>${l ? escapeHtmlInline(l) : '<br>'}</p>`).join('');
    }

    async function importDocumentFile(file) {
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        const baseName = file.name.replace(/\.[^.]+$/, '');
        if (ext === 'docx') return { title: baseName, html: await importDocxArrayBuffer(await file.arrayBuffer()) };
        if (ext === 'txt' || ext === 'md') return { title: baseName, html: importTxtToHtml(await file.text()) };
        if (ext === 'html' || ext === 'htm' || ext === 'doc') {
            const text = await file.text();
            const doc = new DOMParser().parseFromString(text, 'text/html');
            return { title: baseName, html: doc.body ? doc.body.innerHTML : importTxtToHtml(text) };
        }
        if (ext === 'pdf') throw new Error('Không hỗ trợ nhập trực tiếp .pdf offline. Hãy chuyển sang .docx hoặc .txt rồi nhập lại.');
        throw new Error(`Định dạng .${ext} chưa được hỗ trợ.`);
    }

    global.DocxUtils = { exportDocx, exportTxt, exportPdfPrint, importDocumentFile, htmlToPlainText };
})(window);
