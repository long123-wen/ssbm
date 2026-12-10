import { supabase, TABLES } from '@/lib/supabase';

/** 微信群公告：二维码固定存放在 athlete-avatars 桶的这个 key，管理端可覆盖上传 */
export const WECHAT_QR_KEY = 'wechat-group/qr.jpg';
/** 兜底标题（数据库不可用时显示；正常路径从 app_configs 读取，管理端可改） */
export const WECHAT_GROUP_TITLE = '德州市首届跳绳比赛通知群';
const TITLE_CONFIG_KEY = 'wechat_group_title';
/** 是否展示微信群公告（1=展示，0=隐藏） */
const VISIBLE_CONFIG_KEY = 'wechat_group_visible';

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
  await upsertAppConfig(TITLE_CONFIG_KEY, clean);
  cachedTitle = clean;
}

let cachedVisible: boolean | null = null;

/**
 * 是否展示微信群公告。
 * 默认展示（未配置时返回 true）；配置为 '0' 时隐藏。
 */
export async function isWechatGroupVisible(): Promise<boolean> {
  if (cachedVisible !== null) return cachedVisible;
  try {
    const { data, error } = await supabase
      .from(TABLES.app_configs)
      .select('config_value')
      .eq('config_key', VISIBLE_CONFIG_KEY)
      .maybeSingle();
    if (!error && data && typeof (data as { config_value?: unknown }).config_value === 'string') {
      cachedVisible = String((data as { config_value: string }).config_value) !== '0';
      return cachedVisible;
    }
  } catch {
    // 读不到配置时默认展示，不影响报名主流程
  }
  cachedVisible = true;
  return true;
}

/**
 * 写入 app_configs 配置。
 * 配置行由数据库迁移预置（app_configs.id = config_key），此处只做 update。
 * 行不存在时插入会失败（id 无默认值且被后端 SERVER_COLUMNS 过滤），
 * 因此新增配置键必须同时补一条数据库迁移。
 */
async function upsertAppConfig(key: string, value: string): Promise<void> {
  const { error: updateError } = await supabase
    .from(TABLES.app_configs)
    .update({ config_value: value })
    .eq('config_key', key);
  if (updateError) throw updateError;
  // 确认确实更新到了行（update 匹配不到行时不报错）
  const { data } = await supabase
    .from(TABLES.app_configs)
    .select('config_key')
    .eq('config_key', key)
    .maybeSingle();
  if (!data) throw new Error(`配置项 ${key} 不存在，请联系管理员在数据库中补充该配置行`);
}

/** 管理员保存微信群公告显示开关 */
export async function saveWechatGroupVisible(visible: boolean): Promise<void> {
  await upsertAppConfig(VISIBLE_CONFIG_KEY, visible ? '1' : '0');
  cachedVisible = visible;
}
