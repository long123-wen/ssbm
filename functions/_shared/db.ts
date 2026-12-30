import type { DataQueryRequest, Env, QueryFilter, Row, SessionPrincipal } from './types';
import { HttpError } from './http';
import { stripSecrets } from './auth';
import { collectAthletePhotoKeys, deleteR2ByKeys } from './r2';

type WaitUntil = (promise: Promise<unknown>) => void;

type TableName = keyof typeof TABLES;
type TableConfig = {
  columns: readonly string[];
  json?: readonly string[];
  booleans?: readonly string[];
  publicRead?: boolean;
  clubRead?: boolean;
  ownerColumn?: string;
};

export const TABLES = {
  competitions: {
    columns: ['id','name','subtitle','venue','start_date','end_date','registration_deadline','status','description','logo_url','regulation_pdf_url','max_individual_events','max_team_events','force_open','liability_required','self_edit_deadline','created_at','updated_at'],
    booleans: ['force_open','liability_required'], publicRead: true,
  },
  events: {
    columns: ['id','competition_id','name','code','category','description','min_athletes','max_athletes','is_individual','requires_music','requires_scorecard','order_index','created_at','updated_at'],
    booleans: ['is_individual'], publicRead: true,
  },
  event_groups: {
    columns: ['id','event_id','name','type','gender','age_min','age_max','max_registrations','current_count','order_index','created_at','updated_at'], publicRead: true,
  },
  clubs: {
    columns: ['id','username','password_hash','club_name','contact_name','phone','email','province','city','is_approved','created_at','updated_at'],
    booleans: ['is_approved'], ownerColumn: 'id',
  },
  team_profiles: {
    columns: ['id','club_id','competition_id','team_name','slogan','logo_url','max_athletes','created_at','updated_at'], ownerColumn: 'club_id',
  },
  team_leaders: {
    columns: ['id','club_id','competition_id','team_profile_id','name','phone','position','created_at','updated_at'], ownerColumn: 'club_id',
  },
  coaches: {
    columns: ['id','club_id','competition_id','team_profile_id','name','phone','certificate','level','created_at','updated_at'], ownerColumn: 'club_id',
  },
  athletes: {
    columns: ['id','club_id','competition_id','team_profile_id','name','gender','birth_date','id_card','phone','avatar_url','id_card_photo','created_at','updated_at'], ownerColumn: 'club_id',
  },
  registrations: {
    columns: ['id','competition_id','club_id','team_profile_id','club_name','event_id','event_name','group_id','group_name','athletes','coach_id','coach_name','status','reject_reason','start_order','bib_number','music_url','created_at','updated_at'],
    json: ['athletes'], ownerColumn: 'club_id',
  },
  order_entries: {
    columns: ['id','competition_id','event_id','event_name','group_id','group_name','start_order','session_label','session_number','venue_number','bib_number','club_id','club_name','athletes','coach_name','created_at'],
    json: ['athletes'], ownerColumn: 'club_id', clubRead: true,
  },
  scorecard_entries: {
    columns: ['id','scorecard_import_id','competition_id','order_book_entry_id','registration_id','team_profile_id','club_id','club_name','team_name','event_name','group_name','session_label','session_number','venue_number','athlete_names','created_at'],
    json: ['athlete_names'], ownerColumn: 'club_id',
  },
  order_book_entries: {
    columns: ['id','order_book_id','registration_id','competition_id','event_id','event_name','group_id','group_name','start_order','session_label','session_number','venue_number','bib_number','club_id','club_name','athletes','coach_name','created_at'],
    json: ['athletes'], ownerColumn: 'club_id',
  },
  admin_users: {
    columns: ['id','username','password_hash','display_name','role','is_active','reset_required','reset_metadata','created_at','updated_at'],
    json: ['reset_metadata'], booleans: ['is_active','reset_required'],
  },
  limit_configs: {
    columns: ['id','competition_id','scope','target_id','max_registrations','created_at','updated_at'], clubRead: true,
  },
  liability_agreements: {
    columns: ['id','club_id','competition_id','team_profile_id','signer_name','signer_role','agreement_version','signed_at','created_at','updated_at'],
    ownerColumn: 'club_id',
  },
  app_configs: {
    columns: ['id','config_key','config_value','created_at','updated_at'],
    publicRead: true,
  },
  registration_drafts: {
    columns: ['id','club_id','competition_id','team_profile_id','items','created_at','updated_at'],
    json: ['items'], ownerColumn: 'club_id',
  },
  team_event_limits: {
    columns: ['id','competition_id','team_key','event_id','group_id','max_registrations','created_at','updated_at'],
    clubRead: true,
  },
  competition_banners: {
    columns: ['id','competition_id','image_url','title','subtitle','sort_order','is_enabled','created_at','updated_at'],
    booleans: ['is_enabled'], publicRead: true, clubRead: true,
  },
} as const satisfies Record<string, TableConfig>;

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;
/**
 * 单次查询返回的最大行数。
 * 历史上限 1000 会在数据量破千后静默截断（athletes 1017 / registration_athletes 1174），
 * 导致统计数字偏小、管理端列表缺行。放宽到 5000 并配合 offset 分页使用。
 */
const MAX_ROWS = 5000;
/** 单次查询允许的最大偏移量，防止超大 offset 拖垮数据库 */
const MAX_OFFSET = 100000;
// Registrations have stateful domain rules and are writeable only via dedicated
// workflow endpoints. Generic data access remains read-only for them.
const CLUB_TABLES = new Set<TableName>(['clubs','team_profiles','team_leaders','coaches','athletes','registrations','scorecard_entries','order_book_entries','liability_agreements','registration_drafts']);
const ADMIN_ONLY_TABLES = new Set<TableName>(['admin_users','limit_configs','app_configs','team_event_limits','competition_banners']);
const WORKFLOW_ONLY_WRITES = new Set<TableName>(['registrations','order_entries']);
const SERVER_COLUMNS = new Set(['id','created_at','updated_at']);

function tableConfig(table: string): TableConfig & { name: TableName } {
  if (!IDENTIFIER.test(table) || !(table in TABLES)) throw new HttpError(404, 'Unknown table', 'TABLE_NOT_ALLOWED');
  return { ...TABLES[table as TableName], name: table as TableName };
}

function assertColumn(config: TableConfig, column: string): void {
  if (!IDENTIFIER.test(column) || !config.columns.includes(column)) {
    throw new HttpError(400, `Column is not allowed: ${column}`, 'COLUMN_NOT_ALLOWED');
  }
}

function selectedColumns(config: TableConfig, columns?: string): string[] {
  if (!columns || columns.trim() === '*') return [...config.columns].filter(column => column !== 'password_hash' && column !== 'reset_metadata');
  const selected = columns.split(',').map(column => column.trim()).filter(Boolean);
  if (!selected.length || selected.length > config.columns.length) throw new HttpError(400, 'Invalid columns selection', 'INVALID_COLUMNS');
  for (const column of selected) assertColumn(config, column);
  return selected.filter(column => column !== 'password_hash' && column !== 'reset_metadata');
}

function normalizeValue(config: TableConfig, column: string, value: unknown): unknown {
  if (config.json?.includes(column)) {
    if (typeof value === 'string') {
      try { JSON.parse(value); return value; } catch { throw new HttpError(400, `${column} must contain valid JSON`, 'INVALID_JSON_COLUMN'); }
    }
    return JSON.stringify(value ?? (column === 'custom_fields' ? {} : []));
  }
  if (config.booleans?.includes(column)) {
    if (value === true || value === 1) return 1;
    if (value === false || value === 0) return 0;
    throw new HttpError(400, `${column} must be a boolean`, 'INVALID_BOOLEAN');
  }
  if (value === undefined) return null;
  if (typeof value === 'object' && value !== null) throw new HttpError(400, `${column} must be a scalar value`, 'INVALID_VALUE');
  return value;
}

function decodeRow(config: TableConfig, row: Row): Row {
  const decoded = { ...row };
  for (const column of config.json || []) {
    if (typeof decoded[column] === 'string') {
      try { decoded[column] = JSON.parse(decoded[column] as string); } catch { decoded[column] = null; }
    }
  }
  for (const column of config.booleans || []) {
    if (decoded[column] !== null && decoded[column] !== undefined) decoded[column] = Boolean(decoded[column]);
  }
  return stripSecrets(decoded) || {};
}

/**
 * 个人报名的单位与队名统一显示「个人」（与 src/lib/teamNameRules.ts 的 PERSONAL_TEAM_NAME 一致）。
 *
 * 仅在读取层归一化，不改写数据库历史数据：
 *  - 个人报名账号以 username='ind_*' 且 password_hash='disabled$*' 标识；
 *  - 历史记录中形如「<姓名>（个人报名）」的单位/队名在返回给各端前统一替换为「个人」；
 *  - 正式参赛单位账号不受影响。
 */
export const PERSONAL_UNIT_NAME = '个人';
const PERSONAL_UNIT_TABLES: ReadonlySet<string> = new Set([
  'clubs', 'team_profiles', 'registrations', 'order_entries', 'order_book_entries', 'scorecard_entries',
]);

export async function normalizePersonalUnitNames(env: Env, tableName: TableName, rows: Row[]): Promise<Row[]> {
  if (!rows.length || !PERSONAL_UNIT_TABLES.has(tableName)) return rows;
  if (!rows.some(row => 'club_name' in row || 'team_name' in row)) return rows;
  const personal = await env.REGISTRATION_DB.prepare(
    `SELECT id FROM clubs WHERE substr(username,1,4)='ind_' AND substr(password_hash,1,9)='disabled$'`
  ).all<{ id: string }>();
  const ids = new Set((personal.results || []).map(row => String(row.id)));
  if (!ids.size) return rows;
  return rows.map(row => {
    if (!ids.has(String(row.club_id || row.id || ''))) return row;
    const out = { ...row };
    if ('club_name' in out) out.club_name = PERSONAL_UNIT_NAME;
    if ('team_name' in out) out.team_name = PERSONAL_UNIT_NAME;
    return out;
  });
}

function filtersSql(config: TableConfig, filters: QueryFilter[] = [], values: unknown[]): string[] {
  if (!Array.isArray(filters) || filters.length > 20) throw new HttpError(400, 'Too many filters', 'INVALID_FILTERS');
  const clauses: string[] = [];
  for (const filter of filters) {
    if (!filter || typeof filter !== 'object') throw new HttpError(400, 'Invalid filter', 'INVALID_FILTER');
    assertColumn(config, filter.column);
    if (filter.op === 'eq' || filter.op === 'neq' || filter.op === 'not_eq') {
      if (filter.value === null) clauses.push(`${filter.column} ${filter.op === 'eq' ? 'IS' : 'IS NOT'} NULL`);
      else {
        clauses.push(`${filter.column} ${filter.op === 'eq' ? '=' : '<>'} ?`);
        values.push(normalizeValue(config, filter.column, filter.value));
      }
    } else if (filter.op === 'in') {
      if (!Array.isArray(filter.value) || filter.value.length < 1 || filter.value.length > 100) {
        throw new HttpError(400, 'in filters require 1-100 values', 'INVALID_IN_FILTER');
      }
      clauses.push(`${filter.column} IN (${filter.value.map(() => '?').join(',')})`);
      for (const value of filter.value) values.push(normalizeValue(config, filter.column, value));
    } else if (filter.op === 'ilike') {
      if (typeof filter.value !== 'string' || filter.value.length > 256) throw new HttpError(400, 'ilike requires a short string', 'INVALID_ILIKE_FILTER');
      clauses.push(`LOWER(${filter.column}) LIKE LOWER(?)`);
      values.push(filter.value);
    } else {
      throw new HttpError(400, 'Filter operation is not allowed', 'FILTER_NOT_ALLOWED');
    }
  }
  return clauses;
}

function role(session: SessionPrincipal | null): 'public' | 'club' | 'admin' {
  return session?.role || 'public';
}

function authorize(config: TableConfig & { name: TableName }, action: DataQueryRequest['action'], session: SessionPrincipal | null): void {
  const actor = role(session);
  if (action !== 'select' && WORKFLOW_ONLY_WRITES.has(config.name)) {
    // 报名/出场顺序的「写入/更新」必须走专用 workflow（维护组别计数器等状态）。
    // 但「删除」是注销账号时的级联清理场景，豁免放行（club 受 ownership 限制只能删自己的）。
    if (!(action === 'delete' && session)) {
      throw new HttpError(403, 'This resource may only be changed through its dedicated workflow API', 'WORKFLOW_ENDPOINT_REQUIRED');
    }
  }
  if (actor === 'admin') return;
  if (action === 'select') {
    if (config.publicRead || (actor === 'club' && (config.clubRead || CLUB_TABLES.has(config.name)))) return;
    throw new HttpError(403, 'Read access denied', 'FORBIDDEN');
  }
  if (actor === 'public' && action === 'insert' && config.name === 'clubs') return;
  if (actor === 'club' && config.name === 'clubs' && action === 'insert') {
    throw new HttpError(403, 'Authenticated clubs cannot create additional club accounts', 'FORBIDDEN');
  }
  if (actor === 'club' && CLUB_TABLES.has(config.name)) return;
  throw new HttpError(403, 'Write access denied', 'FORBIDDEN');
}

function addOwnership(config: TableConfig & { name: TableName }, session: SessionPrincipal | null, clauses: string[], values: unknown[]): void {
  if (session?.role !== 'club' || !config.ownerColumn) return;
  clauses.push(`${config.ownerColumn} = ?`);
  values.push(session.userId);
}

function validateRequest(body: DataQueryRequest): void {
  if (!body || typeof body !== 'object' || !['select','insert','update','delete'].includes(body.action)) {
    throw new HttpError(400, 'Invalid query action', 'INVALID_ACTION');
  }
  if (body.order && (!Array.isArray(body.order) || body.order.length > 5)) throw new HttpError(400, 'Invalid order', 'INVALID_ORDER');
  if (body.limit !== undefined && (!Number.isInteger(body.limit) || body.limit < 0 || body.limit > MAX_ROWS)) {
    throw new HttpError(400, `limit must be between 0 and ${MAX_ROWS}`, 'INVALID_LIMIT');
  }
  if (body.offset !== undefined && (!Number.isInteger(body.offset) || body.offset < 0 || body.offset > MAX_OFFSET)) {
    throw new HttpError(400, `offset must be between 0 and ${MAX_OFFSET}`, 'INVALID_OFFSET');
  }
  if (body.single && body.single !== 'single' && body.single !== 'maybeSingle') throw new HttpError(400, 'Invalid single mode', 'INVALID_SINGLE');
  if (body.count && body.count !== 'exact') throw new HttpError(400, 'Only exact counts are supported', 'INVALID_COUNT');
  // columns 必须是逗号分隔字符串（与前端 QueryBuilder.select(columns) 一致）。
  // 缺失该校验时传入数组会在 selectedColumns() 里触发 columns.trim is not a
  // function，被兜底成 500 INTERNAL_ERROR，误导排查。
  if (body.columns !== undefined && typeof body.columns !== 'string') {
    throw new HttpError(400, 'columns must be a comma-separated string', 'INVALID_COLUMNS');
  }
}

/**
 * 运动员照片必填校验（服务端权威口径）。
 *
 * 前端「单个新增运动员」表单一直要求免冠照 + 身份证照，但批量导入、小程序、
 * 直接调用数据接口等路径绕过了前端校验，导致出现「照片全空也能入库」的队伍。
 * 因此把必填约束下沉到后端通用数据 API：俱乐部写入 athletes 时必须同时带两张照片。
 * 只校验 URL 形态（非空且指向本系统 athlete-avatars 对象路径），不额外读 R2，
 * 避免每次保存都产生 R2 请求；历史无照片记录由管理端补传，不自动删除。
 */
const ATHLETE_PHOTO_MARK = '/storage/athlete-avatars/object/';
export function isAthletePhotoUrl(value: unknown): boolean {
  return typeof value === 'string' && value.trim().includes(ATHLETE_PHOTO_MARK);
}
function assertAthletePhotos(row: Row): void {
  if (!isAthletePhotoUrl(row.avatar_url)) {
    throw new HttpError(400, 'Athlete avatar photo is required', 'PHOTO_REQUIRED');
  }
  if (!isAthletePhotoUrl(row.id_card_photo)) {
    throw new HttpError(400, 'Athlete ID card photo is required', 'PHOTO_REQUIRED');
  }
}

function writableRow(
  config: TableConfig & { name: TableName },
  input: Row,
  session: SessionPrincipal | null,
  isInsert: boolean,
): Row {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'Payload rows must be objects', 'INVALID_PAYLOAD');
  const output: Row = {};
  const actor = role(session);
  for (const [column, value] of Object.entries(input)) {
    assertColumn(config, column);
    if (SERVER_COLUMNS.has(column)) continue;
    if ((column === 'password_hash' || column === 'reset_metadata') && actor !== 'admin' && !(actor === 'public' && config.name === 'clubs' && column === 'password_hash')) {
      throw new HttpError(403, `Writing ${column} is not allowed`, 'SENSITIVE_COLUMN');
    }
    if (actor === 'club' && config.name === 'clubs' && ['username','password_hash','is_approved'].includes(column)) {
      throw new HttpError(403, `Writing ${column} is not allowed`, 'FORBIDDEN_COLUMN');
    }
    if (actor === 'public' && config.name === 'clubs' && !['username','password_hash','club_name','contact_name','phone','email','province','city'].includes(column)) {
      continue;
    }
    if (column === 'password_hash' && (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value))) {
      throw new HttpError(400, 'password_hash must be a 64-char SHA-256 hash', 'INVALID_PASSWORD_HASH');
    }
    output[column] = normalizeValue(config, column, value);
  }
  if (session?.role === 'club' && config.ownerColumn) output[config.ownerColumn] = session.userId;
  if (isInsert) {
    output.id = typeof input.id === 'string' && actor === 'admin' ? input.id : crypto.randomUUID();
    if (config.columns.includes('created_at')) output.created_at = new Date().toISOString();
    if (config.columns.includes('updated_at')) output.updated_at = new Date().toISOString();
    if (config.name === 'clubs' && actor === 'public') output.is_approved = 1;
  } else if (config.columns.includes('updated_at')) {
    output.updated_at = new Date().toISOString();
  }
  // 俱乐部写入运动员：新增必须两张照片齐全；更新若触及照片字段也不允许置空
  if (config.name === 'athletes' && actor === 'club') {
    if (isInsert) assertAthletePhotos(output);
    else {
      if ('avatar_url' in output && !isAthletePhotoUrl(output.avatar_url)) {
        throw new HttpError(400, 'Athlete avatar photo is required', 'PHOTO_REQUIRED');
      }
      if ('id_card_photo' in output && !isAthletePhotoUrl(output.id_card_photo)) {
        throw new HttpError(400, 'Athlete ID card photo is required', 'PHOTO_REQUIRED');
      }
    }
  }
  return output;
}

function requirePayload(body: DataQueryRequest): Row[] {
  const rows = Array.isArray(body.payload) ? body.payload : body.payload ? [body.payload] : [];
  if (!rows.length || rows.length > 200) throw new HttpError(400, 'payload must contain 1-200 rows', 'INVALID_PAYLOAD');
  return rows;
}

/**
 * 领队 / 教练员人数限报校验。
 *
 * 限报规则存在 limit_configs，scope = 'leader' | 'coach'，
 * target_id = competition_id（**赛事级**：管理员为整场比赛设置一次，对所有队伍生效）。
 * max_registrations 为 NULL 或 <= 0 表示不限。
 *
 * 计数口径：**按队伍独立计数** —— 规则是全局的，但每支队伍各自计算自己已有的人数。
 * 只在「新增」时校验；管理员可越过限报（与项目限报的管理员解锁语义一致）。
 */
async function assertPersonnelLimit(
  env: Env,
  config: TableConfig & { name: TableName },
  row: Row,
  session: SessionPrincipal | null,
): Promise<void> {
  if (config.name !== 'team_leaders' && config.name !== 'coaches') return;
  // 管理员不受限报约束
  if (session?.role === 'admin') return;

  const scope = config.name === 'team_leaders' ? 'leader' : 'coach';
  const teamProfileId = typeof row.team_profile_id === 'string' ? row.team_profile_id : '';
  const competitionId = typeof row.competition_id === 'string' ? row.competition_id : '';
  if (!teamProfileId || !competitionId) return;

  // 赛事级规则：target_id = competition_id
  const limit = await env.REGISTRATION_DB.prepare(
    'SELECT max_registrations FROM limit_configs WHERE competition_id = ? AND scope = ? AND target_id = ? LIMIT 1',
  ).bind(competitionId, scope, competitionId).first<Row>();
  const max = Number(limit?.max_registrations ?? 0);
  if (!max || max <= 0) return;

  // 计数按队伍独立：只统计本队该角色人数
  const table = config.name === 'team_leaders' ? 'team_leaders' : 'coaches';
  const countRow = await env.REGISTRATION_DB.prepare(
    `SELECT COUNT(*) AS total FROM ${table} WHERE competition_id = ? AND team_profile_id = ?`,
  ).bind(competitionId, teamProfileId).first<Row>();
  const current = Number(countRow?.total || 0);
  if (current >= max) {
    const label = config.name === 'team_leaders' ? '领队' : '教练员';
    throw new HttpError(
      400,
      `本队${label}人数已达上限（最多 ${max} 人），如需调整请联系赛事管理员`,
      'PERSONNEL_LIMIT_EXCEEDED',
    );
  }
}

async function validateOwnedReferences(
  env: Env,
  config: TableConfig & { name: TableName },
  row: Row,
  session: SessionPrincipal | null,
): Promise<void> {
  if (session?.role !== 'club') return;
  if (typeof row.team_profile_id === 'string' && row.team_profile_id) {
    const profile = await env.REGISTRATION_DB.prepare(
      'SELECT id, competition_id FROM team_profiles WHERE id = ? AND club_id = ? LIMIT 1',
    ).bind(row.team_profile_id, session.userId).first<Row>();
    if (!profile || (typeof row.competition_id === 'string' && profile.competition_id !== row.competition_id)) {
      throw new HttpError(403, 'The selected team profile does not belong to this club or competition', 'INVALID_OWNED_REFERENCE');
    }
  }
  if (config.name === 'registrations' && typeof row.coach_id === 'string' && row.coach_id) {
    const coach = await env.REGISTRATION_DB.prepare(
      'SELECT id, competition_id FROM coaches WHERE id = ? AND club_id = ? LIMIT 1',
    ).bind(row.coach_id, session.userId).first<Row>();
    if (!coach || (typeof row.competition_id === 'string' && coach.competition_id !== row.competition_id)) {
      throw new HttpError(403, 'The selected coach does not belong to this club or competition', 'INVALID_OWNED_REFERENCE');
    }
  }
}

async function selectRows(env: Env, config: TableConfig & { name: TableName }, body: DataQueryRequest, session: SessionPrincipal | null): Promise<{ data: unknown; count: number | null }> {
  const columns = selectedColumns(config, body.columns);
  const values: unknown[] = [];
  const clauses = filtersSql(config, body.filters, values);
  addOwnership(config, session, clauses, values);
  const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
  let count: number | null = null;
  if (body.count === 'exact') {
    const countRow = await env.REGISTRATION_DB.prepare(`SELECT COUNT(*) AS total FROM ${config.name}${where}`).bind(...values).first<Row>();
    count = Number(countRow?.total || 0);
  }
  if (body.head) return { data: null, count };
  let sql = `SELECT ${columns.join(', ')} FROM ${config.name}${where}`;
  if (body.order) {
    const terms = body.order.map(item => {
      assertColumn(config, item.column);
      if (typeof item.ascending !== 'boolean') throw new HttpError(400, 'ascending must be boolean', 'INVALID_ORDER');
      return `${item.column} ${item.ascending ? 'ASC' : 'DESC'}`;
    });
    if (terms.length) sql += ` ORDER BY ${terms.join(', ')}`;
  }
  const effectiveLimit = body.single ? 2 : (body.limit ?? MAX_ROWS);
  sql += ' LIMIT ?';
  // 分页：offset 必须配合 order 使用才有意义；无 order 时按 SQLite 默认顺序偏移。
  const effectiveOffset = body.single ? 0 : (body.offset ?? 0);
  if (effectiveOffset > 0) sql += ' OFFSET ?';
  const result = effectiveOffset > 0
    ? await env.REGISTRATION_DB.prepare(sql).bind(...values, effectiveLimit, effectiveOffset).all<Row>()
    : await env.REGISTRATION_DB.prepare(sql).bind(...values, effectiveLimit).all<Row>();
  const rows = await normalizePersonalUnitNames(env, config.name, (result.results || []).map(row => decodeRow(config, row)));
  if (body.single) {
    if (rows.length > 1) throw new HttpError(406, 'JSON object requested, multiple rows returned', 'PGRST116');
    if (!rows.length && body.single === 'single') throw new HttpError(406, 'JSON object requested, no rows returned', 'PGRST116');
    return { data: rows[0] || null, count };
  }
  return { data: rows, count };
}

async function insertRows(env: Env, config: TableConfig & { name: TableName }, body: DataQueryRequest, session: SessionPrincipal | null): Promise<unknown> {
  const rows = requirePayload(body).map(row => writableRow(config, row, session, true));
  for (const row of rows) {
    await validateOwnedReferences(env, config, row, session);
    await assertPersonnelLimit(env, config, row, session);
  }
  const statements = rows.map(row => {
    const columns = Object.keys(row);
    if (!columns.length) throw new HttpError(400, 'No writable columns', 'EMPTY_PAYLOAD');
    return env.REGISTRATION_DB.prepare(
      `INSERT INTO ${config.name} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) RETURNING *`,
    ).bind(...columns.map(column => row[column]));
  });
  const results = await env.REGISTRATION_DB.batch<Row>(statements);
  const inserted = results.flatMap(result => (result.results || []).map(item => decodeRow(config, item)));
  if (body.single) {
    if (inserted.length !== 1) throw new HttpError(406, 'Single row response expected', 'PGRST116');
    return inserted[0];
  }
  return inserted;
}

async function updateRows(env: Env, config: TableConfig & { name: TableName }, body: DataQueryRequest, session: SessionPrincipal | null): Promise<unknown> {
  if (Array.isArray(body.payload)) throw new HttpError(400, 'Update payload must be one object', 'INVALID_PAYLOAD');
  const payload = writableRow(config, (body.payload || {}) as Row, session, false);
  await validateOwnedReferences(env, config, payload, session);
  const columns = Object.keys(payload);
  if (!columns.length) throw new HttpError(400, 'No writable columns', 'EMPTY_PAYLOAD');
  const values = columns.map(column => payload[column]);
  const clauses = filtersSql(config, body.filters, values);
  addOwnership(config, session, clauses, values);
  if (!clauses.length) throw new HttpError(400, 'Updates require at least one filter', 'FILTER_REQUIRED');
  // 俱乐部更新历史无照片运动员时，即使本次只改姓名也必须补齐两张照片，
  // 堵住「先无照入库、再只改姓名」的绕过路径。
  if (config.name === 'athletes' && session?.role === 'club') {
    const checkValues: unknown[] = [];
    const checkClauses = filtersSql(config, body.filters, checkValues);
    addOwnership(config, session, checkClauses, checkValues);
    const existing = await env.REGISTRATION_DB.prepare(
      `SELECT avatar_url, id_card_photo FROM ${config.name} WHERE ${checkClauses.join(' AND ')} LIMIT 200`,
    ).bind(...checkValues).all<Row>();
    for (const row of existing.results || []) {
      assertAthletePhotos({
        avatar_url: 'avatar_url' in payload ? payload.avatar_url : row.avatar_url,
        id_card_photo: 'id_card_photo' in payload ? payload.id_card_photo : row.id_card_photo,
      });
    }
  }
  const result = await env.REGISTRATION_DB.prepare(
    `UPDATE ${config.name} SET ${columns.map(column => `${column} = ?`).join(', ')} WHERE ${clauses.join(' AND ')} RETURNING *`,
  ).bind(...values).all<Row>();
  const rows = (result.results || []).map(row => decodeRow(config, row));
  if (body.single) {
    if (rows.length !== 1 && (rows.length || body.single === 'single')) throw new HttpError(406, 'Single row response expected', 'PGRST116');
    return rows[0] || null;
  }
  return rows;
}

async function collectAthleteAvatarKeysBeforeDelete(env: Env, config: TableConfig & { name: TableName }, filterClauses: string[], filterValues: unknown[]): Promise<string[]> {
  if (config.name !== 'competitions' && config.name !== 'clubs') return [];
  const fkColumn = config.name === 'competitions' ? 'competition_id' : 'club_id';
  // 同时收集免冠照与身份证照；只取本桶内 key。limit 上限取 MAX_ROWS * 5 防爆。
  const sql = `SELECT avatar_url, id_card_photo FROM athletes WHERE ${fkColumn} IN (SELECT id FROM ${config.name} WHERE ${filterClauses.join(' AND ')}) AND (avatar_url IS NOT NULL OR id_card_photo IS NOT NULL) LIMIT 5000`;
  try {
    const result = await env.REGISTRATION_DB.prepare(sql).bind(...filterValues).all<Row>();
    return collectAthletePhotoKeys(result.results || []);
  } catch (err) {
    console.warn(`[db] failed to collect athlete photos for cascading delete (table=${config.name}):`, (err as Error)?.message || err);
    return [];
  }
}

/**
 * 过滤掉「删除后仍被其他运动员记录引用」的 R2 key。
 *
 * 背景（重要）：运动员照片在多赛事间通过「从往期导入」共享同一个 avatar_url。
 * 如果删除 A 赛事的运动员记录时无条件删掉 R2 对象，B 赛事里引用同一张图的记录
 * 就会立刻变成空图——这正是线上 54 名运动员头像集体丢失的原因。
 * 因此删除前必须确认该 key 在全库已无任何引用。
 */
async function filterStillReferencedPhotoKeys(env: Env, keys: readonly string[]): Promise<string[]> {
  if (!keys.length) return [];
  const rows = await env.REGISTRATION_DB.prepare(
    `SELECT avatar_url, id_card_photo FROM athletes WHERE avatar_url IS NOT NULL OR id_card_photo IS NOT NULL`,
  ).all<Row>();
  const stillUsed = new Set(collectAthletePhotoKeys(rows.results || []));
  return keys.filter((key) => !stillUsed.has(key));
}

async function deleteRows(env: Env, config: TableConfig & { name: TableName }, body: DataQueryRequest, session: SessionPrincipal | null, waitUntil?: WaitUntil): Promise<unknown> {
  const values: unknown[] = [];
  const clauses = filtersSql(config, body.filters, values);
  addOwnership(config, session, clauses, values);
  if (!clauses.length) throw new HttpError(400, 'Deletes require at least one filter', 'FILTER_REQUIRED');

  // 联动清理：competitions / clubs 表的删除会通过 ON DELETE CASCADE 带走 athletes，
  // 因此先在 DELETE 之前 SELECT 收集这些运动员的 avatar_url（仅取 athlete-avatars 桶内 key）。
  // athletes 表自身则可以直接从 RETURNING 行中提取。
  const cascadingKeys = await collectAthleteAvatarKeysBeforeDelete(env, config, clauses, [...values]);

  // 运动员删除前置校验：registration_athletes 的 FK 是 ON DELETE RESTRICT，
  // 已报名的运动员直接删会抛外键错误（用户看到的是晦涩的"引用的记录不存在或被使用"）。
  // 这里提前查出引用数，给出可操作的中文提示。
  if (config.name === 'athletes') {
    const refs = await env.REGISTRATION_DB.prepare(
      `SELECT COUNT(*) AS n FROM registration_athletes WHERE athlete_id IN (SELECT id FROM athletes WHERE ${clauses.join(' AND ')})`,
    ).bind(...values).first<{ n: number }>();
    if (refs && Number(refs.n) > 0) {
      throw new HttpError(
        422,
        `该运动员已报名 ${refs.n} 个项目，无法直接删除。请先在「我的报名」中删除相关报名后再试，或联系管理员处理`,
        'ATHLETE_HAS_REGISTRATIONS',
      );
    }
  }

  const result = await env.REGISTRATION_DB.prepare(
    `DELETE FROM ${config.name} WHERE ${clauses.join(' AND ')} RETURNING *`,
  ).bind(...values).all<Row>();
  const rows = (result.results || []).map(row => decodeRow(config, row));

  // 调度异步 R2 清理：不阻塞主请求，但确保在响应返回后执行。
  // 关键保护：只删除「删除后全库已无引用」的图片 key。
  // 照片在多赛事间通过「从往期导入」共享同一 URL，无条件删除会让其它赛事的记录变成空图。
  if (waitUntil && env.REGISTRATION_MEDIA) {
    if (config.name === 'athletes') {
      const candidateKeys = collectAthletePhotoKeys(rows);
      if (candidateKeys.length) {
        waitUntil((async () => {
          const removable = await filterStillReferencedPhotoKeys(env, candidateKeys);
          if (removable.length) await deleteR2ByKeys(env, removable);
        })());
      }
    } else if (cascadingKeys.length > 0) {
      waitUntil((async () => {
        const removable = await filterStillReferencedPhotoKeys(env, cascadingKeys);
        if (removable.length) await deleteR2ByKeys(env, removable);
      })());
    }
  }

  if (body.single) {
    if (rows.length !== 1 && (rows.length || body.single === 'single')) throw new HttpError(406, 'Single row response expected', 'PGRST116');
    return rows[0] || null;
  }
  return rows;
}

export async function executeDataQuery(
  env: Env,
  table: string,
  body: DataQueryRequest,
  session: SessionPrincipal | null,
  waitUntil?: WaitUntil,
): Promise<{ data: unknown; count: number | null }> {
  validateRequest(body);
  const config = tableConfig(table);
  authorize(config, body.action, session);
  if (body.action === 'select') return selectRows(env, config, body, session);
  if (ADMIN_ONLY_TABLES.has(config.name) && session?.role !== 'admin') throw new HttpError(403, 'Admin access required', 'FORBIDDEN');
  const data = body.action === 'insert'
    ? await insertRows(env, config, body, session)
    : body.action === 'update'
      ? await updateRows(env, config, body, session)
      : await deleteRows(env, config, body, session, waitUntil);
  const count = body.count === 'exact' ? (Array.isArray(data) ? data.length : data ? 1 : 0) : null;
  return { data, count };
}
