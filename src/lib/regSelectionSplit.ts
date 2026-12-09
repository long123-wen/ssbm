/**
 * 报名选人 → 报名记录的拆分规则（纯函数，便于单测）。
 *
 * 背景：个人项目以前一次只能选 1 人，导致 50+ 名队员 × 多个个人项目
 * 需要反复进出弹窗、逐个确认。现改为个人项目可一次多选，
 * 确认时自动拆成「一人一条记录」，与生产库现有数据结构完全一致
 * （个人项目本来就是一人一条 registrations 记录）。
 *
 * 集合项目（isIndividual === false）行为完全不变：多人装在同一条记录里。
 */

export interface SplitAthlete {
  athleteId: string;
  name: string;
}

export interface SplitTarget {
  eventId: string;
  eventName: string;
  groupId: string;
  groupName: string;
  /** 个人项目为 true；集合项目为 false */
  isIndividual: boolean;
  /** 自备音乐 R2 相对路径（项目开启 requires_music 时） */
  musicUrl?: string;
  /** 自备音乐原始文件名（仅用于界面展示） */
  musicFileName?: string;
}

export interface SplitRecord {
  athletes: SplitAthlete[];
  eventId: string;
  eventName: string;
  groupId: string;
  groupName: string;
  musicUrl?: string;
  musicFileName?: string;
}

/**
 * 把一次选人拆成一条或多条报名记录。
 * - 个人项目：每名队员一条独立记录
 * - 集合项目：所有队员装在同一条记录
 *
 * 自备音乐：同一份音乐会挂到本次拆分出的每一条记录上
 * （个人项目一人一条时，队伍自备的伴奏对每个人都适用）。
 */
export function splitSelection(target: SplitTarget, selected: SplitAthlete[]): SplitRecord[] {
  if (!selected.length) return [];
  const music = target.musicUrl ? { musicUrl: target.musicUrl, musicFileName: target.musicFileName } : {};
  if (target.isIndividual) {
    return selected.map(a => ({
      athletes: [a],
      eventId: target.eventId,
      eventName: target.eventName,
      groupId: target.groupId,
      groupName: target.groupName,
      ...music,
    }));
  }
  return [{
    athletes: selected,
    eventId: target.eventId,
    eventName: target.eventName,
    groupId: target.groupId,
    groupName: target.groupName,
    ...music,
  }];
}

/**
 * 个人项目一次最多可选人数。
 * 返回 0 表示不限（由配额校验自动把已达上限的队员禁选）。
 */
export function personalSelectionLimit(): number {
  return 0;
}

/**
 * 集合项目下，队员是否允许被选中。
 * 个人项目改为多选后，人数上限不再限制选择，只看「是否已在该项目填报过」
 * 与「个人项目配额是否已满」，这两个由调用方判断。
 */
export function canSelectMore(selectedCount: number, maxAthletes: number, isIndividual: boolean): boolean {
  if (isIndividual) return true;               // 个人项目不限人数
  return selectedCount < maxAthletes;           // 集合项目仍受 max_athletes 限制
}

/**
 * 混合组性别校验：需要至少一名男 + 一名女。
 * 返回 null 表示通过；否则返回中文错误提示。
 */
export function checkMixedGender(
  groupName: string,
  athletes: Array<{ name: string; gender: string }>,
): string | null {
  if (!groupName.includes('混合')) return null;
  const genders = new Set(athletes.map(a => a.gender));
  if (!genders.has('male') || !genders.has('female')) {
    return '混合组必须至少包含一名男运动员和一名女运动员，请调整队员';
  }
  return null;
}
