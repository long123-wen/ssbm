/**
 * 媒体 URL 归一化：头像 / 证件照 / 赛事 LOGO / 队徽统一按当前访问域名的相对路径读写。
 *
 * 背景：历史上 supabase.storage.getPublicUrl() 把 `/api/storage/...` 绝对化成
 * `https://www.dztsbmxt.top/api/storage/...` 并写死进数据库。一旦目标域名备案停解析、
 * 更换域名或用 pages.dev 源站预览，全部图片都会失效。
 *
 * 约定：
 *   - 新上传只存相对路径（如 `/api/storage/athlete-avatars/object/athlete-avatars/<clubId>/xxx.jpg`）
 *   - 读取时把存量绝对 URL 归一化为相对路径，不修改数据库内容、不迁移 R2 对象
 *   - data: / blob: / 第三方 URL 原样返回，避免误伤
 */
const configuredApiBase = String(import.meta.env.VITE_API_BASE_URL || '/api').trim();
const API_BASE = (configuredApiBase || '/api').replace(/\/+$/, '');
const OBJECT_MARK = '/storage/athlete-avatars/object/';

/** 新上传时生成相对路径，不携带任何域名 */
export function storagePublicUrl(path: string): string {
  const clean = String(path || '').replace(/^\/+/, '').replace(/^object\//, '');
  if (!clean) return '';
  return `${API_BASE}${OBJECT_MARK}${clean.split('/').filter(Boolean).map(encodeURIComponent).join('/')}`;
}

/**
 * 兼容历史缺陷地址：小程序旧版本曾在对象 key 前多拼一层桶名，写成
 * `/storage/athlete-avatars/object/athlete-avatars/<clubId>/xxx.jpg`
 * （后端真实 key 是 `athlete-avatars/<clubId>/xxx.jpg`，多拼一层会 404）。
 * 这里把重复段收口回标准路径，读取层自愈，不需要改库。
 */
export function collapseDuplicateBucketSegment(url: string): string {
  return url.replace(`${OBJECT_MARK}athlete-avatars/`, OBJECT_MARK);
}

/**
 * 把任意历史/新格式的媒体 URL 归一化为相对路径。
 * 仅处理本项目 athlete-avatars 桶的 storage 路径；其它 URL 原样返回。
 */
export function normalizeMediaUrl(raw: string | null | undefined): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  // data:URI、blob: 或已是相对路径（含 /api/storage/...）直接返回
  if (/^(data:|blob:)/i.test(trimmed)) return trimmed;
  if (!/^https?:\/\//i.test(trimmed)) return collapseDuplicateBucketSegment(trimmed);

  let pathname = '';
  try {
    pathname = new URL(trimmed).pathname;
  } catch {
    return trimmed;
  }
  const idx = pathname.indexOf(OBJECT_MARK);
  if (idx < 0) return trimmed; // 非本项目 storage（如旧 Supabase / 第三方图床）原样返回
  return collapseDuplicateBucketSegment(`${API_BASE}${pathname.slice(idx)}`);
}

/**
 * 从完整 URL 或相对路径中提取 athlete-avatars/ 之后的 R2 相对 path，供删除旧文件使用。
 * 返回 undefined 表示不是本项目 storage 路径。
 */
export function extractStorageObjectPath(raw: string | null | undefined): string | undefined {
  const normalized = normalizeMediaUrl(raw);
  if (!normalized) return undefined;
  const idx = normalized.indexOf(OBJECT_MARK);
  if (idx < 0) return undefined;
  const encoded = normalized.slice(idx + OBJECT_MARK.length).split('?')[0].split('#')[0];
  if (!encoded) return undefined;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}
