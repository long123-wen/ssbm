/**
 * WPS 在线表格「嵌入单元格图片」代理。
 *
 * 背景：WPS 表格保存的 .xlsx 里，插入的图片并不在包内（没有 xl/media 目录），
 * 而是以「外部链接」形式指向 WPS 云端：
 *   xl/_rels/cellimages.xml.rels
 *     <Relationship Id="rId2" Type=".../image"
 *       Target="https://web.wps.cn/api/kdocs/object/xxx" TargetMode="External"/>
 *   xl/cellimages.xml
 *     <etc:cellImage>...<a:blip r:link="rId2"/>...</etc:cellImage>
 *   xl/worksheets/sheet1.xml
 *     <c r="E2"><f>_xlfn.DISPIMG("ID_xxx",1)</f></c>
 *
 * 浏览器直接 fetch 这些外链会被 CORS 挡住（服务端返回 403 且无 ACAO 头），
 * 所以必须由服务端代为拉取，再存进 R2，前端拿到的就是自家域名下的图片。
 */
import type { Env, SessionPrincipal } from './types';
import { HttpError, readJson } from './http';

const MAX_URLS = 200;
const FETCH_TIMEOUT_MS = 20_000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** 只允许拉取 WPS 官方域名，避免被当成 SSRF 跳板 */
const ALLOWED_HOSTS = ['web.wps.cn', 'www.wps.cn', 'wps.cn', 'ks3-cn-beijing.ksyuncs.com'];

function isAllowedUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return false;
    return ALLOWED_HOSTS.some(host => url.hostname === host || url.hostname.endsWith('.' + host));
  } catch {
    return false;
  }
}

function mimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  if (bytes[0] === 0xFF && bytes[1] === 0xD8) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes.length >= 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

/**
 * 批量拉取 WPS 外链图片并存入 R2。
 * 请求体：{ urls: string[], prefix?: 'avatar' | 'idcard' }
 * 返回：  { results: [{ url, ok, key?, publicUrl?, error? }] }
 */
export async function fetchWpsImages(
  request: Request,
  env: Env,
  actor: SessionPrincipal,
): Promise<{ status: number; data: unknown }> {
  if (actor.role !== 'club' && actor.role !== 'admin') {
    throw new HttpError(403, 'Access denied', 'FORBIDDEN');
  }
  const body = await readJson(request, 64 * 1024) as { urls?: unknown; prefix?: unknown };
  const urls = Array.isArray(body.urls) ? body.urls.filter((u): u is string => typeof u === 'string') : [];
  if (!urls.length) throw new HttpError(422, 'urls is required', 'INVALID_PAYLOAD');
  if (urls.length > MAX_URLS) throw new HttpError(422, `at most ${MAX_URLS} urls per request`, 'INVALID_PAYLOAD');
  const prefix = body.prefix === 'idcard' ? 'idcard' : 'athlete-avatars';
  const results: Array<Record<string, unknown>> = [];
  // 并发拉取，单个失败不影响其他
  const CONCURRENCY = 6;
  for (let i = 0; i < urls.length; i += CONCURRENCY) {
    const chunk = urls.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(chunk.map(async (url) => {
      if (!isAllowedUrl(url)) return { url, ok: false, error: '不允许的图片地址' };
      if (!env.REGISTRATION_MEDIA) return { url, ok: false, error: '存储未配置' };
      try {
        const upstream = await fetch(url, {
          headers: {
            // WPS 对象存储需要常规 UA；带 Origin 反而会被拒
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!upstream.ok) return { url, ok: false, error: `源站返回 ${upstream.status}` };
        const buf = new Uint8Array(await upstream.arrayBuffer());
        if (!buf.length) return { url, ok: false, error: '图片内容为空' };
        if (buf.length > MAX_IMAGE_BYTES) return { url, ok: false, error: '图片过大' };
        const mime = mimeFromBytes(buf);
        if (!mime) return { url, ok: false, error: '不是可识别的图片格式' };
        const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : 'jpg';
        // key 结构与前端 supabase.storage 上传保持一致：
        //   免冠照   athlete-avatars/{clubId}/xxx.jpg
        //   身份证照 athlete-avatars/idcard/{clubId}/xxx.jpg
        const key = prefix === 'idcard'
          ? `athlete-avatars/idcard/${actor.userId}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
          : `athlete-avatars/${actor.userId}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
        await env.REGISTRATION_MEDIA.put(key, buf, { httpMetadata: { contentType: mime } });
        return { url, ok: true, key, publicUrl: publicMediaUrl(env, key) };
      } catch (err) {
        return { url, ok: false, error: (err as Error)?.message || '拉取失败' };
      }
    }));
    results.push(...settled);
  }

  const okCount = results.filter(r => r.ok).length;
  return {
    status: 200,
    data: {
      total: results.length,
      ok: okCount,
      failed: results.length - okCount,
      results,
    },
  };
}

/**
 * 生成 R2 对象的公开访问地址。
 * URL 形如 /api/storage/athlete-avatars/object/{key去掉bucket前缀}，
 * 服务端由 URL 反推 key = bucket + 剩余路径，所以这里不能再重复拼 bucket 名。
 */
function publicMediaUrl(env: Env, key: string): string {
  // 默认只写相对路径，禁止把当前域名固化进数据库；展示层按访问域名自行解析。
  const base = (env as unknown as { PUBLIC_MEDIA_BASE?: string }).PUBLIC_MEDIA_BASE
    || '/api/storage/athlete-avatars/object';
  // key 形如 athlete-avatars/{clubId}/xxx.jpg 或 athlete-avatars/idcard/{clubId}/xxx.jpg
  const withoutBucket = key.replace(/^athlete-avatars\//, '');
  const encoded = withoutBucket.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `${base.replace(/\/+$/, '')}/${encoded}`;
}
