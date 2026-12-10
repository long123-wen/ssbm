import { useState, useEffect, useMemo, useRef } from 'react';
import { Save, AlertTriangle, Shield, Flag, Layers, Loader2, UserCheck, Trash2, Pencil, Plus, Users, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import {
  teamEventLimitStore, eventStore, groupStore, registrationStore, competitionStore,
  limitConfigStore, leaderStore, coachStore,
} from '@/lib/store';
import type { Event, EventGroup, TeamEventLimit } from '@/types';

interface Props { competitionId: string }

interface Option { value: string; label: string }

/** 多选下拉：支持勾选多项 + 全选/清空 */
function MultiSelect({ options, selected, onChange, placeholder, disabled }: {
  options: Option[];
  selected: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);
  const toggle = (v: string) =>
    onChange(selected.includes(v) ? selected.filter(x => x !== v) : [...selected, v]);
  const allSelected = options.length > 0 && selected.length === options.length;
  const label = selected.length === 0
    ? placeholder
    : selected.length === 1
      ? (options.find(o => o.value === selected[0])?.label || '已选 1 项')
      : `已选 ${selected.length} 项`;
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen(o => !o)}
        className={`mt-1 w-full h-9 rounded-md border border-border bg-card text-sm px-2 text-left flex items-center justify-between gap-2 ${disabled ? 'opacity-50 cursor-not-allowed' : 'hover:border-emerald-400'}`}
      >
        <span className={`truncate ${selected.length === 0 ? 'text-muted-foreground' : 'text-foreground'}`}>{label}</span>
        <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full min-w-[260px] rounded-md border border-border bg-card shadow-lg">
          <div className="flex items-center gap-3 px-3 py-2 border-b border-border">
            <button type="button" className="text-xs text-primary hover:underline" onClick={() => onChange(options.map(o => o.value))}>全选</button>
            <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => onChange([])}>清空</button>
            <span className="ml-auto text-[11px] text-muted-foreground">{allSelected ? '已全选' : `${selected.length}/${options.length}`}</span>
          </div>
          <div className="max-h-64 overflow-y-auto py-1">
            {options.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">暂无可选项</p>}
            {options.map(o => (
              <label key={o.value} className="flex items-center gap-2 px-3 py-1.5 text-sm text-foreground hover:bg-muted cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-emerald-500"
                  checked={selected.includes(o.value)}
                  onChange={() => toggle(o.value)}
                />
                <span className="truncate">{o.label}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminLimits({ competitionId }: Props) {
  const [loading, setLoading] = useState(true);
  const [events, setEvents] = useState<Event[]>([]);
  const [allGroups, setAllGroups] = useState<EventGroup[]>([]);
  const [limits, setLimits] = useState<TeamEventLimit[]>([]);
  const [regs, setRegs] = useState<any[]>([]);

  // 每人限报项数（赛事级配置）
  const [perPersonForm, setPerPersonForm] = useState({ maxIndividualEvents: undefined as number | undefined, maxTeamEvents: undefined as number | undefined });
  const [savingPerPerson, setSavingPerPerson] = useState(false);

  // 组合限报表单（全局规则，多选批量）
  const [selEvents, setSelEvents] = useState<string[]>([]);
  const [selGroups, setSelGroups] = useState<string[]>([]);
  const [limitValue, setLimitValue] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingCombo, setSavingCombo] = useState(false);
  // 批量删除：选中的规则 ID
  const [checkedIds, setCheckedIds] = useState<string[]>([]);

  // === 领队 / 教练员 人数限报（赛事级：整场比赛设一次，对所有队伍生效） ===
  /** scope → 上限（undefined = 不限制） */
  const [personnelLimits, setPersonnelLimits] = useState<Record<'leader' | 'coach', number | undefined>>({
    leader: undefined,
    coach: undefined,
  });
  /** scope → 各队当前人数分布（用于展示哪几队已达上限） */
  const [personnelStats, setPersonnelStats] = useState<Record<'leader' | 'coach', { teamId: string; teamName: string; count: number }[]>>({
    leader: [],
    coach: [],
  });
  const [savingPersonnel, setSavingPersonnel] = useState<string | null>(null);

  const reload = async () => {
    const newLimits = await teamEventLimitStore.getByCompetition(competitionId);
    setLimits(newLimits);
  };

  // 规则列表变化后，剔除已不存在的选中项（删除/切换赛事）
  useEffect(() => {
    setCheckedIds(prev => {
      const next = prev.filter(id => limits.some(l => l.id === id));
      return next.length === prev.length ? prev : next;
    });
  }, [limits]);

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
      limitConfigStore.getByCompetition(competitionId),
      leaderStore.getByCompetition(competitionId),
      coachStore.getByCompetition(competitionId),
    ]).then(([ev, grps, tls, rs, c, lcs, ldrs, cchs]) => {
      setEvents(ev.sort((a, b) => a.orderIndex - b.orderIndex));
      setAllGroups(grps);
      setLimits(tls);
      setRegs(rs);
      if (c) {
        setPerPersonForm({ maxIndividualEvents: c.maxIndividualEvents, maxTeamEvents: c.maxTeamEvents });
      }
      // 领队 / 教练员 限报：赛事级规则，scope='leader'|'coach'，target_id=competition_id
      const nextLimits: Record<'leader' | 'coach', number | undefined> = { leader: undefined, coach: undefined };
      lcs.forEach((lc) => {
        if ((lc.scope === 'leader' || lc.scope === 'coach') && lc.targetId === competitionId) {
          nextLimits[lc.scope] = lc.maxRegistrations ?? undefined;
        }
      });
      setPersonnelLimits(nextLimits);

      // 各队当前人数（按队伍统计，用于展示是否已达上限）
      const teamNames: Record<string, string> = {};
      ldrs.concat(cchs as any[]).forEach((r: any) => {
        const tid = (r as any).team_profile_id || (r as any).teamProfileId;
        if (tid && !teamNames[tid]) teamNames[tid] = (r as any).team_name || (r as any).teamName || tid.slice(0, 8);
      });
      const buildStats = (rows: any[], scope: 'leader' | 'coach') => {
        const map: Record<string, number> = {};
        rows.forEach((r: any) => {
          const tid = (r as any).team_profile_id || (r as any).teamProfileId;
          if (!tid) return;
          map[tid] = (map[tid] || 0) + 1;
        });
        return Object.keys(map).map((tid) => ({
          teamId: tid,
          teamName: teamNames[tid] || tid.slice(0, 8),
          count: map[tid],
        }));
      };
      setPersonnelStats({ leader: buildStats(ldrs, 'leader'), coach: buildStats(cchs, 'coach') });

      setLoading(false);
    }).catch(err => {
      console.error('[AdminLimits]', err);
      setLoading(false);
    });
  }, [competitionId]);

  /** 保存赛事级的领队 / 教练员限报人数（对所有队伍生效） */
  const savePersonnelLimit = async (scope: 'leader' | 'coach', raw: string) => {
    const max = raw === '' ? null : Number(raw);
    if (max !== null && (!Number.isFinite(max) || max < 0)) {
      toast.error('限报人数必须是非负整数');
      return;
    }
    setSavingPersonnel(scope);
    try {
      // target_id = competition_id（赛事级规则）
      await limitConfigStore.set(competitionId, scope, competitionId, max);
      setPersonnelLimits(prev => ({ ...prev, [scope]: max ?? undefined }));
      const label = scope === 'leader' ? '领队' : '教练员';
      toast.success(max === null ? `已取消${label}限报` : `${label}限报已保存：每队最多 ${max} 人`);
    } catch (e: any) {
      toast.error('保存失败：' + (e?.message || '未知错误'));
    } finally {
      setSavingPersonnel(null);
    }
  };

  const isTeamEvent = (ev?: Event): boolean => !!ev && (ev.isIndividual === false || Number(ev.maxAthletes) > 1);

  // 项目选项（团体项目加标注）
  const eventOptions: Option[] = useMemo(
    () => events.map(ev => ({ value: ev.id, label: `${ev.name}${isTeamEvent(ev) ? '（集体）' : ''}` })),
    [events],
  );

  // 组别选项：所选项目（个人+集体）下所有组别的并集。集体项目同样可按组别限报。
  const groupOptions: Option[] = useMemo(() => {
    const ids = new Set<string>();
    for (const eid of selEvents) {
      for (const g of allGroups.filter(g => g.eventId === eid)) ids.add(g.id);
    }
    return [...ids].map(gid => {
      const g = allGroups.find(x => x.id === gid)!;
      const ev = events.find(e => e.id === g.eventId);
      return { value: gid, label: `${ev?.name || ''} · ${g.name}` };
    });
  }, [selEvents, allGroups, events]);

  // 项目变化后，剔除已不属于所选项目的组别
  useEffect(() => {
    const valid = new Set(groupOptions.map(o => o.value));
    setSelGroups(prev => {
      const next = prev.filter(g => valid.has(g));
      return next.length === prev.length ? prev : next;
    });
  }, [groupOptions]);

  // 所选项目中是否有「没有任何组别」的项目（这类项目只能按整项目限报）
  const selectedNoGroupEvents = selEvents.filter(eid => !allGroups.some(g => g.eventId === eid));
  // 是否有项目选了组别（决定组别框是否必选）
  const hasGroupedEvent = selEvents.some(eid => allGroups.some(g => g.eventId === eid));

  // 生成规则：
  //  - 项目有组别且选了组别 → 按每个「项目×组别」生成一条（个人=人数，集体=队次）
  //  - 项目有组别但没选组别 → 该项目按整项目生成一条（group_id=''，作为总上限）
  //  - 项目本身无组别（如大集体） → 按整项目一条
  const previewRules = useMemo(() => {
    const rules: { eventId: string; groupId: string; label: string }[] = [];
    for (const eid of selEvents) {
      const ev = events.find(e => e.id === eid);
      if (!ev) continue;
      const eventGroups = allGroups.filter(g => g.eventId === eid);
      const chosenForEvent = selGroups.filter(gid => eventGroups.some(g => g.id === gid));
      if (eventGroups.length === 0 || chosenForEvent.length === 0) {
        rules.push({ eventId: eid, groupId: '', label: `${ev.name}${isTeamEvent(ev) ? '（集体 · 整项目）' : '（个人 · 整项目）'}` });
      } else {
        for (const gid of chosenForEvent) {
          const grp = allGroups.find(g => g.id === gid)!;
          rules.push({ eventId: eid, groupId: gid, label: `${ev.name} · ${grp.name}` });
        }
      }
    }
    return rules;
  }, [selEvents, selGroups, events, allGroups]);

  // 当前已报数量参考：全局规则按队计数，这里展示「各队中该维度的最高已报数」
  const comboTopCount = (eventId: string, groupId: string): number => {
    const byTeam = new Map<string, number>();
    for (const r of regs) {
      if (r.status !== 'pending' && r.status !== 'confirmed') continue;
      if (r.eventId !== eventId) continue;
      if (groupId && r.groupId !== groupId) continue;
      const key = r.teamProfileId || r.clubId;
      byTeam.set(key, (byTeam.get(key) || 0) + 1);
    }
    let max = 0;
    for (const v of byTeam.values()) if (v > max) max = v;
    return max;
  };

  const resetForm = () => {
    setSelEvents([]); setSelGroups([]); setLimitValue(''); setEditingId(null);
  };

  const saveCombo = async () => {
    if (selEvents.length === 0) { toast.error('请至少选择一个项目'); return; }
    if (previewRules.length === 0) { toast.error('没有可保存的规则，请检查项目和组别选择'); return; }
    const max = Number(limitValue);
    if (!Number.isInteger(max) || max <= 0) { toast.error('请填写大于 0 的整数上限'); return; }
    setSavingCombo(true);
    try {
      // 顺序写入：teamEventLimitStore.set 内部读取带缓存，并行会导致「已存在规则」被误判为新增而 UNIQUE 冲突
      let ok = 0;
      let fail = 0;
      for (const r of previewRules) {
        try {
          await teamEventLimitStore.set(competitionId, r.eventId, r.groupId, max);
          ok++;
        } catch {
          fail++;
        }
      }
      await reload();
      if (fail > 0) toast.error(`已保存 ${ok} 条，失败 ${fail} 条`);
      else toast.success(editingId ? `已更新，共保存 ${ok} 条限报规则` : `已批量保存 ${ok} 条限报规则`);
      resetForm();
    } catch (e: any) {
      toast.error('保存失败：' + (e.message || '未知错误'));
    } finally {
      setSavingCombo(false);
    }
  };

  const editCombo = (l: TeamEventLimit) => {
    setSelEvents([l.eventId]);
    setSelGroups(l.groupId ? [l.groupId] : []);
    setLimitValue(String(l.maxRegistrations));
    setEditingId(l.id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const removeCombo = async (l: TeamEventLimit) => {
    setSavingCombo(true);
    try {
      await teamEventLimitStore.remove(l.id, competitionId);
      await reload();
      toast.success('已取消该限报规则');
    } catch (e: any) {
      toast.error('操作失败：' + (e.message || '未知错误'));
    } finally {
      setSavingCombo(false);
    }
  };

  const allChecked = limits.length > 0 && checkedIds.length === limits.length;
  const toggleAll = () => setCheckedIds(allChecked ? [] : limits.map(l => l.id));
  const toggleOne = (id: string) =>
    setCheckedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  const removeBatch = async () => {
    if (checkedIds.length === 0) { toast.error('请先勾选要删除的限报规则'); return; }
    if (!window.confirm(`确定删除选中的 ${checkedIds.length} 条限报规则吗？此操作不可撤销。`)) return;
    setSavingCombo(true);
    try {
      let ok = 0, fail = 0;
      // 顺序删除：remove 内部会清理缓存，逐个删避免并发写冲突
      for (const id of checkedIds) {
        try { await teamEventLimitStore.remove(id, competitionId); ok++; } catch { fail++; }
      }
      setCheckedIds([]);
      await reload();
      if (fail > 0) toast.error(`已删除 ${ok} 条，失败 ${fail} 条`);
      else toast.success(`已批量删除 ${ok} 条限报规则`);
    } catch (e: any) {
      toast.error('批量删除失败：' + (e.message || '未知错误'));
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
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-orangebg flex items-center justify-center">
          <Shield className="w-4 h-4 text-orangefg" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-foreground">限报人数配置</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            每人限报项数（赛事级） + 项目×组别组合限报（一条规则对所有队伍生效，各队独立计数、互不影响）
          </p>
        </div>
      </div>

      {/* === 每人限报项数（赛事级配置） === */}
      <Card className="border-violetbg bg-violetbg">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 rounded bg-violetbg flex items-center justify-center">
              <UserCheck className="w-3 h-3 text-violetfg" />
            </div>
            <span className="text-sm font-semibold text-foreground">每人限报项数</span>
            <span className="text-xs text-muted-foreground">留空或填0表示不限制</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label className="text-xs text-muted-foreground">个人项目限报项数</Label>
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
              <p className="text-[10px] text-muted-foreground mt-1">每名运动员最多报几项个人项目</p>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">集体项目限报项数</Label>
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
              <p className="text-[10px] text-muted-foreground mt-1">每名运动员最多报几项集体项目</p>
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

      {/* === 领队 / 教练员 人数限报（赛事级，对所有队伍生效） === */}
      <Card className="border-successbg bg-successbg">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 rounded bg-successbg flex items-center justify-center">
              <Users className="w-3 h-3 text-successfg" />
            </div>
            <span className="text-sm font-semibold text-foreground">领队 / 教练员人数限报</span>
            <span className="text-xs text-muted-foreground">留空或填0表示不限制</span>
          </div>
          <p className="text-[11px] text-muted-foreground">
            按比赛设置：管理员为整场比赛设定上限，所有队伍统一适用；计数按队伍独立 —— 每支队伍各自算自己已有的人数。
            达到上限后俱乐部端无法再添加该角色人员，管理员不受限制。
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {([
              { scope: 'leader' as const, label: '领队人数上限', stats: personnelStats.leader },
              { scope: 'coach' as const, label: '教练员人数上限', stats: personnelStats.coach },
            ]).map(({ scope, label, stats }) => {
              const val = personnelLimits[scope];
              const over = stats.filter((s) => val !== undefined && val > 0 && s.count >= val);
              return (
                <div key={scope}>
                  <Label className="text-xs text-muted-foreground">{label}</Label>
                  <div className="flex items-center gap-2 mt-1">
                    <Input
                      type="number"
                      min={0}
                      placeholder="不限制"
                      value={val === undefined ? '' : String(val)}
                      onChange={e => {
                        const v = e.target.value;
                        setPersonnelLimits(prev => ({ ...prev, [scope]: v === '' ? undefined : Number(v) }));
                      }}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={savingPersonnel === scope}
                      onClick={() => savePersonnelLimit(scope, val === undefined ? '' : String(val))}
                    >
                      {savingPersonnel === scope ? '保存中' : '保存'}
                    </Button>
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1">每队最多可添加 {val === undefined ? '不限' : val} 人</p>
                  {over.length > 0 && (
                    <p className="text-[10px] text-destructive mt-1">
                      已达上限：{over.map((s) => `${s.teamName}(${s.count}人)`).join('、')}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* === 项目×组别 组合限报（全局规则，多选批量） === */}
      <div>
        <h3 className="text-sm font-semibold text-foreground mb-1 flex items-center gap-2">
          <Layers className="w-4 h-4 text-primary" /> 项目 × 组别 组合限报
        </h3>
        <p className="text-xs text-muted-foreground mb-3">
          项目和组别均可多选、全选；批量生成规则。个人项目按所选组别人数限报，集体项目可按组别或整项目限报队次；留空组别则按整项目生成。一条规则对所有队伍生效，各队独立计数、互不影响。
        </p>

        <Card className="border-primary/25">
          <CardContent className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <Label className="text-xs text-muted-foreground">项目（可多选/全选） <span className="text-red-500">*</span></Label>
                <MultiSelect
                  options={eventOptions}
                  selected={selEvents}
                  onChange={setSelEvents}
                  placeholder="请选择项目"
                />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">
                  组别（可多选/全选，可留空）{hasGroupedEvent && <span className="text-muted-foreground text-[10px]">·留空按整项目</span>}
                </Label>
                {!hasGroupedEvent ? (
                  <div className="mt-1 h-9 flex items-center px-2 text-sm text-muted-foreground bg-muted rounded-md border border-border">
                    {selEvents.length === 0 ? '先选择项目' : '所选项目均无组别，将按整项目限报'}
                  </div>
                ) : (
                  <MultiSelect
                    options={groupOptions}
                    selected={selGroups}
                    onChange={setSelGroups}
                    placeholder="请选择组别（可留空）"
                  />
                )}
                {selectedNoGroupEvents.length > 0 && (
                  <p className="text-[10px] text-warningfg mt-1">
                    {selectedNoGroupEvents.length} 个所选项目未配置组别，将按整项目限报
                  </p>
                )}
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">每队上限（人/队次） <span className="text-red-500">*</span></Label>
                <Input
                  type="number" min={1} placeholder="不限"
                  className="mt-1 h-9 w-full"
                  value={limitValue}
                  onChange={e => setLimitValue(e.target.value)}
                />
                <p className="text-[10px] text-muted-foreground mt-1">个人项目=人，集体项目=队次</p>
              </div>
            </div>

            {/* 规则预览 */}
            <div className="rounded-md bg-muted border border-border p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">将生成 <strong className="text-primary">{previewRules.length}</strong> 条限报规则</span>
                {editingId && <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={resetForm}>取消编辑</button>}
              </div>
              {previewRules.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {previewRules.slice(0, 30).map((r, i) => (
                    <Badge key={`${r.eventId}-${r.groupId}-${i}`} variant="outline" className="text-[11px]">{r.label}</Badge>
                  ))}
                  {previewRules.length > 30 && <Badge variant="outline" className="text-[11px]">…另有 {previewRules.length - 30} 条</Badge>}
                </div>
              ) : (
                <p className="mt-1 text-[11px] text-muted-foreground">选择项目及其组别后显示将生成的规则；未选组别的项目按整项目生成</p>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">
                {selEvents.length > 0
                  ? <>已选项目 {selEvents.length} 个，组别 {selGroups.length} 个</>
                  : '项目和组别均支持多选与全选'}
              </span>
              <Button size="sm" onClick={saveCombo} disabled={savingCombo} className="gap-1.5 bg-primary hover:bg-primary">
                {savingCombo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                {editingId ? '更新限报' : '批量添加限报'}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* 已配置列表 */}
        <div className="mt-4">
          <div className="flex items-center justify-between mb-2">
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
              <input type="checkbox" className="bg-card accent-primary w-3.5 h-3.5" checked={allChecked} onChange={toggleAll} disabled={limits.length === 0} />
              全选 <span className="text-muted-foreground">（共 {limits.length} 条规则）</span>
            </label>
            {checkedIds.length > 0 && (
              <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={removeBatch} disabled={savingCombo}>
                <Trash2 className="w-3 h-3 mr-1" />批量删除（{checkedIds.length}）
              </Button>
            )}
          </div>
          {limits.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center border border-dashed border-border rounded-lg">
              暂无限报规则，按上方表单添加
            </p>
          ) : (
            <div className="space-y-2">
              {limits.map(l => {
                const ev = events.find(e => e.id === l.eventId);
                const grp = allGroups.find(g => g.id === l.groupId);
                const teamEvent = isTeamEvent(ev);
                const top = comboTopCount(l.eventId, l.groupId);
                const full = top >= l.maxRegistrations;
                const checked = checkedIds.includes(l.id);
                return (
                  <Card key={l.id} className={`${full ? 'border-dangerbg bg-dangerbg' : ''} ${checked ? 'ring-1 ring-primary/40' : ''}`}>
                    <CardContent className="p-3 flex items-center gap-3 flex-wrap">
                      <input type="checkbox" className="bg-card accent-primary w-3.5 h-3.5 shrink-0" checked={checked} onChange={() => toggleOne(l.id)} aria-label="选择该规则" />
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <Badge variant="outline" className="text-[11px] shrink-0 gap-1">
                          <Users className="w-3 h-3" />所有队伍
                        </Badge>
                        <Flag className="w-4 h-4 text-green-500 shrink-0" />
                        <span className="text-sm text-foreground truncate max-w-[200px]" title={ev?.name}>{ev?.name || l.eventId}</span>
                        {l.groupId && <span className="text-muted-foreground">/</span>}
                        {l.groupId && (
                          <span className="text-xs text-muted-foreground" title={grp?.name}>{grp?.name || l.groupId}</span>
                        )}
                        {!l.groupId && teamEvent && <span className="text-[10px] text-muted-foreground">（整项目）</span>}
                      </div>
                      <Badge variant={full ? 'destructive' : 'outline'} className="text-[11px] shrink-0">
                        各队最高 {top} / 上限 {l.maxRegistrations} {teamEvent ? '队次' : '人'}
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
        <div className="flex items-start gap-2 p-3 bg-primary/5 border border-primary/25 rounded-lg mt-4">
          <AlertTriangle className="w-4 h-4 text-primary mt-0.5 shrink-0" />
          <div className="text-xs text-primary space-y-1">
            <p><strong>限报校验规则：</strong></p>
            <ul className="list-disc pl-4 space-y-0.5">
              <li>每人限报项数：限制每名运动员可报个人/集体项目的最大项数（顶部紫色卡片）</li>
              <li>项目×组别组合限报：可多选项目/组别批量生成，一条规则对所有队伍生效</li>
              <li>个人项目限每队该组别人数，集体项目可按组别或整项目限每队队次；各队伍独立计数、互不影响</li>
              <li>任一超限即阻止报名，并提示具体原因</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
