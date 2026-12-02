/**
 * 队名规范化规则引擎（管理端批量改队名用）。
 *
 * 背景：本次赛事通知不到位，很多个人报名的队伍把队名填成了自己姓名（或随手乱填）。
 * 个人报名在队名列显示成一串人名，和集体队伍混在一起看不出来。
 * 这里把「个人报名队伍」的队名统一改成「个人」两个字，一眼就能区分个人赛与集体赛。
 *
 * 识别个人报名队伍的判据（组合判断，尽量不误伤正式队伍）：
 *   1) 该队只报名 1 名运动员（去重后）；
 *   2) 队名里包含这名运动员的姓名。
 * 命中即视为个人报名队伍。
 */

/** 个人报名队伍统一使用的队名 */
export const PERSONAL_TEAM_NAME = '个人';

export interface TeamRenameCandidate {
  teamId: string;
  clubId: string;
  /** 俱乐部（账号）名 */
  clubName: string;
  /** 当前队名 */
  teamName: string;
  /** 该队报名的运动员姓名 */
  athleteNames: string[];
  /** 该队报名人次（同一运动员可能报多个项目） */
  registrationCount: number;
  /** 运动员去重人数 */
  athleteCount: number;
  /** 是否被判定为「个人报名」 */
  isPersonal: boolean;
  /** 建议的新队名 */
  suggestedName: string;
  /** 判定理由（给管理员看） */
  reason: string;
}

/** 机构关键词：出现这些词基本是正式队伍，不当作个人报名 */
const ORG_KEYWORDS = [
  '小学', '中学', '幼儿园', '学院', '学校', '校区', '分校', '中心',
  '教育', '培训', '基地', '少年宫', '体校', '运动', '俱乐部',
  '一班', '二班', '三班', '四班', '五班', '六班', '七班', '八班', '九班', '十班',
  '年级', '班', '社', '组', '队', '号',
];

/** 判断一个字符串是否像人名（2-4 个汉字，且不含机构关键词） */
export function looksLikePersonName(text: string): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;
  if (!/^[一-龥·]{2,4}$/.test(trimmed)) return false;
  if (ORG_KEYWORDS.some(k => trimmed.includes(k))) return false;
  return true;
}

/** 队名是否含机构关键词 */
export function containsOrgKeyword(text: string): boolean {
  const trimmed = (text || '').trim();
  return ORG_KEYWORDS.some(k => trimmed.includes(k));
}

/**
 * 判定是否为「个人报名队伍」，并给出建议新名。
 *
 * 建议命名规则：
 *  - 个人报名队伍（只报 1 人且队名含该人姓名）→ 建议改成「个人」两个字；
 *  - 正式队伍 → 不做自动建议（保持原样，管理员可手动改）。
 */
export function analyzeTeam(input: {
  teamId: string;
  clubId: string;
  clubName: string;
  teamName: string;
  athleteNames: string[];
  registrationCount: number;
}): TeamRenameCandidate {
  const { clubId, clubName, teamName, athleteNames, registrationCount } = input;
  const uniqueNames = Array.from(new Set(athleteNames.filter(Boolean)));
  const athleteCount = uniqueNames.length;

  const containsAthleteName = uniqueNames.some(n => teamName.includes(n));
  // 队名已经是「个人」也算个人报名（管理员可能已手动改过一次）
  const alreadyPersonalName = teamName.trim() === PERSONAL_TEAM_NAME;
  const isPersonal = athleteCount === 1 && (containsAthleteName || alreadyPersonalName);

  let suggestedName = teamName;
  let reason = '';

  if (isPersonal) {
    const personName = uniqueNames[0];
    if (teamName.trim() === PERSONAL_TEAM_NAME) {
      suggestedName = teamName;
      reason = `已是「个人」（${personName}），无需修改`;
    } else {
      suggestedName = PERSONAL_TEAM_NAME;
      reason = `个人报名队伍（${personName}），建议改为「个人」`;
    }
  } else if (athleteCount === 0) {
    suggestedName = teamName;
    reason = '无报名记录，保持不变';
  } else {
    suggestedName = teamName;
    reason = containsOrgKeyword(teamName)
      ? `正式队伍（${athleteCount} 人），保持不变`
      : `${athleteCount} 人队伍，未识别为个人报名，保持不变`;
  }

  return {
    teamId: input.teamId,
    clubId,
    clubName,
    teamName,
    athleteNames: uniqueNames,
    registrationCount,
    athleteCount,
    isPersonal,
    suggestedName,
    reason,
  };
}

/**
 * 批量生成建议改名列表：只输出「建议名 != 当前名」的项。
 */
export function buildRenamePlan(candidates: TeamRenameCandidate[]): TeamRenameCandidate[] {
  return candidates.filter(c => c.suggestedName.trim() !== c.teamName.trim() && c.suggestedName.trim().length > 0);
}

/** 生成预览用的差异描述 */
export function describeChange(c: TeamRenameCandidate): string {
  return `${c.teamName} → ${c.suggestedName}`;
}
