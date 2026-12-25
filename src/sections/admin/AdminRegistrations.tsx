import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Download, Eye, LockKeyhole, Pencil, Plus, Search, Swords, Trash2, Unlock, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { athleteStore, coachStore, eventStore, groupStore, registrationStore, teamProfileStore } from '@/lib/store';
import type { Athlete, Coach, Event, EventGroup, Registration, TeamProfile } from '@/types';

export default function AdminRegistrations({ competitionId, eventFilter }: { competitionId: string; eventFilter?: string }) {
  const [list, setList] = useState<Registration[]>([]);
  const [search, setSearch] = useState('');
  const [eventNameFilter, setEventNameFilter] = useState('');
  const [detail, setDetail] = useState<Registration | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalTeams, setTotalTeams] = useState(0);
  const [teamMap, setTeamMap] = useState<Record<string, TeamProfile>>({});
  const [expandedClubs, setExpandedClubs] = useState<Set<string>>(new Set());
  const [showByClub, setShowByClub] = useState(true);
  const [unlockingKey, setUnlockingKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [exporting, setExporting] = useState(false);
  // 管理员代队伍管理报名项目
  const [manageOpen, setManageOpen] = useState(false);
  const [manageAction, setManageAction] = useState<'add' | 'update' | 'delete'>('add');
  const [manageTarget, setManageTarget] = useState<{ clubId: string; clubName: string; teamProfileId?: string; registration?: Registration } | null>(null);
  const [manageEvents, setManageEvents] = useState<Event[]>([]);
  const [manageGroups, setManageGroups] = useState<EventGroup[]>([]);
  const [manageAthletes, setManageAthletes] = useState<Athlete[]>([]);
  const [manageCoaches, setManageCoaches] = useState<Coach[]>([]);
  const [formEventId, setFormEventId] = useState('');
  const [formGroupId, setFormGroupId] = useState('');
  const [formAthleteIds, setFormAthleteIds] = useState<string[]>([]);
  const [formCoachId, setFormCoachId] = useState('');
  const [manageLoading, setManageLoading] = useState(false);
  const [manageLoadingData, setManageLoadingData] = useState(false);
  const [manageError, setManageError] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const pageSize = 50;

  // 项目列表在赛事切换时加载一次
  useEffect(() => {
    if (!competitionId) { setManageEvents([]); return; }
    eventStore.getByCompetition(competitionId).then(setManageEvents).catch(() => setManageEvents([]));
  }, [competitionId]);

  // 选中的项目变化时加载其分组
  useEffect(() => {
    if (!formEventId) { setManageGroups([]); setFormGroupId(''); return; }
    groupStore.getByEvent(formEventId).then(groups => {
      setManageGroups(groups);
      setFormGroupId(previous => groups.some(g => g.id === previous) ? previous : (groups[0]?.id || ''));
    }).catch(() => { setManageGroups([]); setFormGroupId(''); });
  }, [formEventId]);

  const loadRegistrations = () => {
    if (!competitionId) return;
    // 按队伍分页：同一队伍的报名永远在同一页、条数完整，不会被切成两半
    registrationStore.getAdminPage({ competitionId, page, pageSize, groupByTeam: true }).then(result => {
      setList(result.items);
      setTotal(result.total);
      setTotalTeams(result.totalTeams ?? 0);
    });
  };

  useEffect(loadRegistrations, [competitionId, page]);
  useEffect(() => {
    const timer = window.setInterval(loadRegistrations, 10_000);
    return () => window.clearInterval(timer);
  }, [competitionId, page]);
  useEffect(() => { setPage(1); }, [competitionId]);
  useEffect(() => {
    if (!competitionId) return;
    teamProfileStore.getByCompetition(competitionId).then(teams => {
      const map: Record<string, TeamProfile> = {};
      teams.forEach(team => { map[team.clubId] = team; });
      setTeamMap(map);
    });
  }, [competitionId]);
  useEffect(() => {
    if (eventFilter) setEventNameFilter(eventFilter);
  }, [eventFilter]);

  const filtered = useMemo(() => list.filter(reg => {
    if (eventNameFilter && reg.eventName !== eventNameFilter) return false;
    if (!search.trim()) return true;
    const keyword = search.trim();
    return reg.clubName.includes(keyword)
      || (teamMap[reg.clubId]?.teamName || '').includes(keyword)
      || reg.eventName.includes(keyword)
      || reg.groupName.includes(keyword)
      || reg.athletes.some(athlete => athlete.name.includes(keyword));
  }), [list, search, eventNameFilter, teamMap]);

  const clubGroups = useMemo(() => {
    const groups: Record<string, { clubId: string; clubName: string; regs: Registration[] }> = {};
    for (const reg of filtered) {
      const key = `${reg.clubId}:${reg.teamProfileId || ''}`;
      if (!groups[key]) groups[key] = { clubId: reg.clubId, clubName: reg.clubName, regs: [] };
      groups[key].regs.push(reg);
    }
    return Object.entries(groups).map(([key, group]) => ({ key, ...group })).sort((a, b) => a.clubName.localeCompare(b.clubName));
  }, [filtered]);

  const registeredTeams = new Set(list.map(reg => `${reg.clubId}:${reg.teamProfileId || ''}`)).size;
  const registeredAthleteTimes = list.reduce((sum, reg) => sum + reg.athletes.length, 0);
  // 分页按队伍维度计算
  const totalPages = Math.max(1, Math.ceil(totalTeams / pageSize));

  useEffect(() => {
    // totalTeams 未加载完成时不做校正，避免把用户当前页强行拉回第 1 页
    if (!totalTeams) return;
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages, totalTeams]);

  const unlockClubRegistration = async (group: { key: string; clubId: string; regs: Registration[] }) => {
    const first = group.regs[0];
    if (!first) return;
    setUnlockingKey(group.key);
    setActionError('');
    try {
      await registrationStore.unlockForAdmin({
        competitionId,
        clubId: group.clubId,
        ...(first.teamProfileId ? { teamProfileId: first.teamProfileId } : {}),
      });
      await loadRegistrations();
    } catch (error: any) {
      setActionError(error?.message || '解除锁定失败，请稍后重试');
    } finally {
      setUnlockingKey(null);
    }
  };

  /** 打开管理员代管理对话框，并按目标队伍加载可选运动员/教练 */
  const openManage = async (
    action: 'add' | 'update' | 'delete',
    target: { clubId: string; clubName: string; teamProfileId?: string; registration?: Registration },
  ) => {
    setManageAction(action);
    setManageTarget(target);
    setManageOpen(true);
    setManageError('');
    setDeleteConfirm('');
    setManageLoadingData(true);
    setFormEventId(target.registration?.eventId || '');
    setFormGroupId(target.registration?.groupId || '');
    setFormAthleteIds(target.registration?.athletes.map(a => a.athleteId) || []);
    setFormCoachId(target.registration?.coachId || '');
    try {
      const [athletes, coaches] = await Promise.all([
        target.teamProfileId
          ? athleteStore.getByCompetitionClubAndTeam(competitionId, target.clubId, target.teamProfileId)
          : athleteStore.getByCompetitionAndClub(competitionId, target.clubId),
        target.teamProfileId
          ? coachStore.getByCompetitionClubAndTeam(competitionId, target.clubId, target.teamProfileId)
          : coachStore.getByCompetitionAndClub(competitionId, target.clubId),
      ]);
      setManageAthletes(athletes);
      setManageCoaches(coaches);
    } catch (error: any) {
      setManageError(error?.message || '加载该队伍的运动员/教练失败');
    } finally {
      setManageLoadingData(false);
    }
  };

  /** 提交管理员代管理操作 */
  const submitManage = async () => {
    if (!manageTarget) return;
    setManageError('');
    if (manageAction === 'delete' && deleteConfirm.trim() !== '删除') {
      setManageError('请输入「删除」两个字确认此操作');
      return;
    }
    if (manageAction !== 'delete' && !formAthleteIds.length) {
      setManageError('请至少选择一名运动员');
      return;
    }
    if (manageAction === 'add' && (!formEventId || !formGroupId)) {
      setManageError('请选择竞赛项目和分组');
      return;
    }
    setManageLoading(true);
    try {
      await registrationStore.manage({
        action: manageAction,
        ...(manageAction === 'add'
          ? { competitionId, clubId: manageTarget.clubId, teamProfileId: manageTarget.teamProfileId, eventId: formEventId, groupId: formGroupId }
          : { registrationId: manageTarget.registration!.id }),
        ...(manageAction !== 'delete' ? { athleteIds: formAthleteIds, coachId: formCoachId || undefined } : {}),
      });
      setManageOpen(false);
      setDetail(null);
      await loadRegistrations();
    } catch (error: any) {
      setManageError(error?.message || '操作失败，请稍后重试');
    } finally {
      setManageLoading(false);
    }
  };

  const toggleClub = (key: string) => {
    setExpandedClubs(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleExport = async () => {
    if (!competitionId) return;
    setActionError('');
    setExporting(true);
    try {
      // 按队伍分页拉全量：同一队伍的报名在一页内完整，不会重复也不会漏
      const exportPageSize = 50;
      const first = await registrationStore.getAdminPage({ competitionId, page: 1, pageSize: exportPageSize, groupByTeam: true });
      const all = [...first.items];
      const exportPages = Math.max(1, first.totalPages ?? Math.ceil((first.totalTeams ?? 0) / exportPageSize));
      for (let exportPage = 2; exportPage <= exportPages; exportPage += 1) {
        const result = await registrationStore.getAdminPage({ competitionId, page: exportPage, pageSize: exportPageSize, groupByTeam: true });
        all.push(...result.items);
      }

      const keyword = search.trim();
      const exported = all.filter(reg => {
        if (eventNameFilter && reg.eventName !== eventNameFilter) return false;
        if (!keyword) return true;
        return reg.clubName.includes(keyword)
          || (teamMap[reg.clubId]?.teamName || '').includes(keyword)
          || reg.eventName.includes(keyword)
          || reg.groupName.includes(keyword)
          || reg.athletes.some(athlete => athlete.name.includes(keyword));
      });

      const { exportStyledExcel } = await import('@/lib/excelExport');
      await exportStyledExcel({
        sheetName: '报名项目清单',
        fileName: `报名项目清单_${new Date().toLocaleDateString()}.xlsx`,
        columns: [
          { header: '序号', width: 7 },
          { header: '参赛单位', width: 28 },
          { header: '队伍', width: 20 },
          { header: '竞赛项目', width: 24 },
          { header: '分组', width: 18 },
          { header: '运动员', width: 28 },
          { header: '报名时间', width: 22 },
        ],
        rows: exported.map((reg, index) => [
          index + 1,
          reg.clubName,
          teamMap[reg.clubId]?.teamName || '-',
          reg.eventName,
          reg.groupName,
          reg.athletes.map(athlete => athlete.name).join('、'),
          new Date(reg.createdAt).toLocaleString(),
        ]),
      });
    } catch (error: any) {
      setActionError(error?.message || '导出失败，请稍后重试');
    } finally {
      setExporting(false);
    }
  };

  const RegistrationRows = ({ registrations, includeTeam = false }: { registrations: Registration[]; includeTeam?: boolean }) => (
    <tbody className="divide-y divide-border">
      {registrations.map(reg => (
        <tr key={reg.id} className="hover:bg-muted/70 transition-colors">
          {includeTeam && <td className="px-4 py-3 font-medium text-foreground">{teamMap[reg.clubId]?.teamName || reg.clubName}</td>}
          <td className="px-4 py-3 text-foreground">{reg.eventName}</td>
          <td className="px-4 py-3 text-muted-foreground">{reg.groupName}</td>
          <td className="px-4 py-3 text-muted-foreground">{reg.athletes.map(athlete => athlete.name).join('、')}</td>
          <td className="px-4 py-3 text-muted-foreground text-xs whitespace-nowrap">{new Date(reg.createdAt).toLocaleDateString()}</td>
          <td className="px-4 py-3 text-right">
            <button onClick={() => setDetail(reg)} className="inline-flex p-1 text-muted-foreground hover:text-primary transition-colors" title="查看报名详情">
              <Eye className="w-4 h-4" />
            </button>
          </td>
        </tr>
      ))}
    </tbody>
  );

  return (
    <div className="p-4 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-6 gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-foreground">报名项目清单</h2>
          <p className="text-muted-foreground text-xs sm:text-sm mt-0.5">查看、筛选并导出各参赛单位已提交的报名项目</p>
        </div>
        <Button variant="outline" size="sm" onClick={handleExport} disabled={exporting} className="gap-1.5 text-muted-foreground self-start sm:self-auto">
          <Download className="w-3.5 h-3.5" />{exporting ? '导出中...' : '导出 Excel'}
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
        {[
          { label: '参赛队伍', value: totalTeams, icon: Users, cls: 'text-primary bg-primary/5 border-primary/20' },
          { label: '报名项目', value: total, icon: Swords, cls: 'text-successfg bg-successbg border-emerald-100' },
          { label: '本页人次', value: registeredAthleteTimes, icon: Users, cls: 'text-violetfg bg-violetbg border-violet-100' },
        ].map(item => {
          const Icon = item.icon;
          return <div key={item.label} className={`rounded-xl border px-4 py-3 flex items-center gap-3 ${item.cls}`}>
            <div className="w-8 h-8 rounded-lg bg-card/70 flex items-center justify-center"><Icon className="w-4 h-4" /></div>
            <div><div className="text-xs opacity-75">{item.label}</div><div className="font-semibold text-lg leading-tight">{item.value}</div></div>
          </div>;
        })}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 mb-4 sm:mb-5">
        <div className="relative sm:flex-1 sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input className="pl-9 w-full bg-card rounded-xl" placeholder="搜索参赛单位、队伍、项目或运动员..." value={search} onChange={event => setSearch(event.target.value)} />
        </div>
        <div className="flex bg-muted rounded-xl p-0.5 self-start">
          <button onClick={() => setShowByClub(true)} className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${showByClub ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>按队伍查看</button>
          <button onClick={() => setShowByClub(false)} className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${!showByClub ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>全部列表</button>
        </div>
      </div>

      {eventNameFilter && (
        <div className="mb-3 flex items-center gap-2">
          <Badge className="bg-primary/5 text-primary border-primary/25 gap-1.5 py-1 px-2.5">
            <span>项目：{eventNameFilter}</span>
            <button onClick={() => setEventNameFilter('')} className="ml-1 text-primary hover:text-primary">×</button>
          </Badge>
          <span className="text-xs text-muted-foreground">来自项目数据总览的筛选</span>
        </div>
      )}

      {actionError && <div className="mb-4 rounded-xl border border-dangerbg bg-dangerbg px-4 py-3 text-sm text-dangerfg">{actionError}</div>}

      {showByClub ? (
        <div className="space-y-3">
          {!clubGroups.length ? <div className="text-center py-12 text-muted-foreground bg-card rounded-xl">暂无报名项目</div> : clubGroups.map(group => {
            const expanded = expandedClubs.has(group.key);
            const team = teamMap[group.clubId];
            return <div key={group.key} className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
              <div className="w-full flex items-stretch">
                <button onClick={() => toggleClub(group.key)} className="flex-1 min-w-0 flex items-center gap-3 px-4 py-3 text-left hover:bg-muted/70 transition-colors">
                  <ChevronDown className={`w-5 h-5 text-muted-foreground transition-transform ${expanded ? '' : '-rotate-90'}`} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-foreground">{group.clubName}</span>
                      {team && <span className="flex items-center gap-1 text-xs text-warningfg font-medium"><Swords className="w-3 h-3" />{team.teamName}</span>}
                      {group.regs.some(reg => reg.editUnlocked) ? <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-warningbg text-warningfg font-medium">允许修改中</span> : <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-successbg text-successfg font-medium">已提交</span>}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">{team?.slogan ? <span className="mr-2">{team.slogan}</span> : null}共 {group.regs.length} 个报名项目 · {group.regs.reduce((sum, reg) => sum + reg.athletes.length, 0)} 人次</div>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 border-l border-border px-3 sm:px-4">
                  <Button size="sm" variant="outline" onClick={() => openManage('add', { clubId: group.clubId, clubName: group.clubName, teamProfileId: group.regs[0]?.teamProfileId })} className="h-8 gap-1.5 text-xs text-primary border-primary/25 hover:bg-primary/5" title="管理员为该队伍新增报名项目"><Plus className="w-3.5 h-3.5" />新增项目</Button>
                  {group.regs.some(reg => reg.editUnlocked) ? <span className="inline-flex items-center gap-1.5 text-xs text-warningfg"><Unlock className="w-3.5 h-3.5" />已解锁</span> : <Button size="sm" variant="outline" onClick={() => unlockClubRegistration(group)} disabled={unlockingKey === group.key} className="h-8 gap-1.5 text-xs text-warningfg border-warningbg hover:bg-warningbg"><LockKeyhole className="w-3.5 h-3.5" />{unlockingKey === group.key ? '解锁中...' : '取消报名界面锁定'}</Button>}
                </div>
              </div>
              {expanded && <div className="border-t border-border overflow-x-auto"><table className="w-full text-sm min-w-[620px]"><thead className="bg-muted/50"><tr>{['竞赛项目', '分组', '运动员', '报名时间', '详情'].map(header => <th key={header} className={`px-4 py-2 text-muted-foreground font-medium text-xs whitespace-nowrap ${header === '详情' ? 'text-right' : 'text-left'}`}>{header}</th>)}</tr></thead><RegistrationRows registrations={group.regs} /></table></div>}
            </div>;
          })}
        </div>
      ) : (
        <div className="bg-card rounded-xl shadow-sm overflow-x-auto">
          <table className="w-full text-sm min-w-[720px]"><thead className="bg-muted border-b border-border"><tr>{['队伍', '竞赛项目', '分组', '运动员', '报名时间', '详情'].map(header => <th key={header} className={`px-4 py-3 text-muted-foreground font-medium whitespace-nowrap ${header === '详情' ? 'text-right' : 'text-left'}`}>{header}</th>)}</tr></thead><RegistrationRows registrations={filtered} includeTeam /></table>
          {!filtered.length && <div className="text-center py-12 text-muted-foreground">暂无符合条件的报名项目</div>}
        </div>
      )}

      <div className="mt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-1">
        <div className="text-xs text-muted-foreground">当前页显示 {filtered.length} 条报名记录、{registeredTeams} 支队伍，共 {totalTeams} 支队伍 / {total} 个报名项目</div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setPage(previous => Math.max(1, previous - 1))} disabled={page <= 1} className="h-8 gap-1 text-xs">
            <ChevronLeft className="w-3.5 h-3.5" />上一页
          </Button>
          <span className="text-xs text-muted-foreground whitespace-nowrap">第 {page} / {totalPages} 页</span>
          <Button variant="outline" size="sm" onClick={() => setPage(previous => Math.min(totalPages, previous + 1))} disabled={page >= totalPages} className="h-8 gap-1 text-xs">
            下一页<ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      <Dialog open={!!detail} onOpenChange={() => setDetail(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>报名项目详情</DialogTitle></DialogHeader>
          {detail && <div className="space-y-4 py-2 text-sm">
            {teamMap[detail.clubId] && <div className="rounded-xl border border-amber-200/60 bg-warningbg p-3 flex items-center gap-3"><div className="w-10 h-10 rounded-lg bg-warningbg flex items-center justify-center"><Swords className="w-5 h-5 text-amber-500" /></div><div><div className="font-bold text-foreground">{teamMap[detail.clubId].teamName}</div><div className="text-xs text-muted-foreground">{detail.clubName}</div></div></div>}
            <div className="grid grid-cols-2 gap-x-4 gap-y-3">{[['竞赛项目', detail.eventName], ['报名分组', detail.groupName], ['报名时间', new Date(detail.createdAt).toLocaleString()], ['提交状态', '已提交']].map(([label, value]) => <div key={label}><div className="text-xs text-muted-foreground">{label}</div><div className="font-medium text-foreground mt-0.5">{value}</div></div>)}</div>
            <div className="border border-border rounded-xl overflow-hidden"><div className="bg-muted px-4 py-2.5 font-semibold text-foreground">参赛运动员（{detail.athletes.length}人）</div><div className="grid grid-cols-5 gap-x-3 gap-y-2.5 p-4">{detail.athletes.map(athlete => <div key={athlete.athleteId} className="text-foreground truncate" title={athlete.name}>{athlete.name}</div>)}</div></div>
            <div className="flex items-center gap-2 pt-1 border-t border-border">
              <Button size="sm" variant="outline" onClick={() => openManage('update', { clubId: detail.clubId, clubName: detail.clubName, teamProfileId: detail.teamProfileId, registration: detail })} className="gap-1.5 text-primary border-primary/25 hover:bg-primary/5"><Pencil className="w-3.5 h-3.5" />修改运动员/教练</Button>
              <Button size="sm" variant="outline" onClick={() => openManage('delete', { clubId: detail.clubId, clubName: detail.clubName, teamProfileId: detail.teamProfileId, registration: detail })} className="gap-1.5 text-dangerfg border-dangerbg hover:bg-dangerbg"><Trash2 className="w-3.5 h-3.5" />删除该项目</Button>
            </div>
          </div>}
        </DialogContent>
      </Dialog>

      {/* 管理员代队伍管理报名项目对话框 */}
      <Dialog open={manageOpen} onOpenChange={open => { if (!open) setManageOpen(false); }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{manageAction === 'add' ? '新增报名项目' : manageAction === 'update' ? '修改报名项目' : '删除报名项目'}</DialogTitle>
          </DialogHeader>
          {manageTarget && <div className="space-y-4 py-2 text-sm">
            <div className="rounded-xl border border-primary/25 bg-primary/5 px-4 py-3">
              <div className="font-semibold text-foreground">{manageTarget.clubName}{manageTarget.teamProfileId && teamMap[manageTarget.clubId] ? ` · ${teamMap[manageTarget.clubId].teamName}` : ''}</div>
              <div className="text-xs text-muted-foreground mt-0.5">管理员代操作，所有变动将记入审计日志；请确认信息无误后再提交。</div>
            </div>

            {manageAction === 'add' && <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">竞赛项目 <span className="text-red-500">*</span></label>
                <select value={formEventId} onChange={e => setFormEventId(e.target.value)} className="w-full h-9 rounded-lg border border-border bg-card px-3 text-sm text-foreground">
                  <option value="">请选择项目</option>
                  {manageEvents.map(ev => <option key={ev.id} value={ev.id}>{ev.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">报名分组 <span className="text-red-500">*</span></label>
                <select value={formGroupId} onChange={e => setFormGroupId(e.target.value)} className="w-full h-9 rounded-lg border border-border bg-card px-3 text-sm text-foreground" disabled={!formEventId}>
                  <option value="">{formEventId ? '请选择分组' : '请先选择项目'}</option>
                  {manageGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </div>
            </div>}

            {manageAction === 'update' && manageTarget.registration && (
              <div className="rounded-lg bg-muted px-4 py-2.5 text-xs text-muted-foreground">
                项目：<span className="font-medium text-foreground">{manageTarget.registration.eventName}</span> · 分组：<span className="font-medium text-foreground">{manageTarget.registration.groupName}</span>（项目和分组不可修改，如需更换请删除后重新新增）
              </div>
            )}

            {manageAction !== 'delete' && <>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-muted-foreground">参赛运动员 <span className="text-red-500">*</span>（已选 {formAthleteIds.length} 人）</label>
                  <div className="flex gap-2 text-xs">
                    <button type="button" onClick={() => setFormAthleteIds(manageAthletes.map(a => a.id))} className="text-primary hover:underline">全选</button>
                    <button type="button" onClick={() => setFormAthleteIds([])} className="text-muted-foreground hover:underline">清空</button>
                  </div>
                </div>
                {manageLoadingData ? <div className="text-xs text-muted-foreground py-3">加载运动员中...</div>
                  : manageAthletes.length === 0 ? <div className="text-xs text-muted-foreground py-3">该队伍暂无运动员，请先在队伍管理中录入</div>
                  : <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto rounded-lg border border-border p-2">
                    {manageAthletes.map(a => <label key={a.id} className={`flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer text-xs ${formAthleteIds.includes(a.id) ? 'bg-primary/5 text-primary' : 'hover:bg-muted text-muted-foreground'}`}>
                      <input type="checkbox" checked={formAthleteIds.includes(a.id)} onChange={e => setFormAthleteIds(prev => e.target.checked ? [...prev, a.id] : prev.filter(id => id !== a.id))} className="accent-primary" />{a.name}
                    </label>)}
                  </div>}
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">教练员（可选）</label>
                <select value={formCoachId} onChange={e => setFormCoachId(e.target.value)} className="w-full h-9 rounded-lg border border-border bg-card px-3 text-sm text-foreground">
                  <option value="">不指定</option>
                  {manageCoaches.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            </>}

            {manageAction === 'delete' && manageTarget.registration && <>
              <div className="rounded-xl border border-dangerbg bg-dangerbg px-4 py-3 text-dangerfg text-xs">
                将删除「{manageTarget.registration.eventName} · {manageTarget.registration.groupName}」这项报名及其出场顺序记录，此操作不可撤销。
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">请输入「删除」确认操作</label>
                <Input value={deleteConfirm} onChange={e => setDeleteConfirm(e.target.value)} placeholder="删除" className="w-full" />
              </div>
            </>}

            {manageError && <div className="rounded-lg border border-dangerbg bg-dangerbg px-3 py-2 text-xs text-dangerfg">{manageError}</div>}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <Button size="sm" variant="outline" onClick={() => setManageOpen(false)} disabled={manageLoading}>取消</Button>
              <Button size="sm" onClick={submitManage} disabled={manageLoading || manageLoadingData} className={manageAction === 'delete' ? 'bg-red-600 hover:bg-red-700' : ''}>
                {manageLoading ? '提交中...' : manageAction === 'delete' ? '确认删除' : '确认提交'}
              </Button>
            </div>
          </div>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
