/**
 * 从 .xlsx 中提取「单元格内嵌入的图片」（WPS / Excel 均支持），无需额外依赖。
 *
 * xlsx 本质是 zip 包，图片存放在 xl/media/*，图片与单元格的对应关系有两套写法：
 *  1) WPS「嵌入单元格」：单元格值形如 `=DISPIMG("ID_xxx",1)`，图片清单在 xl/cellimages.xml
 *  2) Excel/WPS 浮动图片：xl/drawings/drawingN.xml 的锚点 <xdr:from><xdr:row>N</xdr:row> + r:embed
 *
 * 用浏览器原生 DecompressionStream('deflate-raw') 解压，避免引入 jszip。
 *
 * @returns Map<行号(0 基, 含表头行 0), Map<列号(0 基), 图片 dataURL>>
 *   一行可有多张图（如「免冠照片」「身份证照片」两列），按列号区分。
 */
type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
};

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  // BlobPart 类型在 Node22/TS5.7 下要求 ArrayBuffer-like 子集；显式 slice 拷贝到独立 ArrayBuffer
  const stream = new Blob([data.slice().buffer]).stream().pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function readZipIndex(buf: Uint8Array): ZipEntry[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // 从尾部找 EOCD (0x06054b50)
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65535; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return [];
  const count = dv.getUint16(eocd + 10, true);
  let ptr = dv.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(ptr, true) !== 0x02014b50) break;
    const method = dv.getUint16(ptr + 10, true);
    const compressedSize = dv.getUint32(ptr + 20, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const localOffset = dv.getUint32(ptr + 42, true);
    const name = new TextDecoder().decode(buf.subarray(ptr + 46, ptr + 46 + nameLen));
    entries.push({ name, method, compressedSize, localOffset });
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function readEntry(buf: Uint8Array, entry: ZipEntry, cache: Map<string, string>): Promise<string | null> {
  if (cache.has(entry.name)) return cache.get(entry.name)!;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const nameLen = dv.getUint16(entry.localOffset + 26, true);
  const extraLen = dv.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  const raw = buf.subarray(start, start + entry.compressedSize);
  let bytes: Uint8Array;
  try {
    bytes = entry.method === 0 ? raw : await inflateRaw(raw);
  } catch {
    return null;
  }
  let text = '';
  try { text = new TextDecoder().decode(bytes); } catch { /* 二进制 */ }
  cache.set(entry.name, text);
  return text;
}

function base64Of(data: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < data.length; i += chunk) {
    s += String.fromCharCode.apply(null, Array.from(data.subarray(i, i + chunk)) as any);
  }
  return btoa(s);
}

async function readBinary(buf: Uint8Array, entry: ZipEntry): Promise<Uint8Array | null> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const nameLen = dv.getUint16(entry.localOffset + 26, true);
  const extraLen = dv.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  const raw = buf.subarray(start, start + entry.compressedSize);
  try {
    return entry.method === 0 ? raw : await inflateRaw(raw);
  } catch {
    return null;
  }
}

function mimeOf(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() || 'png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'bmp') return 'image/bmp';
  return 'image/png';
}

/** Excel 列字母（A/B/...）转 0 基列号 */
function colToIndex(letters: string): number {
  let n = 0;
  for (const ch of (letters || '').toUpperCase()) {
    const code = ch.charCodeAt(0);
    if (code < 65 || code > 90) continue;
    n = n * 26 + (code - 64);
  }
  return Math.max(0, n - 1);
}

/** 解析 rels：Id → Target（已归一化为包内路径） */
function parseRels(xml: string, baseDir: string): Record<string, string> {
  const map: Record<string, string> = {};
  const re = /<Relationship\b[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const tag = m[0];
    const id = /Id="([^"]+)"/.exec(tag)?.[1];
    const target = /Target="([^"]+)"/.exec(tag)?.[1];
    if (!id || !target) continue;
    // 外链（WPS 云端图片）：TargetMode="External"，原样保留 URL
    if (/TargetMode="External"/i.test(tag)) {
      map[id] = target;
      continue;
    }
    let p = target.replace(/^\/+/, '');
    if (p.startsWith('../')) p = baseDir.replace(/\/[^/]*$/, '') + '/' + p.slice(3);
    else if (!p.startsWith(baseDir)) p = baseDir + '/' + p;
    map[id] = p.replace(/\/+/g, '/');
  }
  return map;
}

/**
 * 解析结果 + 诊断信息（用于界面提示，让用户知道文件里到底有没有图片）
 */
export interface SheetPhotosResult {
  photos: Map<number, Map<number, string>>;
  /** 包内图片文件总数 */
  mediaCount: number;
  /** 找到的 drawing 文件数 */
  drawingCount: number;
  /** 成功解析出图片的锚点数 */
  anchoredCount: number;
  /** 诊断说明 */
  note: string;
  /**
   * WPS 云端外链图片地址（TargetMode="External"）。
   * 这些图片不在文件里，浏览器又因 CORS 无法直接取，需交给服务端代理下载。
   */
  externalUrls: string[];
}

/** 外链图片在 photos 里的占位前缀 */
export const EXTERNAL_IMAGE_PREFIX = 'wps-external:';

export async function extractSheetPhotosDetailed(file: File): Promise<SheetPhotosResult> {
  const photos = new Map<number, Map<number, string>>();
  let mediaCount = 0;
  let drawingCount = 0;
  let anchoredCount = 0;
  let note = '';
  const externalUrls: string[] = [];
  const put = (row: number, col: number, dataUrl: string) => {
    let rowMap = photos.get(row);
    if (!rowMap) { rowMap = new Map<number, string>(); photos.set(row, rowMap); }
    rowMap.set(col, dataUrl);
  };
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const entries = readZipIndex(buf);
    if (!entries.length) {
      return { photos, mediaCount: 0, drawingCount: 0, anchoredCount: 0, externalUrls, note: '文件不是有效的 xlsx（zip）格式' };
    }
    const byName = new Map(entries.map(e => [e.name, e]));

    // ---- 1) 收集包内图片文件 → dataURL ----
    const media: Record<string, string> = {};
    for (const e of entries) {
      if (!/^xl\/media\//i.test(e.name)) continue;
      const bytes = await readBinary(buf, e);
      if (!bytes || bytes.length === 0) continue;
      mediaCount++;
      media[e.name] = `data:${mimeOf(e.name)};base64,${base64Of(bytes)}`;
    }
    drawingCount = entries.filter(e => /^xl\/drawings\/drawing[\w]*\.xml$/i.test(e.name)).length;

    // ---- 2) WPS 嵌入单元格：DISPIMG ----
    //     WPS 有两种写法：
    //       a) 图片打包在文件里（xl/media/…）→ r:embed
    //       b) 图片是云端外链（TargetMode="External"）→ r:link
    const cellImagesEntry = byName.get('xl/cellimages.xml');
    if (cellImagesEntry) {
      const xml = (await readEntry(buf, cellImagesEntry, new Map())) || '';
      const relsEntry = byName.get('xl/_rels/cellimages.xml.rels');
      const rels = relsEntry ? parseRels((await readEntry(buf, relsEntry, new Map())) || '', 'xl') : {};
      const images: Record<string, string> = {};
      const blocks = xml.split(/(?=<[A-Za-z]+:cellImage\b)/).slice(1);
      for (const block of blocks) {
        const imgId = /name="([^"]+)"/.exec(block)?.[1];
        // 外链用 r:link，内嵌用 r:embed
        const ref = /r:link="([^"]+)"/.exec(block)?.[1] || /r:embed="([^"]+)"/.exec(block)?.[1];
        if (!imgId || !ref) continue;
        const target = rels[ref];
        if (!target) continue;
        if (/^https?:\/\//i.test(target)) {
          // 云端外链：记下地址，等前端交给服务端代理下载
          if (!externalUrls.includes(target)) externalUrls.push(target);
          images[imgId] = EXTERNAL_IMAGE_PREFIX + target;
        } else if (media[target]) {
          images[imgId] = media[target];
        }
      }
      for (const [name, e] of byName) {
        if (!/^xl\/worksheets\/sheet[\w]*\.xml$/i.test(name)) continue;
        const sheetXml = (await readEntry(buf, e, new Map())) || '';
        const re = /<c\b[^>]*?r="([A-Z]+)(\d+)"[^>]*>(?:[\s\S]*?)<\/c>/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(sheetXml))) {
          const imgId = /DISPIMG\(\s*(?:&quot;|")([^"&]+?)(?:&quot;|")/.exec(m[0])?.[1];
          if (!imgId || !images[imgId]) continue;
          const row = Number(m[2]);
          put(row - 1, colToIndex(m[1]), images[imgId]);
        }
      }
      if (photos.size) {
        anchoredCount = photos.size;
        const extCount = externalUrls.length;
        note = extCount > 0
          ? `已识别 ${anchoredCount} 张 WPS 嵌入图片（${extCount} 张存放在 WPS 云端，正在转存到本系统）`
          : '已识别 WPS 嵌入单元格图片';
        return { photos, mediaCount, drawingCount, anchoredCount, note, externalUrls };
      }
    }

    // 包内没有任何图片且没有识别到 DISPIMG → 明确告知
    if (!Object.keys(media).length) {
      return {
        photos, mediaCount: 0, drawingCount: 0, anchoredCount: 0, externalUrls,
        note: '文件里没有找到图片。若图片是「浮动」在表格上，请确认文件另存为 .xlsx 格式；'
          + '若图片来自 WPS 在线表格的云端链接，请改用下方「追加图片」按钮单独选择图片文件。',
      };
    }

    // ---- 3) Excel/WPS 浮动图片：drawing 锚点 ----
    for (const [name, e] of byName) {
      if (!/^xl\/drawings\/drawing[\w]*\.xml$/i.test(name)) continue;
      const xml = (await readEntry(buf, e, new Map())) || '';
      const relName = name.replace(/drawings\/([^/]+)$/, 'drawings/_rels/$1.rels');
      const relsEntry = byName.get(relName);
      const rels = relsEntry ? parseRels((await readEntry(buf, relsEntry, new Map())) || '', 'xl/drawings') : {};
      const anchorRe = /<xdr:(?:two|one)CellAnchor\b[\s\S]*?<\/xdr:(?:two|one)CellAnchor>/g;
      let a: RegExpExecArray | null;
      while ((a = anchorRe.exec(xml))) {
        const block = a[0];
        const fromBlock = /<xdr:from>([\s\S]*?)<\/xdr:from>/.exec(block)?.[1] || '';
        const row = /<xdr:row>(\d+)<\/xdr:row>/.exec(fromBlock)?.[1];
        const col = /<xdr:col>(\d+)<\/xdr:col>/.exec(fromBlock)?.[1];
        const embed = /r:embed="([^"]+)"/.exec(block)?.[1];
        if (row === undefined || !embed) continue;
        const mediaPath = rels[embed];
        if (!mediaPath || !media[mediaPath]) continue;
        const fromRow = Number(row);
        const fromCol = col === undefined ? 0 : Number(col);
        // 图片可能跨多行（from ~ to），把它关联到覆盖的所有行
        const toBlock = /<xdr:to>([\s\S]*?)<\/xdr:to>/.exec(block)?.[1] || '';
        const toRow = /<xdr:row>(\d+)<\/xdr:row>/.exec(toBlock)?.[1];
        const toCol = /<xdr:col>(\d+)<\/xdr:col>/.exec(toBlock)?.[1];
        const endRow = toRow !== undefined ? Math.max(fromRow, Number(toRow) - 1) : fromRow;
        const endCol = toCol !== undefined ? Math.max(fromCol, Number(toCol) - 1) : fromCol;
        for (let r = fromRow; r <= endRow; r++) {
          for (let c = fromCol; c <= endCol; c++) {
            // 同一格已有图就不覆盖（优先保留先出现的）
            if (!photos.get(r)?.has(c)) put(r, c, media[mediaPath]);
          }
        }
        anchoredCount++;
      }
    }

    // ---- 4) 兜底：锚点解析不到时，按图片顺序落到数据行 ----
    if (!photos.size && mediaCount > 0) {
      const mediaKeys = Object.keys(media).sort();
      mediaKeys.forEach((mediaPath, idx) => {
        // 跳过表头行（0 基行索引 0），从第 1 行开始；列按出现顺序排
        put(idx + 1, 4 + (idx % 2), media[mediaPath]);
      });
      note = `未能读取图片锚点位置，已按文件内图片顺序对应到第 2 行起的运动员，请核对预览图是否正确`;
    }

    if (!photos.size) {
      note = `文件内有 ${mediaCount} 张图片，但无法定位它们对应的行。请改用下方「追加图片」按钮单独选择图片文件（按姓名或身份证号自动匹配）。`;
    } else if (!note) {
      note = `已从文件中读取 ${anchoredCount} 张图片`;
    }
    return { photos, mediaCount, drawingCount, anchoredCount, note, externalUrls };
  } catch (err) {
    console.warn('extractSheetPhotos failed:', err);
    return {
      photos, mediaCount, drawingCount, anchoredCount, externalUrls,
      note: '解析文件图片时出错：' + (err instanceof Error ? err.message : String(err))
        + '。请改用「追加图片」按钮单独选择图片。',
    };
  }
}

export async function extractSheetPhotos(file: File): Promise<Map<number, Map<number, string>>> {
  const result = await extractSheetPhotosDetailed(file);
  return result.photos;
}
