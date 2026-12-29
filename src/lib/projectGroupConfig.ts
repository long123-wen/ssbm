import type { CombinedGroupPreset } from './presets';

/** 单个待创建的分组任务（含该项目内的目标出场序号） */
export interface GroupCreateTask {
  eventId: string;
  preset: CombinedGroupPreset;
  orderIndex: number;
}

/** 多项目统一分组分配计划 */
export interface GroupAssignmentPlan {
  tasks: GroupCreateTask[];
  /** 因目标项目已有同名分组而跳过的次数 */
  skippedCount: number;
  /** 实际参与分配的项目数 */
  eventCount: number;
}

/**
 * 计算「多选项目 + 多选预设分组」的创建计划。
 * 按项目逐个去重：每个项目只创建自身尚不存在的分组，orderIndex 从该项目现有分组数续排。
 * 纯函数，不写库，便于单测验证。
 */
export function planGroupAssignment(
  eventIds: string[],
  presets: CombinedGroupPreset[],
  existingGroupNamesByEvent: Record<string, string[]>,
): GroupAssignmentPlan {
  const uniqueEventIds = [...new Set(eventIds.filter(Boolean))];
  const uniquePresets = [...new Map(presets.map((p) => [p.id, p])).values()];
  const tasks: GroupCreateTask[] = [];
  let skippedCount = 0;

  for (const eventId of uniqueEventIds) {
    const existing = new Set(existingGroupNamesByEvent[eventId] || []);
    let orderIndex = (existingGroupNamesByEvent[eventId] || []).length;
    for (const preset of uniquePresets) {
      if (existing.has(preset.name)) {
        skippedCount += 1;
        continue;
      }
      tasks.push({ eventId, preset, orderIndex: orderIndex++ });
      existing.add(preset.name);
    }
  }

  return { tasks, skippedCount, eventCount: uniqueEventIds.length };
}

/** 判断所选预设分组是否混入了与当前命名体系冲突的分组 */
export function findNamingSystemConflicts(
  presets: CombinedGroupPreset[],
  activeNamingSystem: string | null,
): CombinedGroupPreset[] {
  if (!activeNamingSystem) return [];
  return presets.filter(
    (g) => g.namingSystem !== 'common' && g.namingSystem !== activeNamingSystem,
  );
}

/** 统计每个预设分组已覆盖的已选项目数量（用于「已添加 / 部分已添加」提示） */
export function coverageByPreset(
  eventIds: string[],
  presets: CombinedGroupPreset[],
  existingGroupNamesByEvent: Record<string, string[]>,
): Record<string, number> {
  const uniqueEventIds = [...new Set(eventIds.filter(Boolean))];
  const result: Record<string, number> = {};
  for (const preset of presets) {
    result[preset.id] = uniqueEventIds.filter((eventId) =>
      (existingGroupNamesByEvent[eventId] || []).includes(preset.name),
    ).length;
  }
  return result;
}
