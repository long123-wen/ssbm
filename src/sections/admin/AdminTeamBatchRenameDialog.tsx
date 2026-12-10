import { useState, useMemo, useEffect } from 'react';
import {
  PencilLine, Search, Loader2, CheckCircle2, AlertTriangle, Wand2,
  Users, RefreshCw, UserRound, Eraser,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { CenterAlert } from '@/components/CenterAlert';
import { apiWorkflow } from '@/lib/supabase';
import { teamProfileStore, athleteStore, registrationStore, clubStore } from '@/lib/store';
import { analyzeTeam, buildRenamePlan, PERSONAL_TEAM_NAME, type TeamRenameCandidate } from '@/lib/teamNameRules';
import type { ClubAccount } from '@/types';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  competitionId: string;
  onDone?: (count: number) => void;
}

type Stage = 'loading' | 'plan' | 'saving';

/** 可编辑的建议名：teamId → 名称 */
type NameMap = Record<string, string>;

export default function AdminTeamBatchRenameDialog({
  open, onOpenChange, competitionId, onDone,
}: Props) {
  const [stage, setStage] = useState<Stage>('loading');
  const [candidates, setCandidates] = useState<TeamRenameCandidate[]>([]);
  const [names, setNames] = useState<NameMap>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [keyword, setKeyword] = useState('');
  const [alert, setAlert] = useState('');
  const [alertTitle, setAlertTitle] = useState('无法完成操作');
  const [alertVariant, setAlertVariant] = useState<'error' | 'success'>('error');
  const showAlert = (message: string, variant: 'error' | 'success' = 'error', title?: string) => {
    setAlertVariant(variant);
    setAlertTitle(title || (variant === 'success' ? '操作完成' : '无法完成操作'));
    setAlert(message);
  };
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState('');
  const [busy, setBusy] = useState(false);
  const [onlyChanged, setOnlyChanged] = useState(true);

  /** 加载全部队伍 + 运动员 + 报名，算出建议改名 */
  const load = async () => {
    setStage('loading');
    setBusy(true);
    setAlert('');
    try {
      const [teams, athletes, regs, clubs] = await Promise.all([
        teamProfileStore.getByCompetition(competitionId),
        athleteStore.getByCompetition(competitionId),
        registrationStore.getByCompetition(competitionId),
        // clubs 表没有 competition_id 列，只有 getAll()；失败时降级为空列表，不阻断改名功能
        clubStore.getAll().catch(() => [] as ClubAccount[]),
      ]);

      const clubNameMap = new Map<string, string>();
      (clubs as any[]).forEach(c => clubNameMap.set(c.id, c.clubName || ''));

      // 队伍 → 运动员姓名 + 报名项数
      const teamAthletes = new Map<string, string[]>();
      const teamRegCount = new Map<string, number>();
      for (const reg of regs as any[]) {
        const tid = reg.teamProfileId as string | undefined;
        if (!tid) continue;
        teamRegCount.set(tid, (teamRegCount.get(tid) || 0) + 1);
        const namesArr = teamAthletes.get(tid) || [];
        const raw = reg.athletes;
        let list: string[] = [];
        if (Array.isArray(raw)) {
          list = raw.map((x: any) => (typeof x === 'string' ? x : (x?.name || x?.athleteName || ''))).filter(Boolean);
        } else if (typeof raw === 'string') {
          try {
            const p = JSON.parse(raw);
            list = Array.isArray(p) ? p.map((x: any) => (typeof x === 'string' ? x : (x?.name || ''))).filter(Boolean) : [];
          } catch { list = []; }
        }
        for (const n of list) namesArr.push(n);
        teamAthletes.set(tid, namesArr);
      }

      const list = teams.map(t => analyzeTeam({
        teamId: t.id,
        clubId: t.clubId,
        clubName: clubNameMap.get(t.clubId) || t.teamName,
        teamName: t.teamName,
        athleteNames: Array.from(new Set(teamAthletes.get(t.id) || [])),
        registrationCount: teamRegCount.get(t.id) || 0,
      }));

      const map: NameMap = {};
      list.forEach(c => { map[c.teamId] = c.suggestedName; });
      setCandidates(list);
      setNames(map);
      // 默认勾选「个人报名 + 建议名不同」的队伍
      const auto = buildRenamePlan(list).filter(c => c.isPersonal);
      setSelected(new Set(auto.map(c => c.teamId)));
      setStage('plan');
    } catch (err: any) {
      setAlert('加载队伍数据失败：' + (err?.message || '未知错误'));
      setStage('plan');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (open) load();
    else {
      setStage('loading');
      setCandidates([]);
      setNames({});
      setSelected(new Set());
      setKeyword('');
      setProgress(0);
    }
  }, [open, competitionId]);

  /** 把当前 names 应用到候选上，算出「真正有变化」的项 */
  const plan = useMemo(() => candidates
    .map(c => ({ ...c, suggestedName: names[c.teamId] ?? c.suggestedName }))
    .filter(c => c.suggestedName.trim() !== c.teamName.trim() && c.suggestedName.trim().length > 0),
  [candidates, names]);

  const visible = useMemo(() => {
    let list = onlyChanged ? plan : candidates;
    if (keyword.trim()) {
      const k = keyword.trim();
      list = list.filter(c => c.teamName.includes(k) || c.clubName.includes(k) || (names[c.teamId] || '').includes(k));
    }
    return list;
  }, [plan, candidates, onlyChanged, keyword, names]);

  const personalCount = useMemo(() => candidates.filter(c => c.isPersonal).length, [candidates]);
  const selectedItems = useMemo(() => plan.filter(c => selected.has(c.teamId)), [plan, selected]);

  const toggle = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const selectAll = () => setSelected(new Set(visible.map(c => c.teamId)));
  const clearAll = () => setSelected(new Set());

  /** 快捷：把所有个人报名队伍的名称一键设为「个人」 */
  const applyPersonalNames = () => {
    const next: NameMap = { ...names };
    let n = 0;
    candidates.forEach(c => {
      if (c.isPersonal) {
        next[c.teamId] = PERSONAL_TEAM_NAME;
        n++;
      }
    });
    setNames(next);
    // 同时勾选所有个人报名队伍
    setSelected(new Set(candidates.filter(c => c.isPersonal).map(c => c.teamId)));
    showAlert(`已把 ${n} 支个人报名队伍的名称设为「个人」，可再逐条调整后提交`, 'success');
  };

  /** 快捷：把所有个人报名队伍的名称清空为原始队名（撤销） */
  const resetNames = () => {
    const next: NameMap = {};
    candidates.forEach(c => { next[c.teamId] = c.teamName; });
    setNames(next);
    setSelected(new Set());
  };

  /** 提交改名 */
  const submit = async () => {
    if (!selectedItems.length) { setAlert('请先选择要改名的队伍'); return; }
    setBusy(true);
    setStage('saving');
    setProgress(0);
    try {
      const CHUNK = 200;
      let done = 0;
      for (let i = 0; i < selectedItems.length; i += CHUNK) {
        const chunk = selectedItems.slice(i, i + CHUNK);
        const { error } = await apiWorkflow<{ updated: number }>(
          '/admin/teams/batch-rename',
          {
            competitionId,
            items: chunk.map(c => ({ id: c.teamId, teamName: (names[c.teamId] ?? c.suggestedName).trim() })),
          },
          { timeoutMs: 60000 },
        );
        if (error) throw error;
        done += chunk.length;
        setProgress(Math.round((done / selectedItems.length) * 100));
        setProgressText(`已改名 ${done}/${selectedItems.length}`);
      }
      setProgress(100);
      setProgressText(`完成，成功改名 ${done} 支队伍`);
      if (onDone) onDone(done);
      setTimeout(() => { onOpenChange(false); }, 1000);
    } catch (err: any) {
      setAlert('批量改名失败：' + (err?.message || err?.details || '未知错误'));
      setStage('plan');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-5xl max-h-[92vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <PencilLine className="w-4 h-4 text-primary" />批量修改队伍名称
            </DialogTitle>
            <DialogDescription>
              队名会同步显示在「报名列表」和「出场顺序」里。可用「一键设为个人姓名」批量处理个人报名队伍，也可直接在下表逐条编辑后提交。
            </DialogDescription>
          </DialogHeader>

          {stage === 'loading' && (
            <div className="py-16 flex flex-col items-center gap-3">
              <Loader2 className="w-8 h-8 text-primary animate-spin" />
              <p className="text-sm text-muted-foreground">正在分析队伍与报名数据...</p>
            </div>
          )}

          {stage === 'plan' && (
            <div className="flex-1 min-h-0 flex flex-col gap-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="gap-1 bg-muted">
                  <Users className="w-3 h-3" />共 {candidates.length} 支队伍
                </Badge>
                <Badge className="bg-amber-50 text-amber-700 border-amber-200">个人报名 {personalCount} 支</Badge>
                <Badge className="bg-primary/5 text-primary border-primary/25">待改名 {plan.length} 支</Badge>
                <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">已选 {selected.size} 支</Badge>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={applyPersonalNames} className="h-9 gap-1.5 bg-amber-500 hover:bg-amber-600 text-white">
                  <Wand2 className="w-3.5 h-3.5" />一键设为「个人」
                </Button>
                <Button variant="outline" size="sm" onClick={resetNames} className="h-9 gap-1.5">
                  <Eraser className="w-3.5 h-3.5" />全部还原
                </Button>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input className="pl-9 w-52" placeholder="搜索队名 / 单位名" value={keyword} onChange={e => setKeyword(e.target.value)} />
                </div>
                <Button variant="outline" size="sm" onClick={() => setOnlyChanged(v => !v)} className="h-9">
                  {onlyChanged ? '只看待改名' : '显示全部队伍'}
                </Button>
                <Button variant="outline" size="sm" onClick={selectAll} className="h-9">全选</Button>
                <Button variant="outline" size="sm" onClick={clearAll} className="h-9">清空</Button>
                <Button variant="ghost" size="sm" onClick={load} className="h-9 gap-1.5 text-muted-foreground">
                  <RefreshCw className="w-3.5 h-3.5" />重新分析
                </Button>
              </div>

              {visible.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground border border-dashed border-border rounded-xl">
                  没有需要改名的队伍 —— 队名已经是规范的了
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-auto rounded-xl border border-border">
                  <table className="w-full text-xs min-w-[820px]">
                    <thead className="bg-muted sticky top-0 z-10">
                      <tr>
                        <th className="px-3 py-2 w-10">
                          <Checkbox
                            checked={visible.length > 0 && visible.every(c => selected.has(c.teamId))}
                            onCheckedChange={(v) => (v ? selectAll() : clearAll())}
                          />
                        </th>
                        <th className="px-3 py-2 text-left font-medium text-muted-foreground">当前队名</th>
                        <th className="px-3 py-2 text-left font-medium text-muted-foreground">改为（可编辑）</th>
                        <th className="px-3 py-2 text-left font-medium text-muted-foreground">报名</th>
                        <th className="px-3 py-2 text-left font-medium text-muted-foreground">判定</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {visible.map(c => {
                        const current = names[c.teamId] ?? c.teamName;
                        const changed = current.trim() !== c.teamName.trim();
                        return (
                          <tr key={c.teamId} className={selected.has(c.teamId) ? 'bg-primary/5' : ''}>
                            <td className="px-3 py-2">
                              <Checkbox
                                checked={selected.has(c.teamId)}
                                disabled={!changed}
                                onCheckedChange={() => toggle(c.teamId)}
                              />
                            </td>
                            <td className="px-3 py-2 text-foreground font-medium whitespace-nowrap">{c.teamName}</td>
                            <td className="px-3 py-2">
                              <Input
                                value={current}
                                onChange={(e) => setNames(prev => ({ ...prev, [c.teamId]: e.target.value }))}
                                className={`h-8 text-xs ${changed ? 'border-emerald-300 bg-emerald-50/40' : 'border-border'}`}
                              />
                            </td>
                            <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">
                              {c.athleteCount} 人 / {c.registrationCount} 项
                            </td>
                            <td className="px-3 py-2">
                              {c.isPersonal ? (
                                <span className="inline-flex items-center gap-1 text-amber-700 whitespace-nowrap">
                                  <UserRound className="w-3.5 h-3.5 shrink-0" />{c.reason}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-muted-foreground whitespace-nowrap">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />{c.reason}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {stage === 'saving' && (
            <div className="py-14 space-y-4">
              <div className="flex justify-center">
                <Loader2 className="w-9 h-9 text-primary animate-spin" />
              </div>
              <p className="text-center text-sm font-medium text-foreground">{progressText || '正在批量改名...'}</p>
              <Progress value={progress} className="w-full" />
              <p className="text-center text-xs text-muted-foreground">请勿关闭窗口</p>
            </div>
          )}

          <DialogFooter className="shrink-0">
            {stage === 'plan' && (
              <>
                <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>取消</Button>
                <Button
                  onClick={submit}
                  disabled={busy || !selectedItems.length}
                  className="gap-1.5 bg-primary hover:bg-primary text-primary-foreground"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <PencilLine className="w-4 h-4" />}
                  确认改名 {selectedItems.length} 支队伍
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CenterAlert open={!!alert} title={alertTitle} message={alert} variant={alertVariant} onClose={() => setAlert('')} />
    </>
  );
}
