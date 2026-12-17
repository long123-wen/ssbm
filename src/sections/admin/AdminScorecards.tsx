import { useEffect, useState } from 'react';
import { ClipboardCheck, RefreshCw, Database, CheckCircle2, Power, Users, Download, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { scorecardStore, teamProfileStore, type ScorecardEntry } from '@/lib/store';
import type { TeamProfile } from '@/types';
import { toast } from 'sonner';

function displayNames(names: string[]): string {
  if (!names.length) return '';
  return names.length >= 3 ? `${names[0]}等` : names.join('、');
}

export default function AdminScorecards({ competitionId }: { competitionId: string }) {
  const [current, setCurrent] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);

  // 按队伍导出
  const [teams, setTeams] = useState<TeamProfile[]>([]);
  const [teamId, setTeamId] = useState('');
  const [entries, setEntries] = useState<ScorecardEntry[]>([]);
  const [querying, setQuerying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [queried, setQueried] = useState(false);

  const load = async () => {
    setLoading(true);
    try { setCurrent(await scorecardStore.getCurrentImport(competitionId)); }
    catch (error: any) { toast.error(error?.message || '读取计分表导入状态失败'); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, [competitionId]);

  useEffect(() => {
    let cancelled = false;
    teamProfileStore.getByCompetition(competitionId)
      .then(list => { if (!cancelled) setTeams(list); })
      .catch(() => { if (!cancelled) setTeams([]); });
    return () => { cancelled = true; };
  }, [competitionId]);

  // 切换赛事/队伍时清空查询结果，避免展示上一支队伍的数据
  useEffect(() => { setTeamId(''); setEntries([]); setSelected({}); setQueried(false); }, [competitionId]);
  useEffect(() => { setEntries([]); setSelected({}); setQueried(false); }, [teamId]);

  const handleImport = async () => {
    setImporting(true);
    try {
      const result = await scorecardStore.importCurrent(competitionId);
      toast.success(`${result.reused ? '当前版本已导入' : '出场顺序导入成功'}，共 ${result.entryCount} 条计分表数据`);
      await load();
      setEntries([]); setSelected({}); setQueried(false);
    } catch (error: any) { toast.error(error?.message || '导入失败，请先发布出场顺序'); }
    finally { setImporting(false); }
  };

  const handleUnpublish = async () => {
    setUnpublishing(true);
    try {
      await scorecardStore.unpublish(competitionId);
      toast.success('已取消发布，报名端不再显示该版本计分表');
      await load();
      setEntries([]); setSelected({}); setQueried(false);
    } catch (error: any) { toast.error(error?.message || '取消发布失败'); }
    finally { setUnpublishing(false); }
  };

  const handleQuery = async () => {
    if (!teamId) { toast.error('请先选择队伍'); return; }
    setQuerying(true);
    try {
      const result = await scorecardStore.getEntriesForAdmin(competitionId, teamId);
      setEntries(result.entries); setSelected({}); setQueried(true);
      if (!result.entries.length) toast.info('该队伍暂无计分表记录');
    } catch (error: any) { toast.error(error?.message || '查询失败'); }
    finally { setQuerying(false); }
  };

  const selectedIds = entries.filter(e => selected[e.id]).map(e => e.id);
  const exportRows = selectedIds.length ? selectedIds : entries.map(e => e.id);
  const allSelected = entries.length > 0 && selectedIds.length === entries.length;

  const toggleAll = () => {
    if (allSelected) { setSelected({}); return; }
    const next: Record<string, boolean> = {};
    entries.forEach(e => { next[e.id] = true; });
    setSelected(next);
  };

  const handleExport = async () => {
    if (!teamId) { toast.error('请先选择队伍'); return; }
    if (!entries.length) { toast.error('请先查询出计分表记录'); return; }
    setExporting(true);
    try {
      await scorecardStore.downloadAdminPdf(competitionId, teamId, exportRows);
      toast.success(`已导出 ${exportRows.length} 条计分表记录`);
    } catch (error: any) { toast.error(error?.message || '计分表导出失败'); }
    finally { setExporting(false); }
  };

  return (
    <div className="p-4 sm:p-6 max-w-4xl space-y-6">
      <div>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-foreground">计分表数据</h2>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1">导入已发布的出场顺序，供用户自助查询和生成打印版计分表。</p>
          </div>
          <Button onClick={handleImport} disabled={importing || loading || unpublishing} className="gap-2 bg-primary hover:bg-primary text-primary-foreground">
            {importing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
            {importing ? '导入中...' : '导入当前出场顺序'}
          </Button>
        </div>
        <Card className="border-border shadow-sm">
          <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><ClipboardCheck className="w-5 h-5 text-primary" />当前计分表数据版本</CardTitle></CardHeader>
          <CardContent>
            {loading ? <div className="py-8 text-center text-sm text-muted-foreground">正在读取...</div> : current ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg bg-muted p-3"><div className="text-xs text-muted-foreground">出场顺序版本</div><div className="text-xl font-bold text-foreground mt-1">第 {String(current.source_order_book_version || '-')} 版</div></div>
                  <div className="rounded-lg bg-muted p-3"><div className="text-xs text-muted-foreground">计分表记录</div><div className="text-xl font-bold text-foreground mt-1">{String(current.entry_count || 0)} 条</div></div>
                  <div className="rounded-lg bg-muted p-3"><div className="text-xs text-muted-foreground">导入时间</div><div className="text-sm font-semibold text-foreground mt-2">{current.imported_at ? new Date(String(current.imported_at)).toLocaleString() : '-'}</div></div>
                  <div className="rounded-lg bg-successbg p-3"><div className="text-xs text-successfg">状态</div><div className="text-sm font-semibold text-successfg mt-2 flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />已发布</div></div>
                </div>
                <div className="mt-4 pt-4 border-t border-border flex justify-end">
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="outline" size="sm" disabled={unpublishing} className="gap-2 text-muted-foreground hover:text-dangerfg hover:border-dangerbg">
                        <Power className="w-4 h-4" />取消发布
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>确认取消发布？</AlertDialogTitle>
                        <AlertDialogDescription>
                          取消发布后，报名端「计分表」页将不再显示任何计分表数据（场地顺序、人员分配等全部隐藏）。
                          重新点击「导入当前出场顺序」可恢复发布。
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>返回</AlertDialogCancel>
                        <AlertDialogAction onClick={handleUnpublish} disabled={unpublishing} className="bg-red-600 hover:bg-red-700 text-white">
                          {unpublishing ? '处理中...' : '确认取消发布'}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </>
            ) : <div className="py-10 text-center text-sm text-muted-foreground">尚未导入出场顺序，请先在“出场顺序”页面生成并发布，然后点击上方按钮。</div>}
          </CardContent>
        </Card>
      </div>

      <Card className="border-border shadow-sm">
        <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><Users className="w-5 h-5 text-primary" />按队伍导出计分表</CardTitle></CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1">
              <Label>选择队伍</Label>
              <select
                value={teamId}
                onChange={e => setTeamId(e.target.value)}
                disabled={!current}
                className="mt-1 h-10 w-full rounded-md border border-border bg-card px-3 text-sm disabled:opacity-60"
              >
                <option value="">请选择队伍</option>
                {teams.map(team => <option key={team.id} value={team.id}>{team.teamName}</option>)}
              </select>
            </div>
            <Button onClick={handleQuery} disabled={querying || !teamId || !current} className="gap-1.5">
              {querying ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              {querying ? '查询中...' : '查询'}
            </Button>
            <Button onClick={handleExport} disabled={exporting || !queried || !entries.length} className="gap-1.5 bg-primary hover:bg-primary text-primary-foreground">
              <Download className="w-4 h-4" />
              {exporting ? '正在生成...' : (selectedIds.length ? `导出已选 ${selectedIds.length} 条` : '导出全部')}
            </Button>
          </div>
          {!current && <p className="mt-3 text-xs text-muted-foreground">请先导入并发布计分表数据，再按队伍查询导出。</p>}
          {queried && (
            <div className="mt-4">
              <div className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={allSelected} onChange={toggleAll} className="h-4 w-4 accent-primary" />
                  <span>{allSelected ? '取消全选' : '全选'}</span></label>
                <span className="text-xs">（共 {entries.length} 条，未勾选则导出全部）</span>
                {selectedIds.length > 0 && <button type="button" onClick={() => setSelected({})} className="ml-auto text-xs hover:text-primary">清空选择</button>}
              </div>
              <div className="space-y-2 max-h-[420px] overflow-auto">
                {entries.map(entry => (
                  <label key={entry.id} className={`flex items-start gap-3 rounded-lg border bg-card p-3 cursor-pointer transition-colors ${selected[entry.id] ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/25'}`}>
                    <input type="checkbox" checked={!!selected[entry.id]} onChange={e => setSelected(prev => ({ ...prev, [entry.id]: e.target.checked }))} className="mt-1 h-4 w-4 accent-primary" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-foreground">{entry.event_name}</div>
                      <div className="text-sm text-muted-foreground mt-1">{entry.group_name} · {entry.session_label} · {entry.team_name || entry.club_name}</div>
                      <div className="text-sm text-muted-foreground mt-1">姓名：{displayNames(entry.athlete_names)}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
