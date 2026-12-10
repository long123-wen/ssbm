import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { Row } from './types';

/** 与 Web 端 ClubScorecards.createFromTemplate 完全一致的三联坐标 */
const PANEL_HEIGHT = 257.5;
const PANEL_FIELDS = {
  event: { left: 120.2, right: 494.1, bottom: 745.3, top: 771.1 },
  team: { left: 120.2, right: 307.4, bottom: 718.0, top: 744.3 },
  round: { left: 401.0, right: 494.1, bottom: 718.0, top: 744.3 },
  group: { left: 120.2, right: 307.4, bottom: 690.8, top: 717.1 },
  name: { left: 401.0, right: 494.1, bottom: 690.8, top: 717.1 },
} as const;

type FieldBox = { left: number; right: number; bottom: number; top: number; padding?: number };

function displayNames(names: unknown): string {
  const list = Array.isArray(names) ? names.filter(Boolean).map(String) : [];
  if (!list.length) return '';
  return list.length >= 3 ? `${list[0]}等` : list.join('、');
}

function drawCenteredFittedText(page: PDFPage, font: PDFFont, value: unknown, box: FieldBox, preferredSize = 10.5) {
  const text = String(value ?? '').trim();
  if (!text) return;
  const padding = box.padding ?? 6;
  const maxWidth = Math.max(1, box.right - box.left - padding * 2);
  let size = preferredSize;
  while (size > 7 && font.widthOfTextAtSize(text, size) > maxWidth) size -= 0.25;
  const textWidth = font.widthOfTextAtSize(text, size);
  const textHeight = font.heightAtSize(size, { descender: true });
  const x = box.left + (box.right - box.left - textWidth) / 2;
  const y = box.bottom + ((box.top - box.bottom - textHeight) / 2) + size * 0.18;
  page.drawText(text, { x, y, size, font, color: rgb(0.08, 0.08, 0.08), maxWidth });
}

/**
 * 模板与中文字体在 Worker isolate 内缓存一次。
 * 字体约 9.7MB，若每次导出都回源拉取会明显拖慢响应；失败时清空缓存以便下次重试。
 */
let assetsPromise: Promise<{ template: ArrayBuffer; font: ArrayBuffer }> | null = null;

function loadAssets(origin: string): Promise<{ template: ArrayBuffer; font: ArrayBuffer }> {
  if (!assetsPromise) {
    assetsPromise = (async () => {
      const [templateRes, fontRes] = await Promise.all([
        fetch(new URL('/templates/scorecard-template.pdf', origin).toString()),
        fetch(new URL('/fonts/simhei.ttf', origin).toString()),
      ]);
      if (!templateRes.ok) throw new Error(`计分表模板加载失败（${templateRes.status}）`);
      if (!fontRes.ok) throw new Error(`中文字体加载失败（${fontRes.status}）`);
      return { template: await templateRes.arrayBuffer(), font: await fontRes.arrayBuffer() };
    })().catch((error) => {
      assetsPromise = null;
      throw error;
    });
  }
  return assetsPromise;
}

export async function createScorecardPdf(origin: string, rows: Row[]): Promise<Uint8Array> {
  const assets = await loadAssets(origin);

  const output = await PDFDocument.create();
  output.registerFontkit(fontkit);
  const source = await PDFDocument.load(assets.template);
  const [templatePage] = await output.embedPages([source.getPage(0)]);
  const font = await output.embedFont(assets.font);

  for (let offset = 0; offset < rows.length; offset += 3) {
    const page = output.addPage([595.2, 841.68]);
    page.drawPage(templatePage, { x: 0, y: 0, width: 595.2, height: 841.68 });
    rows.slice(offset, offset + 3).forEach((row, panelIndex) => {
      const dy = -panelIndex * PANEL_HEIGHT;
      const shiftBox = (box: FieldBox): FieldBox => ({ ...box, bottom: box.bottom + dy, top: box.top + dy });
      drawCenteredFittedText(page, font, row.event_name, shiftBox(PANEL_FIELDS.event));
      drawCenteredFittedText(page, font, row.team_name || row.club_name, shiftBox(PANEL_FIELDS.team));
      drawCenteredFittedText(page, font, row.session_label, shiftBox(PANEL_FIELDS.round));
      drawCenteredFittedText(page, font, row.group_name, shiftBox(PANEL_FIELDS.group));
      drawCenteredFittedText(page, font, displayNames(row.athlete_names), shiftBox(PANEL_FIELDS.name));
    });
  }
  return output.save();
}
