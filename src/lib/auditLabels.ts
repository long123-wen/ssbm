/**
 * 数据变更审计日志的中文展示映射。
 * 仅做展示层翻译，不修改审计记录原始字段与数据库内容。
 */

export type AuditItem = {
  id: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  table_name: string | null;
  record_id: string | null;
  request_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

export const ACTION_LABELS: Record<string, string> = {
  'auth.login': '登录系统',
  'auth.logout': '退出登录',
  'auth.club.password_changed': '修改俱乐部密码',
  'auth.admin.password_reset': '重置管理员密码',
  'data.insert': '新增数据',
  'data.update': '修改数据',
  'data.delete': '删除数据',
  'storage.put': '上传文件',
  'storage.delete': '删除文件',
  'storage.get.forbidden': '越权读取被拦截',
  'club.registration.create': '提交报名',
  'club.registration.replace': '替换报名清单',
  'club.registration.batch': '批量提交报名',
  'club.registration.delete': '删除报名',
  'club.registration.cancel': '取消报名',
  'club.registration.resubmit': '重新提交报名',
  'club.registration.update': '修改报名',
  'admin.registration.review': '审核报名',
  'admin.registration.manage': '管理报名',
  'admin.registration.manage_add': '管理端新增报名',
  'admin.registration.manage_update': '管理端修改报名',
  'admin.registration.manage_delete': '管理端删除报名',
  'admin.club_registration.unlock': '解锁报名',
  'admin.scorecards.import': '导入计分表',
  'admin.scorecards.republish': '重新发布计分表',
  'admin.scorecards.unpublish': '撤回计分表',
  'admin.orderbook.config.save': '保存出场顺序配置',
  'admin.orderbook.adjust': '调整出场顺序',
  'admin.orderbook.publish': '发布出场顺序',
  'admin.teams.batch_rename': '批量修改队伍名称',
  'athletes.inherit': '跨赛事继承运动员',
  'individual.photo.upload': '上传个人报名照片',
  'individual.registration.create': '个人报名提交',
  'individual.registration.query': '查询个人报名结果',
  'individual.channel.config.set': '修改个人报名开关',
};

export const TABLE_LABELS: Record<string, string> = {
  competition_banners: '首页轮播图',
  competitions: '赛事',
  events: '比赛项目',
  event_groups: '项目分组',
  clubs: '参赛单位',
  team_profiles: '参赛队伍',
  athletes: '运动员',
  coaches: '教练',
  team_leaders: '领队',
  registrations: '报名记录',
  registration_drafts: '报名草稿',
  liability_agreements: '责任书',
  app_configs: '系统配置',
  limit_configs: '限报规则',
  team_event_limits: '项目组别限报规则',
  order_configs: '出场顺序配置',
  order_books: '出场顺序',
  order_book_entries: '出场顺序明细',
  scorecard_entries: '计分表',
  scorecard_imports: '计分表导入记录',
  scorecard_templates: '计分表模板',
  admin_users: '管理员账号',
  audit_logs: '审计日志',
  'athlete-avatars': '上传图片',
};

export const ACTOR_LABELS: Record<string, string> = {
  admin: '管理员',
  club: '参赛单位',
  system: '系统',
  public: '访客',
};

export const CATEGORY_LABELS: Record<string, string> = {
  data: '数据变更',
  storage: '文件操作',
  auth: '登录安全',
  business: '业务操作',
};

export function actionLabel(action: string): string {
  if (!action) return '未知操作';
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  if (action.startsWith('data.')) {
    return `数据操作（${action.slice(5)}）`;
  }
  if (action.startsWith('storage.')) {
    return `文件操作（${action.slice(8)}）`;
  }
  if (action.startsWith('auth.')) {
    return `安全操作（${action.slice(5)}）`;
  }
  return action;
}

export function actionCategory(action: string): string {
  if (action.startsWith('data.')) return 'data';
  if (action.startsWith('storage.')) return 'storage';
  if (action.startsWith('auth.')) return 'auth';
  return 'business';
}

export function actorLabel(actorType: string, actorId?: string | null): string {
  const base = ACTOR_LABELS[actorType] || actorType || '未知操作者';
  if (!actorId) return base;
  return `${base}（${shortId(actorId, 8)}）`;
}

export function shortId(value: string | null | undefined, len = 8): string {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.length > len ? `${text.slice(0, len)}…` : text;
}

function storageSubjectLabel(key: string): string {
  if (key.includes('competition-banner/')) return '首页轮播图';
  if (key.includes('competition-logo/')) return '赛事 LOGO 图片';
  if (key.includes('competition-pdf/')) return '赛事规程 PDF';
  if (key.includes('idcard/')) return '运动员身份证照片';
  if (key.includes('wechat-group/')) return '赛事微信群二维码';
  return '运动员照片';
}

export function targetLabel(item: Pick<AuditItem, 'action' | 'table_name' | 'record_id'>): string {
  const action = item.action || '';
  const tableName = item.table_name || '';
  const recordId = item.record_id || '';
  if (action.startsWith('storage.')) {
    const key = recordId || tableName;
    if (!key) return '上传文件';
    const fileName = key.split('/').pop() || key;
    return `${storageSubjectLabel(key)} · ${fileName}`;
  }
  const name = TABLE_LABELS[tableName] || tableName || '系统';
  const id = shortId(recordId, 8);
  return id ? `${name} · ${id}` : name;
}

function formatBytes(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} 字节`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function detailLabel(item: AuditItem): string {
  const meta = item.metadata || {};
  const parts: string[] = [];
  const method = typeof meta.method === 'string' ? meta.method : '';
  const apiPath = typeof meta.path === 'string' ? meta.path : '';

  if (item.action === 'data.insert') parts.push('新增 1 条');
  if (item.action === 'data.update') parts.push('修改记录');
  if (item.action === 'data.delete') parts.push('删除记录');
  if (item.action === 'storage.put') {
    const size = formatBytes(meta.bytes);
    const mime = typeof meta.mime === 'string' ? meta.mime : '';
    if (size) parts.push(size);
    if (mime) parts.push(mime);
  }
  if (item.action === 'storage.delete') parts.push('移除文件');
  if (typeof meta.created === 'number') parts.push(`新增 ${meta.created} 条`);
  if (typeof meta.replaced === 'number') parts.push(`替换 ${meta.replaced} 条`);
  if (typeof meta.count === 'number') parts.push(`${meta.count} 条`);
  if (typeof meta.entryCount === 'number') parts.push(`${meta.entryCount} 条明细`);
  if (typeof meta.copied === 'number') parts.push(`继承 ${meta.copied} 人`);
  if (typeof meta.enabled === 'boolean') parts.push(meta.enabled ? '已开启' : '已关闭');
  if (method && apiPath) parts.push(`接口 ${method} ${apiPath}`);
  else if (apiPath) parts.push(`接口 ${apiPath}`);
  return parts.join(' · ') || '无附加信息';
}

export function formatAuditTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
