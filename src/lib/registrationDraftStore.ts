/**
 * 报名草稿云端存储。
 *
 * 每个「俱乐部 + 赛事 + 队伍」一份草稿，俱乐部账号登录后可跨浏览器/跨设备续填。
 * 草稿与主报名数据分离：只有点了「提交」才会写入 registrations；
 * 这里只保存尚未提交的项目清单，不影响任何已提交数据。
 */
import { supabase, TABLES } from '@/lib/supabase';

export interface DraftItem {
  athletes: { athleteId: string; name: string }[];
  eventId: string;
  eventName: string;
  groupId: string;
  groupName: string;
  /** 自备音乐 R2 相对路径（项目开启 requires_music 时） */
  musicUrl?: string;
  /** 自备音乐原始文件名（仅界面展示） */
  musicFileName?: string;
}

export const registrationDraftStore = {
  /** 读取草稿；无记录返回空数组 */
  async get(competitionId: string, teamProfileId: string): Promise<DraftItem[]> {
    if (!competitionId) return [];
    const { data, error } = await supabase
      .from(TABLES.registration_drafts)
      .select('items')
      .eq('competition_id', competitionId)
      .eq('team_profile_id', teamProfileId || '')
      .maybeSingle();
    if (error) throw new Error(error.message || '读取草稿失败');
    const items = data && (data as { items?: unknown }).items;
    return Array.isArray(items) ? items as DraftItem[] : [];
  },

  /** 保存（或更新）草稿；空清单会删除云端记录，避免残留 */
  async save(competitionId: string, teamProfileId: string, items: DraftItem[]): Promise<void> {
    if (!competitionId) return;
    const scope = teamProfileId || '';
    if (!items.length) {
      const { error } = await supabase
        .from(TABLES.registration_drafts)
        .delete()
        .eq('competition_id', competitionId)
        .eq('team_profile_id', scope);
      if (error) throw new Error(error.message || '清除草稿失败');
      return;
    }
    const { data: existing, error: readError } = await supabase
      .from(TABLES.registration_drafts)
      .select('id')
      .eq('competition_id', competitionId)
      .eq('team_profile_id', scope)
      .maybeSingle();
    if (readError) throw new Error(readError.message || '读取草稿失败');
    if (existing) {
      const { error } = await supabase
        .from(TABLES.registration_drafts)
        .update({ items })
        .eq('competition_id', competitionId)
        .eq('team_profile_id', scope);
      if (error) throw new Error(error.message || '保存草稿失败');
    } else {
      const { error } = await supabase
        .from(TABLES.registration_drafts)
        .insert({ competition_id: competitionId, team_profile_id: scope, items });
      if (error) throw new Error(error.message || '保存草稿失败');
    }
  },

  /** 清空草稿（提交成功后调用） */
  async clear(competitionId: string, teamProfileId: string): Promise<void> {
    await this.save(competitionId, teamProfileId, []);
  },
};
