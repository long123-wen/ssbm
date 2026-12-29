const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const reg = require('../../utils/registration.js');
const deadline = require('../../utils/deadline.js');
const gm = require('../../utils/groupMatcher.js');
const errMsg = require('../../utils/errorMessages.js');
const wechat = require('../../utils/wechat.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const agreement = require('../../utils/agreement.js');

/** 当前是否处于可提交状态（特殊开放通道后端已放行，前端一并按开放处理） */
function canSubmitNow(data) {
  return !!(data && ((data.deadlineInfo && data.deadlineInfo.ok) || data.forceOpen));
}

/** 兼容 D1 snake_case 与已映射 camelCase 的赛事字段 */
function field(row, camel, snake) {
  if (!row) return undefined;
  const c = row[camel];
  if (c !== undefined && c !== null) return c;
  return row[snake];
}

/** ISO 时间 → 本地可读（对齐 Web 端 toLocaleString('zh-CN')） */
function formatSignedAt(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return String(raw).slice(0, 16);
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/** 页面 items → 云端草稿格式（与网页端 registrationDraftStore.DraftItem 一致） */
function toDraftItems(items, athletes) {
  const nameMap = {};
  (athletes || []).forEach((a) => { nameMap[a.id] = a.name; });
  return (items || []).filter((it) => !it.registrationId).map((it) => ({
    eventId: it.eventId,
    eventName: it.eventName || '',
    groupId: it.groupId || '',
    groupName: it.groupName || '',
    athletes: (it.athleteIds || []).map((id) => ({ athleteId: id, name: nameMap[id] || '' })),
  }));
}

/** 云端草稿 → 页面 items 格式；过滤掉已不存在的赛事项目/运动员 */
function normalizeDraftItems(rawItems, allEvents, athletes) {
  const eventIds = new Set((allEvents || []).map((e) => e.id));
  const athleteIds = new Set((athletes || []).map((a) => a.id));
  return (rawItems || []).map((it) => {
    const source = Array.isArray(it.athleteIds)
      ? it.athleteIds
      : (Array.isArray(it.athletes) ? it.athletes.map((a) => a.athleteId || a.id) : []);
    return {
      eventId: it.eventId,
      eventName: it.eventName || '',
      groupId: it.groupId || '',
      groupName: it.groupName || '',
      athleteIds: source.filter((id) => athleteIds.has(id)),
      status: 'draft',
    };
  }).filter((it) => it.eventId && eventIds.has(it.eventId) && it.athleteIds.length > 0);
}

/** 为清单项附加运动员姓名串，供「已填报项目」抽屉直接显示 */
function decorateItems(items, athletes) {
  const nameMap = {};
  (athletes || []).forEach((a) => { nameMap[a.id] = a.name || ''; });
  return (items || []).map((it) => {
    const names = (it.athleteIds || []).map((id) => nameMap[id]).filter(Boolean);
    return Object.assign({}, it, {
      athleteNames: names.length ? names.join('、') : ((it.athleteIds || []).length + ' 名运动员'),
    });
  });
}

/**
 * 报名页 —— 对齐 Web 端 src/sections/club/ClubRegForm.tsx
 * 三步流程：catalog（选项目）→ picker（选组别+队员）→ completed（确认）
 */
Page({
  behaviors: [pageBehavior],
  data: {
    loading: true,
    error: '',
    competition: null,
    teamProfile: null,
    teams: [],
    teamIndex: 0,
    /** 全部项目（含 groups） */
    allEvents: [],
    /** 分类选项（含「全部」） */
    categoryOptions: [],
    /** 当前分类 */
    activeCategory: '全部',
    /** 类型选项：全部 / 个人 / 集体 */
    typeOptions: ['全部', '个人', '集体'],
    /** 当前类型 */
    activeType: '全部',
    /** 过滤后的项目（含已填计数、可报名组别名） */
    filteredEvents: [],
    /** 运动员（全部） */
    athletes: [],
    /** 当前项目的组别 */
    activeGroups: [],
    /** 当前项目可选队员（按年龄/性别过滤） */
    eligibleAthletes: [],
    /** 当前项目已选队员 */
    selectedAthleteIds: [],
    /** 已选项目（暂存报名项） */
    items: [],
    /** 流程步骤 */
    currentStep: 'catalog',
    /** 当前正在填报的项目 */
    activeEventId: '',
    activeEventName: '',
    activeGroupId: '',
    /** 当前项目是否个人项目 */
    activeIsIndividual: true,
    /** 当前项目最少人数 */
    activeMinAthletes: 0,
    /** 项目内分组完成页数据 */
    completedEventId: '',
    completedEventName: '',
    completedRows: [],
    /** 当前项目人数上限（集体项目有效；个人项目为 0=不限） */
    maxAthletes: 0,
    /** 截止提示 */
    deadlineInfo: null,
    deadlineText: '',
    deadlineLabel: '',
    deadlineLevel: '',
    /** 顶部统计：可报名项目数 / 已填报数 */
    statProjects: 0,
    statFilled: 0,
    /** 责任书 */
    liabilityRequired: true,
    agreement: null,
    agreementLoading: true,
    submittedLocked: false,
    showAgreement: false,
    agreementChecked: false,
    signerName: '',
    signerRole: 'leader',
    signerRoleOptions: agreement.SIGNER_ROLE_OPTIONS,
    agreementTitle: '',
    agreementIntro: '',
    agreementClauses: agreement.AGREEMENT_CLAUSES,
    agreementConclusion: agreement.AGREEMENT_CONCLUSION,
    signing: false,
    /** 限报规则文案 */
    limitRuleText: '',
    /** 无运动员提示 */
    noAthletes: false,
    canSubmit: false,
    submitting: false,
    /** 自绘提交确认 / 结果弹窗（不依赖 wx.showModal，避免部分设备原生弹窗调用失败） */
    submitDialogOpen: false,
    submitDialogKind: 'alert',
    submitDialogTitle: '',
    submitDialogContent: '',
    submitDialogConfirmText: '知道了',
    submitDialogCancelText: '再检查一下',
    /** 已填报抽屉 */
    filledPanelOpen: false,
    /** 报名成功后的微信群弹层 */
    showWechat: false,
    wechatPanelTitle: '',
    wechatVisible: false,
    wechatTitle: '',
    wechatQr: '',
  },

  onShow: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.init();
  },

  onPullDownRefresh: function () {
    this.init().then(() => wx.stopPullDownRefresh());
  },

  init: function () {
    const app = getApp();
    let comp = app.globalData.competition;
    if (!comp) {
      this.setData({ loading: false, error: '请先在「赛事」页选择赛事' });
      return Promise.resolve();
    }

    this.setData({ loading: true, error: '', competition: comp });
    const clubId = (app.globalData.club || {}).id;

    return Promise.all([
      data.listTeamProfiles(clubId, comp.id),
      data.listEvents(comp.id),
      data.listEventGroups(comp.id),
      data.listAthletes(clubId, comp.id),
      data.listRegistrations(clubId, comp.id),
      reg.getEditState(comp.id, app.globalData.teamProfile && app.globalData.teamProfile.id),
      wechat.getWechatConfig(),
      data.listLimitConfigs(comp.id),
      data.listTeamEventLimits(comp.id),
      data.getCompetition(comp.id),
    ]).then((res) => {
      // 以服务端最新赛事配置为准，避免管理端关闭责任书/改截止时间后小程序沿用旧缓存
      const fresh = res[9] && res[9].data;
      const liveComp = fresh && fresh.id === comp.id ? fresh : comp;
      app.setContext(liveComp, undefined);
      this.setData({ competition: liveComp });
      comp = liveComp;

      const teams = res[0].data || [];
      const events = res[1].data || [];
      const groups = res[2].data || [];
      const athletes = res[3].data || [];
      const registrations = res[4].data || [];
      const limitConfigs = (res[7] && res[7].data) || [];
      const comboLimits = (res[8] && res[8].data) || [];

      // 恢复当前队伍
      let team = app.globalData.teamProfile;
      if (!team || !teams.some((t) => t.id === team.id)) {
        team = teams[0] || null;
      }
      app.setContext(undefined, team);

      // 限报配置映射：scope:targetId → max（对齐 Web 端 limitMap）
      const limitMap = {};
      limitConfigs.forEach((lc) => {
        const max = Number(lc.max_registrations);
        if (lc.scope && lc.target_id && max > 0) limitMap[lc.scope + ':' + lc.target_id] = max;
      });

      // 组织项目（含分组）—— 与 Web 端 store.mapEvent/mapGroup 对齐
      const allEvents = events.map((ev) => ({
        id: ev.id,
        name: ev.name,
        category: ev.category || '',
        minAthletes: Number(ev.min_athletes) || 0,
        maxAthletes: Number(ev.max_athletes) || 0,
        // D1 存 0/1 数字；Web 端 mapEvent 保留原始值，选人流程用严格比较 !== false。
        // 切勿用 !! 转布尔：0→false 会把个人项目误判为集体项目。
        isIndividual: ev.is_individual === undefined || ev.is_individual === null ? true : ev.is_individual,
        groups: groups
          .filter((g) => g.event_id === ev.id)
          .map((g) => ({
            ...g,
            currentCount: Number(g.current_count) || 0,
            ageMin: g.age_min === null || g.age_min === undefined ? undefined : Number(g.age_min),
            ageMax: g.age_max === null || g.age_max === undefined ? undefined : Number(g.age_max),
            gender: g.gender || undefined,
          })),
      }));

      const cats = [];
      events.forEach((ev) => {
        const cat = ev.category || '其它';
        if (!cats.includes(cat)) cats.push(cat);
      });

      // 已填报名项（含状态，用于责任书锁定/计数口径）
      const items = registrations.map((r) => ({
        registrationId: r.id,
        eventId: r.event_id,
        eventName: r.event_name,
        groupId: r.group_id,
        groupName: r.group_name,
        athleteIds: (r.athletes || []).map((a) => a.athleteId || a.athlete_id),
        status: r.status,
      }));

      const submittedLocked = items.some((it) => it.status === 'pending' || it.status === 'confirmed');

      // 每人限报项数（赛事级）
      const maxIndividual = Number(field(comp, 'maxIndividualEvents', 'max_individual_events')) || 0;
      const maxTeam = Number(field(comp, 'maxTeamEvents', 'max_team_events')) || 0;
      const limitRuleParts = [];
      if (maxIndividual > 0) limitRuleParts.push('个人项目每人最多报' + maxIndividual + '项');
      if (maxTeam > 0) limitRuleParts.push('集体项目每人最多报' + maxTeam + '项');

      // 截止提示：与后端 evaluateDeadline / Web 端 Step1 同口径，必须传入真实 status
      // （不能写死 'open'，否则管理员手动关闭赛事后小程序仍会误判为可报名）
      const deadlineInfo = deadline.evaluateDeadline(
        { status: comp && comp.status, registration_deadline: comp && comp.registration_deadline, force_open: comp && comp.force_open },
        new Date()
      );
      const forceOpen = !!(comp && (comp.force_open === 1 || comp.force_open === true || comp.force_open === '1'));
      const deadlineText = forceOpen
        ? '报名开放中（特殊开放）'
        : (deadlineInfo.message || deadline.formatDeadlineRemaining(deadlineInfo));
      const deadlineLabel = deadline.formatDeadlineValue(comp.registration_deadline);

      // 责任书：赛事级开关（默认启用）
      const requiredRaw = field(comp, 'liabilityRequired', 'liability_required');
      const liabilityRequired = requiredRaw === undefined ? true : (!!requiredRaw && requiredRaw !== false && requiredRaw !== 0 && requiredRaw !== '0');
      const compName = comp.name || '';

      const wc = (res[6] && res[6].data) || {};
      this._limitMap = limitMap;
      this._comboLimits = comboLimits;
      this._maxIndividual = maxIndividual;
      this._maxTeam = maxTeam;

      // 云端草稿按「账号 + 赛事 + 队伍」保存，换设备登录同账号也能续填
      return data.getDraft(clubId, comp.id, (team && team.id) || '').then((dr) => {
        const draftItems = submittedLocked ? [] : normalizeDraftItems((dr && dr.data && dr.data.items) || [], allEvents, athletes);
        const mergedItems = items.concat(draftItems);
        this.setData({
          loading: false,
          wechatVisible: !!wc.visible,
          wechatTitle: wc.title || '',
          teams: teams,
          teamIndex: Math.max(0, teams.findIndex((t) => t.id === (team && team.id))),
          teamProfile: team,
          allEvents: allEvents,
          categoryOptions: ['全部'].concat(cats),
          activeCategory: '全部',
          activeType: '全部',
          athletes: athletes,
          items: decorateItems(mergedItems, athletes),
          currentStep: 'catalog',
          deadlineInfo: deadlineInfo,
          deadlineText: deadlineText,
          deadlineLabel: deadlineLabel,
          forceOpen: forceOpen,
          deadlineLevel: forceOpen ? 'safe' : (deadlineInfo.expired || deadlineInfo.level === 'urgent' ? 'danger' : (deadlineInfo.level === 'warning' ? 'warning-level' : 'safe')),
          statProjects: allEvents.length,
          statFilled: mergedItems.length,
          limitRuleText: limitRuleParts.join('，'),
          liabilityRequired: liabilityRequired,
          submittedLocked: submittedLocked,
          noAthletes: athletes.length === 0,
          agreementTitle: agreement.getAgreementTitle(compName),
          agreementIntro: agreement.getAgreementIntro(compName),
          signerName: (team && team.leader_name) || (app.globalData.club && app.globalData.club.contact_name) || '',
          canSubmit: (deadlineInfo.ok || forceOpen) && mergedItems.length > 0,
        });
        this.applyFilter();
        this.loadAgreement(team);
      });
    });
  },

  /** 加载本队责任书签署状态 */
  loadAgreement: function (team) {
    const app = getApp();
    const comp = this.data.competition;
    const clubId = (app.globalData.club || {}).id;
    const teamId = (team || this.data.teamProfile || {}).id;
    if (!comp || !teamId) {
      this.setData({ agreement: null, agreementLoading: false });
      return Promise.resolve();
    }
    this.setData({ agreementLoading: true });
    return data.listAgreements(clubId, comp.id, teamId).then((res) => {
      const rows = (res && res.data) || [];
      const hit = rows.find((r) => r.team_profile_id === teamId) || null;
      this.setData({
        agreement: hit ? {
          signerName: hit.signer_name || '',
          signerRole: hit.signer_role || '',
          signedAt: formatSignedAt(hit.signed_at),
        } : null,
        agreementLoading: false,
      });
    });
  },

  /** 打开责任书签署弹窗 */
  openAgreement: function () {
    this.setData({ showAgreement: true, agreementChecked: false });
  },

  closeAgreement: function () {
    this.setData({ showAgreement: false, agreementChecked: false, signing: false });
  },

  onAgreementCheck: function () {
    this.setData({ agreementChecked: !this.data.agreementChecked });
  },

  onSignerNameInput: function (e) {
    this.setData({ signerName: e.detail.value });
  },

  onSignerRoleChange: function (e) {
    const idx = Number(e.detail.value);
    const opt = agreement.SIGNER_ROLE_OPTIONS[idx];
    if (opt) this.setData({ signerRole: opt.value });
  },

  /** 提交签署（对齐 Web 端 liabilityAgreementStore.sign） */
  submitAgreement: function () {
    if (this.data.signing) return;
    if (!this.data.agreementChecked) {
      wx.showToast({ title: '请先勾选同意全部条款', icon: 'none' });
      return;
    }
    const name = String(this.data.signerName || '').trim();
    if (!name) {
      wx.showToast({ title: '请填写签署人姓名', icon: 'none' });
      return;
    }
    const app = getApp();
    const comp = this.data.competition;
    const team = this.data.teamProfile;
    const clubId = (app.globalData.club || {}).id;
    if (!comp || !team || !clubId) {
      wx.showToast({ title: '赛事或队伍信息缺失，请刷新重试', icon: 'none' });
      return;
    }
    this.setData({ signing: true });
    data.signAgreement({
      clubId: clubId,
      competitionId: comp.id,
      teamProfileId: team.id,
      signerName: name,
      signerRole: this.data.signerRole,
      agreementVersion: agreement.AGREEMENT_VERSION,
      signedAt: new Date().toISOString(),
    }).then((res) => {
      this.setData({ signing: false });
      if (res && res.error) {
        // 并发撞唯一约束 → 回读已有记录兜底
        const msg = String((res.error && res.error.message) || '');
        if (msg.indexOf('UNIQUE') >= 0 || msg.indexOf('duplicate') >= 0) {
          this.setData({ showAgreement: false });
          this.loadAgreement(team);
          wx.showToast({ title: '责任书已签署', icon: 'success' });
          return;
        }
        wx.showToast({ title: '签署失败：' + msg, icon: 'none' });
        return;
      }
      this.setData({ showAgreement: false });
      this.loadAgreement(team);
      wx.showToast({ title: '责任书已签署，可以提交报名', icon: 'success' });
    });
  },

  /** 分类 + 类型筛选 */
  applyFilter: function () {
    const cat = this.data.activeCategory;
    const type = this.data.activeType;
    const items = this.data.items;

    const filtered = this.data.allEvents
      .filter((ev) => cat === '全部' || (ev.category || '其它') === cat)
      .filter((ev) => {
        if (type === '全部') return true;
        const isTeamEvent = ev.isIndividual === false || Number(ev.maxAthletes) > 1;
        return type === '集体' ? isTeamEvent : !isTeamEvent;
      })
      .map((ev) => {
        const isTeamEvent = ev.isIndividual === false || Number(ev.maxAthletes) > 1;
        const filled = this.myTeamEntryCount('event', ev.id);
        const filledUnit = isTeamEvent ? '队次' : '项';
        const groupNames = ev.groups.map((g) => g.name).join('、');
        // 项目维度限报（旧 limit_configs）
        const evLimit = this.limitOf('event', ev.id);
        // 组合限报：集体项目整项目（groupId=''）
        const comboEvMax = this.comboLimitOf(ev.id, '');
        const eventLimit = isTeamEvent ? (comboEvMax !== null ? comboEvMax : evLimit) : null;
        const allFull = this.isEventFull(ev);
        return {
          id: ev.id,
          name: ev.name,
          groups: ev.groups,
          typeText: isTeamEvent ? '每队最多 ' + (ev.maxAthletes || 1) + ' 人' : '个人项目',
          eventLimit: eventLimit,
          filled: filled,
          filledUnit: filledUnit,
          groupNames: groupNames || '暂未配置',
          allFull: allFull,
        };
      });

    this.setData({ filteredEvents: filtered });
  },

  onCategoryChange: function (e) {
    this.setData({ activeCategory: e.currentTarget.dataset.name });
    this.applyFilter();
  },

  onTypeChange: function (e) {
    this.setData({ activeType: e.currentTarget.dataset.name });
    this.applyFilter();
  },

  /** 限报配置查询（null = 不限） */
  limitOf: function (scope, targetId) {
    const v = this._limitMap && this._limitMap[scope + ':' + targetId];
    return typeof v === 'number' && v > 0 ? v : null;
  },

  /** 组合限报查询（team_event_limits，全局规则 team_key='*'） */
  comboLimitOf: function (eventId, groupId) {
    const list = this._comboLimits || [];
    const hit = list.find((l) => l.event_id === eventId && (l.group_id || '') === (groupId || ''));
    const max = hit && Number(hit.max_registrations);
    return max > 0 ? max : null;
  },

  /** 本队在某项目/组别的已报数量（去重，口径与 Web 端 myTeamEntryCount 一致） */
  myTeamEntryCount: function (scope, targetId) {
    const items = this.data.items || [];
    const seen = {};
    let n = 0;
    items.forEach((r) => {
      if (scope === 'event' ? r.eventId !== targetId : r.groupId !== targetId) return;
      // 与 Web 端一致：已提交只算 pending/confirmed；本次暂存的 draft 计入
      if (r.registrationId && r.status !== 'pending' && r.status !== 'confirmed') return;
      const ids = (r.athleteIds || []).slice().sort().join(',');
      const key = r.eventId + '|' + (r.groupId || '') + '|' + ids;
      if (seen[key]) return;
      seen[key] = 1;
      n += 1;
    });
    return n;
  },

  /** 组合限报实际生效值（具体组别优先，集体回退整项目） */
  comboForGroup: function (grp, isTeamEvent) {
    let max = this.comboLimitOf(this.data.activeEventId, grp.id);
    let used = this.myTeamEntryCount('group', grp.id);
    let unit = isTeamEvent ? '队次' : '人';
    if (max === null && isTeamEvent) {
      max = this.comboLimitOf(this.data.activeEventId, '');
      used = this.myTeamEntryCount('event', this.data.activeEventId);
    }
    if (max === null) return null;
    return { max: max, used: used, unit: unit };
  },

  /** 项目是否已满（对齐 Web 端 isEventFull） */
  isEventFull: function (ev) {
    const isTeamEvent = ev.isIndividual === false || Number(ev.maxAthletes) > 1;
    if (isTeamEvent) {
      const comboMax = this.comboLimitOf(ev.id, '');
      if (comboMax !== null && this.myTeamEntryCount('event', ev.id) >= comboMax) return true;
    }
    const max = this.limitOf('event', ev.id);
    if (max !== null) {
      if (isTeamEvent) return this.myTeamEntryCount('event', ev.id) >= max;
      return ev.groups.reduce((n, g) => n + (g.currentCount || 0), 0) >= max;
    }
    return ev.groups.length > 0 && ev.groups.every((g) => this.isGroupFull(ev, g));
  },

  /** 组别是否已满（对齐 Web 端 isGroupFull，添加项目时达到上限即拦截） */
  isGroupFull: function (ev, grp) {
    const isTeamEvent = ev.isIndividual === false || Number(ev.maxAthletes) > 1;
    const combo = this.comboForGroupFor(ev, grp, isTeamEvent);
    if (combo && combo.used >= combo.max) return true;
    const max = this.limitOf('group', grp.id);
    if (max === null) return false;
    if (isTeamEvent) return this.myTeamEntryCount('group', grp.id) >= max;
    return (grp.currentCount || 0) >= max;
  },

  /** 项目维度组别组合限报（用于 applyFilter 阶段的 isEventFull） */
  comboForGroupFor: function (ev, grp, isTeamEvent) {
    let max = this.comboLimitOf(ev.id, grp.id);
    let used = this.myTeamEntryCount('group', grp.id);
    if (max === null && isTeamEvent) {
      max = this.comboLimitOf(ev.id, '');
      used = this.myTeamEntryCount('event', ev.id);
    }
    if (max === null) return null;
    return { max: max, used: used, unit: isTeamEvent ? '队次' : '人' };
  },

  /** 切换队伍 */
  onTeamChange: function (e) {
    const idx = Number(e.detail.value);
    const team = this.data.teams[idx];
    if (!team) return;
    const app = getApp();
    app.setContext(undefined, team);
    this.setData({ teamIndex: idx, teamProfile: team });
    this.reloadTeamData();
    this.loadAgreement(team);
  },

  /** 顶部队伍切换：同步全局状态并重新加载该队伍数据 */
  onSwitchTeam: function (e) {
    pageBehavior.methods.onSwitchTeam.call(this, e);
    const team = this.data.teams[e.detail.value];
    if (!team) return;
    getApp().setContext(undefined, team);
    this.setData({ teamIndex: e.detail.value, teamProfile: team }, () => this.reloadTeamData());
  },

  reloadTeamData: function () {
    const app = getApp();
    const comp = this.data.competition;
    const clubId = (app.globalData.club || {}).id;
    const teamId = this.data.teamProfile && this.data.teamProfile.id;
    Promise.all([
      data.listAthletes(clubId, comp.id, teamId),
      data.listRegistrations(clubId, comp.id, teamId),
    ]).then((res) => {
      const registrations = res[1].data || [];
      const items = registrations.map((r) => ({
        registrationId: r.id,
        eventId: r.event_id,
        eventName: r.event_name,
        groupId: r.group_id,
        groupName: r.group_name,
        athleteIds: (r.athletes || []).map((a) => a.athleteId || a.athlete_id),
        status: r.status,
      }));
      const athletes = res[0].data || [];
      const submittedLocked = items.some((it) => it.status === 'pending' || it.status === 'confirmed');
      return data.getDraft(clubId, comp.id, teamId || '').then((dr) => {
        const draftItems = submittedLocked ? [] : normalizeDraftItems((dr && dr.data && dr.data.items) || [], this.data.allEvents, athletes);
        const mergedItems = items.concat(draftItems);
        this.setData({
          athletes: athletes,
          items: decorateItems(mergedItems, athletes),
          noAthletes: athletes.length === 0,
          statFilled: mergedItems.length,
          submittedLocked: submittedLocked,
          canSubmit: canSubmitNow(this.data) && mergedItems.length > 0,
        });
        this.applyFilter();
      });
    });
  },

  /** 把当前待提交清单实时同步到云端草稿（账号级别，跨设备保留） */
  persistDraft: function () {
    const app = getApp();
    const clubId = (app.globalData.club || {}).id;
    const comp = this.data.competition;
    const team = this.data.teamProfile;
    if (!clubId || !comp || !team) return Promise.resolve();
    const draftItems = toDraftItems(this.data.items, this.data.athletes);
    return data.saveDraft(clubId, comp.id, team.id, draftItems).then((res) => {
      if (res && res.error) {
        wx.showToast({ title: '草稿同步失败：' + (res.error.message || '请检查网络'), icon: 'none' });
      }
    });
  },

  /** 打开某项目的填报（进入 Step2） */
  onPickEvent: function (e) {
    const id = e.currentTarget.dataset.id;
    const ev = this.data.allEvents.find((x) => x.id === id);
    if (!ev) return;
    if (!ev.groups.length) {
      wx.showToast({ title: '该项目暂未开放分组', icon: 'none' });
      return;
    }
    // 选人流程严格对齐 Web 端：只看 isIndividual === false（D1 存 0/1，0 不当作集体）
    const isTeamEvent = ev.isIndividual === false;
    const activeGroups = ev.groups.map((g) => {
      const combo = this.comboForGroupFor(ev, g, isTeamEvent);
      const legacyMax = this.limitOf('group', g.id);
      let max = combo ? combo.max : legacyMax;
      let used = combo ? combo.used : (isTeamEvent ? this.myTeamEntryCount('group', g.id) : (g.currentCount || 0));
      let unit = combo ? combo.unit : (isTeamEvent ? '队次' : '人');
      let limitText = '不限';
      if (max !== null) limitText = '限 ' + max + ' ' + unit + ' · 已报 ' + used;
      return {
        id: g.id,
        name: g.name,
        min_athletes: g.min_athletes,
        max_athletes: g.max_athletes,
        currentCount: g.currentCount || 0,
        ageMin: g.ageMin,
        ageMax: g.ageMax,
        gender: g.gender,
        max: max,
        used: used,
        teamUsed: this.myTeamEntryCount('group', g.id),
        unit: unit,
        limitText: limitText,
        full: this.isGroupFull(ev, g),
      };
    });
    this.setData({
      currentStep: 'picker',
      activeEventId: ev.id,
      activeEventName: ev.name,
      activeGroups: activeGroups,
      activeGroupId: '',
      selectedAthleteIds: [],
      activeIsIndividual: !isTeamEvent,
      activeMinAthletes: ev.minAthletes || 0,
      // 对齐 Web 端：个人项目 0=不限，集体项目受 maxAthletes 限制
      maxAthletes: isTeamEvent ? (ev.maxAthletes || 1) : 0,
    });
    this.refreshEligibleAthletes();
  },

  /** 选组别 */
  onSelectGroup: function (e) {
    const gid = e.currentTarget.dataset.id;
    const grp = this.data.activeGroups.find((g) => g.id === gid);
    if (grp && grp.full) {
      wx.showToast({ title: '该组别已报满', icon: 'none' });
      return;
    }
    this.setData({ activeGroupId: gid, selectedAthleteIds: [] });
    this.refreshEligibleAthletes();
  },

  /** 按当前组别过滤可选队员（对齐 Web 端 eligibleAthletes + 禁选原因） */
  refreshEligibleAthletes: function () {
    const ev = this.data.allEvents.find((x) => x.id === this.data.activeEventId);
    const grp = ev && ev.groups.find((g) => g.id === this.data.activeGroupId);
    if (!ev || !grp) {
      this.setData({ eligibleAthletes: [] });
      return;
    }
    const compDate = (this.data.competition && this.data.competition.start_date) || '';
    // 对齐 Web 端 referenceIsIndividual：严格 !== false，且传给 groupMatcher 必须是布尔
    const isIndividual = ev.isIndividual !== false;
    const isTeamEvent = !isIndividual;

    const eligible = this.data.athletes
      .filter((a) => gm.isGroupEligible(
        { ageMin: grp.ageMin, ageMax: grp.ageMax, gender: grp.gender },
        a.birth_date,
        a.gender,
        compDate,
        ev.maxAthletes,
        isIndividual
      ));

    // 已填报同项目的队员禁用
    const filledIds = {};
    this.data.items
      .filter((it) => it.eventId === ev.id)
      .forEach((it) => (it.athleteIds || []).forEach((id) => { filledIds[id] = 1; }));

    // 每人限报项数配额（对齐 Web 端 quotaCountByAthlete）
    const quota = {};
    this.data.items.forEach((r) => {
      if (r.registrationId && r.status !== 'pending' && r.status !== 'confirmed') return;
      const rEv = this.data.allEvents.find((x) => x.id === r.eventId);
      const type = rEv && rEv.isIndividual === false ? 'team' : 'individual';
      (r.athleteIds || []).forEach((id) => {
        if (!quota[id]) quota[id] = { individual: 0, team: 0 };
        quota[id][type] += 1;
      });
    });

    // 组别动态禁选：对齐 Web 端 isAthleteQuotaReached
    // 个人项目：本队该组别已报人数 + 本次已选 >= 上限 → 其余未选队员变灰
    // 集体项目：本队该组别已报满队次 → 无法再新增一队，未选队员变灰
    const activeGroup = this.data.activeGroups.find((g) => g.id === this.data.activeGroupId);
    const selectedCount = this.data.selectedAthleteIds.length;
    let groupQuotaFull = false;
    let groupQuotaText = '该组别已满';
    if (activeGroup && activeGroup.max !== null) {
      if (isIndividual) {
        const used = activeGroup.teamUsed !== undefined ? activeGroup.teamUsed : (activeGroup.currentCount || 0);
        groupQuotaFull = (used + selectedCount) >= activeGroup.max;
        groupQuotaText = '本队该组别限 ' + activeGroup.max + ' 人已满';
      } else {
        groupQuotaFull = activeGroup.used >= activeGroup.max;
        groupQuotaText = '本队该组别限 ' + activeGroup.max + ' 队次已满';
      }
    }

    const withDisabled = eligible.map((a) => {
      let lockReason = '';
      if (filledIds[a.id]) {
        lockReason = '已填报该项目';
      } else {
        const c = quota[a.id] || { individual: 0, team: 0 };
        if (isIndividual && this._maxIndividual > 0 && c.individual >= this._maxIndividual) {
          lockReason = '个人项目已报满' + this._maxIndividual + '项';
        } else if (!isIndividual && this._maxTeam > 0 && c.team >= this._maxTeam) {
          lockReason = '集体项目已报满' + this._maxTeam + '项';
        } else if (groupQuotaFull) {
          lockReason = groupQuotaText;
        }
      }
      return {
        ...a,
        avatarUrl: a.avatar_url ? api.mediaUrl(a.avatar_url) : '',
        disabled: !!lockReason,
        lockReason: lockReason,
        // WXML 不能调用 indexOf，用 JS 维护的 selected 字段驱动选中态
        selected: this.data.selectedAthleteIds.indexOf(a.id) >= 0,
      };
    });

    this.setData({ eligibleAthletes: withDisabled });
  },

  /** 同步 eligibleAthletes 的 selected 字段（选中态唯一数据源） */
  syncAthleteSelected: function () {
    const selected = {};
    (this.data.selectedAthleteIds || []).forEach((id) => { selected[id] = true; });
    const list = (this.data.eligibleAthletes || []).map((a) => ({ ...a, selected: !!selected[a.id] }));
    this.setData({ eligibleAthletes: list });
  },

  /** 切换运动员选中 */
  onToggleAthlete: function (e) {
    const id = e.currentTarget.dataset.id;
    const athlete = this.data.eligibleAthletes.find((a) => a.id === id);
    if (athlete && athlete.disabled) {
      wx.showToast({ title: athlete.lockReason || '该运动员暂不可选', icon: 'none' });
      return;
    }
    const list = this.data.selectedAthleteIds.slice();
    const idx = list.indexOf(id);
    if (idx >= 0) list.splice(idx, 1);
    else {
      const max = this.data.maxAthletes;
      if (max && list.length >= Number(max)) {
        wx.showToast({ title: '该项目最多 ' + max + ' 人', icon: 'none' });
        return;
      }
      list.push(id);
    }
    // 重新计算禁选态（选满后其余队员应变灰）
    this.setData({ selectedAthleteIds: list }, () => this.refreshEligibleAthletes());
  },

  /** 一键全选符合条件的队员（跳过已填报 / 配额满 / 组别满） */
  onSelectAll: function () {
    const max = Number(this.data.maxAthletes || 0);
    const list = this.data.eligibleAthletes
      .filter((a) => !a.disabled)
      .slice(0, max || undefined)
      .map((a) => a.id);
    this.setData({ selectedAthleteIds: list }, () => this.refreshEligibleAthletes());
  },

  onClearAthletes: function () {
    this.setData({ selectedAthleteIds: [] }, () => this.refreshEligibleAthletes());
  },

  /** 确认选人 → 校验通过后直接加入报名清单 */
  onConfirmAthletes: function () {
    const ids = this.data.selectedAthleteIds;
    if (!ids.length) {
      wx.showToast({ title: '请至少选择一名运动员', icon: 'none' });
      return;
    }
    if (!this.data.activeGroupId) {
      wx.showToast({ title: '请先选择组别', icon: 'none' });
      return;
    }
    const ev = this.data.allEvents.find((x) => x.id === this.data.activeEventId);
    const group = ev && ev.groups.find((g) => g.id === this.data.activeGroupId);
    if (!ev || !group) return;

    const isIndividual = ev.isIndividual !== false;
    const maxA = Number(ev.maxAthletes || 0);
    const minA = Number(ev.minAthletes || 0);
    const count = ids.length;
    if (!isIndividual && count < 2) {
      wx.showToast({ title: '集体项目至少选择 2 名队员', icon: 'none' });
      return;
    }
    // 个人项目 max_athletes=1 是「每条报名 1 人」的规格，不是总人数上限；
    // 多选会拆成一人一条，故人数上限只约束集体项目（对齐 Web 端 confirmReferenceAdd）。
    if (!isIndividual && maxA && count > maxA) {
      wx.showToast({ title: '该项目最多 ' + maxA + ' 人', icon: 'none' });
      return;
    }
    if (minA && count < minA) {
      wx.showToast({ title: '该项目至少需要 ' + minA + ' 名队员，当前已选 ' + count + ' 人', icon: 'none' });
      return;
    }

    const chosen = this.data.eligibleAthletes.filter((a) => ids.indexOf(a.id) >= 0);
    // 集体混合组必须男女都有
    if (!isIndividual && (group.name || '').indexOf('混合') >= 0) {
      const hasMale = chosen.some((a) => a.gender === 'male');
      const hasFemale = chosen.some((a) => a.gender === 'female');
      if (!hasMale || !hasFemale) {
        wx.showToast({ title: '混合组必须至少包含一名男运动员和一名女运动员', icon: 'none' });
        return;
      }
    }

    // 点击「确认添加」后进入当前项目的分组汇总页，继续添加同项目其他组别
    this.commitToItems();
  },

  /** 返回项目列表（不清空已填） */
  onBackToCatalog: function () {
    this.setData({ currentStep: 'catalog', selectedAthleteIds: [] });
  },

  /** 项目内继续添加另一组报名项：返回组别选择，并清空当前人员选择 */
  onAddAnotherGroup: function () {
    if (!this.data.completedEventId) return;
    this.onPickEvent({ currentTarget: { dataset: { id: this.data.completedEventId } } });
  },

  /** 保存当前项目的分组报名项并返回项目列表 */
  onSaveEventAndReturn: function () {
    this.setData({ currentStep: 'catalog', selectedAthleteIds: [] });
    this.applyFilter();
    this.persistDraft();
    wx.showToast({ title: '该项目报名项已保存', icon: 'success' });
  },

  /** 把当前填报写入报名清单并进入当前项目汇总页 */
  commitToItems: function () {
    const ids = this.data.selectedAthleteIds;
    const ev = this.data.allEvents.find((x) => x.id === this.data.activeEventId);
    const group = ev && ev.groups.find((g) => g.id === this.data.activeGroupId);

    // 同一项目可以配置多个分组：只替换当前「项目 + 分组」的暂存项，
    // 不能按 eventId 清空，否则新增第二个分组会把第一个分组的人员挤掉。
    const items = this.data.items.filter((it) => !(
      it.eventId === this.data.activeEventId
      && (it.groupId || '') === (this.data.activeGroupId || '')
      && !it.registrationId
    ));
    const base = {
      eventId: this.data.activeEventId,
      eventName: this.data.activeEventName,
      groupId: this.data.activeGroupId,
      groupName: group ? group.name : '',
      status: 'draft',
    };
    // 与 Web 端 splitSelection 一致：个人项目一人一条记录，集体项目一条多人记录
    if (ev && ev.isIndividual !== false) {
      ids.forEach((id) => items.push({ ...base, athleteIds: [id] }));
    } else {
      items.push({ ...base, athleteIds: ids });
    }
    const decoratedItems = decorateItems(items, this.data.athletes);
    const completedByGroup = {};
    decoratedItems
      .filter((it) => it.eventId === this.data.activeEventId)
      .forEach((it) => {
        const groupName = it.groupName || '未分组';
        if (!completedByGroup[groupName]) completedByGroup[groupName] = { groupName, athleteNames: [], athleteCount: 0 };
        const row = completedByGroup[groupName];
        row.athleteCount += (it.athleteIds || []).length;
        (it.athleteNames || '').split('、').filter(Boolean).forEach((name) => {
          if (row.athleteNames.indexOf(name) < 0) row.athleteNames.push(name);
        });
      });
    const completedRows = Object.keys(completedByGroup).map((name) => ({
      ...completedByGroup[name],
      athleteNames: completedByGroup[name].athleteNames.join('、'),
    }));
    this.setData({
      items: decoratedItems,
      canSubmit: canSubmitNow(this.data) && items.length > 0,
      statFilled: items.length,
      currentStep: 'completed',
      selectedAthleteIds: [],
      completedEventId: this.data.activeEventId,
      completedEventName: this.data.activeEventName,
      completedRows: completedRows,
    });
    this.applyFilter();
    this.persistDraft();
    wx.showToast({ title: '已加入该项目', icon: 'success' });
  },

  /** 打开已填报抽屉 */
  onOpenPanel: function () {
    this.setData({ filledPanelOpen: true });
  },

  onClosePanel: function () {
    this.setData({ filledPanelOpen: false });
  },

  /** 常驻微信群公告点击 */
  onWechatTap: function () {
    if (!this.data.wechatVisible) return;
    this.setData({
      showWechat: true,
      wechatPanelTitle: '报名后请加入微信群',
      wechatQr: wechat.wechatQrUrl(),
    });
  },

  /** 关闭报名成功后的微信群引导弹层 */
  onCloseWechat: function () {
    this.setData({ showWechat: false });
  },

  /** 移除一个待报名项 */
  onRemoveItem: function (e) {
    const idx = Number(e.currentTarget.dataset.index);
    const items = this.data.items.slice();
    items.splice(idx, 1);
    this.setData({
      items: decorateItems(items, this.data.athletes),
      canSubmit: canSubmitNow(this.data) && items.length > 0,
      statFilled: items.length,
    });
    this.applyFilter();
    this.persistDraft();
  },

  /** 自绘弹窗：统一承载提交确认、阻断提示与结果反馈，不依赖 wx.showModal */
  openSubmitDialog: function (opts) {
    this.setData({
      submitDialogOpen: true,
      submitDialogKind: opts.kind || 'alert',
      submitDialogTitle: opts.title || '',
      submitDialogContent: opts.content || '',
      submitDialogConfirmText: opts.confirmText || '知道了',
      submitDialogCancelText: opts.cancelText || '再检查一下',
    });
  },

  showAlert: function (title, content) {
    this.openSubmitDialog({ kind: 'alert', title: title, content: content, confirmText: '知道了' });
  },

  closeSubmitDialog: function () {
    this.setData({ submitDialogOpen: false });
  },

  onSubmitDialogConfirm: function () {
    const kind = this.data.submitDialogKind;
    this.setData({ submitDialogOpen: false });
    if (kind === 'confirm') {
      this.doSubmit();
    } else if (kind === 'success') {
      const compId = (this.data.competition && this.data.competition.id) || '';
      wx.navigateTo({
        url: '/pages/myregs/myregs' + (compId ? '?competitionId=' + encodeURIComponent(compId) : ''),
      });
    }
  },

  /** 提交报名：前置校验 + 二次确认（每一步都有明确反馈，杜绝静默无响应） */
  onSubmit: function () {
    if (this.data.submitting) {
      this.showAlert('正在提交中', '报名请求正在处理，请稍候；若长时间没有结果，请退出页面后重新进入再提交。');
      return;
    }
    if (!canSubmitNow(this.data)) {
      this.showAlert('无法提交报名', (this.data.deadlineInfo && this.data.deadlineInfo.message) || '该赛事当前未开放报名');
      return;
    }
    // 责任书卡点：仅新报名且赛事启用责任书时要求先签署
    if (this.data.liabilityRequired && !this.data.submittedLocked && !this.data.agreement) {
      if (this.data.agreementLoading) {
        this.showAlert('请稍候', '正在核验责任书状态，请稍后再试');
        return;
      }
      this.setData({ showAgreement: true, agreementChecked: false });
      wx.showToast({ title: '报名前请先签署责任书', icon: 'none' });
      return;
    }
    const comp = this.data.competition;
    const team = this.data.teamProfile;
    if (!comp || !team) {
      this.showAlert('无法提交报名', '赛事或队伍信息缺失，请返回重新选择后再试');
      return;
    }
    if (!this.data.items.length) {
      this.showAlert('无法提交报名', '请先添加报名项目');
      return;
    }

    // 提交前二次确认，列出队伍、赛事与清单规模，避免误触
    const teamName = team.team_name || team.name || '当前队伍';
    const compName = comp.name || '';
    const itemCount = this.data.items.length;
    const athleteCount = this.data.items.reduce((sum, it) => sum + ((it.athleteIds || []).length), 0);
    this.openSubmitDialog({
      kind: 'confirm',
      title: '确认提交报名',
      content: '即将为「' + teamName + '」提交「' + compName + '」的 ' + itemCount + ' 项报名（共 ' + athleteCount + ' 人次）。提交后不可自行修改，确认提交吗？',
      confirmText: '确认提交',
      cancelText: '再检查一下',
    });
  },

  /** 二次确认通过后执行实际提交 */
  doSubmit: function () {
    if (this.data.submitting) return;
    const comp = this.data.competition;
    const team = this.data.teamProfile;
    if (!comp || !team || !this.data.items.length) {
      this.showAlert('无法提交报名', '赛事、队伍或报名清单丢失，请刷新页面后重试');
      return;
    }
    this.setData({ submitting: true });
    wx.showLoading({ title: '提交中...', mask: true });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      this.setData({ submitting: false });
      try { wx.hideLoading(); } catch (e) { /* 忽略隐藏失败 */ }
    };
    const payload = {
      competitionId: comp.id,
      teamProfileId: team.id,
      registrations: this.data.items.map((it) => ({
        competitionId: comp.id,
        eventId: it.eventId,
        groupId: it.groupId,
        athleteIds: it.athleteIds,
      })),
    };

    const hasExisting = this.data.items.some((it) => it.registrationId);
    const call = hasExisting ? reg.replace : reg.batchCreate;

    call(payload).then((res) => {
      finish();
      if (res.error) {
        this.showAlert('报名失败', errMsg.lookupErrorMessage(res.error.code, res.error.message || '请稍后重试'));
        return;
      }
      const count = hasExisting ? (res.data.replaced || 0) : (res.data.created || 0);
      // 提交成功即清空云端草稿，避免下次进入恢复旧清单
      const app = getApp();
      const clubId = (app.globalData.club || {}).id;
      data.saveDraft(clubId, comp.id, team.id, []).catch(() => undefined);
      if (this.data.wechatVisible) {
        this.setData({
          showWechat: true,
          wechatPanelTitle: '报名成功，请加入微信群',
          wechatQr: wechat.wechatQrUrl(),
        });
        return;
      }
      this.openSubmitDialog({
        kind: 'success',
        title: '报名成功',
        content: (hasExisting ? '报名清单已更新，共 ' : '已成功提交 ') + count + ' 项报名。',
        confirmText: '查看我的报名',
      });
    }).catch((err) => {
      finish();
      this.showAlert('报名失败', '提交过程中发生异常：' + ((err && err.message) || '请稍后重试'));
    });
  },

  noop: function () {},
});
