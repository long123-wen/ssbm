import { useState, useEffect, useMemo } from 'react';
import { Users, Trophy, ClipboardList, TrendingUp, Building2, MapPin, Calendar, CheckCircle2, Clock, BarChart3, Lock, Unlock, User, GraduationCap, UserCheck, Shield, Swords, ChevronLeft, ChevronRight, ArrowUpRight } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  competitionStore, registrationStore,
  eventStore, athleteStore, coachStore, leaderStore, clubStore,
  teamProfileStore, adminAuth,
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
    <div className="space-y-5">
      <OverviewHomeHeader
        competition={stats.openCompetition}
        togglingStatus={togglingStatus}
        onToggleStatus={handleToggleStatus}
        stats={stats}
        onNavigate={onNavigate}
      />

      <OverviewStatCards stats={stats} onNavigate={onNavigate} />

      <OverviewActivity byEvent={stats.byEvent} onNavigate={onNavigate} />

      <OverviewTeamsRow
        byClub={stats.byClub}
        onOpenDetail={openClubDetail}
        onNavigate={onNavigate}
      />

      <OverviewPopularEvents byEvent={stats.byEvent} onNavigate={onNavigate} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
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
 * Home 欢迎区 + 统计胶囊 + 赛事状态切换（参考图头部结构）
 */
interface OverviewHomeHeaderProps {
  competition: any;
  togglingStatus: boolean;
  onToggleStatus: () => void;
  stats: OverviewStats;
  onNavigate?: (page: string, eventName?: string) => void;
}

function OverviewHomeHeader({ competition, togglingStatus, onToggleStatus, stats, onNavigate }: OverviewHomeHeaderProps) {
  const adminName = adminAuth.getCurrentUser()?.displayName || '管理员';
  const deadlineDecision = competition ? evaluateDeadline({
    status: competition.status,
    registration_deadline: competition.registrationDeadline,
    force_open: competition.forceOpen,
  }) : null;
  const effectivelyOpen = !!competition && competition.status === 'open' && !!deadlineDecision?.ok;
  const displayStatus = competition ? getCompetitionDisplayStatus(competition) : '';
  const badgeText = effectivelyOpen
    ? (competition.forceOpen ? '报名开放中（特殊开放）' : '报名开放中')
    : displayStatus === 'completed' ? '赛事已结束'
    : displayStatus === 'closed' ? '报名已截止'
    : competition?.status === 'draft' ? '草稿' : competition?.status || '';
  const badgeTitle = competition?.status !== 'open' ? '点击开放报名'
    : competition?.forceOpen ? '点击取消特殊开放，恢复报名截止'
    : effectivelyOpen ? '点击截止报名'
    : '已过截止时间，点击可临时开放报名（特殊情况）';

  return (
    <div className="admin-home-greeting">
      <div className="min-w-0">
        <div className="text-[26px] font-extrabold tracking-tight text-foreground leading-tight">Home</div>
        <div className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5 flex-wrap">
          <span>欢迎回来，{adminName}</span>
          <span className="opacity-50">·</span>
          <span className="font-medium text-foreground/80 truncate">{competition?.name || '当前赛事'}</span>
          {competition?.venue && (
            <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" />{competition.venue}</span>
          )}
          {competition?.startDate && (
            <span className="inline-flex items-center gap-1"><Calendar className="w-3 h-3" />{competition.startDate}</span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2.5 flex-wrap">
        <button className="admin-pill-stat" onClick={() => onNavigate?.('registrations')} title="查看报名总数">
          <div className="w-8 h-8 rounded-xl bg-violetbg text-violetfg flex items-center justify-center"><ClipboardList className="w-4 h-4" /></div>
          <div><div className="text-sm font-bold leading-tight">{stats.totalRegistrations}</div><div className="text-[10px] text-muted-foreground">报名总数</div></div>
        </button>
        <button className="admin-pill-stat" onClick={() => onNavigate?.('registrations')} title="查看已确认报名">
          <div className="w-8 h-8 rounded-xl bg-successbg text-successfg flex items-center justify-center"><CheckCircle2 className="w-4 h-4" /></div>
          <div><div className="text-sm font-bold leading-tight">{stats.confirmedRegistrations}</div><div className="text-[10px] text-muted-foreground">已确认</div></div>
        </button>
        <button className="admin-pill-stat" onClick={() => onNavigate?.('registrations')} title="查看待审核报名">
          <div className="w-8 h-8 rounded-xl bg-warningbg text-warningfg flex items-center justify-center"><Clock className="w-4 h-4" /></div>
          <div><div className="text-sm font-bold leading-tight">{stats.pendingRegistrations}</div><div className="text-[10px] text-muted-foreground">待审核</div></div>
        </button>
        {competition && (
          <button
            onClick={onToggleStatus}
            disabled={togglingStatus}
            className={`shrink-0 text-xs font-semibold px-3.5 py-2 rounded-full border transition-all flex items-center gap-1.5 cursor-pointer ${
              effectivelyOpen
                ? 'bg-successbg text-successfg border-successbg hover:brightness-95'
                : 'bg-warningbg text-warningfg border-warningbg hover:brightness-95'
            } ${togglingStatus ? 'opacity-50 cursor-wait' : ''}`}
            title={badgeTitle}
          >
            {togglingStatus ? (
              <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
            ) : effectivelyOpen ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {badgeText}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * My activity 风格：项目报名柱状图（最高/选中柱高亮紫罗兰，点击柱跳转筛选）
 */
interface OverviewActivityProps {
  byEvent: OverviewStats['byEvent'];
  onNavigate?: (page: string, eventName?: string) => void;
}

function OverviewActivity({ byEvent, onNavigate }: OverviewActivityProps) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const list = byEvent.slice(0, 7);
  if (list.length === 0) return null;
  const max = Math.max(...list.map(e => e.count), 1);
  const activeIdx = selectedIdx !== null && selectedIdx < list.length ? selectedIdx : Math.min(3, list.length - 1);
  const featured = [list[activeIdx], list[(activeIdx + 1) % list.length]].filter(Boolean);

  return (
    <Card className="bg-card border border-border/70 shadow-xs">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div>
          <CardTitle className="text-base font-bold">报名活跃度</CardTitle>
          <div className="text-[11px] text-muted-foreground mt-0.5">各项目报名人次分布 · 点击柱条筛选</div>
        </div>
        <button onClick={() => onNavigate?.('registrations')} className="text-xs text-muted-foreground hover:text-primary flex items-center gap-0.5">See all <ChevronRight className="w-3.5 h-3.5" /></button>
      </CardHeader>
      <CardContent className="pt-3 flex flex-col sm:flex-row gap-6">
        <div className="flex-1 h-[190px] flex items-end justify-around gap-2 px-1">
          {list.map((item, i) => {
            const h = Math.max(16, Math.round((item.count / max) * 150));
            return (
              <button key={i} onClick={() => { setSelectedIdx(i); onNavigate?.('registrations', item.name); }}
                className="flex-1 flex flex-col items-center gap-2 group min-w-0" title={`${item.name}：${item.count} 条`}>
                <span className={`text-[10px] font-semibold tabular-nums ${i === activeIdx ? 'text-primary' : 'text-muted-foreground/70'}`}>{item.count}</span>
                <div className={`admin-activity-bar w-full max-w-[44px] ${i === activeIdx ? 'is-highlight' : ''}`} style={{ height: `${h}px` }} />
                <span className="text-[10px] text-muted-foreground truncate w-full text-center group-hover:text-primary">{item.name.slice(0, 4)}</span>
              </button>
            );
          })}
        </div>
        <div className="sm:w-52 shrink-0 space-y-2.5 sm:border-l sm:border-border/60 sm:pl-5">
          {featured.map((item, i) => (
            <button key={i} onClick={() => onNavigate?.('registrations', item.name)}
              className="w-full rounded-2xl bg-secondary/65 hover:bg-secondary px-3.5 py-3 text-left transition-colors">
              <div className="text-[10px] text-muted-foreground">{i === 0 ? '当前选中' : '热门项目'}</div>
              <div className="text-xs font-bold text-foreground truncate mt-0.5">{item.name}</div>
              <div className="text-[11px] text-primary font-semibold mt-1">{item.count} 条报名 <ArrowUpRight className="w-3 h-3 inline" /></div>
            </button>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Your teachers 风格：参赛单位头像行（点击看详情，+ 进入队伍管理）
 */
interface OverviewTeamsRowProps {
  byClub: OverviewStats['byClub'];
  onOpenDetail: (clubName: string, clubId: string) => void;
  onNavigate?: (page: string) => void;
}

const AVATAR_GRADIENTS = [
  'linear-gradient(135deg,#7B7BF9,#5555EA)',
  'linear-gradient(135deg,#F0A4C2,#DF6FA5)',
  'linear-gradient(135deg,#6FD3C3,#29AF9B)',
  'linear-gradient(135deg,#F6BE7E,#E78C46)',
  'linear-gradient(135deg,#8FB4FA,#5A86E8)',
];

function OverviewTeamsRow({ byClub, onOpenDetail, onNavigate }: OverviewTeamsRowProps) {
  if (byClub.length === 0) return null;
  const top = byClub.slice(0, 5);
  return (
    <Card className="bg-card border border-border/70 shadow-xs">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div>
          <CardTitle className="text-base font-bold">参赛单位</CardTitle>
          <div className="text-[11px] text-muted-foreground mt-0.5">点击查看队伍资料与人员</div>
        </div>
        <button onClick={() => onNavigate?.('personnel')} className="text-xs text-muted-foreground hover:text-primary flex items-center gap-0.5">See all <ChevronRight className="w-3.5 h-3.5" /></button>
      </CardHeader>
      <CardContent className="pt-3 flex items-start gap-4 overflow-x-auto">
        {top.map((item, i) => (
          <button key={item.clubId || i} onClick={() => onOpenDetail(item.name, item.clubId)} className="flex flex-col items-center gap-2 min-w-[92px] max-w-[110px]">
            <div className="admin-avatar-circle" style={{ background: AVATAR_GRADIENTS[i % AVATAR_GRADIENTS.length] }}>
              {item.name?.[0] || '队'}
            </div>
            <span className="text-xs font-medium text-foreground truncate w-full text-center">{item.name}</span>
            <span className="text-[10px] text-muted-foreground">{item.count} 条报名</span>
          </button>
        ))}
        <button onClick={() => onNavigate?.('personnel')} title="管理队伍与人员" className="flex flex-col items-center gap-2 min-w-[68px]">
          <div className="w-14 h-14 rounded-full bg-secondary border border-border/70 flex items-center justify-center text-xl text-muted-foreground hover:text-primary hover:border-primary/40 transition-colors">+</div>
          <span className="text-[11px] text-muted-foreground">队伍管理</span>
        </button>
      </CardContent>
    </Card>
  );
}

/**
 * Popular courses 风格：热门项目卡片（支持左右翻页与点击筛选）
 */
interface OverviewPopularEventsProps {
  byEvent: OverviewStats['byEvent'];
  onNavigate?: (page: string, eventName?: string) => void;
}

const TILE_THEMES = [
  { bg: 'linear-gradient(135deg,#EEF0FF 0%,#F8F9FF 100%)', chip: 'bg-violetbg text-violetfg', icon: <Trophy className="w-6 h-6 text-violetfg" /> },
  { bg: 'linear-gradient(135deg,#E9F6FF 0%,#F5FBFF 100%)', chip: 'bg-infobg text-infofg', icon: <ClipboardList className="w-6 h-6 text-infofg" /> },
  { bg: 'linear-gradient(135deg,#E9F9F2 0%,#F4FCF8 100%)', chip: 'bg-successbg text-successfg', icon: <Users className="w-6 h-6 text-successfg" /> },
];

function OverviewPopularEvents({ byEvent, onNavigate }: OverviewPopularEventsProps) {
  const [offset, setOffset] = useState(0);
  if (byEvent.length === 0) return null;
  const n = byEvent.length;
  const visible = [0, 1, 2].map(k => byEvent[(offset + k) % n]);
  const shift = (delta: number) => setOffset(prev => (prev + delta + n) % n);

  return (
    <Card className="bg-card border border-border/70 shadow-xs">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div>
          <CardTitle className="text-base font-bold">热门项目</CardTitle>
          <div className="text-[11px] text-muted-foreground mt-0.5">点卡片直达该项目报名清单</div>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => shift(-1)} aria-label="上一组项目" className="w-7 h-7 rounded-full bg-secondary hover:bg-violetbg flex items-center justify-center text-muted-foreground hover:text-primary"><ChevronLeft className="w-4 h-4" /></button>
          <button onClick={() => shift(1)} aria-label="下一组项目" className="w-7 h-7 rounded-full bg-secondary hover:bg-violetbg flex items-center justify-center text-muted-foreground hover:text-primary"><ChevronRight className="w-4 h-4" /></button>
        </div>
      </CardHeader>
      <CardContent className="pt-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          {visible.map((item, i) => {
            const theme = TILE_THEMES[i % TILE_THEMES.length];
            return (
              <button key={`${item.name}-${offset}-${i}`} onClick={() => onNavigate?.('registrations', item.name)}
                className="admin-feature-tile text-left" style={{ background: theme.bg }}>
                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${theme.chip}`}>热门 #{((offset + i) % n) + 1}</span>
                <div className="mt-3 flex items-end justify-between">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-foreground leading-snug line-clamp-2">{item.name}</div>
                    <div className="text-[11px] text-muted-foreground mt-1.5">{item.count} 条报名</div>
                  </div>
                  {theme.icon}
                </div>
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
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
