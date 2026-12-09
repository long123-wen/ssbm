import { useState, useEffect, useMemo, useRef } from 'react';
import { CheckCircle2, AlertCircle, Loader2, Trophy, Trash2, Timer, X, ChevronUp, ChevronDown, Music } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import {
  competitionStore, eventStore, groupStore,
  athleteStore, registrationStore, limitConfigStore, teamEventLimitStore, liabilityAgreementStore
} from '@/lib/store';
import { isGroupEligible } from '@/lib/groupMatcher';
import { splitSelection, canSelectMore } from '@/lib/regSelectionSplit';
import { CenterAlert } from '@/components/CenterAlert';
import { EventMusicUpload } from '@/components/EventMusicUpload';
import { evaluateDeadline, formatDeadlineRemaining, formatDeadlineValue, isCompetitionRegOpen, isCompetitionSelfEditOpen } from '@/lib/deadline';
import { AGREEMENT_VERSION } from '@/lib/liabilityAgreement';
import LiabilityAgreementDialog from '@/components/LiabilityAgreementDialog';
import { WechatGroupDialog } from '@/components/WechatGroupNotice';
import { registrationDraftStore } from '@/lib/registrationDraftStore';
import type { Competition, Event, EventGroup, Athlete, ClubAccount, LiabilityAgreement } from '@/types';

interface Props { club: ClubAccount; competitionId: string; teamProfileId: string }

// 临时报名记录（提交前暂存）
interface TempReg {
  athletes: { athleteId: string; name: string }[];
  eventId: string;
  eventName: string;
  groupId: string;
  groupName: string;
  /** 自备音乐 R2 相对路径（项目开启 requires_music 时必填） */
  musicUrl?: string;
  /** 自备音乐原始文件名（仅界面展示） */
  musicFileName?: string;
}

type Step = 'catalog' | 'picker' | 'completed';

function tempRegistrationStorageKey(clubId: string, teamProfileId: string, competitionId: string): string {
  return `rope-jump:club-registration-draft:${clubId}:${teamProfileId}:${competitionId}`;
}

function readTempRegistrations(clubId: string, teamProfileId: string, competitionId: string): TempReg[] {
  if (!competitionId || typeof window === 'undefined') return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(tempRegistrationStorageKey(clubId, teamProfileId, competitionId)) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is TempReg => Boolean(item) && typeof item === 'object'
      && typeof (item as TempReg).eventId === 'string'
      && typeof (item as TempReg).groupId === 'string'
      && Array.isArray((item as TempReg).athletes));
  } catch {
    return [];
  }
}

/** 本地缓存兜底（离线/加载中仍能显示），云端草稿才是跨设备权威来源 */
function writeLocalDraft(clubId: string, teamProfileId: string, competitionId: string, items: TempReg[]): void {
  if (!competitionId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(tempRegistrationStorageKey(clubId, teamProfileId, competitionId), JSON.stringify(items));
  } catch {
    // 存储容量不足等异常时静默降级，不影响云端草稿
  }
}

function registrationsToTempRegistrations(registrations: any[], competitionId: string): TempReg[] {
  return registrations.filter(registration => registration.competitionId === competitionId
    && (registration.status === 'pending' || registration.status === 'confirmed' || registration.status === 'rejected'))
    .map(registration => ({
      eventId: registration.eventId,
      eventName: registration.eventName,
      groupId: registration.groupId,
      groupName: registration.groupName,
      athletes: Array.isArray(registration.athletes) ? registration.athletes : [],
      ...(registration.musicUrl ? { musicUrl: registration.musicUrl } : {}),
    }));
}

function findQuotaViolations(registrations: TempReg[], events: Event[], competition?: Competition): string[] {
  if (!competition) return [];
  const stats: Record<string, { name: string; individual: number; team: number }> = {};
  for (const registration of registrations) {
    const event = events.find(item => item.id === registration.eventId);
    const isIndividual = event?.isIndividual !== false;
    for (const athlete of registration.athletes) {
      const athleteStats = stats[athlete.athleteId] ||= { name: athlete.name, individual: 0, team: 0 };
      if (isIndividual) athleteStats.individual++;
      else athleteStats.team++;
    }
  }
  return Object.values(stats).flatMap(stat => {
    const errors: string[] = [];
    if (competition.maxIndividualEvents && competition.maxIndividualEvents > 0 && stat.individual > competition.maxIndividualEvents) {
      errors.push(`「${stat.name}」个人项目${stat.individual}项（限报${competition.maxIndividualEvents}项）`);
    }
    if (competition.maxTeamEvents && competition.maxTeamEvents > 0 && stat.team > competition.maxTeamEvents) {
      errors.push(`「${stat.name}」集体项目${stat.team}项（限报${competition.maxTeamEvents}项）`);
    }
    return errors;
  });
}

export default function ClubRegForm({ club, competitionId, teamProfileId }: Props) {
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [selCompId, setSelCompId] = useState(competitionId || '');
  const [events, setEvents] = useState<Event[]>([]);
  const [athletes, setAthletes] = useState<Athlete[]>([]);
  const [groupsMap, setGroupsMap] = useState<Record<string, EventGroup[]>>({});
  // 限报配置（limit_configs）：key = `${scope}:${targetId}`，未配置的维度 = 不限
  const [limitMap, setLimitMap] = useState<Record<string, number>>({});
  // 组合限报（team_event_limits，迁移0020）：本队 × 项目 × 组别
  const [comboLimits, setComboLimits] = useState<Array<{ eventId: string; groupId: string; max: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // 临时报名清单（所有运动员的所有项目）
  const [tempRegs, setTempRegs] = useState<TempReg[]>([]);
  // 草稿已就绪标记：云端草稿读取完成前不要自动写回，避免用空本地草稿覆盖云端
  const draftReadyRef = useRef(false);
  // 已提交标记：草稿异步回填时若发现已提交，放弃覆盖，避免冲掉已提交清单
  const submittedLockedRef = useRef(false);
  // 草稿加载令牌：赛事快速切换时，只允许最后一次加载结果落盘，避免旧赛事草稿覆盖新赛事
  const draftLoadTokenRef = useRef(0);
  // 跨赛事运动员继承：每个 赛事+队伍 只尝试一次，避免重复请求；后端幂等
  const inheritAttemptedRef = useRef<Set<string>>(new Set());

  const [currentStep, setCurrentStep] = useState<Step>('catalog');
  // 居中模态弹窗（替代角落的一行字 toast，更醒目）：error 红叉 / success 绿勾
  const [alertBox, setAlertBox] = useState<{ title: string; message: string; variant: 'error' | 'success' } | null>(null);
  const showAlert = (message: string, title = '无法完成操作') => setAlertBox({ title, message, variant: 'error' });
  const showSuccess = (message: string, title = '操作成功') => setAlertBox({ title, message, variant: 'success' });

  // 已提交到后台的报名记录（用于重复检测 + 赛事锁定）
  const [existingRegs, setExistingRegs] = useState<any[]>([]);

  // 责任书签署状态（队伍级，每队每赛事一份；已报名/管理员解锁修改不卡）
  const [agreement, setAgreement] = useState<LiabilityAgreement | null>(null);
  const [agreementLoading, setAgreementLoading] = useState(true);
  const [showAgreementDialog, setShowAgreementDialog] = useState(false);
  const [showWechatDialog, setShowWechatDialog] = useState(false);

  // 参考流程：先选项目/组别，再选择队员，最后统一提交
  const [referenceCategory, setReferenceCategory] = useState('全部');
  const [referenceType, setReferenceType] = useState<'全部' | '个人' | '集体'>('全部');
  const [referenceEventId, setReferenceEventId] = useState<string | null>(null);
  const [referenceGroupId, setReferenceGroupId] = useState('');
  const [referenceAthleteIds, setReferenceAthleteIds] = useState<string[]>([]);
  // 当前项目已完成的临时填报，用于展示参考图中的“已填报”确认页。
  const [completedEventId, setCompletedEventId] = useState<string | null>(null);
  const [completedGroupId, setCompletedGroupId] = useState<string | null>(null);
  const [filledPanelOpen, setFilledPanelOpen] = useState(false);
  const [submittedLocked, setSubmittedLocked] = useState(false);
  const [adminEditUnlocked, setAdminEditUnlocked] = useState(false);
  // 自助修改窗口是否开放（由服务端 self_edit_deadline 判定）
  const [selfEditOpen, setSelfEditOpen] = useState(false);
  const [selfEditDeadlineLabel, setSelfEditDeadlineLabel] = useState('');
  const [canceling, setCanceling] = useState(false);
  /**
   * 自备音乐：key = `${eventId}:${groupId}`，value = { path, fileName }
   * 项目开启 requires_music 时，提交该项目的报名必须带上 music。
   */
  const [musicMap, setMusicMap] = useState<Record<string, { path: string; fileName?: string }>>({});
  // 当前选中的赛事
  const currentComp = useMemo(() => competitions.find(c => c.id === selCompId), [competitions, selCompId]);
  const categories = useMemo(() => [...new Set(events.map(event => event.category))], [events]);
  // 当前比赛日期（用于年龄计算）
  const compDate = useMemo(() => currentComp?.startDate || '', [currentComp]);

  // ===== 限报判断（统一走 limit_configs，null/0 = 不限） =====
  const limitOf = (scope: 'event' | 'group', targetId: string): number | null => {
    const v = limitMap[`${scope}:${targetId}`];
    return typeof v === 'number' && v > 0 ? v : null;
  };
  /**
   * 本队在某个项目/分组下已报的队次（集体项目「每队限报 N 队次」的判定依据）。
   * 口径与后端 assertLimits 一致：只算**本队**的记录，队伍之间互不影响。
   * existingRegs = 本队已提交的报名；tempRegs = 本次会话暂存（初始化时会与已提交内容重叠，
   * 需按「项目+组别+运动员集合」去重）。
   */
  const myTeamEntryCount = (scope: 'event' | 'group', targetId: string): number => {
    const hit = (r: any) => (scope === 'event' ? r.eventId === targetId : r.groupId === targetId);
    const seen = new Set<string>();
    let n = 0;
    const add = (r: any) => {
      const key = `${r.eventId}|${r.groupId || ''}|${(r.athletes || []).map((a: any) => a.athleteId).sort().join(',')}`;
      if (seen.has(key)) return;
      seen.add(key);
      n++;
    };
    for (const r of existingRegs) {
      if (r.status !== 'pending' && r.status !== 'confirmed') continue;
      if (hit(r)) add(r);
    }
    for (const r of tempRegs) if (hit(r)) add(r);
    return n;
  };
  // 组合限报（team_event_limits）：取 eventId+groupId 上的上限，null=未配置
  // 个人项目落具体组别（限每队该组别人数）；集体项目可落具体组别（每队该组别队次）或整项目 groupId=''（每队该项目队次）
  const comboLimitOf = (eventId: string, groupId: string): number | null => {
    const hit = comboLimits.find(l => l.eventId === eventId && l.groupId === groupId);
    return hit && hit.max > 0 ? hit.max : null;
  };
  /**
   * 解析某组别实际生效的组合限报：具体组别规则优先，集体项目再回退整项目规则。
   * 计数口径与后端 assertLimits / 触发器一致（只算本队）。
   */
  const comboForGroup = (grp: EventGroup): { max: number; used: number; unit: string } | null => {
    const ev = events.find(e => e.id === grp.eventId);
    const isTeamEvent = ev ? (ev.isIndividual === false || Number(ev.maxAthletes) > 1) : false;
    let max = comboLimitOf(grp.eventId, grp.id);
    let used = myTeamEntryCount('group', grp.id);
    if (max === null && isTeamEvent) {
      max = comboLimitOf(grp.eventId, '');
      used = myTeamEntryCount('event', grp.eventId);
    }
    if (max === null) return null;
    return { max, used, unit: isTeamEvent ? '队次' : '人' };
  };
  /**
   * 分组是否已满。
   * @param forSubmit 提交清单时的最终校验：used 已含本清单自身，只有「超过」上限才算违规（>max）；
   *                  添加项目时为避免再加一个超限，用「达到」上限即拦截（>=max）。
   */
  const isGroupFull = (grp: EventGroup, forSubmit = false): boolean => {
    const ev = events.find(e => e.id === grp.eventId);
    const isTeamEvent = ev ? (ev.isIndividual === false || Number(ev.maxAthletes) > 1) : false;
    const cmp = forSubmit ? (used: number, max: number) => used > max : (used: number, max: number) => used >= max;
    const combo = comboForGroup(grp);
    if (combo && cmp(combo.used, combo.max)) return true;
    const max = limitOf('group', grp.id);
    if (max === null) return false;
    if (isTeamEvent) return cmp(myTeamEntryCount('group', grp.id), max);
    return grp.currentCount >= max;
  };
  /**
   * 组别限报提示信息（用于选组别界面在按钮上标注）。
   * 优先组合限报（全局规则，集体项目支持具体组别），其次旧 limit_configs 分组维度。
   */
  const groupLimitInfoFor = (grp: EventGroup): { max: number | null; used: number; unit: string } => {
    const ev = events.find(e => e.id === grp.eventId);
    const isTeamEvent = ev ? (ev.isIndividual === false || Number(ev.maxAthletes) > 1) : false;
    const combo = comboForGroup(grp);
    if (combo) return { max: combo.max, used: combo.used, unit: combo.unit };
    return {
      max: limitOf('group', grp.id),
      used: isTeamEvent ? myTeamEntryCount('group', grp.id) : grp.currentCount,
      unit: isTeamEvent ? '队次' : '人',
    };
  };
  // 项目是否已满（项目维度未配置时，看其下所有分组是否都满）
  const isEventFull = (eventId: string): boolean => {
    const ev = events.find(e => e.id === eventId);
    const isTeamEvent = ev ? (ev.isIndividual === false || Number(ev.maxAthletes) > 1) : false;
    // 组合限报：集体项目整项目（groupId=''）先判定，个人项目在 isGroupFull 中按组别判定
    if (isTeamEvent) {
      const comboMax = comboLimitOf(eventId, '');
      if (comboMax !== null && myTeamEntryCount('event', eventId) >= comboMax) return true;
    }
    const max = limitOf('event', eventId);
    if (max !== null) {
      // 集体项目：按本队已报队次判定（其他队报满不影响本队）
      if (isTeamEvent) return myTeamEntryCount('event', eventId) >= max;
      // 个人项目：按全场已报人数判定
      const used = Object.values(groupsMap[eventId] || []).reduce((n, g) => n + g.currentCount, 0);
      return used >= max;
    }
    const gs = groupsMap[eventId] || [];
    return gs.length > 0 && gs.every(g => isGroupFull(g));
  };

  /**
   * 本队在各项目的已报数量（用于卡片「已填 N 队次/项」）：
   * - 集体项目：每条报名记录 = 1 队次
   * - 个人项目：每条报名记录 = 1 人（个人项目一条记录只有 1 人）
   *
   * 注意：tempRegs 在初始化时会被「已提交报名」填充（见 loadAll 的 registrationsToTempRegs），
   * 与 existingRegs 内容重叠，直接相加会重复计数。这里按
   * 「项目+组别+运动员集合」去重，只统计本队。
   */
  const myEntriesByEvent = useMemo(() => {
    const out: Record<string, number> = {};
    const seen = new Set<string>();
    const add = (r: any, eventId: string, isTeamEvent: boolean) => {
      const key = `${eventId}|${r.groupId || ''}|${(r.athletes || []).map((a: any) => a.athleteId).sort().join(',')}`;
      if (seen.has(key)) return;
      seen.add(key);
      out[eventId] = (out[eventId] || 0) + (isTeamEvent ? 1 : (r.athletes?.length || 1));
    };
    const isTeamEventOf = (eventId: string) => {
      const ev = events.find(e => e.id === eventId);
      return ev ? (ev.isIndividual === false || Number(ev.maxAthletes) > 1) : false;
    };
    for (const r of existingRegs) {
      if (r.status !== 'pending' && r.status !== 'confirmed') continue;
      add(r, r.eventId, isTeamEventOf(r.eventId));
    }
    for (const r of tempRegs) {
      add(r, r.eventId, isTeamEventOf(r.eventId));
    }
    return out;
  }, [existingRegs, tempRegs, events]);

  // 报名截止倒计时（统一走 src/lib/deadline.ts 中心函数，与后端 functions/_shared/deadline.ts 语义一致）
  // 返回 DeadlineDecision：ok=false 时 reason ∈ {'COMPETITION_NOT_OPEN','DEADLINE_PASSED'}；level 决定 UI 颜色档位
  const deadlineDecision = useMemo(() => {
    const comp = competitions.find(c => c.id === selCompId);
    if (!comp) return null;
    return evaluateDeadline({
      status: comp.status,
      registration_deadline: comp.registrationDeadline,
      force_open: comp.forceOpen,
    });
  }, [competitions, selCompId]);
  // 派生日历倒计时文案（safe/warning/urgent/expired + 文本），UI 横幅和按钮文案共用
  const deadlineInfo = useMemo(() => {
    if (!deadlineDecision) return null;
    const text = formatDeadlineRemaining(deadlineDecision);
    return {
      expired: deadlineDecision.level === 'expired',
      level: deadlineDecision.level,
      text,
      reason: deadlineDecision.reason,
      ok: deadlineDecision.ok,
    };
  }, [deadlineDecision]);

  // 截止/未开放后整页锁定：所有填报交互禁用（admin 解锁修改除外）
  const deadlineBlocked = !!deadlineInfo && !deadlineInfo.ok && !adminEditUnlocked;

  // 责任书是否启用（赛事级开关，默认启用；关闭后完全不卡签署）
  const liabilityRequired = currentComp ? currentComp.liabilityRequired !== false : true;
  // 未签署责任书 → 项目选择区整体灰化不可操作（仅新报名且赛事启用责任书；已锁定报名/管理员解锁不卡）
  const agreementBlocked = liabilityRequired && !submittedLocked && !adminEditUnlocked && (agreementLoading || !agreement);

  useEffect(() => {
    setLoading(true);
    // 失效此前所有草稿读取（含 selCompId effect 在首帧发起的读取）
    draftLoadTokenRef.current += 1;
    submittedLockedRef.current = false;
    setSubmittedLocked(false);
    setFilledPanelOpen(false);
    setLoadError('');
    Promise.all([
      competitionStore.getAll(),
      athleteStore.getByClubAndTeam(club.id, teamProfileId),
      registrationStore.getByClubAndTeam(club.id, teamProfileId),
    ]).then(([comps, aths, regs]) => {
      // 报名已截止但自助修改窗口仍开放的赛事也要保留，否则用户无法进入表单自助改项/取消
      const openComps = comps.filter(c => isCompetitionRegOpen(c) || isCompetitionSelfEditOpen(c));
      setCompetitions(openComps);
      // 本队已报名的赛事（pending/confirmed），用于优先挑一个还没报名的
      const registeredIds = new Set<string>();
      regs.forEach((r: any) => {
        if (r.status === 'pending' || r.status === 'confirmed') registeredIds.add(r.competitionId);
      });
      // 默认赛事选择：
      //  1) 父级预选赛事仍在开放列表中 → 沿用（二维码直达 / 顶部切换赛事的场景）
      //  2) 否则默认选中一个「正在报名中」的赛事，优先尚未报名的那个
      //  3) 没有正在报名的赛事时，退回自助修改期赛事
      // 关键：不能沿用父级传入的已截止赛事 ID，否则下拉框 value 不在选项里会显示空白。
      const regOpenComps = openComps.filter(c => isCompetitionRegOpen(c));
      const parentPreselected = competitionId && openComps.some(c => c.id === competitionId) ? competitionId : '';
      const defaultCompId = parentPreselected
        || (regOpenComps.find(c => c.id && !registeredIds.has(c.id))?.id || '')
        || (regOpenComps[0]?.id || '')
        || (openComps.find(c => c.id && !registeredIds.has(c.id))?.id || '')
        || (openComps[0]?.id || '');
      setSelCompId(defaultCompId);
      setAthletes(aths);
      setExistingRegs(regs);

      // 跨赛事自动继承：当前队伍在本赛事还没有运动员时，从该账号历史赛事复制一份（服务端只增不改不删、幂等）。
      // 每个 赛事+队伍 只尝试一次；继承成功后重新拉取运动员列表。失败不影响正常报名（仍可手动上传）。
      const inheritKey = `${defaultCompId}:${teamProfileId}`;
      if (aths.length === 0 && teamProfileId && defaultCompId && !inheritAttemptedRef.current.has(inheritKey)) {
        inheritAttemptedRef.current.add(inheritKey);
        athleteStore.inherit(defaultCompId, teamProfileId).then(result => {
          if (result.copied > 0) {
            return athleteStore.getByClubAndTeam(club.id, teamProfileId);
          }
          return null;
        }).then(fresh => {
          if (fresh) setAthletes(fresh);
        }).catch(err => {
          console.warn('[ClubRegForm] 运动员跨赛事继承失败', err);
        });
      }
      const initialCompetitionId = defaultCompId;
      const submittedTempRegs = registrationsToTempRegistrations(regs, initialCompetitionId);
      const hasSubmitted = submittedTempRegs.length > 0;
      submittedLockedRef.current = hasSubmitted;
      setSubmittedLocked(hasSubmitted);
      if (hasSubmitted) {
        // 已提交报名：清单来自已提交记录；清掉可能残留的云端草稿
        setTempRegs(submittedTempRegs);
        writeLocalDraft(club.id, teamProfileId, initialCompetitionId, submittedTempRegs);
        registrationDraftStore.clear(initialCompetitionId, teamProfileId).catch(() => {});
        draftReadyRef.current = true;
        setLoading(false);
      } else {
        // 未提交：以云端草稿为准（跨浏览器/设备），本地缓存兜底
        const token = draftLoadTokenRef.current;
        draftReadyRef.current = false;
        registrationDraftStore.get(initialCompetitionId, teamProfileId).then(cloudDraft => {
          if (token !== draftLoadTokenRef.current) return;
          const localDraft = readTempRegistrations(club.id, teamProfileId, initialCompetitionId);
          const draft = cloudDraft.length ? cloudDraft : localDraft;
          setTempRegs(draft);
          writeLocalDraft(club.id, teamProfileId, initialCompetitionId, draft);
          // 本地有而云端无（旧版升级）→ 迁移到云端
          if (!cloudDraft.length && localDraft.length) {
            registrationDraftStore.save(initialCompetitionId, teamProfileId, localDraft).catch(() => {});
          }
          draftReadyRef.current = true;
        }).catch(() => {
          if (token !== draftLoadTokenRef.current) return;
          setTempRegs(readTempRegistrations(club.id, teamProfileId, initialCompetitionId));
          draftReadyRef.current = true;
        }).finally(() => setLoading(false));
      }
    }).catch((err: any) => {
      setLoadError(err?.message || '数据加载失败，请检查网络连接');
      setLoading(false);
    });
  }, [club.id, competitionId, teamProfileId]);

  useEffect(() => {
    if (!selCompId) return;
    // 加载本队责任书签署状态
    setAgreementLoading(true);
    liabilityAgreementStore.getByTeam(selCompId, teamProfileId)
      .then(setAgreement)
      .catch(() => setAgreement(null))
      .finally(() => setAgreementLoading(false));
    registrationStore.getEditState(selCompId, teamProfileId).then(state => {
      setSelfEditOpen(state.selfEditOpen);
      // 存储值是北京时间裸时间串，直接用 formatDeadlineValue 展示，避免按浏览器本地时区解释产生偏差
      setSelfEditDeadlineLabel(state.selfEditDeadline
        ? formatDeadlineValue(state.selfEditDeadline)
        : '另行通知');
      // 自助窗口只开放「取消报名 → 重新填报」入口，不自动解锁为就地编辑态；
      // 已提交报名保持锁定外观，用户如需修改自行取消后重新填报。管理员解锁仍走可编辑态。
      const editable = state.unlocked;
      setAdminEditUnlocked(editable);
      if (editable) { submittedLockedRef.current = false; setSubmittedLocked(false); }
    }).catch(() => { setAdminEditUnlocked(false); setSelfEditOpen(false); });
    // 切换赛事时加载该赛事的云端草稿（首次加载由上面的 effect 处理，避免重复覆盖）
    // 已提交报名时不加载草稿，避免误覆盖已提交清单
    if (!submittedLocked) {
      const token = ++draftLoadTokenRef.current;
      draftReadyRef.current = false;
      registrationDraftStore.get(selCompId, teamProfileId).then(cloudDraft => {
        if (token !== draftLoadTokenRef.current) return;
        if (submittedLockedRef.current) { draftReadyRef.current = true; return; }
        const localDraft = readTempRegistrations(club.id, teamProfileId, selCompId);
        const draft = cloudDraft.length ? cloudDraft : localDraft;
        setTempRegs(draft);
        writeLocalDraft(club.id, teamProfileId, selCompId, draft);
        draftReadyRef.current = true;
      }).catch(() => {
        if (token !== draftLoadTokenRef.current) return;
        if (!submittedLockedRef.current) setTempRegs(readTempRegistrations(club.id, teamProfileId, selCompId));
        draftReadyRef.current = true;
      });
    }
    eventStore.getByCompetition(selCompId).then(ev => {
      const sorted = ev.sort((a, b) => a.orderIndex - b.orderIndex);
      setEvents(sorted);
      Promise.all(sorted.map(ev => groupStore.getByEvent(ev.id))).then(allGroups => {
        const map: Record<string, EventGroup[]> = {};
        sorted.forEach((ev, i) => {
          map[ev.id] = (allGroups[i] || []).sort((a, b) => a.orderIndex - b.orderIndex);
        });
        setGroupsMap(map);
      }).catch(() => {});
    }).catch(() => {});
    // 加载限报配置（limit_configs）：null / 0 = 不限
    limitConfigStore.getByCompetition(selCompId).then(cfgs => {
      const m: Record<string, number> = {};
      for (const c of cfgs) {
        if (typeof c.maxRegistrations === 'number' && c.maxRegistrations > 0) {
          m[`${c.scope}:${c.targetId}`] = c.maxRegistrations;
        }
      }
      setLimitMap(m);
    }).catch(() => setLimitMap({}));
    // 加载组合限报（team_event_limits）：一条规则对所有队伍生效，全部加载即可
    teamEventLimitStore.getByCompetition(selCompId).then(all =>
      setComboLimits(all.filter(l => l.teamKey === '*').map(l => ({ eventId: l.eventId, groupId: l.groupId, max: l.maxRegistrations })))
    ).catch(() => setComboLimits([]));
    setReferenceEventId(null);
    setReferenceGroupId('');
    setReferenceAthleteIds([]);
    setCurrentStep('catalog');
  }, [selCompId]);

  useEffect(() => {
    if (!selCompId || typeof window === 'undefined') return;
    // 本地缓存始终同步（离线兜底）
    writeLocalDraft(club.id, teamProfileId, selCompId, tempRegs);
    // 云端草稿：仅在草稿已就绪且未锁定时写回，避免加载中的空清单覆盖云端
    if (!draftReadyRef.current || submittedLocked) return;
    const timer = window.setTimeout(() => {
      registrationDraftStore.save(selCompId, teamProfileId, tempRegs).catch(() => {});
    }, 400);
    return () => window.clearTimeout(timer);
  }, [club.id, teamProfileId, selCompId, tempRegs, submittedLocked]);

  // 从临时清单中删除
  const removeTempReg = (index: number) => {
    if ((submittedLocked && !adminEditUnlocked) || deadlineBlocked) return;
    setTempRegs(prev => prev.filter((_, i) => i !== index));
  };

  // 打开项目清单，不直接提交
  const openSubmissionReview = () => {
    if ((submittedLocked && !adminEditUnlocked) || deadlineBlocked) return;
    if (tempRegs.length === 0) return showAlert('报名清单为空');
    setFilledPanelOpen(true);
  };

  // 确认项目清单后提交所有临时报名
  const submitAll = async () => {
    if (submittedLocked && !adminEditUnlocked) return;
    if (!selCompId) return showAlert('请选择赛事后再提交');
    if (tempRegs.length === 0) return showAlert('报名清单为空');
    // 兜底守卫：截止/未开放 → 直接拒绝（即使按钮绕过，submit 流程本身也再查一遍）
    // 注意：admin 解锁修改（adminEditUnlocked）走 update 路径，按拍板"仅 create/resubmit 锁 deadline"放行
    if (!adminEditUnlocked && deadlineInfo && !deadlineInfo.ok) {
      const reason = deadlineInfo.reason || 'DEADLINE_PASSED';
      return showAlert(reason === 'COMPETITION_NOT_OPEN' ? '该赛事当前未开放报名' : '报名已截止，无法提交');
    }
    // 责任书卡点：仅新报名（create）且赛事启用责任书时要求先签署；已锁定报名和管理员解锁修改不卡
    if (liabilityRequired && !adminEditUnlocked && !submittedLocked) {
      if (agreementLoading) return showAlert('正在核验责任书签署状态，请稍后再试');
      if (!agreement) {
        setShowAgreementDialog(true);
        return showAlert('报名前请先签署《自愿参赛安全承诺责任书》，签署后再提交');
      }
    }

    // 最终限报校验：即使旧页面、缓存草稿或手工请求绕过即时提示，也不能提交超项清单。
    const quotaViolations = findQuotaViolations(tempRegs, events, currentComp);
    if (quotaViolations.length > 0) {
      showAlert('⚠️ 超项报名，无法提交：' + quotaViolations.join('；'));
      return;
    }
    // 自备音乐校验：需自备音乐的项目必须已上传伴奏
    const missingMusic = tempRegs.filter(reg => {
      const event = events.find(e => e.id === reg.eventId);
      return event?.requiresMusic && !reg.musicUrl;
    });
    if (missingMusic.length > 0) {
      const names = [...new Set(missingMusic.map(reg => reg.eventName))].join('、');
      showAlert(`「${names}」需要上传伴奏音乐后才能提交报名`);
      return;
    }
    setSubmitting(true);
    try {
      if (adminEditUnlocked) {
        const result = await registrationStore.replaceForUnlockedCompetition({
          competitionId: selCompId,
          ...(teamProfileId ? { teamProfileId } : {}),
          registrations: tempRegs.map(reg => ({
            competitionId: selCompId,
            eventId: reg.eventId,
            groupId: reg.groupId,
            athleteIds: reg.athletes.map(athlete => athlete.athleteId),
            ...(reg.musicUrl ? { musicUrl: reg.musicUrl } : {}),
          })),
        });
        // 清单替换已由服务端完成；不要等待额外的数据刷新，以免网络波动让按钮长期停留在“提交中”。
        // 提交后一律回到锁定态：自助窗口只提供「取消报名 → 重新填报」入口，不支持就地反复编辑。
        submittedLockedRef.current = true;
        setSubmittedLocked(true);
        setAdminEditUnlocked(false);
        setFilledPanelOpen(false);
        setCurrentStep('catalog');
        // 已提交 → 清掉草稿（本地 + 云端），下次登录不会误显示待提交项目
        writeLocalDraft(club.id, teamProfileId, selCompId, []);
        registrationDraftStore.clear(selCompId, teamProfileId).catch(() => {});
        registrationStore.getByClubAndTeam(club.id, teamProfileId).then(setExistingRegs).catch(() => {});
        return;
      }
      // 提交前逐项本地快筛：只保留不依赖网络的状态判断（分组已满）。
      // 限报判定交给服务端 batch 接口——它一次请求内完成全部校验，比前端 N 次查询更快也更准。
      let successCount = 0;
      const failedItems: string[] = [];
      const pending = [] as typeof tempRegs;
      for (const reg of tempRegs) {
        const grp = (groupsMap[reg.eventId] || []).find(g => g.id === reg.groupId);
        // 提交用 forSubmit：used 已含本清单自身，仅当整份清单超过上限才拦截；
        // 否则「限 2 队、清单正好 2 队」会被误判为已满而无法提交。
        if (!adminEditUnlocked && grp && isGroupFull(grp, true)) {
          failedItems.push(`「${reg.athletes.map(a => a.name).join('、')}-${reg.eventName}」分组已满`);
          continue;
        }
        pending.push(reg);
      }

      if (pending.length > 0) {
        // 一次请求提交整份清单：服务端预加载校验数据 + 单事务写入
        const result = await registrationStore.batchCreate({
          competitionId: selCompId,
          ...(teamProfileId ? { teamProfileId } : {}),
          registrations: pending.map(reg => ({
            competitionId: selCompId,
            eventId: reg.eventId,
            groupId: reg.groupId,
            athleteIds: reg.athletes.map(athlete => athlete.athleteId),
            ...(reg.musicUrl ? { musicUrl: reg.musicUrl } : {}),
          })),
        });
        successCount = result.created;
      }

      // 刷新分组人数
      for (const reg of tempRegs) {
        groupStore.getByEvent(reg.eventId).then(g => {
          setGroupsMap(prev => ({
            ...prev,
            [reg.eventId]: (g || []).sort((a, b) => a.orderIndex - b.orderIndex),
          }));
        }).catch(() => {});
      }

      // 刷新已报名记录
      registrationStore.getByClubAndTeam(club.id, teamProfileId).then(regs => {
        setExistingRegs(regs);
      }).catch(() => {});

      if (failedItems.length > 0) {
        showAlert(failedItems.join('；'));
      }
      if (successCount > 0) {
        submittedLockedRef.current = true;
        setSubmittedLocked(true);
        setFilledPanelOpen(false);
        setCurrentStep('catalog');
        setShowWechatDialog(true);
        // 已提交 → 清掉草稿（本地 + 云端）
        writeLocalDraft(club.id, teamProfileId, selCompId, []);
        registrationDraftStore.clear(selCompId, teamProfileId).catch(() => {});
      }
      } catch (err: any) {
      const message = err?.message || '请稍后重试';
      showAlert(`提交失败：${message}`);
      setFilledPanelOpen(true);
    } finally {
      setSubmitting(false);
    }
  };

  /** 整队取消报名：自助窗口内或管理员解锁后可用，需二次确认；原报名项目保留为草稿便于修改后重报 */
  const handleCancelAll = async () => {
    if (!selCompId || !(selfEditOpen || adminEditUnlocked)) return;
    const ok = window.confirm(
      '确定取消本队在该赛事的全部报名吗？\n\n' +
      '已提交的项目报名记录将被删除，已生成的出场顺序需要管理员重新生成。\n' +
      '原有报名项目会保留在清单中，可修改后重新提交。\n' +
      '此操作不可撤销，请谨慎确认。'
    );
    if (!ok) return;
    setCanceling(true);
    try {
      // 先把本赛事已提交的项目转成草稿清单，取消后不清零，方便用户直接增删改后重报
      const kept = registrationsToTempRegistrations(existingRegs, selCompId);
      const result = await registrationStore.cancelRegistrations(selCompId, teamProfileId);
      setTempRegs(kept);
      // 保留的项目应立即同步到云端草稿，换浏览器也能续填
      registrationDraftStore.save(selCompId, teamProfileId, kept).catch(() => {});
      setExistingRegs([]);
      submittedLockedRef.current = false;
      setSubmittedLocked(false);
      setAdminEditUnlocked(false);
      setFilledPanelOpen(false);
      setCurrentStep('catalog');
      showSuccess(`已取消 ${result.deleted} 项报名，原项目已保留在清单中，可修改后重新提交`);
    } catch (err: any) {
      showAlert(`取消失败：${err?.message || '请稍后重试'}`);
    } finally {
      setCanceling(false);
    }
  };

  // 参考图报名流程：项目列表 → 选择组别 → 勾选队员 → 累积报名 → 统一提交
  const referenceEvents = useMemo(() => events.filter(ev => {
    const categoryMatch = referenceCategory === '全部' || ev.category === referenceCategory;
    const typeMatch = referenceType === '全部'
      || (referenceType === '个人' && ev.isIndividual !== false)
      || (referenceType === '集体' && ev.isIndividual === false);
    return categoryMatch && typeMatch;
  }), [events, referenceCategory, referenceType]);

  const referenceEvent = referenceEventId ? events.find(ev => ev.id === referenceEventId) : undefined;
  const referenceAllGroups = referenceEvent ? (groupsMap[referenceEvent.id] || []) : [];
  const referenceSelectedGroup = referenceAllGroups.find(g => g.id === referenceGroupId);
  // 集合项目受 max_athletes 限制；个人项目可一次多选（0 = 不限，由配额校验自动禁选超限者）
  const referenceMaxAthletes = referenceEvent?.isIndividual === false ? (referenceEvent.maxAthletes || 1) : 0;

  // 正确的筛选方向：先选定分组，再按该分组过滤运动员。
  // 规则（2026-09-20 修订）：
  //  - 个人项目（1 人）：**不允许跨组别**，只显示出生日期精确落在该组区间的运动员
  //  - 2 人及以上项目：允许跨组别，沿用「报高不报低」
  //  - 5 人及以上大集体：不设年龄分组，自由组队（只校验性别）
  const referenceIsIndividual = referenceEvent ? referenceEvent.isIndividual !== false : true;
  const referenceEligibleAthletes = useMemo(() => {
    if (!referenceEvent || !referenceSelectedGroup) return [];
    return athletes.filter(athlete =>
      isGroupEligible(
        referenceSelectedGroup,
        athlete.birthDate,
        athlete.gender as 'male' | 'female',
        compDate,
        referenceMaxAthletes,
        referenceIsIndividual,
      ),
    );
  }, [referenceEvent, referenceSelectedGroup, athletes, compDate, referenceMaxAthletes, referenceIsIndividual]);

  // 切换分组后，清除不再符合新分组的已选运动员。
  useEffect(() => {
    if (!referenceGroupId) {
      setReferenceAthleteIds([]);
      return;
    }
    const eligibleIds = new Set(referenceEligibleAthletes.map(athlete => athlete.id));
    setReferenceAthleteIds(prev => prev.filter(id => eligibleIds.has(id)));
  }, [referenceGroupId, referenceEligibleAthletes]);
  const quotaCountByAthlete = useMemo(() => {
    const counts: Record<string, { individual: number; team: number }> = {};
    for (const registration of tempRegs) {
      const event = events.find(item => item.id === registration.eventId);
      const type = event?.isIndividual !== false ? 'individual' : 'team';
      for (const athlete of registration.athletes) {
        const count = counts[athlete.athleteId] ||= { individual: 0, team: 0 };
        count[type]++;
      }
    }
    return counts;
  }, [tempRegs, events]);

  const isAthleteQuotaReached = (athleteId: string) => {
    if (!referenceEvent || !currentComp) return false;
    const isIndividual = referenceEvent.isIndividual !== false;
    // 1) 每人限报项数（赛事级）
    const count = quotaCountByAthlete[athleteId] || { individual: 0, team: 0 };
    if (isIndividual) {
      if (currentComp.maxIndividualEvents && currentComp.maxIndividualEvents > 0 && count.individual >= currentComp.maxIndividualEvents) return true;
    } else if (currentComp.maxTeamEvents && currentComp.maxTeamEvents > 0 && count.team >= currentComp.maxTeamEvents) {
      return true;
    }
    if (!referenceGroupId) return false;
    // 2) 组合限报（全局规则），口径与 isGroupFull / 后端 assertLimits 一致
    if (isIndividual) {
      // 个人项目限的是「人数」：本队该组别已报人数 + 本次已勾选 >= 上限 → 其他人变灰
      const groupMax = comboLimitOf(referenceEvent.id, referenceGroupId);
      if (groupMax !== null) {
        const already = myTeamEntryCount('group', referenceGroupId);
        if (already + referenceAthleteIds.length >= groupMax) return true;
      }
    } else if (referenceSelectedGroup && !adminEditUnlocked) {
      // 集体项目限的是「队次」（一条报名=一队，选多名队员组成一队）：
      // 本队该组别已报满队次 → 无法再新增一队，所有未勾选运动员直接变灰。
      // 具体组别规则优先、回退整项目（comboForGroup），与提交拦截完全同口径。
      const combo = comboForGroup(referenceSelectedGroup);
      if (combo && combo.used >= combo.max) return true;
    }
    // 3) 旧 limit_configs 分组维度（个人项目按全场 currentCount）
    const legacyMax = limitOf('group', referenceGroupId);
    if (legacyMax !== null && isIndividual && referenceSelectedGroup) {
      if (referenceSelectedGroup.currentCount + referenceAthleteIds.length >= legacyMax) return true;
    }
    return false;
  };

  /** 运动员变灰原因文案：优先组别限报，其次每人限报项数 */
  const athleteQuotaText = (athleteId: string): string => {
    if (!referenceEvent || !referenceGroupId) return '已达上限';
    const isIndividual = referenceEvent.isIndividual !== false;
    if (isIndividual) {
      const groupMax = comboLimitOf(referenceEvent.id, referenceGroupId);
      if (groupMax !== null) {
        const already = myTeamEntryCount('group', referenceGroupId);
        if (already + referenceAthleteIds.length >= groupMax) return `本队该组别限 ${groupMax} 人已满`;
      }
    } else if (referenceSelectedGroup && !adminEditUnlocked) {
      const combo = comboForGroup(referenceSelectedGroup);
      if (combo && combo.used >= combo.max) return `本队该组别限 ${combo.max} 队次已满`;
    }
    const legacyMax = limitOf('group', referenceGroupId);
    if (legacyMax !== null && isIndividual && referenceSelectedGroup
      && referenceSelectedGroup.currentCount + referenceAthleteIds.length >= legacyMax) {
      return `该组别限 ${legacyMax} 人已满`;
    }
    return isIndividual
      ? `个人项目已报满${currentComp?.maxIndividualEvents}项`
      : `集体项目已报满${currentComp?.maxTeamEvents}项`;
  };

  const referenceExistingForEvent = (eventId: string) => tempRegs.filter(r => r.eventId === eventId);
  const referenceFilledAthletes = (eventId: string) => {
    const ids = new Set<string>();
    referenceExistingForEvent(eventId).forEach(r => r.athletes.forEach(a => ids.add(a.athleteId)));
    return ids.size;
  };

  // 当前项目下「已填报过」的运动员（本次会话已填 + 已提交待审/已通过的报名），复选框直接禁选
  const referenceFilledAthleteIds = useMemo(() => {
    const ids = new Set<string>();
    if (!referenceEvent) return ids;
    tempRegs.filter(r => r.eventId === referenceEvent.id).forEach(r => r.athletes.forEach(a => ids.add(a.athleteId)));
    if (!adminEditUnlocked) {
      existingRegs.filter((r: any) => (r.status === 'pending' || r.status === 'confirmed') && r.eventId === referenceEvent.id)
        .forEach((r: any) => (r.athletes || []).forEach((a: any) => ids.add(a.athleteId)));
    }
    return ids;
  }, [referenceEvent, tempRegs, existingRegs, adminEditUnlocked]);

  const openReferenceEvent = (eventId: string) => {
    if ((submittedLocked && !adminEditUnlocked) || deadlineBlocked) return;
    const ev = events.find(e => e.id === eventId);
    if (!ev) return;
    setReferenceEventId(eventId);
    // 不再默认选中第一个组别，必须由报名人员明确选择组别后再筛选队员。
    setReferenceGroupId('');
    setReferenceAthleteIds([]);
    setCurrentStep('picker');
  };

  const toggleReferenceAthlete = (athleteId: string) => {
    if ((submittedLocked && !adminEditUnlocked) || deadlineBlocked) return;
    if (referenceFilledAthleteIds.has(athleteId)) return; // 已在该项目填报过，禁选
    setReferenceAthleteIds(prev => {
      if (prev.includes(athleteId)) return prev.filter(id => id !== athleteId);
      if (isAthleteQuotaReached(athleteId)) return prev;
      // 个人项目允许多选（确认时会拆成一人一条记录）；集合项目仍受 max_athletes 限制
      if (!canSelectMore(prev.length, referenceMaxAthletes, referenceEvent?.isIndividual !== false)) return prev;
      return [...prev, athleteId];
    });
  };

  /** 一键选中所有符合条件的队员（跳过已填报过 / 每人配额满 / 组别限报已满的） */
  const selectAllEligibleAthletes = () => {
    if ((submittedLocked && !adminEditUnlocked) || deadlineBlocked) return;
    const limit = referenceMaxAthletes;
    const picked: string[] = [];
    // 组别限报剩余名额：本队该组别已报 + 本次可再选 = 上限（个人项目按人数）
    let groupRemaining = Infinity;
    if (referenceEvent && referenceGroupId && referenceIsIndividual) {
      const groupMax = comboLimitOf(referenceEvent.id, referenceGroupId);
      if (groupMax !== null) {
        const already = myTeamEntryCount('group', referenceGroupId);
        groupRemaining = Math.max(0, groupMax - already);
      } else {
        const legacyMax = limitOf('group', referenceGroupId);
        if (legacyMax !== null && referenceSelectedGroup) {
          groupRemaining = Math.max(0, legacyMax - referenceSelectedGroup.currentCount);
        }
      }
    }
    for (const a of referenceEligibleAthletes) {
      if (referenceFilledAthleteIds.has(a.id)) continue;
      // 每人限报项数已满者跳过
      const count = quotaCountByAthlete[a.id] || { individual: 0, team: 0 };
      if (referenceIsIndividual) {
        if (currentComp?.maxIndividualEvents && currentComp.maxIndividualEvents > 0 && count.individual >= currentComp.maxIndividualEvents) continue;
      } else if (currentComp?.maxTeamEvents && currentComp.maxTeamEvents > 0 && count.team >= currentComp.maxTeamEvents) {
        continue;
      }
      if (!referenceIsIndividual && picked.length >= limit) break;
      if (referenceIsIndividual && picked.length >= groupRemaining) break;
      picked.push(a.id);
    }
    setReferenceAthleteIds(picked);
  };

  const confirmReferenceAdd = () => {
    if ((submittedLocked && !adminEditUnlocked) || deadlineBlocked) return;
    if (!referenceEvent || !referenceSelectedGroup) return showAlert('请选择报名组别');
    if (!referenceAthleteIds.length) return showAlert('请选择报名队员');
    if (!adminEditUnlocked && isGroupFull(referenceSelectedGroup)) return showAlert('该报名组别已满，请选择其他组别');
    const isIndividual = referenceEvent.isIndividual !== false;
    // 集体项目仍要求至少 2 人；个人项目可多选，人数下限为 1
    if (!isIndividual && referenceAthleteIds.length < 2) return showAlert('团队/集体项目至少选择 2 名队员');
    // 管理端设置的「最少参赛人数」（集体项目如 6-12 人）
    const minAthletes = Number(referenceEvent.minAthletes || 0);
    if (minAthletes > 0 && referenceAthleteIds.length < minAthletes) {
      return showAlert(`该项目至少需要 ${minAthletes} 名队员，当前已选 ${referenceAthleteIds.length} 人`);
    }
    const duplicated = tempRegs.some(r => r.eventId === referenceEvent.id && r.athletes.some(a => referenceAthleteIds.includes(a.athleteId)))
      || (!adminEditUnlocked && existingRegs.some(r => (r.status === 'pending' || r.status === 'confirmed') && r.eventId === referenceEvent.id && r.athletes.some((a: any) => referenceAthleteIds.includes(a.athleteId))));
    if (duplicated) return showAlert('所选队员已在该项目中报名');
    // 混合组必须男女都有（集合项目整体校验；个人项目逐条校验，每条记录 1 人无法成组）
    if (!isIndividual && (referenceSelectedGroup.name || '').includes('混合')) {
      const genders = new Set(athletes.filter(a => referenceAthleteIds.includes(a.id)).map(a => a.gender));
      if (!genders.has('male') || !genders.has('female')) {
        return showAlert('混合组必须至少包含一名男运动员和一名女运动员，请调整队员');
      }
    }
    const athleteEntries = athletes.filter(a => referenceAthleteIds.includes(a.id)).map(a => ({ athleteId: a.id, name: a.name }));
    // 自备音乐：项目开启 requires_music 时必须先上传，否则不允许加入清单
    const musicKey = `${referenceEvent.id}:${referenceSelectedGroup.id}`;
    const music = musicMap[musicKey];
    if (referenceEvent.requiresMusic && !music?.path) {
      return showAlert(`「${referenceEvent.name}」需要先上传伴奏音乐，再添加报名队员`);
    }
    // 个人项目拆分为「一人一条记录」，与生产库现有结构一致；集合项目仍是一条多人记录
    const candidates: TempReg[] = splitSelection({
      eventId: referenceEvent.id,
      eventName: referenceEvent.name,
      groupId: referenceSelectedGroup.id,
      groupName: referenceSelectedGroup.name,
      isIndividual,
      ...(music?.path ? { musicUrl: music.path, musicFileName: music.fileName } : {}),
    }, athleteEntries);
    // 逐条校验配额：个人项目允许部分成功（跳过超限者），集合项目整体校验
    const accepted: TempReg[] = [];
    const skipped: string[] = [];
    let working = [...tempRegs];
    for (const candidate of candidates) {
      const violations = findQuotaViolations([...working, candidate], events, currentComp);
      if (violations.length > 0) {
        const names = candidate.athletes.map(a => a.name).join('、');
        skipped.push(`${names}（${violations[0]}）`);
        continue;
      }
      working = [...working, candidate];
      accepted.push(candidate);
    }
    if (!accepted.length) {
      return showAlert('⚠️ 已达到限报数量，不能添加：' + (skipped[0] || ''));
    }
    setTempRegs(working);
    setReferenceAthleteIds([]);
    setReferenceEventId(null);
    setReferenceGroupId('');
    setCompletedEventId(referenceEvent.id);
    setCompletedGroupId(referenceSelectedGroup.id);
    setCurrentStep('completed');
    // 部分成功时告知用户跳过了哪些人
    if (skipped.length) {
      showSuccess(`已添加 ${accepted.length} 名队员；以下队员因超出限报数量被跳过：${skipped.join('；')}`, '添加完成');
    }
  };

  const resetReferenceFlow = () => {
    setReferenceEventId(null);
    setReferenceGroupId('');
    setReferenceAthleteIds([]);
    setCompletedEventId(null);
    setCompletedGroupId(null);
    setCurrentStep('catalog');
  };

  const continueCurrentEvent = () => {
    if (!completedEventId) return resetReferenceFlow();
    setReferenceEventId(completedEventId);
    setReferenceGroupId(completedGroupId || '');
    setReferenceAthleteIds([]);
    setCompletedEventId(null);
    setCompletedGroupId(null);
    setCurrentStep('picker');
  };

  const saveAndReturnToCatalog = () => {
    setCompletedEventId(null);
    setCompletedGroupId(null);
    setCurrentStep('catalog');
  };

  const completedEvent = completedEventId ? events.find(event => event.id === completedEventId) : undefined;
  const completedGroup = completedEvent && completedGroupId
    ? (groupsMap[completedEvent.id] || []).find(group => group.id === completedGroupId)
    : undefined;
  const completedRegs = completedEventId && completedGroupId
    ? tempRegs.filter(reg => reg.eventId === completedEventId && reg.groupId === completedGroupId)
    : [];

  if (loading) {
    return (
      <div className="p-4 sm:p-6 flex items-center justify-center py-20">
        <div className="text-center text-slate-400">
          <Loader2 className="w-8 h-8 animate-spin mx-auto mb-3 text-blue-500" />
          <p className="text-sm">正在加载报名数据...</p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="p-4 sm:p-6">
        <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-center">
          <AlertCircle className="w-10 h-10 text-red-400 mx-auto mb-3" />
          <p className="text-red-700 font-medium mb-1">数据加载失败</p>
          <p className="text-red-500 text-sm mb-4">{loadError}</p>
          <Button variant="outline" onClick={() => window.location.reload()}>刷新重试</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-none px-4 sm:px-6 lg:px-8 xl:px-10 pb-32 sm:pb-36">
      <CenterAlert
        open={!!alertBox}
        title={alertBox?.title}
        message={alertBox?.message || ''}
        variant={alertBox?.variant}
        onClose={() => setAlertBox(null)}
      />
      <WechatGroupDialog open={showWechatDialog} onOpenChange={setShowWechatDialog} />
      <LiabilityAgreementDialog
        open={showAgreementDialog}
        clubId={club.id}
        competitionId={selCompId}
        teamProfileId={teamProfileId}
        initialName={agreement?.signerName || ''}
        initialRole={agreement?.signerRole || 'leader'}
        competitionName={currentComp?.name}
        onClose={() => setShowAgreementDialog(false)}
        onSigned={(record) => { setAgreement(record); setShowAgreementDialog(false); }}
      />
      <div className="mb-5 sm:mb-6 lg:flex lg:items-end lg:justify-between lg:gap-6">
        <div>
          <h2 className="text-lg sm:text-xl lg:text-2xl font-bold text-slate-800 tracking-tight">在线报名</h2>
          <p className="text-slate-400 text-xs sm:text-sm mt-1">先选项目和组别，再选择队员，最后统一提交</p>
        </div>
        <div className="hidden lg:flex items-center gap-2 text-xs text-slate-400">
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          <span>{referenceEvents.length} 个可报名项目</span>
          <span className="text-slate-300">·</span>
          <span>{tempRegs.length} 项已填报</span>
        </div>
      </div>

      {/* 责任书签署状态条：仅赛事启用责任书 + 新报名时显示；已报名锁定 / 管理员解锁修改 / 免签赛事不提示 */}
      {liabilityRequired && !submittedLocked && (
        <div className={`mb-5 rounded-xl border px-4 py-3 flex flex-wrap items-center gap-2.5 text-sm ${
          agreement
            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
            : 'bg-amber-50 border-amber-200 text-amber-700'
        }`}>
          {agreement ? (
            <>
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="font-medium">责任书已签署</span>
              <span className="text-xs opacity-80">签署人：{agreement.signerName} · {new Date(agreement.signedAt).toLocaleString('zh-CN')}</span>
            </>
          ) : (
            <>
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="font-medium">报名前须先签署《自愿参赛安全承诺责任书》</span>
              <span className="text-xs opacity-80">由领队/教练代表本队签署一次，全队生效</span>
              <Button size="sm" onClick={() => setShowAgreementDialog(true)} className="ml-auto bg-amber-500 hover:bg-amber-600 text-white h-7 text-xs gap-1.5">
                去签署
              </Button>
            </>
          )}
        </div>
      )}

      {/* 自助修改窗口提示：已提交报名保持锁定，如需修改可自行取消后重新填报 */}
      {selfEditOpen && submittedLocked && (
        <div className="mb-5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 flex flex-wrap items-center gap-2.5 text-sm text-blue-700">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="font-medium">已提交报名</span>
          <span className="text-xs opacity-80">
            如需修改可自行取消报名进行修改；截止 {selfEditDeadlineLabel}
          </span>
          <Button size="sm" variant="outline" onClick={handleCancelAll} disabled={canceling}
            className="ml-auto border-red-300 text-red-600 hover:bg-red-50 h-7 text-xs gap-1.5">
            {canceling ? '取消中...' : '取消本队全部报名'}
          </Button>
        </div>
      )}

      {athletes.length === 0 && !loading && (
        <div className="mb-5 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center gap-2.5 text-amber-700 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" />
          请先在「团队管理」中添加运动员信息，再进行报名
        </div>
      )}

      {competitions.length === 0 ? (
        <div className="text-center py-16 text-slate-400 bg-white rounded-xl border border-dashed">
          暂无开放报名的赛事
        </div>
      ) : events.length === 0 ? (
        <div className="text-center py-16 text-slate-400 bg-white rounded-xl border border-dashed">
          该赛事暂未配置项目，请联系管理员
        </div>
      ) : (
        <>
          <RegFormStep1Team
            competitions={competitions}
            selCompId={selCompId}
            onChangeSelCompId={(v) => { if ((submittedLocked && !adminEditUnlocked) || deadlineBlocked) return; setSelCompId(v); setTempRegs([]); }}
            disabled={(submittedLocked && !adminEditUnlocked) || deadlineBlocked}
            currentComp={currentComp}
            deadlineInfo={deadlineInfo}
            deadlineLabel={formatDeadlineValue(competitions.find(c => c.id === selCompId)?.registrationDeadline)}
          />

          <Card className={`bg-white border border-slate-200/80 shadow-sm rounded-2xl overflow-hidden ${deadlineBlocked ? 'pointer-events-none select-none opacity-70' : ''}`}>
            <CardContent className="p-4 sm:p-5 lg:p-6">
              {/* 参考流程：项目/组别列表 */}
              {currentStep === 'catalog' && (
                <RegFormStep2Events
                  referenceCategory={referenceCategory}
                  referenceType={referenceType}
                  onCategoryChange={setReferenceCategory}
                  onTypeChange={setReferenceType}
                  categories={categories}
                  events={referenceEvents}
                  filledByEvent={tempRegs}
                  myEntriesByEvent={myEntriesByEvent}
                  groupsMap={groupsMap}
                  isEventFull={isEventFull}
                  getLimit={limitOf}
                  onPickEvent={openReferenceEvent}
                  disabled={(submittedLocked && !adminEditUnlocked) || deadlineBlocked || agreementBlocked}
                />
              )}

              {/* 单个项目填报完成确认页 */}
              {currentStep === 'completed' && completedEvent && completedGroup && (
                <RegFormStep4Review
                  event={completedEvent}
                  group={completedGroup}
                  groupsMap={groupsMap}
                  regs={completedRegs}
                  groupLimit={limitOf('group', completedGroup.id)}
                  onContinue={continueCurrentEvent}
                  onSaveReturn={saveAndReturnToCatalog}
                />
              )}

              {/* 参考流程：选择组别和队员 */}
              {currentStep === 'picker' && referenceEvent && (
                <RegFormStep3Athletes
                  event={referenceEvent}
                  allGroups={referenceAllGroups}
                  selectedGroupId={referenceGroupId}
                  onSelectGroup={setReferenceGroupId}
                  isGroupFull={isGroupFull}
                  groupLimitInfoFor={groupLimitInfoFor}
                  eligibleAthletes={referenceEligibleAthletes}
                  selectedAthleteIds={referenceAthleteIds}
                  onToggleAthlete={toggleReferenceAthlete}
                  maxAthletes={referenceMaxAthletes}
                  minAthletes={Number(referenceEvent.minAthletes || 0)}
                  disabledAthleteIds={referenceFilledAthleteIds}
                  isAthleteQuotaReached={isAthleteQuotaReached}
                  quotaTextFor={athleteQuotaText}
                  onClearAthletes={() => setReferenceAthleteIds([])}
                  onSelectAll={selectAllEligibleAthletes}
                  onCancel={resetReferenceFlow}
                  onConfirm={confirmReferenceAdd}
                  isIndividual={referenceIsIndividual}
                  musicUpload={referenceEvent.requiresMusic && referenceSelectedGroup ? (
                    <EventMusicUpload
                      clubId={club.id}
                      competitionId={selCompId}
                      eventId={referenceEvent.id}
                      eventName={referenceEvent.name}
                      value={musicMap[`${referenceEvent.id}:${referenceSelectedGroup.id}`]?.path}
                      onChange={(path, fileName) => {
                        const key = `${referenceEvent.id}:${referenceSelectedGroup.id}`;
                        setMusicMap(prev => {
                          const next = { ...prev };
                          if (path) next[key] = { path, fileName };
                          else delete next[key];
                          return next;
                        });
                      }}
                    />
                  ) : undefined}
                />
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* 页面内已填报项目抽屉 + 底部固定栏（统一为 RegFormLockedPanel） */}
      <RegFormLockedPanel
        club={club}
        currentStep={currentStep}
        tempRegs={tempRegs}
        filledPanelOpen={filledPanelOpen}
        onOpenPanel={() => setFilledPanelOpen(true)}
        onClosePanel={() => setFilledPanelOpen(false)}
        submittedLocked={submittedLocked}
        adminEditUnlocked={adminEditUnlocked}
        selfEditOpen={selfEditOpen}
        deadlineInfo={deadlineInfo}
        deadlineLabel={formatDeadlineValue(competitions.find(c => c.id === selCompId)?.registrationDeadline)}
        submitting={submitting}
        onRemoveItem={removeTempReg}
        onSubmit={submitAll}
      />
    </div>
  );
}

// ============================================================================
// 子组件：5 步骤（#454 批次3-B 拆分）
// 父组件保留所有 state 与业务函数，子组件通过 props 接收数据并触发回调。
// ============================================================================

interface Step1TeamProps {
  competitions: Competition[];
  selCompId: string;
  onChangeSelCompId: (v: string) => void;
  disabled: boolean;
  currentComp: Competition | undefined;
  deadlineInfo: { expired: boolean; level: 'safe' | 'warning' | 'urgent' | 'expired'; text: string; reason: string | null; ok: boolean } | null;
  deadlineLabel: string;
}

/** Step 1：赛事选择 + 限报规则 + 截止倒计时（行 742-794 段） */
function RegFormStep1Team({ competitions, selCompId, onChangeSelCompId, disabled, currentComp, deadlineInfo, deadlineLabel }: Step1TeamProps) {
  return (
    <>
      <div className="mb-4 sm:mb-5 lg:flex lg:items-end lg:gap-5">
        <div className="flex-1 lg:max-w-xl">
          <Label className="text-slate-600 text-sm mb-1.5 block">选择赛事</Label>
          <Select value={selCompId || undefined} onValueChange={onChangeSelCompId} disabled={disabled}>
            <SelectTrigger className="w-full bg-white h-11 rounded-xl">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {competitions.map(c => (
                <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500 bg-white border border-slate-200 rounded-xl px-4 h-11">
          <Trophy className="w-4 h-4 text-emerald-500" />
          <span>报名信息实时保存，提交前可随时调整</span>
        </div>
      </div>

      {currentComp && (currentComp.maxIndividualEvents || currentComp.maxTeamEvents) && (
        <div className="mb-4 rounded-xl px-4 py-2.5 flex items-center gap-2 text-sm bg-purple-50 border border-purple-200 text-purple-700">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="font-medium">限报规则：</span>
          <span>
            {currentComp.maxIndividualEvents && currentComp.maxIndividualEvents > 0 ? `个人项目每人最多报${currentComp.maxIndividualEvents}项` : ''}
            {currentComp.maxIndividualEvents && currentComp.maxTeamEvents ? '，' : ''}
            {currentComp.maxTeamEvents && currentComp.maxTeamEvents > 0 ? `集体项目每人最多报${currentComp.maxTeamEvents}项` : ''}
          </span>
        </div>
      )}

      {deadlineInfo && (
        <div className={`mb-4 rounded-xl px-4 py-2.5 flex items-center gap-2 text-sm ${
          deadlineInfo.expired
            ? 'bg-red-50 border border-red-200 text-red-700'
            : deadlineInfo.level === 'urgent'
              ? 'bg-red-50 border border-red-200 text-red-600'
              : deadlineInfo.level === 'warning'
                ? 'bg-amber-50 border border-amber-200 text-amber-700'
                : 'bg-blue-50 border border-blue-200 text-blue-700'
        }`}>
          <Timer className="w-4 h-4 shrink-0" />
          <span className="font-medium">{deadlineInfo.text}</span>
          {!deadlineInfo.expired && deadlineLabel && (
            <span className="ml-auto text-xs opacity-70">截止日：{deadlineLabel}</span>
          )}
        </div>
      )}
    </>
  );
}

interface Step2EventsProps {
  referenceCategory: string;
  referenceType: '全部' | '个人' | '集体';
  onCategoryChange: (v: string) => void;
  onTypeChange: (v: '全部' | '个人' | '集体') => void;
  categories: string[];
  events: Event[];
  filledByEvent: TempReg[];
  /** 本队已报数量：集体项目为队次，个人项目为人数（含已提交 + 本次暂存） */
  myEntriesByEvent: Record<string, number>;
  groupsMap: Record<string, EventGroup[]>;
  isEventFull: (eventId: string) => boolean;
  /** 限报上限查询（null = 不限），用于卡片上提示集体项目限报队数 */
  getLimit: (scope: 'event' | 'group', targetId: string) => number | null;
  onPickEvent: (eventId: string) => void;
  disabled: boolean;
}

/** Step 2：项目分类/类型筛选 + 项目网格（行 808-864 段） */
function RegFormStep2Events({
  referenceCategory, referenceType, onCategoryChange, onTypeChange,
  categories, events, filledByEvent, myEntriesByEvent, groupsMap, isEventFull, getLimit, onPickEvent, disabled,
}: Step2EventsProps) {
  return (
    <div className={disabled ? 'pointer-events-none select-none opacity-60' : ''}>
      <div className="mb-4">
        <h3 className="font-semibold text-slate-800">选择报名项目</h3>
        <p className="text-xs text-slate-500 mt-1">先选择项目和组别，再添加参赛队员</p>
      </div>
      <div className="rounded-xl bg-slate-50/80 border border-slate-100 p-3 mb-5">
        <div className="flex items-center justify-between gap-3 mb-2">
          <span className="text-xs font-medium text-slate-500">项目分类</span>
          <span className="text-xs text-slate-400">{events.length} 个项目</span>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {['全部', ...categories].map(cat => (
            <button key={cat} onClick={() => onCategoryChange(cat)} className={`shrink-0 px-4 py-1.5 rounded-full text-sm border transition-colors ${referenceCategory === cat ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-400'}`}>
              {cat}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 mt-3 pt-3 border-t border-slate-200/70">
          <span className="text-xs font-medium text-slate-500 mr-1">项目类型</span>
          {(['全部', '个人', '集体'] as const).map(type => (
            <button key={type} onClick={() => onTypeChange(type)} className={`px-3 py-1 rounded-full text-xs border transition-colors ${referenceType === type ? 'bg-emerald-500 text-white border-emerald-500' : 'bg-white text-slate-600 border-slate-200'}`}>
              {type}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-4">
        {events.map(ev => {
          const evGroups = groupsMap[ev.id] || [];
          const isTeamEvent = ev.isIndividual === false || Number(ev.maxAthletes) > 1;
          // 集体项目按「队次」计数，个人项目按「人数」计数；均只统计本队
          const filled = myEntriesByEvent[ev.id] ?? 0;
          const filledUnit = isTeamEvent ? '队次' : '项';
          const allFull = isEventFull(ev.id);
          return (
            <div key={ev.id} className="group rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm hover:shadow-md hover:border-emerald-200 transition-all">
              <div className="p-4 lg:p-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <h4 className="font-semibold text-slate-800 text-[15px] lg:text-base truncate">{ev.name}</h4>
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      <Badge className="bg-amber-100 text-amber-700 border-amber-200">可报组别</Badge>
                      <span className="text-xs text-slate-500 py-1">{ev.isIndividual === false ? `每队最多 ${ev.maxAthletes} 人` : '个人项目'}</span>
                      {ev.isIndividual === false && getLimit('event', ev.id) !== null && (
                        <Badge className="bg-blue-100 text-blue-700 border-blue-200">每队限报 {getLimit('event', ev.id)} 队次</Badge>
                      )}
                      {ev.requiresMusic && (
                        <Badge className="bg-violet-100 text-violet-700 border-violet-200 gap-1">
                          <Music className="w-3 h-3" />需自备音乐
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-2">已填：{filled} {filledUnit}</p>
                  </div>
                  <Button onClick={() => onPickEvent(ev.id)} disabled={allFull} className="shrink-0 bg-emerald-400 hover:bg-emerald-500 text-white rounded-full px-5">
                    {allFull ? '已满' : '填报'}
                  </Button>
                </div>
                <div className="mt-3 pt-3 border-t border-slate-100 text-sm text-slate-600 leading-relaxed line-clamp-2">可报名组别：{evGroups.length ? evGroups.map(g => g.name).join('、') : '暂未配置'}</div>
              </div>
            </div>
          );
        })}
        {events.length === 0 && <div className="lg:col-span-2 py-12 text-center text-slate-400">暂无符合条件的报名项目</div>}
      </div>
    </div>
  );
}

interface Step3AthletesProps {
  event: Event;
  allGroups: EventGroup[];
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
  isGroupFull: (g: EventGroup) => boolean;
  /** 组别限报提示：{max(上限或null), used(本队已报), unit(人/队次)} */
  groupLimitInfoFor: (g: EventGroup) => { max: number | null; used: number; unit: string };
  eligibleAthletes: Athlete[];
  selectedAthleteIds: string[];
  onToggleAthlete: (id: string) => void;
  maxAthletes: number;
  minAthletes: number;
  /** 该项目下已填报过的运动员（本次已填 + 已提交的报名），复选框禁用 */
  disabledAthleteIds: Set<string>;
  isAthleteQuotaReached: (id: string) => boolean;
  quotaTextFor: (id: string) => string;
  onClearAthletes: () => void;
  /** 一键全选符合条件的队员 */
  onSelectAll?: () => void;
  onCancel: () => void;
  onConfirm: () => void;
  /** 个人项目可一次多选（确认时拆成一人一条记录） */
  isIndividual?: boolean;
  /** 自备音乐上传区（仅 requires_music 的项目显示） */
  musicUpload?: React.ReactNode;
}

/** Step 3：选组别 + 选队员（行 908-958 段） */
function RegFormStep3Athletes({
  event, allGroups, selectedGroupId, onSelectGroup, isGroupFull, groupLimitInfoFor,
  eligibleAthletes, selectedAthleteIds, onToggleAthlete, maxAthletes, minAthletes,
  disabledAthleteIds, isAthleteQuotaReached, quotaTextFor, onClearAthletes, onSelectAll, onCancel, onConfirm,
  isIndividual = true, musicUpload,
}: Step3AthletesProps) {
  const hasGroup = Boolean(selectedGroupId);
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div><h3 className="font-semibold text-slate-800">选择报名组别</h3><p className="text-xs text-slate-500 mt-1">{event.name}</p></div>
        <button onClick={onCancel} className="text-slate-400 hover:text-slate-700">×</button>
      </div>
      <div className="mb-5">
        <div className="text-sm font-medium text-slate-700 mb-2">报名组别</div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {allGroups.map(g => {
            const info = groupLimitInfoFor(g);
            const full = isGroupFull(g);
            return (
              <button key={g.id} disabled={full} onClick={() => onSelectGroup(g.id)} className={`px-3 py-2 rounded-full border text-sm flex flex-col items-center gap-0.5 ${selectedGroupId === g.id ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : full ? 'opacity-40 bg-slate-100' : 'border-slate-300 bg-white text-slate-700'}`}>
                <span>{g.name}</span>
                <span className={`text-[10px] font-normal ${full ? 'text-red-500' : info.max !== null ? 'text-slate-500' : 'text-slate-400'}`}>
                  {info.max === null
                    ? '不限'
                    : full
                      ? `已满 ${info.used}/${info.max}${info.unit}`
                      : `限 ${info.max}${info.unit} · 已报 ${info.used}`}
                </span>
              </button>
            );
          })}
          {allGroups.length === 0 && (
            <p className="col-span-full text-xs text-amber-600">该项目暂未配置报名组别</p>
          )}
        </div>
      </div>

      {/* 自备音乐：项目开启「需自备音乐」时，队员选完后必须上传伴奏 */}
      {musicUpload && hasGroup && <div className="mb-5">{musicUpload}</div>}

      <div className="text-sm font-medium text-slate-700 mb-2">
        {isIndividual
          ? <>选择报名队员（已选 {selectedAthleteIds.length} 人）<span className="ml-2 text-xs text-emerald-600">个人项目可一次多选，每人单独成一条报名</span></>
          : <>选择报名队员（{selectedAthleteIds.length}/{maxAthletes}）</>}
        {minAthletes > 0 && <span className="ml-2 text-xs text-amber-600">至少需选 {minAthletes} 人</span>}
      </div>
      {!hasGroup ? (
        <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50 px-4 py-5 text-center text-sm text-amber-700">
          请先选择报名组别，系统将自动筛选符合该组别的运动员
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 mb-3">
            {onSelectAll && isIndividual && (
              <button onClick={onSelectAll} className="px-4 py-1.5 rounded-full text-xs border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100">
                全选符合条件{eligibleAthletes.length > 0 ? ` (${eligibleAthletes.length})` : ''}
              </button>
            )}
            <button onClick={onClearAthletes} className={`px-4 py-1.5 rounded-full text-xs border ${selectedAthleteIds.length === 0 ? 'bg-slate-900 text-white' : 'bg-white border-slate-300'}`}>清空选择</button>
            <span className="text-xs text-slate-400">符合条件 {eligibleAthletes.length} 人</span>
          </div>
          <div className="space-y-2 max-h-[48vh] overflow-y-auto">
            {eligibleAthletes.map(a => {
              const checked = selectedAthleteIds.includes(a.id);
              const alreadyFilled = !checked && disabledAthleteIds.has(a.id);
              const quotaReached = !checked && !alreadyFilled && isAthleteQuotaReached(a.id);
              const locked = quotaReached || alreadyFilled;
              return <button key={a.id} type="button" disabled={locked} onClick={() => onToggleAthlete(a.id)} className={`w-full flex items-center gap-3 p-3 rounded-lg border text-left transition-colors ${checked ? 'border-emerald-400 bg-emerald-50' : locked ? 'border-slate-100 bg-slate-50 opacity-50 cursor-not-allowed' : 'border-slate-200 bg-white'}`}>
                <span className={`w-5 h-5 rounded border flex items-center justify-center ${checked ? 'bg-emerald-500 border-emerald-500 text-white' : locked ? 'border-slate-200 bg-slate-100' : 'border-slate-300'}`}>{checked ? '✓' : ''}</span>
                {a.avatarUrl ? <img src={a.avatarUrl} alt="" className="w-9 h-9 rounded-full object-cover" /> : <span className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-sm text-slate-500">{a.name[0]}</span>}
                <span className={`font-medium ${locked ? 'text-slate-400' : 'text-slate-800'}`}>{a.name}</span><span className="text-xs text-slate-400">{a.gender === 'male' ? '男' : '女'}</span>
                {alreadyFilled && <span className="ml-auto text-[11px] text-slate-400 whitespace-nowrap">已填报该项目</span>}
                {!alreadyFilled && quotaReached && <span className="ml-auto text-[11px] text-slate-400 whitespace-nowrap">{quotaTextFor(a.id)}</span>}
              </button>;
            })}
            {eligibleAthletes.length === 0 && <p className="py-6 text-center text-sm text-amber-600">队伍中没有符合该组别要求的运动员</p>}
          </div>
        </>
      )}
      <div className="mt-5 flex gap-3">
        <Button variant="outline" onClick={onCancel} className="flex-1">返回</Button>
        <Button onClick={onConfirm} className="flex-1 bg-emerald-400 hover:bg-emerald-500 text-white">
          {isIndividual && selectedAthleteIds.length > 1
            ? `确认添加 ${selectedAthleteIds.length} 人（每人一条报名）`
            : '确认添加'}
        </Button>
      </div>
    </div>
  );
}

interface Step4ReviewProps {
  event: Event;
  group: EventGroup;
  groupsMap: Record<string, EventGroup[]>;
  regs: TempReg[];
  groupLimit: number | null;
  onContinue: () => void;
  onSaveReturn: () => void;
}

/** Step 4：单项目填报完成确认页（行 867-905 段） */
function RegFormStep4Review({ event, group, groupsMap, regs, groupLimit, onContinue, onSaveReturn }: Step4ReviewProps) {
  return (
    <div>
      <div className="mb-5">
        <h3 className="font-semibold text-slate-800">{event.name}</h3>
        <p className="text-xs text-slate-500 mt-1">可报组别：{(groupsMap[event.id] || []).map(g => g.name).join('、')}</p>
        <p className="text-xs text-slate-500 mt-1">性别：{group.gender || '不限'}</p>
      </div>
      <div className="rounded-xl border border-amber-100 bg-amber-50/70 px-4 py-3 mb-4 text-sm text-slate-700">
        <span className="font-medium">报名规则：</span> 该组别限报 {groupLimit ?? '不限'}{groupLimit !== null && ' 人'}
      </div>
      <div className="rounded-xl bg-slate-50 p-4">
        <div className="flex items-center gap-2 mb-3">
          <span className="w-1 h-5 rounded-full bg-emerald-400" />
          <h4 className="font-semibold text-slate-800">已填报</h4>
        </div>
        {regs.map((reg, index) => (
          <div key={`${reg.eventId}-${reg.groupId}-${index}`} className="rounded-xl bg-white border border-slate-100 p-4">
            <div className="flex flex-wrap gap-2 mb-3">
              <Badge variant="outline" className="border-slate-200 text-slate-600">{reg.groupName}</Badge>
              <Badge variant="outline" className="border-emerald-200 text-emerald-600">{event.isIndividual === false ? '集体' : '个人'}</Badge>
            </div>
            <div className="space-y-2">
              {reg.athletes.map(athlete => (
                <div key={athlete.athleteId} className="flex items-center gap-2 text-sm text-slate-700">
                  <span className="w-7 h-7 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center text-xs font-medium">{athlete.name.slice(0, 1)}</span>
                  {athlete.name}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-5 flex gap-3">
        <Button variant="outline" onClick={onSaveReturn} className="flex-1">保存返回</Button>
        <Button onClick={onContinue} className="flex-1 bg-emerald-400 hover:bg-emerald-500 text-white">添加报名项</Button>
      </div>
    </div>
  );
}

interface LockedPanelProps {
  club: ClubAccount;
  currentStep: Step;
  tempRegs: TempReg[];
  filledPanelOpen: boolean;
  onOpenPanel: () => void;
  onClosePanel: () => void;
  submittedLocked: boolean;
  adminEditUnlocked: boolean;
  selfEditOpen: boolean;
  deadlineInfo: { expired: boolean; level: string; text: string; reason: string | null; ok: boolean } | null;
  deadlineLabel: string;
  submitting: boolean;
  onRemoveItem: (index: number) => void;
  onSubmit: () => void;
}

/** LockedPanel：底部固定栏 + 已填报抽屉 */
function RegFormLockedPanel({
  club, currentStep, tempRegs, filledPanelOpen, onOpenPanel, onClosePanel,
  submittedLocked, adminEditUnlocked, selfEditOpen, deadlineInfo, deadlineLabel, submitting,
  onRemoveItem, onSubmit,
}: LockedPanelProps) {
  const showDrawer = filledPanelOpen && tempRegs.length > 0 && currentStep === 'catalog' && (!submittedLocked || adminEditUnlocked);
  const showBottomBar = currentStep === 'catalog';
  const deadlineBlocked = !adminEditUnlocked && deadlineInfo ? !deadlineInfo.ok : false;
  const deadlineBtnLabel = deadlineInfo && !deadlineInfo.ok
    ? (deadlineInfo.reason === 'COMPETITION_NOT_OPEN' ? '赛事未开放报名' : '报名已截止')
    : null;

  return (
    <>
      {/* 页面内已填报项目抽屉 */}
      {showDrawer && (
        <div className="fixed inset-0 z-40 bg-slate-900/35" onClick={onClosePanel}>
          <div
            className="absolute bottom-14 lg:bottom-0 inset-x-0 lg:left-64 w-auto rounded-t-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="font-semibold text-slate-800">报名项目清单（{tempRegs.length}项）</h3>
                <p className="text-xs text-slate-500 mt-1">请确认项目、组别和运动员，确认后将提交并锁定报名</p>
              </div>
              <button type="button" onClick={onClosePanel} className="p-1.5 text-slate-400 hover:text-slate-700" aria-label="关闭已填报项目">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="max-h-[55vh] overflow-y-auto p-3 sm:p-4 space-y-3">
              {tempRegs.map((reg, index) => (
                <div key={`${reg.eventId}-${reg.groupId}-${index}`} className="rounded-xl border border-slate-200 bg-white p-3 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-slate-800 truncate">{reg.eventName}</div>
                    <div className="flex flex-wrap gap-2 mt-2">
                      <Badge variant="outline" className="border-emerald-200 text-emerald-600">{reg.groupName}</Badge>
                      <span className="text-xs text-slate-500 py-1">{reg.athletes.length}人</span>
                    </div>
                    <div className="text-xs text-slate-500 mt-2">{reg.athletes.map(a => a.name).join('、')}</div>
                    {reg.musicUrl && (
                      <div className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-violet-700 bg-violet-50 border border-violet-100 rounded-full px-2 py-0.5">
                        <Music className="w-3 h-3" />
                        已上传伴奏音乐{reg.musicFileName ? `：${reg.musicFileName}` : ''}
                      </div>
                    )}
                  </div>
                  <button type="button" onClick={() => onRemoveItem(index)} className="shrink-0 text-slate-400 hover:text-red-500" aria-label={`删除${reg.eventName}填报项`}>
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <div className="px-5 py-4 border-t border-slate-100">
              <Button onClick={onSubmit} disabled={submitting || tempRegs.length === 0 || (submittedLocked && !adminEditUnlocked) || deadlineBlocked} className="w-full rounded-full bg-emerald-400 hover:bg-emerald-500 text-white h-12 disabled:bg-slate-200 disabled:text-slate-500">
                {submitting ? '提交中...' : selfEditOpen ? '提交报名' : adminEditUnlocked ? '确认修改后的项目清单并提交' : deadlineBtnLabel || '确认项目清单并提交报名'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 页面底部固定操作栏 */}
      {showBottomBar && (
        <div className="fixed bottom-14 lg:bottom-0 inset-x-0 lg:left-64 z-30 pointer-events-none">
          <div className="w-full pointer-events-auto">
            <div className="w-full min-h-16 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-6px_24px_rgba(15,23,42,0.12)] flex items-stretch">
              <button
                type="button"
                onClick={onOpenPanel}
                disabled={(submittedLocked && !adminEditUnlocked) || tempRegs.length === 0}
                className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 xl:px-10 py-3 text-left transition-colors hover:bg-slate-50 disabled:cursor-default disabled:hover:bg-transparent"
              >
                <div className="font-medium text-slate-800 flex items-center gap-1.5 truncate">
                  {selfEditOpen && submittedLocked ? '已提交报名' : adminEditUnlocked ? '管理员已允许修改报名项目' : submittedLocked ? '报名已提交，界面已锁定' : `已报名项目（${tempRegs.length}项）`}
                  {(filledPanelOpen || (!submittedLocked || adminEditUnlocked)) && (filledPanelOpen ? <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />)}
                </div>
                <div className="text-xs text-slate-500 mt-1 truncate">{selfEditOpen && submittedLocked ? '如需修改可自行取消报名进行修改' : adminEditUnlocked ? '请修改项目后重新提交，最终清单将覆盖原报名信息' : submittedLocked ? '报名信息已提交，当前报名界面不可再次操作' : '点击查看项目清单并提交报名'}</div>
              </button>
              <div className="flex items-center px-3 sm:px-5 lg:px-6 border-l border-slate-100">
                <Button type="button" onClick={onOpenPanel} disabled={(submittedLocked && !adminEditUnlocked) || submitting || tempRegs.length === 0 || deadlineBlocked} className={`rounded-full px-5 sm:px-8 h-11 whitespace-nowrap ${(submittedLocked && !adminEditUnlocked) || deadlineBlocked ? 'bg-slate-200 text-slate-600 hover:bg-slate-200' : 'bg-emerald-400 hover:bg-emerald-500 text-white'}`}>
                  {adminEditUnlocked ? '查看修改后的项目清单' : submittedLocked ? '报名已提交' : deadlineBtnLabel || '查看项目清单并提交报名'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

    </>
  );
}