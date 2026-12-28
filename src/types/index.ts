// ========================
// 核心数据类型定义
// ========================

export type Gender = 'male' | 'female' | 'mixed';
export type GroupType = 'gender' | 'age' | 'level' | 'team';
export type RegistrationStatus = 'draft' | 'open' | 'closed' | 'completed';
export type UserRole = 'admin' | 'organizer' | 'club';

// ---- 管理员账号 ----
export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  mustResetPassword?: boolean;
  createdAt: string;
  updatedAt: string;
}

// ---- 赛事 ----
export interface Competition {
  id: string;
  name: string;
  subtitle?: string;
  venue: string;
  startDate: string;
  endDate: string;
  registrationDeadline: string;
  /** 自助修改截止时间：此时间前俱乐部可自行取消/增删/更改报名项目，无需管理员解锁 */
  selfEditDeadline?: string;
  status: RegistrationStatus;
  description?: string;
  logoUrl?: string;
  /** 竞赛规程 PDF（R2 相对路径，管理员上传；未上传为空） */
  regulationPdfUrl?: string;
  maxIndividualEvents?: number;  // 每名运动员个人项目限报项数（未设置则不限）
  maxTeamEvents?: number;        // 每名运动员集体项目限报项数（未设置则不限）
  forceOpen?: boolean;           // 管理端「特殊情况强制开放」：跳过截止时间校验
  liabilityRequired?: boolean;   // 是否需要线上签署责任书（默认 true；false 时前端不卡、后端不校验）
  createdAt: string;
  updatedAt: string;
}

/** 系统首页轮播图（全系统通用，不区分具体赛事；未配置时回退赛事信息卡） */
export interface CompetitionBanner {
  id: string;
  /** 兼容旧表非空列，新增轮播统一写 'global'，业务不再按赛事区分 */
  competitionId: string;
  imageUrl: string;
  title: string;
  subtitle: string;
  sortOrder: number;
  isEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

// ---- 项目 ----
export interface Event {
  id: string;
  competitionId: string;
  name: string;
  code: string;           // 项目编码，如 SR001
  category: string;       // 单绳/车轮/交互绳等
  description?: string;
  maxAthletes: number;    // 每队最多参赛人数
  /** 每队最少参赛人数（0 或不填 = 不限制）。集体套路类项目有下限，如 6-12 人 / 9-18 人 */
  minAthletes?: number;
  isIndividual: boolean;  // 是否单人项目（true=必须严格匹配组别，false=可跨低年龄组）
  orderIndex: number;     // 出场序号
  createdAt: string;
}

// ---- 分组 ----
export interface EventGroup {
  id: string;
  eventId: string;
  name: string;           // 如 男子组 / 甲组 / 小学组
  type: GroupType;
  gender?: Gender;
  ageMin?: number;
  ageMax?: number;
  maxRegistrations?: number; // 每组限报数量（已废弃，限报统一由 limit_configs 管理；不传时数据库 DEFAULT 20）
  currentCount: number;     // 当前报名数
  orderIndex: number;
}

/** 队伍 × 项目 × 组别 组合限报（迁移 0020） */
export interface TeamEventLimit {
  id: string;
  competitionId: string;
  /** 队伍身份：team_profile_id（优先）或 club_id */
  teamKey: string;
  eventId: string;
  /** 个人项目=具体组别ID；集体项目='' 表示整个项目按队次限 */
  groupId: string;
  maxRegistrations: number;
  createdAt: string;
  updatedAt: string;
}

// ---- 俱乐部/学校账号 ----
export interface ClubAccount {
  id: string;
  username: string;
  clubName: string;
  contactName: string;
  phone: string;
  email?: string;
  province?: string;
  city?: string;
  createdAt: string;
  isApproved: boolean;
}

// ---- 领队 ----
export interface TeamLeader {
  id: string;
  clubId: string;
  competitionId?: string;  // 所属赛事
  teamProfileId?: string;  // 所属队伍（可选，用于多队伍数据隔离）
  clubName?: string;
  name: string;
  phone: string;
  position: string;   // 职位（必填）
}

// ---- 教练员 ----
export interface Coach {
  id: string;
  clubId: string;
  competitionId?: string;  // 所属赛事
  teamProfileId?: string;  // 所属队伍（可选，用于多队伍数据隔离）
  clubName?: string;
  name: string;
  phone: string;
}

// ---- 运动员 ----
export interface Athlete {
  id: string;
  clubId: string;
  competitionId?: string;  // 所属赛事（运动员首次创建时的赛事）
  teamProfileId?: string;  // 所属队伍（可选，用于多队伍数据隔离）
  clubName?: string;
  name: string;
  gender: Gender;
  birthDate: string;
  idCard: string;          // 身份证号（必填）
  avatarUrl?: string;      // 运动员照片URL或base64
  idCardPhoto?: string;    // 身份证照片（敏感，需登录访问）
}

// ---- 报名记录 ----
export interface Registration {
  id: string;
  competitionId: string;
  clubId: string;
  teamProfileId?: string;  // 所属队伍（可选，用于多队伍数据隔离）
  clubName: string;
  eventId: string;
  eventName: string;
  groupId: string;
  groupName: string;
  athletes: { athleteId: string; name: string }[];
  coachId?: string | null;
  coachName?: string;
  status: 'pending' | 'confirmed' | 'rejected';
  rejectReason?: string;   // 拒绝原因（管理员填写）
  startOrder?: number;     // 出场顺序
  bibNumber?: string;      // 号码布
  editUnlocked?: boolean;  // 管理员已允许该队伍修改报名清单
  editUnlockedAt?: string;
  createdAt: string;
  updatedAt: string;
}

// ---- 出场顺序条目 ----
export interface OrderEntry {
  id: string;
  competitionId: string;
  eventId: string;
  eventName: string;
  groupId: string;
  groupName: string;
  startOrder: number;              // 全局顺序号（兼容旧数据）
  sessionLabel: string;            // 场次号-场地号，如 "1-1", "2-3"
  sessionNumber: number;           // 场次号
  venueNumber: number;             // 场地号
  bibNumber: string;
  clubId: string;                  // 注册账号ID
  clubName: string;
  athletes: string[];
  coachName?: string;
}

// ---- 限报人数配置 ----
export interface LimitConfig {
  id: string;
  competitionId: string;      // 所属赛事
  /** 维度类型：team 每队 / event 项目 / group 组别 / leader 领队人数 / coach 教练员人数 */
  scope: 'team' | 'event' | 'group' | 'leader' | 'coach';
  /** 目标ID：team=teamProfileId, event=eventId, group=groupId, leader/coach=competitionId（赛事级） */
  targetId: string;
  /** 最大报名人数上限（null 或 0 表示不限制） */
  maxRegistrations: number | null;
  /** 当前已报名人数（运行时计算） */
  currentCount?: number;
  createdAt: string;
  updatedAt: string;
}

// ---- 队伍资料（报名端 — 每俱乐部每赛事唯一） ----
export interface TeamProfile {
  id: string;
  clubId: string;
  competitionId: string;
  teamName: string;       // 队伍名称
  slogan?: string;         // 队伍口号
  logoUrl?: string;        // 队徽图片URL
  maxAthletes?: number;    // 队伍最大报名运动员人数（null 或 0 表示不限制）
  createdAt: string;
  updatedAt: string;
}

// ---- 责任书签署记录（队伍级，每队每赛事一份） ----
export interface LiabilityAgreement {
  id: string;
  clubId: string;
  competitionId: string;
  teamProfileId: string;
  signerName: string;       // 签署人（领队/教练）
  signerRole: string;       // 签署人身份：leader / coach / representative
  agreementVersion: string; // 责任书文本版本
  signedAt: string;
  createdAt: string;
  updatedAt: string;
}

// ---- 统计数据 ----
export interface CompetitionStats {
  totalClubs: number;
  totalAthletes: number;
  totalRegistrations: number;
  eventBreakdown: { eventName: string; count: number }[];
}
