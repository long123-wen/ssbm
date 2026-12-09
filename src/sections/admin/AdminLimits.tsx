import { useState, useEffect, useMemo } from 'react';
import { Save, AlertTriangle, Shield, Users, Flag, Layers, Loader2, UserCheck, Trash2, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import {
  teamEventLimitStore, eventStore, groupStore, registrationStore, competitionStore, teamProfileStore,
} from '@/lib/store';
import type { TeamProfile, Event, EventGroup, TeamEventLimit } from '@/types';

interface Props { competitionId: string }

export default function AdminLimits({ competitionId }: Props) {
  const [loading, setLoading] = useState(true);
  const [teams, setTeams] = useState<TeamProfile[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [allGroups, setAllGroups] = useState<EventGroup[]>([]);
  const [limits, setLimits] = useState<TeamEventLimit[]>([]);
  const [regs, setRegs] = useState<any[]>([]);

  // 每人限报项数（赛事级配置）
  const [perPersonForm, setPerPersonForm] = useState({ maxIndividualEvents: undefined as number | undefined, maxTeamEvents: undefined as number | undefined });
  const [savingPerPerson, setSavingPerPerson] = useState(false);

  // 组合限报表单
  const [selTeam, setSelTeam] = useState('');
  const [selEvent, setSelEvent] = useState('');
  const [selGroup, setSelGroup] = useState('');
  const [limitValue, setLimitValue] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingCombo, setSavingCombo] = useState(false);

  const reload = async () => {
    const [newLimits] = await Promise.all([teamEventLimitStore.getByCompetition(competitionId)]);
    setLimits(newLimits);
  };

  useEffect(() => {
    setLoading(true);
    Promise.all([
      eventStore.getByCompetition(competitionId),
      (async () => {
        const evs = await eventStore.getByCompetition(competitionId);
        const allGrps = await Promise.all(evs.map(ev => groupStore.getByEvent(ev.id)));
        return allGrps.flat();
      })(),
      teamEventLimitStore.getByCompetition(competitionId),
      registrationStore.getByCompetition(competitionId),
      competitionStore.getById(competitionId),
      teamProfileStore.getByCompetition(competitionId),
    ]).then(([ev, grps, tls, rs, c, tps]) => {
      setEvents(ev.sort((a, b) => a.orderIndex - b.orderIndex));
      setAllGroups(grps);
      setLimits(tls);
      setRegs(rs);
      setTeams(tps);
      if (c) {
        setPerPersonForm({ maxIndividualEvents: c.maxIndividualEvents, maxTeamEvents: c.maxTeamEvents });
      }
      setLoading(false);
    }).catch(err => {
      console.error('[AdminLimits]', err);
      setLoading(false);
    });
  }, [competitionId]);

  // 队伍列表：team_event_limits 的 team_key 口径 = COALESCE(NULLIF(team_profile_id,''), club_id)
  // 主来源是本赛事队伍资料表（tp.id = teamProfileId）；历史报名无 teamProfileId 时用 clubId 补充。
  const teamOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const tp of teams) if (tp.id) map.set(tp.id, tp.teamName || tp.id);
    for (const r of regs) {
      const key = r.teamProfileId || r.clubId;
      if (!key) continue;
      const name = r.teamName || (r.teamProfileId ? r.clubName : r.clubName) || key;
      if (!map.has(key)) map.set(key, name);
    }
    for (const l of limits) if (!map.has(l.teamKey)) map.set(l.teamKey, l.teamKey);
    return [...map.entries()].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  }, [regs, limits, teams]);

  const selEventObj = events.find(e => e.id === selEvent);
  const isTeamEvent = (ev?: Event): boolean => !!ev && (ev.isIndividual === false || Number(ev.maxAthletes) > 1);
  const eventGroups = allGroups.filter(g => g.eventId === selEvent);
  const unit = isTeamEvent(selEventObj) ? '队次' : '人';

  // 当前已报数量（口径与后端触发器一致）
  const comboCount = (teamKey: string, eventId: string, groupId: string): number => {
    return regs.filter(r => {
      if (r.status !== 'pending' && r.status !== 'confirmed') return false;
      if ((r.teamProfileId || r.clubId) !== teamKey) return false;
      if (r.eventId !== eventId) return false;
      if (groupId && r.groupId !== groupId) return false;
      return true;
    }).length;
  };

  const selExisting = limits.find(l =>
    l.teamKey === selTeam && l.eventId === selEvent && l.groupId === (isTeamEvent(selEventObj) ? '' : selGroup)
  );

  const resetForm = () => {
    setSelTeam(''); setSelEvent(''); setSelGroup(''); setLimitValue(''); setEditingId(null);
  };

  const onSelectEvent = (eventId: string) => {
    setSelEvent(eventId);
    setSelGroup('');
    const ev = events.find(e => e.id === eventId);
    // 集体项目 groupId 固定为空，切换项目时即可定位已有配置；个人项目等选完组别再定位
    if (isTeamEvent(ev)) {
      const existing = limits.find(l => l.teamKey === selTeam && l.eventId === eventId && l.groupId === '');
      setLimitValue(existing ? String(existing.maxRegistrations) : '');
      setEditingId(existing?.id ?? null);
    } else {
      setLimitValue('');
      setEditingId(null);
    }
  };

  const onSelectGroup = (groupId: string) => {
    setSelGroup(groupId);
    const existing = limits.find(l =>
      l.teamKey === selTeam && l.eventId === selEvent && l.groupId === groupId
    );
    if (existing) {
      setLimitValue(String(existing.maxRegistrations));
      setEditingId(existing.id);
    } else {
      setLimitValue('');
      setEditingId(null);
    }
  };

  const saveCombo = async () => {
    if (!selTeam || !selEvent) { toast.error('请选择队伍和项目'); return; }
    const teamEvent = isTeamEvent(selEventObj);
    const groupId = teamEvent ? '' : selGroup;
    if (!teamEvent && !selGroup) { toast.error('个人项目请选择组别'); return; }
    const max = Number(limitValue);
    if (!Number.isInteger(max) || max <= 0) { toast.error('请填写大于 0 的整数上限'); return; }
    setSavingCombo(true);
    try {
      await teamEventLimitStore.set(competitionId, selTeam, selEvent, groupId, max);
      await reload();
      toast.success(editingId ? '组合限报已更新' : '组合限报已保存');
      resetForm();
    } catch (e: any) {
      toast.error('保存失败：' + (e.message || '未知错误'));
    } finally {
      setSavingCombo(false);
    }
  };

  const editCombo = (l: TeamEventLimit) => {
    setSelTeam(l.teamKey);
    setSelEvent(l.eventId);
    setSelGroup(l.groupId);
    setLimitValue(String(l.maxRegistrations));
    setEditingId(l.id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const removeCombo = async (l: TeamEventLimit) => {
    setSavingCombo(true);
    try {
      await teamEventLimitStore.remove(l.id, competitionId);
      await reload();
      if (editingId === l.id) resetForm();
      toast.success('已取消该组合限报');
    } catch (e: any) {
      toast.error('操作失败：' + (e.message || '未知错误'));
    } finally {
      setSavingCombo(false);
    }
  };

  const savePerPersonLimits = async () => {
    setSavingPerPerson(true);
    try {
      await competitionStore.update(competitionId, {
        maxIndividualEvents: perPersonForm.maxIndividualEvents ?? (null as any),
        maxTeamEvents: perPersonForm.maxTeamEvents ?? (null as any),
      });
      toast.success('每人限报项数已保存');
    } catch (e: any) {
      toast.error('保存失败：' + (e.message || '未知错误'));
    } finally {
      setSavingPerPerson(false);
    }
  };

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-orange-100 flex items-center justify-center">
          <Shield className="w-4 h-4 text-orange-600" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-slate-800">限报人数配置</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            每人限报项数（赛事级） + 队伍×项目×组别组合限报（队伍之间互不影响）
          </p>
        </div>
      </div>

      {/* === 每人限报项数（赛事级配置） === */}
      <Card className="border-purple-200 bg-purple-50/30">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 rounded bg-purple-100 flex items-center justify-center">
              <UserCheck className="w-3 h-3 text-purple-600" />
            </div>
            <span className="text-sm font-semibold text-slate-700">每人限报项数</span>
            <span className="text-xs text-slate-400">留空或填0表示不限制</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label className="text-xs text-slate-500">个人项目限报项数</Label>
              <Input
                className="mt-1"
                type="number"
                min={0}
                placeholder="不限制"
                value={perPersonForm.maxIndividualEvents ?? ''}
                onChange={e => {
                  const v = e.target.value;
                  setPerPersonForm(p => ({ ...p, maxIndividualEvents: v === '' ? undefined : Number(v) }));
                }}
              />
              <p className="text-[10px] text-slate-400 mt-1">每名运动员最多报几项个人项目</p>
            </div>
            <div>
              <Label className="text-xs text-slate-500">集体项目限报项数</Label>
              <Input
                className="mt-1"
                type="number"
                min={0}
                placeholder="不限制"
                value={perPersonForm.maxTeamEvents ?? ''}
                onChange={e => {
                  const v = e.target.value;
                  setPerPersonForm(p => ({ ...p, maxTeamEvents: v === '' ? undefined : Number(v) }));
                }}
              />
              <p className="text-[10px] text-slate-400 mt-1">每名运动员最多报几项集体项目</p>
            </div>
          </div>
          <div className="flex justify-end pt-2 border-t border-purple-100/50">
            <Button size="sm" onClick={savePerPersonLimits} disabled={savingPerPerson} className="gap-1.5 bg-purple-600 hover:bg-purple-700">
              <Save className="w-3.5 h-3.5" />
              {savingPerPerson ? '保存中...' : '保存限报设置'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* === 队伍×项目×组别 组合限报 === */}
      <div>
        <h3 className="text-sm font-semibold text-slate-700 mb-1 flex items-center gap-2">
          <Layers className="w-4 h-4 text-blue-500" /> 队伍 × 项目 × 组别 组合限报
        </h3>
        <p className="text-xs text-slate-400 mb-3">
          个人项目：设置「某队伍在某项目某组别最多几人」；集体项目：设置「某队伍在某项目最多几队次」。<strong className="text-slate-600">各队伍之间互不影响</strong>。
        </p>

        <Card className="border-blue-200">
          <CardContent className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <Label className="text-xs text-slate-500">队伍 <span className="text-red-500">*</span></Label>
                <select
                  className="mt-1 w-full h-9 rounded-md border border-slate-200 bg-white text-sm px-2 text-slate-700"
                  value={selTeam}
                  onChange={e => {
                    setSelTeam(e.target.value); setSelEvent(''); setSelGroup(''); setLimitValue(''); setEditingId(null);
                  }}
                >
                  <option value="">请选择队伍</option>
                  {teamOptions.map(t => <option key={t.key} value={t.key}>{t.name}</option>)}
                </select>
              </div>
              <div>
                <Label className="text-xs text-slate-500">项目 <span className="text-red-500">*</span></Label>
                <select
                  className="mt-1 w-full h-9 rounded-md border border-slate-200 bg-white text-sm px-2 text-slate-700"
                  value={selEvent}
                  onChange={e => onSelectEvent(e.target.value)}
                  disabled={!selTeam}
                >
                  <option value="">请选择项目</option>
                  {events.map(ev => <option key={ev.id} value={ev.id}>{ev.name}{isTeamEvent(ev) ? '（集体）' : ''}</option>)}
                </select>
              </div>
              <div>
                <Label className="text-xs text-slate-500">
                  组别 {!isTeamEvent(selEventObj) && <span className="text-red-500">*</span>}
                </Label>
                {isTeamEvent(selEventObj) ? (
                  <div className="mt-1 h-9 flex items-center px-2 text-sm text-slate-400 bg-slate-50 rounded-md border border-slate-200">
                    集体项目按整项目计
                  </div>
                ) : (
                  <select
                    className="mt-1 w-full h-9 rounded-md border border-slate-200 bg-white text-sm px-2 text-slate-700"
                    value={selGroup}
                    onChange={e => onSelectGroup(e.target.value)}
                    disabled={!selEvent}
                  >
                    <option value="">请选择组别</option>
                    {eventGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                )}
              </div>
              <div>
                <Label className="text-xs text-slate-500">上限（{unit}） <span className="text-red-500">*</span></Label>
                <div className="mt-1 flex items-center gap-2">
                  <Input
                    type="number" min={1} placeholder="不限"
                    className="h-9 w-full"
                    value={limitValue}
                    onChange={e => setLimitValue(e.target.value)}
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 pt-3">
              <span className="text-xs text-slate-400">
                {selTeam && selEvent
                  ? <>当前已报：<strong className="text-slate-700">{comboCount(selTeam, selEvent, isTeamEvent(selEventObj) ? '' : selGroup)} {unit}</strong></>
                  : '选择队伍和项目后显示当前已报数量'}
              </span>
              <div className="flex items-center gap-2">
                {(editingId || selExisting) && (
                  <Button size="sm" variant="ghost" onClick={resetForm}>取消编辑</Button>
                )}
                <Button size="sm" onClick={saveCombo} disabled={savingCombo} className="gap-1.5 bg-blue-600 hover:bg-blue-700">
                  {savingCombo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  {editingId ? '更新限报' : '添加限报'}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 已配置列表 */}
        <div className="mt-4">
          {limits.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center border border-dashed border-slate-200 rounded-lg">
              暂无组合限报配置，按上方表单添加
            </p>
          ) : (
            <div className="space-y-2">
              {limits.map(l => {
                const ev = events.find(e => e.id === l.eventId);
                const grp = allGroups.find(g => g.id === l.groupId);
                const teamEvent = isTeamEvent(ev);
                const cur = comboCount(l.teamKey, l.eventId, l.groupId);
                const full = cur >= l.maxRegistrations;
                const teamName = teamOptions.find(t => t.key === l.teamKey)?.name || l.teamKey;
                return (
                  <Card key={l.id} className={full ? 'border-red-200 bg-red-50/30' : ''}>
                    <CardContent className="p-3 flex items-center gap-3 flex-wrap">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <Users className="w-4 h-4 text-blue-500 shrink-0" />
                        <span className="text-sm text-slate-700 truncate max-w-[180px]" title={teamName}>{teamName}</span>
                        <span className="text-slate-300">/</span>
                        <Flag className="w-4 h-4 text-green-500 shrink-0" />
                        <span className="text-sm text-slate-700 truncate max-w-[200px]" title={ev?.name}>{ev?.name || l.eventId}</span>
                        <span className="text-slate-300">/</span>
                        {teamEvent ? (
                          <span className="text-xs text-slate-500">整个项目（队次）</span>
                        ) : (
                          <span className="text-xs text-slate-500" title={grp?.name}>{grp?.name || l.groupId || '全部组别'}</span>
                        )}
                      </div>
                      <Badge variant={full ? 'destructive' : 'outline'} className="text-[11px] shrink-0">
                        已报 {cur} / 上限 {l.maxRegistrations} {teamEvent ? '队次' : '人'}
                      </Badge>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => editCombo(l)} disabled={savingCombo}>
                          <Pencil className="w-3 h-3 mr-1" />修改
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 text-xs text-red-500" onClick={() => removeCombo(l)} disabled={savingCombo}>
                          <Trash2 className="w-3 h-3 mr-1" />取消
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        {/* 提示信息 */}
        <div className="flex items-start gap-2 p-3 bg-blue-50 border border-blue-200 rounded-lg mt-4">
          <AlertTriangle className="w-4 h-4 text-blue-500 mt-0.5 shrink-0" />
          <div className="text-xs text-blue-700 space-y-1">
            <p><strong>限报校验规则：</strong></p>
            <ul className="list-disc pl-4 space-y-0.5">
              <li>每人限报项数：限制每名运动员可报个人/集体项目的最大项数（顶部紫色卡片）</li>
              <li>组合限报按「队伍 × 项目 × 组别」精确控制：个人项目限该队该组别人数，集体项目限该队该项目队次</li>
              <li>各队伍之间互不影响：A 队报满不会阻止 B 队报名</li>
              <li>任一超限即阻止报名，并提示具体原因</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
