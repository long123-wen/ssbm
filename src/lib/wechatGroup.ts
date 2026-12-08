import { supabase, TABLES } from '@/lib/supabase';

/** 微信群公告：二维码固定存放在 athlete-avatars 桶的这个 key，管理端可覆盖上传 */
export const WECHAT_QR_KEY = 'wechat-group/qr.jpg';
/** 兜底标题（数据库不可用时显示；正常路径从 app_configs 读取，管理端可改） */
export const WECHAT_GROUP_TITLE = '德州市首届跳绳比赛通知群';
const TITLE_CONFIG_KEY = 'wechat_group_title';

const baseQrUrl = supabase.storage.from('athlete-avatars').getPublicUrl(WECHAT_QR_KEY).data.publicUrl;

/** 加时间戳绕过浏览器/CDN 缓存，保证管理端换图后刷新即可看到新二维码 */
export function wechatQrUrl(): string {
  const separator = baseQrUrl.includes('?') ? '&' : '?';
  return `${baseQrUrl}${separator}v=${Date.now()}`;
}

let cachedTitle: string | null = null;

/** 读取微信群名称（管理端可改，带内存缓存避免每次弹窗都请求） */
export async function getWechatGroupTitle(): Promise<string> {
  if (cachedTitle) return cachedTitle;
  try {
    const { data, error } = await supabase
      .from(TABLES.app_configs)
      .select('config_value')
      .eq('config_key', TITLE_CONFIG_KEY)
      .maybeSingle();
    if (!error && data && typeof (data as { config_value?: unknown }).config_value === 'string') {
      cachedTitle = String((data as { config_value: string }).config_value);
      return cachedTitle;
    }
  } catch {
    // 读不到配置时回退默认标题，不影响二维码展示
  }
  return WECHAT_GROUP_TITLE;
}

/** 管理员保存微信群名称 */
export async function saveWechatGroupTitle(title: string): Promise<void> {
  const clean = title.trim();
  if (!clean) throw new Error('群名称不能为空');
  if (clean.length > 100) throw new Error('群名称不能超过 100 个字符');
  const { error } = await supabase
    .from(TABLES.app_configs)
    .update({ config_value: clean })
    .eq('config_key', TITLE_CONFIG_KEY);
  if (error) throw error;
  cachedTitle = clean;
}
