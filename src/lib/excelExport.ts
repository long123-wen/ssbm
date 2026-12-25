/**
 * 统一 Excel 导出样式（居中、细边框、身份证号文本格式）
 *
 * 说明：xlsx 0.18.5 社区版忽略单元格 .s 样式；exceljs 虽可用但浏览器打包约 900 KB，
 * 在跨境链路下会导致动态导入超时。这里直接生成标准 OOXML（xlsx = zip + XML），
 * 用项目已有的轻量 fflate 压缩，体积约 10 KB，样式可控且零额外依赖。
 */
import { strToU8, zipSync } from 'fflate';

export interface ExcelColumn {
  header: string;
  width?: number;
  /** 强制文本格式，避免长数字丢失精度 */
  text?: boolean;
}

export interface ExcelMerge {
  /** 0 基行号 */
  s: { r: number; c: number };
  /** 0 基行号 */
  e: { r: number; c: number };
}

export interface StyledExcelInput {
  sheetName: string;
  fileName: string;
  columns: ExcelColumn[];
  /** 数据行（不含表头） */
  rows: Array<Array<string | number>>;
  /** 表头之前的标题/说明行，不套表格边框 */
  titleRows?: Array<Array<string | number>>;
  /** 0 基合并区域（相对整张表，含 titleRows 与表头） */
  merges?: ExcelMerge[];
}

const TEXT_HEADER_PATTERN = /身份证|证件号|手机号|联系电话|电话/;
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export function isTextColumn(col: ExcelColumn): boolean {
  return Boolean(col.text) || TEXT_HEADER_PATTERN.test(col.header);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSheetName(name: string): string {
  const cleaned = String(name || 'Sheet1').replace(/[\\/?*[\]:]/g, '_').slice(0, 31);
  return cleaned || 'Sheet1';
}

function colLetter(colIndex: number): string {
  let n = colIndex + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function cellRef(rowIndex: number, colIndex: number): string {
  return `${colLetter(colIndex)}${rowIndex + 1}`;
}

// 样式索引：0 默认 / 1 主标题 / 2 说明行 / 3 表头 / 4 表头文本 / 5 数据 / 6 数据文本
const STYLE_TITLE = 1;
const STYLE_NOTE = 2;
const STYLE_HEADER = 3;
const STYLE_HEADER_TEXT = 4;
const STYLE_DATA = 5;
const STYLE_DATA_TEXT = 6;

function buildStylesXml(): string {
  const center = '<alignment horizontal="center" vertical="center" wrapText="1"/>';
  return `${XML_HEADER}
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="4">
<font><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/></font>
<font><b/><sz val="14"/><color rgb="FF1F2937"/><name val="Calibri"/></font>
<font><sz val="10"/><color rgb="FF1F2937"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF374151"/><name val="Calibri"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border>
<left style="thin"><color rgb="FFD1D5DB"/></left>
<right style="thin"><color rgb="FFD1D5DB"/></right>
<top style="thin"><color rgb="FFD1D5DB"/></top>
<bottom style="thin"><color rgb="FFD1D5DB"/></bottom>
<diagonal/>
</border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">${center}</xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">${center}</xf>
<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${center}</xf>
<xf numFmtId="49" fontId="3" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${center}</xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1">${center}</xf>
<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1">${center}</xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

export async function buildStyledExcelBuffer(input: StyledExcelInput): Promise<ArrayBuffer> {
  const columns = input.columns;
  const titleRows = input.titleRows || [];
  const headerRowIndex = titleRows.length;
  const dataStartIndex = headerRowIndex + 1;
  const sharedStrings: string[] = [];
  const stringIndex = new Map<string, number>();

  const intern = (text: string): number => {
    let idx = stringIndex.get(text);
    if (idx === undefined) {
      idx = sharedStrings.length;
      sharedStrings.push(text);
      stringIndex.set(text, idx);
    }
    return idx;
  };

  const renderCell = (rowIndex: number, colIndex: number, value: string | number | undefined, style: number): string => {
    const ref = cellRef(rowIndex, colIndex);
    if (value === undefined || value === null || value === '') {
      return `<c r="${ref}" s="${style}"/>`;
    }
    if (typeof value === 'number' && Number.isFinite(value) && style !== STYLE_HEADER_TEXT && style !== STYLE_DATA_TEXT) {
      return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
    }
    return `<c r="${ref}" s="${style}" t="s"><v>${intern(String(value))}</v></c>`;
  };

  const rowXmls: string[] = [];
  titleRows.forEach((row, i) => {
    const cells = columns.map((_, c) => renderCell(i, c, row[c], i === 0 ? STYLE_TITLE : STYLE_NOTE));
    rowXmls.push(`<row r="${i + 1}" ht="${i === 0 ? 28 : 18}" customHeight="1">${cells.join('')}</row>`);
  });

  const headerCells = columns.map((col, c) =>
    renderCell(headerRowIndex, c, col.header, isTextColumn(col) ? STYLE_HEADER_TEXT : STYLE_HEADER),
  );
  rowXmls.push(`<row r="${headerRowIndex + 1}" ht="24" customHeight="1">${headerCells.join('')}</row>`);

  input.rows.forEach((values, i) => {
    const rowIndex = dataStartIndex + i;
    const cells = columns.map((col, c) =>
      renderCell(rowIndex, c, values[c], isTextColumn(col) ? STYLE_DATA_TEXT : STYLE_DATA),
    );
    rowXmls.push(`<row r="${rowIndex + 1}" ht="20" customHeight="1">${cells.join('')}</row>`);
  });

  const lastRowIndex = dataStartIndex + input.rows.length;
  const lastColLetter = colLetter(Math.max(0, columns.length - 1));
  const colsXml = columns.map((col, c) => {
    const width = col.width ?? Math.max(12, Math.min(40, col.header.length * 2 + 8));
    return `<col min="${c + 1}" max="${c + 1}" width="${width}" customWidth="1"/>`;
  }).join('');

  const merges = input.merges || [];
  const mergesXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map(m =>
        `<mergeCell ref="${cellRef(m.s.r, m.s.c)}:${cellRef(m.e.r, m.e.c)}"/>`,
      ).join('')}</mergeCells>`
    : '';

  const sheetXml = `${XML_HEADER}
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="A1:${lastColLetter}${lastRowIndex + 1}"/>
<sheetViews><sheetView workbookViewId="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="20"/>
${colsXml ? `<cols>${colsXml}</cols>` : ''}
<sheetData>${rowXmls.join('')}</sheetData>
${mergesXml}
</worksheet>`;

  const sharedStringsXml = `${XML_HEADER}
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">
${sharedStrings.map(s => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join('')}
</sst>`;

  const contentTypesXml = `${XML_HEADER}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`;

  const rootRelsXml = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `${XML_HEADER}
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${escapeXml(sanitizeSheetName(input.sheetName))}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const workbookRelsXml = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`;

  const zipped = zipSync({
    '[Content_Types].xml': strToU8(contentTypesXml),
    '_rels/.rels': strToU8(rootRelsXml),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml),
    'xl/worksheets/sheet1.xml': strToU8(sheetXml),
    'xl/styles.xml': strToU8(buildStylesXml()),
    'xl/sharedStrings.xml': strToU8(sharedStringsXml),
  }, { level: 6 });

  const out = new Uint8Array(zipped.byteLength);
  out.set(zipped);
  return out.buffer;
}

export async function exportStyledExcel(input: StyledExcelInput): Promise<void> {
  const buffer = await buildStyledExcelBuffer(input);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = input.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
