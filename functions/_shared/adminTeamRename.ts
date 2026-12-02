/**
 * 管理端：批量规范化参赛队伍名称。
 *
 * 背景：本次赛事通知不到位，很多个人报名的队伍把队名填成了自己姓名（或随手乱填），
 * 出场顺序需要统一成规范格式。队名存在 team_profiles.team_name，
 * 出场顺序页实时读取该表，因此改完立即生效，无需重新生成出场顺序。
 *
 * 安全约束：
 *  - 仅 admin 可调用
 *  - 只能改本赛事内的队伍
 *  - 一次最多 300 条，超出分批
 *  - 逐条 UPDATE 走同一事务（batch），失败整体回滚
 *  - 写审计日志，记录改前改后
 */
import type { Env, SessionPrincipal } from './types';
import { HttpError, readJson } from './http';
import { audit } from './auth';

const MAX_ITEMS = 300;
const MAX_NAME_LENGTH = 120;

interface RenameItem {
  id: string;
  teamName: string;
}

export async function adminBatchRenameTeams(
  request: Request,
  env: Env,
  actor: SessionPrincipal,
  requestId: string,
): Promise<{ status: number; data: unknown }> {
  if (actor.role !== 'admin') throw new HttpError(403, 'Admin access required', 'FORBIDDEN');

  const body = await readJson<Record<string, unknown>>(request, 128 * 1024);
  const competitionId = typeof body.competitionId === 'string' ? body.competitionId.trim() : '';
  if (!competitionId) throw new HttpError(422, 'competitionId is required', 'INVALID_FIELD');

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length) throw new HttpError(422, 'items is required', 'INVALID_FIELD');
  if (rawItems.length > MAX_ITEMS) {
    throw new HttpError(422, `at most ${MAX_ITEMS} items per request`, 'INVALID_FIELD');
  }

  // ---- 校验入参 ----
  const items: RenameItem[] = [];
  const seen = new Set<string>();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') throw new HttpError(422, 'Each item must be an object', 'INVALID_FIELD');
    const row = raw as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    const teamName = typeof row.teamName === 'string' ? row.teamName.trim() : '';
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      throw new HttpError(422, `Invalid team id: ${id.slice(0, 40)}`, 'INVALID_FIELD');
    }
    if (!teamName) throw new HttpError(422, `Team name is required for ${id}`, 'INVALID_FIELD');
    if (teamName.length > MAX_NAME_LENGTH) {
      throw new HttpError(422, `Team name too long (max ${MAX_NAME_LENGTH})`, 'INVALID_FIELD');
    }
    if (seen.has(id)) throw new HttpError(422, `Duplicate team id: ${id}`, 'INVALID_FIELD');
    seen.add(id);
    items.push({ id, teamName });
  }

  // ---- 确认这些队伍都属于本赛事，且记录改前名称 ----
  const placeholders = items.map(() => '?').join(',');
  const existing = await env.REGISTRATION_DB.prepare(
    `SELECT id, team_name FROM team_profiles WHERE competition_id = ? AND id IN (${placeholders})`,
  ).bind(competitionId, ...items.map(i => i.id)).all<{ id: string; team_name: string }>();
  const existingMap = new Map((existing.results || []).map(r => [String(r.id), String(r.team_name ?? '')]));
  const missing = items.filter(i => !existingMap.has(i.id)).map(i => i.id);
  if (missing.length) {
    throw new HttpError(422, `Teams not found in this competition: ${missing.length}`, 'INVALID_FIELD');
  }

  // ---- 写入（单事务，失败整体回滚）----
  const now = new Date().toISOString();
  const statements = items.map(item => env.REGISTRATION_DB.prepare(
    `UPDATE team_profiles SET team_name = ?, updated_at = ? WHERE id = ? AND competition_id = ?`,
  ).bind(item.teamName, now, item.id, competitionId));

  await env.REGISTRATION_DB.batch(statements);

  // ---- 审计 ----
  const changes = items.map(item => ({
    id: item.id,
    before: existingMap.get(item.id) ?? '',
    after: item.teamName,
  }));
  await audit(env, requestId, request, actor, 'admin.teams.batch_rename', 'team_profiles', competitionId, {
    count: changes.length,
    changes: changes.slice(0, 200),
  });

  const data = {
    competitionId,
    updated: changes.length,
    changed: changes.filter(c => c.before !== c.after).length,
  };
  return { status: 200, data };
}
