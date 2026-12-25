/**
 * 统一 Excel 导出样式（居中、细边框、身份证号文本格式）
 *
 * 说明：项目使用的 xlsx 0.18.5 为社区版，写入时会忽略单元格 .s 样式，
 * 因此统一改用项目已有的 exceljs 生成带样式的 .xlsx。
 */
import ExcelJS from 'exceljs';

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

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
};

const TEXT_HEADER_PATTERN = /身份证|证件号|手机号|联系电话|电话/;

export function isTextColumn(col: ExcelColumn): boolean {
  return Boolean(col.text) || TEXT_HEADER_PATTERN.test(col.header);
}

export async function buildStyledExcelBuffer(input: StyledExcelInput): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(input.sheetName);
  sheet.columns = input.columns.map(col => ({
    width: col.width ?? Math.max(12, Math.min(40, col.header.length * 2 + 8)),
  }));

  const titleRows = input.titleRows || [];
  const headerRowNumber = titleRows.length + 1;
  const dataStartRowNumber = headerRowNumber + 1;

  // 标题 / 说明行（不套表格边框）
  titleRows.forEach((row, i) => {
    const excelRow = sheet.getRow(i + 1);
    row.forEach((value, c) => { excelRow.getCell(c + 1).value = value as any; });
    excelRow.height = i === 0 ? 28 : 18;
    excelRow.eachCell({ includeEmpty: false }, cell => {
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.font = { bold: i === 0, size: i === 0 ? 14 : 10, color: { argb: 'FF1F2937' } };
    });
  });

  // 表头样式
  const headerRow = sheet.getRow(headerRowNumber);
  input.columns.forEach((col, c) => { headerRow.getCell(c + 1).value = col.header; });
  headerRow.height = 24;
  headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    const col = input.columns[colNumber - 1];
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.font = { bold: true, size: 11, color: { argb: 'FF374151' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    cell.border = THIN_BORDER;
    if (col && isTextColumn(col)) cell.numFmt = '@';
  });

  // 数据行：全部居中 + 细边框，文本列强制 '@'
  input.rows.forEach((values, index) => {
    const row = sheet.getRow(dataStartRowNumber + index);
    values.forEach((value, c) => {
      const cell = row.getCell(c + 1);
      cell.value = value as any;
    });
    row.height = 20;
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const col = input.columns[colNumber - 1];
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = THIN_BORDER;
      if (col && isTextColumn(col)) cell.numFmt = '@';
    });
  });

  // 合并单元格（0 基 → exceljs 1 基）
  (input.merges || []).forEach(m => {
    sheet.mergeCells(m.s.r + 1, m.s.c + 1, m.e.r + 1, m.e.c + 1);
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return buffer as ArrayBuffer;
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
