/**
 * 批量导入运动员：Excel 解析 + 图片匹配（独立实现，不复用单条添加逻辑）
 *
 * 支持两种图片来源：
 *  A) Excel 内嵌图片（WPS「嵌入单元格」/ Excel 浮动图片）—— 已在 xlsxPhotos.ts 实现
 *  B) 单独选择图片文件，文件名含「身份证号」或「姓名」自动匹配
 *
 * 表头识别（兼容多种写法与顺序）：
 *   姓名 / 性别 / 出生日期 / 身份证号 / 身份证 / 免冠照片 / 身份证照片
 */
import * as XLSX from 'xlsx';
import { validateIdCard, extractBirthDate, extractGender } from './idCardValidator';

export type ImportRowStatus = 'ok' | 'error';

export interface ParsedAthlete {
  rowIndex: number;          // Excel 行号（0 基，含表头行 0）
  name: string;
  gender: 'male' | 'female';
  birthDate: string;
  idCard: string;
  avatarDataUrl?: string;    // 免冠照片
  idCardDataUrl?: string;    // 身份证照片
  errors: string[];
}

export interface ParseResult {
  rows: ParsedAthlete[];
  /** 表头识别结果，便于提示用户 */
  headerHint: string;
  totalRows: number;
  validRows: number;
  errorRows: number;
}

const HEADER_ALIASES: Record<string, string[]> = {
  name: ['姓名', '名字', '运动员姓名', '学生姓名', 'name'],
  gender: ['性别', 'gender', '男女'],
  birthDate: ['出生日期', '生日', '出生年月', 'birthday', 'birthdate', 'birth_date'],
  idCard: ['身份证号', '身份证号码', '身份证', '证件号', '证件号码', 'idcard', 'id_card'],
  avatar: ['免冠照片', '免冠照', '照片', '头像', '一寸照', 'avatar', 'photo'],
  idCardPhoto: ['身份证照片', '身份证正反面', '证件照', '身份证件照', 'idcardphoto'],
};

function normalizeHeader(text: unknown): string {
  return String(text ?? '').trim().replace(/\s+/g, '').toLowerCase();
}

function matchHeader(text: unknown): string | null {
  const h = normalizeHeader(text);
  if (!h) return null;
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some(a => h === normalizeHeader(a))) return key;
  }
  return null;
}

/** Excel 单元格可能是数字（如身份证号被存成数字）→ 转成字符串，保留前导零与末尾 X */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    // 身份证号被 Excel 识别成数字时，精度可能已丢失，只能取整
    return Number.isInteger(value) ? String(value) : String(value);
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value).trim();
}

/**
 * Excel 日期序列号 → YYYY-MM-DD（1900 历法）
 * 真实 Excel 文件读出来通常就是这个数字（42195 = 2015-06-01），比 Date 对象可靠。
 */
function excelSerialToDate(serial: number): string {
  if (!Number.isFinite(serial) || serial <= 0) return '';
  // Excel 1900 历法：1 = 1900-01-01；因误把 1900 当闰年，序号 60 之后要减 1 天
  const days = Math.floor(serial);
  const epoch = Date.UTC(1899, 11, 30);
  const d = new Date(epoch + days * 86400000);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Excel 日期单元格 → YYYY-MM-DD；也支持 Date、"2015/6/1"、"2015-06-01"、"20150601" */
function parseBirthDate(value: unknown): string {
  // 1) 数字：Excel 日期序列号
  if (typeof value === 'number') {
    // 序列号合理区间：1 ≈ 1900-01-01，60000 ≈ 2064 年
    if (value >= 1 && value <= 60000) return excelSerialToDate(value);
    return '';
  }
  // 2) Date 对象：按本地日期读取
  //    xlsx 写出的日期单元格通常是「当天 23:59:59」（Excel 惯例：日期不含时间），
  //    直接取 getDate() 会得到前一天，需要在 23 点时补偿一天。
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const hours = value.getHours();
    const minutes = value.getMinutes();
    const seconds = value.getSeconds();
    const endOfDay = hours === 23 && minutes >= 59 && seconds >= 59;
    const d = new Date(value.getTime());
    if (endOfDay) d.setDate(d.getDate() + 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  // 3) 字符串
  const text = cellText(value);
  if (!text) return '';
  const digits = text.replace(/\D/g, '');
  if (digits.length === 8) {
    const y = digits.slice(0, 4);
    const m = digits.slice(4, 6);
    const d = digits.slice(6, 8);
    return `${y}-${m}-${d}`;
  }
  const m1 = text.match(/^(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
  if (m1) {
    return `${m1[1]}-${m1[2].padStart(2, '0')}-${m1[3].padStart(2, '0')}`;
  }
  return '';
}

function normalizeGender(value: unknown): 'male' | 'female' | '' {
  const text = cellText(value).toLowerCase();
  if (!text) return '';
  if (['男', 'm', 'male', 'boy', '1'].includes(text)) return 'male';
  if (['女', 'f', 'female', 'girl', '2', '0'].includes(text)) return 'female';
  return '';
}

/**
 * 解析 Excel 内容为运动员行。
 * @param photos Excel 内嵌图片：Map<行号, Map<列号, dataURL>>
 */
export function parseAthletesWorkbook(
  data: ArrayBuffer,
  photos?: Map<number, Map<number, string>>,
): ParseResult {
  const workbook = XLSX.read(data, { type: 'array', cellDates: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return { rows: [], headerHint: '文件里没有工作表', totalRows: 0, validRows: 0, errorRows: 0 };
  }
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
  if (!matrix.length) {
    return { rows: [], headerHint: '工作表是空的', totalRows: 0, validRows: 0, errorRows: 0 };
  }

  // ---- 找表头行（前 5 行内找能识别出「姓名」的那行）----
  let headerRow = -1;
  let colMap: Record<string, number> = {};
  for (let r = 0; r < Math.min(5, matrix.length); r++) {
    const probe: Record<string, number> = {};
    const row = matrix[r] || [];
    row.forEach((cell, c) => {
      const key = matchHeader(cell);
      if (key && probe[key] === undefined) probe[key] = c;
    });
    if (probe.name !== undefined) { headerRow = r; colMap = probe; break; }
  }
  if (headerRow < 0) {
    return {
      rows: [], headerHint: '未找到表头（需要「姓名」列）',
      totalRows: Math.max(0, matrix.length - 1), validRows: 0, errorRows: 0,
    };
  }

  const rows: ParsedAthlete[] = [];
  for (let r = headerRow + 1; r < matrix.length; r++) {
    const raw = matrix[r] || [];
    const name = colMap.name !== undefined ? cellText(raw[colMap.name]) : '';
    const idCard = colMap.idCard !== undefined ? cellText(raw[colMap.idCard]).toUpperCase() : '';
    const hasAny = name || idCard || (colMap.gender !== undefined && cellText(raw[colMap.gender]));
    if (!hasAny) continue;   // 空行跳过

    const errors: string[] = [];
    // 身份证是唯一依据：优先从身份证推性别与出生日期
    const idCheck = validateIdCard(idCard);
    if (!idCheck.valid) errors.push(idCheck.error || '身份证号不合法');

    let gender = normalizeGender(colMap.gender !== undefined ? raw[colMap.gender] : '');
    let birthDate = colMap.birthDate !== undefined ? parseBirthDate(raw[colMap.birthDate]) : '';
    if (!gender) gender = extractGender(idCard) || '';
    if (!birthDate) birthDate = extractBirthDate(idCard) || '';
    if (!gender) errors.push('缺少性别（身份证号无法推算）');
    if (!birthDate) errors.push('缺少出生日期（身份证号无法推算）');
    if (!name) errors.push('缺少姓名');

    // 收集图片：图片「所在的列」决定它是免冠照还是身份证照
    const rowPhotos = photos?.get(r);
    let avatarDataUrl: string | undefined;
    let idCardDataUrl: string | undefined;
    if (rowPhotos && rowPhotos.size) {
      const sorted = [...rowPhotos.entries()].sort((a, b) => a[0] - b[0]);
      // 1) 先按表头列名精确匹配（表头写了「免冠照片」「身份证照片」时最准）
      if (colMap.avatar !== undefined) avatarDataUrl = rowPhotos.get(colMap.avatar);
      if (colMap.idCardPhoto !== undefined) idCardDataUrl = rowPhotos.get(colMap.idCardPhoto);
      // 2) 表头没写图片列名时，按「图片所在列的位置」推断：
      //    图片列在数据列（姓名/性别/生日/身份证）之后的第 1、2 列 → 免冠照、身份证照
      if (!avatarDataUrl && !idCardDataUrl) {
        const dataCols = [colMap.name, colMap.gender, colMap.birthDate, colMap.idCard]
          .filter(v => v !== undefined).sort((a, b) => a - b);
        const maxDataCol = dataCols.length ? dataCols[dataCols.length - 1] : -1;
        const imgCols = sorted.map(([c]) => c).filter(c => c > maxDataCol);
        if (imgCols.length === 1) {
          avatarDataUrl = rowPhotos.get(imgCols[0]);
        } else if (imgCols.length >= 2) {
          avatarDataUrl = rowPhotos.get(imgCols[0]);
          idCardDataUrl = rowPhotos.get(imgCols[1]);
        } else {
          // 图片列和数据列交错时，按列序取前两个
          avatarDataUrl = sorted[0][1];
          if (sorted.length >= 2) idCardDataUrl = sorted[1][1];
        }
      }
      // 3) 兜底：只有一张图且没匹配上 → 当免冠照
      if (!avatarDataUrl && !idCardDataUrl && sorted.length) {
        avatarDataUrl = sorted[0][1];
      }
    }

    rows.push({
      rowIndex: r,
      name,
      gender: (gender || 'male') as 'male' | 'female',
      birthDate,
      idCard,
      avatarDataUrl,
      idCardDataUrl,
      errors,
    });
  }

  const validRows = rows.filter(x => x.errors.length === 0).length;
  const headerHint = `表头行：第 ${headerRow + 1} 行`;
  return {
    rows,
    headerHint,
    totalRows: rows.length,
    validRows,
    errorRows: rows.length - validRows,
  };
}

/**
 * 找出「同一批次内身份证重复」的行。
 * 数据库有 UNIQUE(competition_id, id_card) 约束，重复会导致整批写入失败，
 * 这里提前标出来，避免用户辛苦填完才发现导不进去。
 */
export function findDuplicateIdCards(rows: ParsedAthlete[]): Set<number> {
  const seen = new Map<string, number>();
  const dup = new Set<number>();
  for (const r of rows) {
    if (!r.idCard) continue;
    const key = r.idCard.toUpperCase();
    if (seen.has(key)) {
      dup.add(r.rowIndex);
      dup.add(seen.get(key)!);
    } else {
      seen.set(key, r.rowIndex);
    }
  }
  return dup;
}

/**
 * 把 WPS 云端外链图片按「免冠照 / 身份证照」分类，供服务端代理分目录转存。
 * @param externalPrefix 外链占位前缀（wps-external:）
 */
export function classifyExternalImages(
  rows: ParsedAthlete[],
  externalPrefix: string,
): { avatarUrls: string[]; idCardUrls: string[] } {
  const avatarUrls = new Set<string>();
  const idCardUrls = new Set<string>();
  for (const r of rows) {
    if (r.avatarDataUrl?.startsWith(externalPrefix)) {
      avatarUrls.add(r.avatarDataUrl.slice(externalPrefix.length));
    }
    if (r.idCardDataUrl?.startsWith(externalPrefix)) {
      idCardUrls.add(r.idCardDataUrl.slice(externalPrefix.length));
    }
  }
  return { avatarUrls: [...avatarUrls], idCardUrls: [...idCardUrls] };
}

/** 把外链占位符替换成转存后的真实地址 */
export function replaceExternalImages(
  rows: ParsedAthlete[],
  externalPrefix: string,
  mapping: Record<string, string>,
): ParsedAthlete[] {
  const swap = (value?: string) => {
    if (!value || !value.startsWith(externalPrefix)) return value;
    const real = mapping[value.slice(externalPrefix.length)];
    return real || undefined;
  };
  return rows.map(r => ({ ...r, avatarDataUrl: swap(r.avatarDataUrl), idCardDataUrl: swap(r.idCardDataUrl) }));
}

/**
 * 用单独选择的图片文件按「身份证号」或「姓名」匹配到运动员行。
 * 文件名示例：于佳宁.jpg、371404200401123456.jpg、于佳宁-免冠.jpg、于佳宁_身份证.jpg
 */
export function matchImagesByFileName(
  rows: ParsedAthlete[],
  files: Array<{ name: string; dataUrl: string }>,
): { rows: ParsedAthlete[]; matched: number; unmatchedFiles: string[] } {
  const next = rows.map(r => ({ ...r }));
  const unmatched: string[] = [];
  let matched = 0;

  for (const file of files) {
    const base = file.name.replace(/\.[^.]+$/, '');
    // 身份证号：取文件名中的 18 位数字串
    const idInName = base.match(/\d{17}[\dXx]/)?.[0]?.toUpperCase();
    // 身份证后 6 位也允许匹配
    const last6 = idInName ? idInName.slice(-6) : '';
    // 判定是「免冠照」还是「身份证照」
    const isIdCardPhoto = /身份证|证件|idcard|sfz/i.test(base);
    // 姓名：去掉数字与常见后缀后剩下的中文
    const nameInFile = base.replace(/[\d\w\s\-_()（）]/g, '').replace(/免冠|证件照|身份证|照片|正面|头像|一寸|jpg|png/gi, '').trim();

    const target = next.find(r => {
      if (idInName && r.idCard && r.idCard.toUpperCase() === idInName) return true;
      if (last6 && r.idCard && r.idCard.slice(-6) === last6) return true;
      if (nameInFile && r.name && (r.name === nameInFile || r.name.includes(nameInFile) || nameInFile.includes(r.name))) return true;
      return false;
    });
    if (!target) { unmatched.push(file.name); continue; }
    if (isIdCardPhoto) {
      if (!target.idCardDataUrl) { target.idCardDataUrl = file.dataUrl; matched++; }
    } else {
      if (!target.avatarDataUrl) { target.avatarDataUrl = file.dataUrl; matched++; }
    }
  }
  return { rows: next, matched, unmatchedFiles: unmatched };
}

/** dataURL → Blob（用于压缩与上传） */
export function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, payload] = dataUrl.split(',');
  const mime = /data:([^;]+)/.exec(meta)?.[1] || 'image/jpeg';
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

const PHOTO_ERRORS = ['缺少免冠照片（必填）', '缺少身份证照片（必填）'] as const;
const DUP_ID_ERROR = '身份证号在本表中重复';

/**
 * 导入前统一校验（纯函数）：基本信息、两张必填照片、同批次身份证重复。
 * 所有校验集中在此，避免批量导入、追加图片等入口各自漏检。
 */
export function validateBatchImportRows(rows: ParsedAthlete[]): ParsedAthlete[] {
  const seen = new Map<string, number>();
  const dupRows = new Set<number>();
  for (const r of rows) {
    if (!r.idCard) continue;
    const key = r.idCard.toUpperCase();
    const first = seen.get(key);
    if (first !== undefined) {
      dupRows.add(r.rowIndex);
      dupRows.add(first);
    } else {
      seen.set(key, r.rowIndex);
    }
  }
  return rows.map(r => {
    const errors = r.errors.filter(e => !(PHOTO_ERRORS as readonly string[]).includes(e) && e !== DUP_ID_ERROR && e !== '缺少姓名');
    if (!String(r.name || '').trim()) errors.push('缺少姓名');
    if (!r.avatarDataUrl) errors.push(PHOTO_ERRORS[0]);
    if (!r.idCardDataUrl) errors.push(PHOTO_ERRORS[1]);
    if (dupRows.has(r.rowIndex)) errors.push(DUP_ID_ERROR);
    return { ...r, errors: [...new Set(errors)] };
  });
}

/** 导出导入问题行清单（含每条错误原因），供队伍按表补齐后重新导入 */
export async function buildIssueWorkbook(rows: ParsedAthlete[]): Promise<Blob> {
  const { buildStyledExcelBuffer } = await import('./excelExport');
  const issues = rows.filter(r => r.errors.length > 0);
  const buffer = await buildStyledExcelBuffer({
    sheetName: '待补问题行',
    fileName: '运动员导入问题清单.xlsx',
    columns: [
      { header: 'Excel行号', width: 12 },
      { header: '姓名', width: 12 },
      { header: '性别', width: 8 },
      { header: '出生日期', width: 14, text: true },
      { header: '身份证号', width: 22, text: true },
      { header: '免冠照', width: 10 },
      { header: '身份证照', width: 10 },
      { header: '错误原因', width: 46 },
    ],
    rows: issues.map(r => [
      r.rowIndex + 1,
      r.name || '—',
      r.gender === 'female' ? '女' : '男',
      r.birthDate || '—',
      r.idCard || '—',
      r.avatarDataUrl ? '有' : '缺',
      r.idCardDataUrl ? '有' : '缺',
      r.errors.join('；'),
    ]),
  });
  return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** 生成导入模板（带表头 + 两行示例 + 文本格式），供用户下载 */
export async function buildTemplateWorkbook(): Promise<Blob> {
  const { buildStyledExcelBuffer } = await import('./excelExport');
  const buffer = await buildStyledExcelBuffer({
    sheetName: '运动员名单',
    fileName: '运动员批量导入模板.xlsx',
    columns: [
      { header: '姓名', width: 12 },
      { header: '性别', width: 8 },
      { header: '出生日期', width: 14, text: true },
      { header: '身份证号', width: 22, text: true },
      { header: '免冠照片', width: 18 },
      { header: '身份证照片', width: 18 },
    ],
    rows: [
      ['张三', '男', '2015-06-01', '371402201506011234', '', ''],
      ['李四', '女', '2016-03-15', '371402201603152345', '', ''],
    ],
  });
  return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
