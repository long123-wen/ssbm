import { useState, useEffect, useMemo } from 'react';
import { FileCheck2, CheckCircle2, XCircle, RefreshCw, Download, ShieldCheck, ShieldOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { liabilityAgreementStore, teamProfileStore, clubStore, competitionStore } from '@/lib/store';
import { AGREEMENT_VERSION, getAgreementTitle } from '@/lib/liabilityAgreement';
import type { LiabilityAgreement } from '@/types';

export default function AdminAgreements({ competitionId }: { competitionId: string }) {
  const [records, setRecords] = useState<LiabilityAgreement[]>([]);
  const [teams, setTeams] = useState<{ id: string; name: string; clubId: string }[]>([]);
  const [clubs, setClubs] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [competitionName, setCompetitionName] = useState('');
  const [liabilityRequired, setLiabilityRequired] = useState(true);
  const [savingToggle, setSavingToggle] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [recs, teamList, clubList, comp] = await Promise.all([
        liabilityAgreementStore.getByCompetition(competitionId),
        teamProfileStore.getByCompetition(competitionId),
        clubStore.getAll().catch(() => []),
        competitionStore.getById(competitionId),
      ]);
      setRecords(recs);
      setTeams(teamList.map(t => ({ id: t.id, name: t.teamName, clubId: t.clubId })));
      setClubs(new Map(clubList.map(c => [c.id, c.clubName])));
      setCompetitionName(comp?.name || '');
      setLiabilityRequired(comp ? comp.liabilityRequired !== false : true);
    } finally {
      setLoading(false);
    }
  };

  const handleToggle = async (next: boolean) => {
    setSavingToggle(true);
    // 乐观更新
    const prev = liabilityRequired;
    setLiabilityRequired(next);
    try {
      await competitionStore.update(competitionId, { liabilityRequired: next });
      toast.success(next ? '已开启线上签署责任书' : '已关闭线上签署，报名不再要求签署责任书');
    } catch (e: any) {
      setLiabilityRequired(prev);
      toast.error('保存失败：' + (e?.message || '未知错误'));
    } finally {
      setSavingToggle(false);
    }
  };

  useEffect(() => { load(); }, [competitionId]);

  const signedMap = useMemo(() => new Map(records.map(r => [r.teamProfileId, r])), [records]);

  const rows = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return teams
      .filter(t => !kw || t.name.toLowerCase().includes(kw) || (clubs.get(t.clubId) || '').toLowerCase().includes(kw) || (signedMap.get(t.id)?.signerName || '').toLowerCase().includes(kw))
      .map(t => ({ team: t, agreement: signedMap.get(t.id) || null }))
      .sort((a, b) => Number(Boolean(b.agreement)) - Number(Boolean(a.agreement)));
  }, [teams, clubs, signedMap, search]);

  const signedCount = teams.filter(t => signedMap.has(t.id)).length;

  const handleExport = async () => {
    const { exportStyledExcel } = await import('@/lib/excelExport');
    await exportStyledExcel({
      sheetName: '责任书签署',
      fileName: `责任书签署情况_${new Date().toISOString().slice(0, 10)}.xlsx`,
      columns: [
        { header: '参赛单位', width: 28 },
        { header: '代表队', width: 22 },
        { header: '签署状态', width: 12 },
        { header: '签署人', width: 12 },
        { header: '签署身份', width: 14 },
        { header: '签署时间', width: 22 },
        { header: '责任书版本', width: 14 },
      ],
      rows: rows.map(({ team, agreement }) => [
        clubs.get(team.clubId) || '',
        team.name,
        agreement ? '已签署' : '未签署',
        agreement?.signerName || '',
        agreement?.signerRole || '',
        agreement ? new Date(agreement.signedAt).toLocaleString('zh-CN') : '',
        agreement?.agreementVersion || '',
      ]),
    });
  };

  if (loading) {
    return <div className="p-8 text-center text-muted-foreground"><RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2" />加载中...</div>;
  }

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-foreground">责任书签署</h2>
          <p className="text-muted-foreground text-sm mt-0.5">
            {competitionName ? `${getAgreementTitle(competitionName)} · ` : ''}已签署 {signedCount} / {teams.length} 支队伍 · 责任书版本 {AGREEMENT_VERSION}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={load} className="gap-1.5"><RefreshCw className="w-3.5 h-3.5" />刷新</Button>
          <Button variant="outline" size="sm" onClick={handleExport} className="gap-1.5"><Download className="w-3.5 h-3.5" />导出 Excel</Button>
        </div>
      </div>

      {/* 赛事级开关：控制该赛事是否需要线上签署责任书 */}
      <Card className={liabilityRequired ? 'border-successbg' : 'border-border'}>
        <CardContent className="p-4 flex flex-wrap items-center gap-3">
          <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${liabilityRequired ? 'bg-successbg text-successfg' : 'bg-muted text-muted-foreground'}`}>
            {liabilityRequired ? <ShieldCheck className="w-5 h-5" /> : <ShieldOff className="w-5 h-5" />}
          </div>
          <div className="flex-1 min-w-[200px]">
            <div className="font-medium text-foreground text-sm">线上签署责任书</div>
            <div className="text-xs text-muted-foreground mt-0.5">
              {liabilityRequired
                ? '已开启：队伍报名前须先签署《自愿参赛安全承诺责任书》，否则无法提交。'
                : '已关闭：本赛事报名不再要求签署责任书，队伍可直接报名。'}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-xs ${liabilityRequired ? 'text-successfg' : 'text-muted-foreground'}`}>{liabilityRequired ? '开启' : '关闭'}</span>
            <Switch checked={liabilityRequired} onCheckedChange={handleToggle} disabled={savingToggle} aria-label="线上签署责任书开关" />
          </div>
        </CardContent>
      </Card>

      <Input placeholder="搜索队伍 / 单位 / 签署人" value={search} onChange={e => setSearch(e.target.value)} className="max-w-sm" />

      {rows.length === 0 ? (
        <Card><CardContent className="p-10 text-center text-muted-foreground">暂无队伍数据</CardContent></Card>
      ) : (
        <div className="space-y-2">
          {rows.map(({ team, agreement }) => (
            <Card key={team.id} className="bg-card border-0 shadow-sm">
              <CardContent className="p-4 flex flex-wrap items-center gap-x-5 gap-y-2">
                <div className="flex-1 min-w-[200px]">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">{team.name}</span>
                    <span className="text-xs text-muted-foreground">{clubs.get(team.clubId) || ''}</span>
                  </div>
                  {agreement && (
                    <div className="text-xs text-muted-foreground mt-1">
                      签署人：{agreement.signerName} · {agreement.signerRole} · {new Date(agreement.signedAt).toLocaleString('zh-CN')}
                    </div>
                  )}
                </div>
                {agreement ? (
                  <Badge className="bg-successbg text-successfg border-successbg gap-1"><CheckCircle2 className="w-3 h-3" />已签署</Badge>
                ) : (
                  <Badge className="bg-warningbg text-warningfg border-warningbg gap-1"><XCircle className="w-3 h-3" />未签署</Badge>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground flex items-center gap-1">
        <FileCheck2 className="w-3.5 h-3.5" />
        {liabilityRequired
          ? '签署记录用于赛事备查；队伍签署一次即全队生效。关闭上方开关后，本赛事报名不再要求签署。'
          : '本赛事已关闭线上签署，以下为历史签署记录（如有），不影响报名。'}
      </p>
    </div>
  );
}
