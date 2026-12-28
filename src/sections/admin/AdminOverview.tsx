import { useState, useEffect, useMemo } from 'react';
import { Users, Trophy, ClipboardList, TrendingUp, Building2, MapPin, Calendar, CheckCircle2, Clock, BarChart3, Lock, Unlock, User, GraduationCap, UserCheck, Shield, Swords } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  competitionStore, registrationStore,
  eventStore, athleteStore, coachStore, leaderStore, clubStore,
  teamProfileStore,
} from '@/lib/store';
import type { TeamProfile } from '@/types';
import { evaluateDeadline, getCompetitionDisplayStatus } from '@/lib/deadline';

interface OverviewStats {
  openCompetition: any;
  totalRegistrations: number;
  confirmedRegistrations: number;
  pendingRegistrations: number;
  rejectedRegistrations: number;
  totalClubs: number;
  totalAthletes: number;
  totalEvents: number;
  totalTeams: number;
  byEvent: { name: string; count: number }[];
  byClub: { name: string; clubId: string; count: number; confirmed: number; teamName?: string; teamSlogan?: string }[];
}

const defaultStats: OverviewStats = {
  openCompetition: null,
  totalRegistrations: 0,
  confirmedRegistrations: 0,
  pendingRegistrations: 0,
  rejectedRegistrations: 0,
  totalClubs: 0,
  totalAthletes: 0,
  totalEvents: 0,
  totalTeams: 0,
  byEvent: [],
  byClub: [],
};

interface Props {
  competitionId: string;
  onNavigate?: (page: string, eventName?: string) => void;
}

export default function AdminOverview({ competitionId, onNavigate }: Props) {
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<OverviewStats>(defaultStats);
  const [togglingStatus, setTogglingStatus] = useState(false);

  // 参赛单位详情弹窗
  const [clubDetailOpen, setClubDetailOpen] = useState(false);
  const [clubDetailName, setClubDetailName] = useState('');
  const [clubDetailClubId, setClubDetailClubId] = useState('');
  const [clubDetailRegs, setClubDetailRegs] = useState<any[]>([]);
  const [clubDetailAthletes, setClubDetailAthletes] = useState<any[]>([]);
  const [clubDetailCoaches, setClubDetailCoaches] = useState<any[]>([]);
  const [clubDetailLeaders, setClubDetailLeaders] = useState<any[]>([]);
  const [clubDetailTeams, setClubDetailTeams] = useState<TeamProfile[]>([]);
  const [clubDetailLoading, setClubDetailLoading] = useState(false);

  const load = () => {
    setLoading(true);
    Promise.all([
      competitionStore.getById(competitionId),
      registrationStore.getByCompetition(competitionId),
      eventStore.getByCompetition(competitionId),
      athleteStore.getByCompetition(competitionId),
      teamProfileStore.getByCompetition(competitionId),
      clubStore.getAll(),
      // 精确计数：列表接口有单次行数上限，破千后会截断，统计数字必须走独立计数
      athleteStore.countByCompetition(competitionId).catch(() => -1),
    ]).then(([comp, compRegs, events, compAthletes, teams, allClubs, exactAthleteCount]) => {
      // 构建 clubId → clubName 映射（用于仅有队伍无报名的俱乐部）
      const clubNameById: Record<string, string> = {};
      allClubs.forEach(c => { clubNameById[c.id] = c.clubName; });
      // 构建 clubId → team 映射
      const teamByClub: Record<string, TeamProfile> = {};
      teams.forEach(t => { teamByClub[t.clubId] = t; });

      const byEventMap: Record<string, number> = {};
      compRegs.forEach(r => {
        byEventMap[r.eventName] = (byEventMap[r.eventName] || 0) + 1;
      });

      const byClubMap: Record<string, { name: string; clubId: string; count: number; confirmed: number; teamName?: string; teamSlogan?: string }> = {};
      const regClubIds = new Set<string>();
      const regAthleteIds = new Set<string>();
      compRegs.forEach(r => {
        if (!byClubMap[r.clubId]) {
          const team = teamByClub[r.clubId];
          byClubMap[r.clubId] = { name: r.clubName, clubId: r.clubId, count: 0, confirmed: 0, teamName: team?.teamName, teamSlogan: team?.slogan };
        }
        byClubMap[r.clubId].count++;
        if (r.status === 'confirmed') byClubMap[r.clubId].confirmed++;
        regClubIds.add(r.clubId);
        r.athletes.forEach(a => regAthleteIds.add(a.athleteId));
      });

      // 把只有队伍资料（无报名记录）的俱乐部也纳入统计
      teams.forEach(t => {
        regClubIds.add(t.clubId);
        if (!byClubMap[t.clubId]) {
          const clubName = clubNameById[t.clubId] || t.teamName;
          byClubMap[t.clubId] = { name: clubName, clubId: t.clubId, count: 0, confirmed: 0, teamName: t.teamName, teamSlogan: t.slogan };
        }
      });

      // 俱乐部数 = 有报名或有队伍的并集
      const totalClubs = regClubIds.size;
      // 运动员数：优先用精确计数（不受列表上限影响）；
      // 若出现「有报名但不在 athletes 表」的历史脏数据，用并集兜底补上。
      const athleteUnionSize = new Set([
        ...regAthleteIds,
        ...compAthletes.map(a => a.id),
      ]).size;
      const totalAthletes = exactAthleteCount >= 0
        ? Math.max(exactAthleteCount, athleteUnionSize)
        : athleteUnionSize;

      setStats({
        openCompetition: comp,
        totalRegistrations: compRegs.length,
        confirmedRegistrations: compRegs.filter(r => r.status === 'confirmed').length,
        pendingRegistrations: compRegs.filter(r => r.status === 'pending').length,
        rejectedRegistrations: compRegs.filter(r => r.status === 'rejected').length,
        totalClubs,
        totalAthletes,
        totalEvents: events.length,
        totalTeams: teams.length,
        byEvent: Object.entries(byEventMap)
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count),
        byClub: Object.values(byClubMap)
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
      });
      setLoading(false);
    }).catch(() => setLoading(false));
  };

  useEffect(load, [competitionId]);

  const openClubDetail = async (clubName: string, clubId?: string) => {
    setClubDetailName(clubName);
    setClubDetailClubId(clubId || '');
    setClubDetailOpen(true);
    setClubDetailLoading(true);
    setClubDetailTeams([]);
    try {
      // 并行加载报名、人员、队伍数据
      const promises: Promise<any>[] = [
        registrationStore.getByCompetition(competitionId),
        athleteStore.getByCompetition(competitionId),
        coachStore.getByCompetition(competitionId),
        leaderStore.getByCompetition(competitionId),
      ];
      if (clubId) {
        promises.push(teamProfileStore.getByCompetitionAndClub(competitionId, clubId));
      }

      const results = await Promise.all(promises);
      const regs = results[0] as any[];
      const compAthletes = results[1] as any[];
      const compCoaches = results[2] as any[];
      const compLeaders = results[3] as any[];
      const teams = clubId ? (results[4] as TeamProfile[]) : [];

      const clubRegs = regs.filter((r: any) => r.clubName === clubName);
      setClubDetailRegs(clubRegs);
      setClubDetailAthletes(compAthletes.filter((a: any) => a.clubName === clubName));
      setClubDetailCoaches(compCoaches.filter((c: any) => c.clubName === clubName));
      setClubDetailLeaders(compLeaders.filter((l: any) => l.clubName === clubName));
      setClubDetailTeams(teams);
    } catch {
      toast.error('加载参赛单位详情失败');
    } finally {
      setClubDetailLoading(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!stats.openCompetition || togglingStatus) return;
    const comp = stats.openCompetition;
    const decision = evaluateDeadline({
      status: comp.status,
      registration_deadline: comp.registrationDeadline,
      force_open: comp.forceOpen,
    });
    setTogglingStatus(true);
    try {
      if (comp.status !== 'open') {
        // 关闭/草稿/结束 → 手动开放
        await competitionStore.update(competitionId, { status: 'open' });
        toast.success('报名已开放');
      } else if (comp.forceOpen) {
        // 当前处于「特殊开放」→ 取消，恢复截止
        await competitionStore.update(competitionId, { forceOpen: false });
        toast.success('已取消特殊开放，恢复报名截止');
      } else if (decision.ok) {
        // 正常开放中（未过截止）→ 截止
        await competitionStore.update(competitionId, { status: 'closed' });
        toast.success('报名已截止');
      } else {
        // status=open 但已过截止时间 → 特殊情况一键强制开放
        await competitionStore.update(competitionId, { forceOpen: true });
        toast.success('已临时开放报名（特殊情况），俱乐部端恢复正常报名');
      }
      load();
    } catch (err: any) {
      toast.error('操作失败：' + (err?.message || '请重试'));
    } finally {
      setTogglingStatus(false);
    }
  };

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[300px]">
        <div className="text-muted-foreground">加载中...</div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <OverviewHeader
        competition={stats.openCompetition}
        togglingStatus={togglingStatus}
        onToggleStatus={handleToggleStatus}
      />

      <OverviewStatCards stats={stats} onNavigate={onNavigate} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <OverviewReviewPanel stats={stats} />
        <OverviewEventDistribution
          byEvent={stats.byEvent}
          onNavigate={onNavigate}
        />
      </div>

      <OverviewClubRanking byClub={stats.byClub} onOpenDetail={openClubDetail} />

      <OverviewQuickGuide onNavigate={onNavigate} />

      <ClubDetailDialog
        open={clubDetailOpen}
        onOpenChange={setClubDetailOpen}
        clubName={clubDetailName}
        regs={clubDetailRegs}
        athletes={clubDetailAthletes}
        coaches={clubDetailCoaches}
        leaders={clubDetailLeaders}
        teams={clubDetailTeams}
        loading={clubDetailLoading}
      />
    </div>
  );
}

// ============================================================================
// 子组件（按职责拆分；同文件内联以保留 AdminPersonnel 风格的内聚性）
// ============================================================================

/**
 * 顶部赛事横幅 + 状态切换按钮
 */
interface OverviewHeaderProps {
  competition: any;
  togglingStatus: boolean;
  onToggleStatus: () => void;
}

function OverviewHeader({ competition, togglingStatus, onToggleStatus }: OverviewHeaderProps) {
  if (!competition) return null;
  // 展示态与截止时间联动：报名截止后、比赛日期未过 → 「报名已截止」；
  // 超过比赛结束日期 → 「赛事已结束」；force_open=1 → 「报名开放中（特殊开放）」
  const deadlineDecision = evaluateDeadline({
    status: competition.status,
    registration_deadline: competition.registrationDeadline,
    force_open: competition.forceOpen,
  });
  const effectivelyOpen = competition.status === 'open' && deadlineDecision.ok;
  const displayStatus = getCompetitionDisplayStatus(competition);
  const badgeText = effectivelyOpen
    ? (competition.forceOpen ? '报名开放中（特殊开放）' : '报名开放中')
    : displayStatus === 'completed' ? '赛事已结束'
    : displayStatus === 'closed' ? '报名已截止'
    : competition.status === 'draft' ? '草稿' : competition.status;
  const badgeTitle = competition.status !== 'open' ? '点击开放报名'
    : competition.forceOpen ? '点击取消特殊开放，恢复报名截止'
    : effectivelyOpen ? '点击截止报名'
    : '已过截止时间，点击可临时开放报名（特殊情况）';
  return (
    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-900 via-brand-800 to-brand-950 p-6 text-white">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-primary/20 via-transparent to-transparent" />
      <div className="relative flex items-center gap-5">
        <div className="w-14 h-14 rounded-2xl bg-white/10 backdrop-blur flex items-center justify-center shrink-0 ring-1 ring-white/20">
          <Trophy className="w-7 h-7 text-blue-300" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-xs font-medium text-blue-300/90 uppercase tracking-wider mb-1">当前管理赛事</div>
          <div className="font-bold text-xl truncate">{competition.name}</div>
          <div className="text-white/70 text-sm mt-1.5 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5" />
            {competition.venue}
            <span className="text-white/40 mx-1">·</span>
            <Calendar className="w-3.5 h-3.5" />
            {competition.startDate} ~ {competition.endDate}
          </div>
        </div>
        <button
          onClick={onToggleStatus}
          disabled={togglingStatus}
          className={`shrink-0 text-xs font-medium px-3 py-1.5 rounded-full border transition-all flex items-center gap-1.5 cursor-pointer ${
            effectivelyOpen
              ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30 border-emerald-400/30 hover:bg-emerald-500/30'
              : 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/30 border-amber-400/30 hover:bg-amber-500/30'
          } ${togglingStatus ? 'opacity-50 cursor-wait' : ''}`}
          title={badgeTitle}
        >
          {togglingStatus ? (
            <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
          ) : effectivelyOpen ? (
            <Unlock className="w-3.5 h-3.5" />
          ) : (
            <Lock className="w-3.5 h-3.5" />
          )}
          {badgeText}
        </button>
      </div>
    </div>
  );
}

/**
 * 顶部 4 张统计卡片
 */
interface OverviewStatCardsProps {
  stats: OverviewStats;
  onNavigate?: (page: string) => void;
}

function OverviewStatCards({ stats, onNavigate }: OverviewStatCardsProps) {
  const cards = useMemo(() => [
    {
      label: '参赛队伍', value: stats.totalClubs, unit: '支',
      icon: <Building2 className="w-5 h-5" />,
      bgClass: 'bg-primary/5', textClass: 'text-primary',
      change: `队伍 ${stats.totalTeams} 支 · 运动员 ${stats.totalAthletes} 人`,
      navigateTo: 'personnel' as const,
    },
    {
      label: '报名总数', value: stats.totalRegistrations, unit: '条',
      icon: <ClipboardList className="w-5 h-5" />,
      bgClass: 'bg-infobg', textClass: 'text-infofg',
      change: `已确认 ${stats.confirmedRegistrations} 条`,
      navigateTo: 'registrations' as const,
    },
    {
      label: '待审核', value: stats.pendingRegistrations, unit: '条',
      icon: <Clock className="w-5 h-5" />,
      bgClass: stats.pendingRegistrations > 0 ? 'bg-warningbg' : 'bg-successbg',
      textClass: stats.pendingRegistrations > 0 ? 'text-warningfg' : 'text-successfg',
      change: stats.pendingRegistrations > 0 ? '需要处理' : '全部已处理',
      navigateTo: 'registrations' as const,
    },
    {
      label: '竞赛项目', value: stats.totalEvents, unit: '项',
      icon: <Trophy className="w-5 h-5" />,
      bgClass: 'bg-violetbg', textClass: 'text-violetfg',
      change: '当前赛事',
      navigateTo: 'events' as const,
    },
  ], [stats.totalClubs, stats.totalTeams, stats.totalAthletes, stats.totalRegistrations, stats.confirmedRegistrations, stats.pendingRegistrations, stats.totalEvents]);

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {cards.map((s, i) => (
        <Card
          key={i}
          className="relative overflow-hidden bg-card border border-border/60 shadow-sm hover:shadow-md hover:border-border hover:-translate-y-0.5 cursor-pointer transition-all duration-200"
          onClick={() => onNavigate?.(s.navigateTo)}
        >
          <CardContent className="p-5">
            <div className="flex items-start justify-between mb-4">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${s.bgClass} ${s.textClass} ring-1 ring-border/40`}>
                {s.icon}
              </div>
            </div>
            <div className="text-[28px] font-bold text-foreground tracking-tight leading-none">
              {s.value}
              <span className="text-sm font-normal text-muted-foreground ml-1">{s.unit}</span>
            </div>
            <div className="text-sm text-muted-foreground mt-1.5 font-medium">{s.label}</div>
            <div className={`text-xs mt-2.5 flex items-center gap-1 ${s.textClass}`}>
              <div className="w-1 h-1 rounded-full bg-current opacity-50" />
              {s.change}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/**
 * 审核进度面板（已处理/待审/已确认/已拒绝 + 确认率）
 */
interface OverviewReviewPanelProps {
  stats: OverviewStats;
}

function OverviewReviewPanel({ stats }: OverviewReviewPanelProps) {
  const { reviewPct, confirmPct } = useMemo(() => {
    const total = stats.totalRegistrations;
    return {
      reviewPct: total > 0
        ? Math.round(((stats.confirmedRegistrations + stats.rejectedRegistrations) / total) * 100)
        : 0,
      confirmPct: total > 0
        ? Math.round((stats.confirmedRegistrations / total) * 100)
        : 0,
    };
  }, [stats.totalRegistrations, stats.confirmedRegistrations, stats.rejectedRegistrations]);

  if (stats.totalRegistrations === 0) return null;

  return (
    <Card className="bg-card border border-border/60 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold text-foreground flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-primary" />审核进度
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <div className="flex justify-between text-sm mb-1.5">
            <span className="text-muted-foreground font-medium">已处理</span>
            <span className="text-foreground font-bold">{reviewPct}%</span>
          </div>
          <div className="bg-muted rounded-full h-2.5 overflow-hidden">
            <div className="h-2.5 rounded-full bg-primary transition-all duration-700" style={{ width: `${reviewPct}%` }} />
          </div>
          <div className="text-xs text-muted-foreground mt-1">
            {stats.confirmedRegistrations + stats.rejectedRegistrations} / {stats.totalRegistrations} 条已处理
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: '待审核', count: stats.pendingRegistrations, cls: 'bg-warningbg text-warningfg border-amber-100' },
            { label: '已确认', count: stats.confirmedRegistrations, cls: 'bg-successbg text-successfg border-green-100' },
            { label: '已拒绝', count: stats.rejectedRegistrations, cls: 'bg-dangerbg text-dangerfg border-red-100' },
          ].map(s => (
            <div key={s.label} className={`rounded-xl border p-3 text-center ${s.cls}`}>
              <div className="text-xl font-bold">{s.count}</div>
              <div className="text-xs mt-0.5">{s.label}</div>
            </div>
          ))}
        </div>
        <div>
          <div className="flex justify-between text-sm mb-1.5">
            <span className="text-muted-foreground">确认率</span>
            <span className="text-successfg font-bold">{confirmPct}%</span>
          </div>
          <div className="bg-muted rounded-full h-2 overflow-hidden">
            <div className="h-2 rounded-full bg-emerald-500 transition-all duration-700" style={{ width: `${confirmPct}%` }} />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * 各项目报名分布（条形图）
 */
interface OverviewEventDistributionProps {
  byEvent: { name: string; count: number }[];
  onNavigate?: (page: string, eventName?: string) => void;
}

function OverviewEventDistribution({ byEvent, onNavigate }: OverviewEventDistributionProps) {
  if (byEvent.length === 0) return null;
  const max = byEvent[0]?.count || 1;
  const colors = ['bg-primary', 'bg-cyan-500', 'bg-violet-500', 'bg-emerald-500', 'bg-amber-500'];

  return (
    <Card className="bg-card border border-border/60 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold text-foreground flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-primary" />各项目报名分布
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-3.5">
          {byEvent.map((item, i) => {
            const pct = Math.round((item.count / max) * 100);
            const color = colors[i % colors.length];
            return (
              <div key={i}>
                <div className="flex items-center justify-between mb-1">
                  <button
                    className="text-sm text-foreground font-medium truncate max-w-[60%] hover:text-primary hover:underline cursor-pointer text-left"
                    onClick={() => onNavigate?.('registrations', item.name)}
                    title="点击查看该项目报名"
                  >
                    {item.name}
                  </button>
                  <span className="text-sm font-bold text-muted-foreground tabular-nums">{item.count} <span className="text-xs text-muted-foreground font-normal">条</span></span>
                </div>
                <div className="bg-muted rounded-full h-2.5 overflow-hidden">
                  <div className={`h-2.5 rounded-full transition-all duration-700 ease-out ${color}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * 队伍报名排行（前 8）
 */
interface OverviewClubRankingProps {
  byClub: OverviewStats['byClub'];
  onOpenDetail: (clubName: string, clubId: string) => void;
}

function OverviewClubRanking({ byClub, onOpenDetail }: OverviewClubRankingProps) {
  if (byClub.length === 0) return null;
  const max = byClub[0]?.count || 1;
  const medals = ['🥇', '🥈', '🥉'];

  return (
    <Card className="bg-card border border-border/60 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold text-foreground flex items-center gap-2">
          <Building2 className="w-4 h-4 text-primary" />队伍报名排行
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-2.5">
          {byClub.map((item, i) => {
            const pct = Math.round((item.count / max) * 100);
            const confirmRate = item.count > 0 ? Math.round((item.confirmed / item.count) * 100) : 0;
            return (
              <div key={i} className="flex items-center gap-3">
                <div className="w-7 text-center text-sm">
                  {i < 3 ? medals[i] : <span className="text-muted-foreground text-xs font-medium">{i + 1}</span>}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between mb-1">
                    <div className="min-w-0">
                      <button
                        className="text-sm font-medium text-foreground truncate hover:text-primary hover:underline cursor-pointer text-left block max-w-full"
                        onClick={() => onOpenDetail(item.name, item.clubId)}
                        title="点击查看详情"
                      >
                        {item.name}
                      </button>
                      {item.teamName && (
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <Swords className="w-3 h-3 text-amber-500 shrink-0" />
                          <span className="text-xs text-warningfg font-medium truncate">{item.teamName}</span>
                          {item.teamSlogan && (
                            <span className="text-xs text-muted-foreground truncate hidden sm:inline">— {item.teamSlogan}</span>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-2">
                      <span className="text-xs text-muted-foreground">{confirmRate}% 已确认</span>
                      <span className="text-sm font-bold text-foreground">{item.count}</span>
                    </div>
                  </div>
                  <div className="bg-muted rounded-full h-1.5 overflow-hidden">
                    <div className="h-1.5 rounded-full bg-primary transition-all duration-700" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * 快速操作指引（首次进入引导）
 */
interface OverviewQuickGuideProps {
  onNavigate?: (page: string) => void;
}

function OverviewQuickGuide({ onNavigate }: OverviewQuickGuideProps) {
  const steps = [
    { text: '在「选择赛事」页创建新赛事', nav: null },
    { text: '在「项目 & 分组」中添加竞赛项目与分组', nav: 'events' },
    { text: '在「限报配置」中设置各分组限报数量', nav: 'limits' },
    { text: '在「报名审核」中确认各参赛单位报名', nav: 'registrations' },
    { text: '在「出场顺序」中生成并导出出场顺序表', nav: 'orderbook' },
  ];

  return (
    <Card className="border border-border/60 shadow-sm bg-gradient-to-br from-muted bg-card">
      <CardContent className="p-6">
        <div className="flex items-center gap-2.5 mb-4">
          <div className="w-7 h-7 rounded-lg bg-primary/10 flex items-center justify-center">
            <TrendingUp className="w-3.5 h-3.5 text-primary" />
          </div>
          <div className="font-semibold text-foreground">快速操作指引</div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2.5 text-sm text-muted-foreground">
          {steps.map((step, i) => (
            <div
              key={i}
              onClick={() => step.nav && onNavigate?.(step.nav)}
              className={`flex items-start gap-2.5 ${step.nav ? 'cursor-pointer hover:text-primary transition-colors' : ''}`}
            >
              <span className="w-5 h-5 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">{i + 1}</span>
              {step.text}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * 参赛单位详情弹窗（队伍资料 + 人员统计 + 报名项目 + 人员名单）
 *
 * 数据由父组件异步加载并以 props 传入——本组件为纯渲染，
 * 不持有任何 useState（除 onOpenChange）。
 */
interface ClubDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clubName: string;
  regs: any[];
  athletes: any[];
  coaches: any[];
  leaders: any[];
  teams: TeamProfile[];
  loading: boolean;
}

function ClubDetailDialog({
  open, onOpenChange, clubName, regs, athletes, coaches, leaders, teams, loading,
}: ClubDetailDialogProps) {
  // 报名项目按 eventName 聚合
  const eventDistribution = useMemo(() => {
    const map: Record<string, { count: number; confirmed: number; groupSet: Set<string> }> = {};
    regs.forEach(r => {
      if (!map[r.eventName]) map[r.eventName] = { count: 0, confirmed: 0, groupSet: new Set() };
      map[r.eventName].count++;
      if (r.status === 'confirmed') map[r.eventName].confirmed++;
      map[r.eventName].groupSet.add(r.groupName);
    });
    return map;
  }, [regs]);

  // 人员统计卡片数据
  const peopleStats = useMemo(() => [
    { label: '运动员', count: athletes.length, icon: <User className="w-4 h-4" />, color: 'blue' },
    { label: '教练员', count: coaches.length, icon: <GraduationCap className="w-4 h-4" />, color: 'emerald' },
    { label: '领队', count: leaders.length, icon: <UserCheck className="w-4 h-4" />, color: 'violet' },
  ], [athletes.length, coaches.length, leaders.length]);

  const bgMap: Record<string, string> = {
    blue: 'bg-primary/5 text-primary',
    emerald: 'bg-successbg text-successfg',
    violet: 'bg-violetbg text-violetfg',
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-primary" />
            {clubName}
            <Badge className="ml-2 bg-primary/10 text-primary border-0">{regs.length} 条报名</Badge>
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="text-center py-10 text-muted-foreground text-sm">加载中...</div>
        ) : (
          <div className="space-y-5">
            {teams.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider">参赛队伍 ({teams.length})</div>
                {teams.map(team => (
                  <div key={team.id} className="rounded-xl border border-amber-200/60 bg-gradient-to-br from-amber-50 to-orange-50 p-3">
                    <div className="flex items-center gap-3">
                      {team.logoUrl ? (
                        <img src={team.logoUrl} alt={team.teamName} className="w-10 h-10 rounded-xl object-cover ring-2 ring-warningbg shrink-0" />
                      ) : (
                        <div className="w-10 h-10 rounded-xl bg-warningbg flex items-center justify-center shrink-0 ring-2 ring-warningbg">
                          <Shield className="w-5 h-5 text-amber-500" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Swords className="w-4 h-4 text-amber-500 shrink-0" />
                          <span className="font-bold text-foreground text-sm truncate">{team.teamName}</span>
                        </div>
                        {team.slogan && (
                          <div className="text-xs text-muted-foreground mt-0.5 truncate">{team.slogan}</div>
                        )}
                        <div className="text-xs text-muted-foreground mt-0.5">
                          创建于 {new Date(team.createdAt).toLocaleDateString('zh-CN')}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              {peopleStats.map(s => (
                <div key={s.label} className="rounded-xl border border-border p-3 text-center">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center mx-auto mb-1.5 ${bgMap[s.color]}`}>
                    {s.icon}
                  </div>
                  <div className="text-xl font-bold text-foreground">{s.count}</div>
                  <div className="text-xs text-muted-foreground">{s.label}</div>
                </div>
              ))}
            </div>

            {regs.length > 0 && (
              <div>
                <div className="text-sm font-semibold text-foreground mb-2.5">报名项目</div>
                <div className="space-y-2">
                  {Object.entries(eventDistribution).map(([evName, data]) => (
                    <div key={evName} className="flex items-center justify-between p-2.5 rounded-lg bg-muted">
                      <div>
                        <div className="text-sm font-medium text-foreground">{evName}</div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {Array.from(data.groupSet).join('、')} · {data.confirmed}/{data.count} 已确认
                        </div>
                      </div>
                      <Badge className={`text-xs border-0 ${data.confirmed === data.count ? 'bg-successbg text-successfg' : 'bg-warningbg text-warningfg'}`}>
                        {data.confirmed === data.count ? '全部确认' : '待审核'}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {athletes.length > 0 && (
              <div>
                <div className="text-sm font-semibold text-foreground mb-2.5">运动员名单</div>
                <div className="flex flex-wrap gap-1.5">
                  {athletes.map(a => (
                    <Badge key={a.id} className={`text-xs border-0 ${a.gender === 'male' ? 'bg-primary/5 text-primary' : 'bg-pinkbg text-pinkfg'}`}>
                      {a.name}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {(coaches.length > 0 || leaders.length > 0) && (
              <div>
                <div className="text-sm font-semibold text-foreground mb-2.5">工作人员</div>
                <div className="space-y-1.5">
                  {coaches.map(c => (
                    <div key={c.id} className="flex items-center gap-2 text-sm text-muted-foreground">
                      <GraduationCap className="w-3.5 h-3.5 text-emerald-500" />
                      <span>{c.name}</span>
                      <span className="text-xs text-muted-foreground">{c.phone}</span>
                    </div>
                  ))}
                  {leaders.map(l => (
                    <div key={l.id} className="flex items-center gap-2 text-sm text-muted-foreground">
                      <UserCheck className="w-3.5 h-3.5 text-violet-500" />
                      <span>{l.name}</span>
                      <span className="text-xs text-muted-foreground">{l.phone}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
