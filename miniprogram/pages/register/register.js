const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const reg = require('../../utils/registration.js');
const deadline = require('../../utils/deadline.js');
const gm = require('../../utils/groupMatcher.js');
const errMsg = require('../../utils/errorMessages.js');
const wechat = require('../../utils/wechat.js');
const pageBehavior = require('../../utils/pageBehavior.js');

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
    /** 完成确认页数据 */
    completedEventName: '',
    completedGroupName: '',
    completedAthleteNames: [],
    /** 当前项目人数上限 */
    maxAthletes: 0,
    /** 截止提示 */
    deadlineInfo: null,
    canSubmit: false,
    submitting: false,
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
    const comp = app.globalData.competition;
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
    ]).then((res) => {
      const teams = res[0].data || [];
      const events = res[1].data || [];
      const groups = res[2].data || [];
      const athletes = res[3].data || [];
      const registrations = res[4].data || [];

      // 恢复当前队伍
      let team = app.globalData.teamProfile;
      if (!team || !teams.some((t) => t.id === team.id)) {
        team = teams[0] || null;
      }
      app.setContext(undefined, team);

      // 组织项目（含分组）
      // 与 Web 端 store.mapEvent/mapGroup 对齐：转成 camelCase，缺省时 isIndividual=true
      const allEvents = events.map((ev) => ({
        id: ev.id,
        name: ev.name,
        category: ev.category || '',
        minAthletes: Number(ev.min_athletes) || 0,
        maxAthletes: Number(ev.max_athletes) || 0,
        isIndividual: ev.is_individual === undefined ? true : !!ev.is_individual,
        groups: groups
          .filter((g) => g.event_id === ev.id)
          .map((g) => ({
            ...g,
            ageMin: g.age_min === null || g.age_min === undefined ? undefined : Number(g.age_min),
            ageMax: g.age_max === null || g.age_max === undefined ? undefined : Number(g.age_max),
            gender: g.gender || undefined,
          })),
      }));

      // 分类选项：全部 + 各分类
      const cats = [];
      events.forEach((ev) => {
        const cat = ev.category || '其它';
        if (!cats.includes(cat)) cats.push(cat);
      });

      // 已选项目：从已有报名回填
      const items = registrations.map((r) => ({
        registrationId: r.id,
        eventId: r.event_id,
        eventName: r.event_name,
        groupId: r.group_id,
        groupName: r.group_name,
        athleteIds: (r.athletes || []).map((a) => a.athleteId || a.athlete_id),
        status: r.status,
      }));

      const deadlineInfo = deadline.evaluateDeadline(
        { status: 'open', registration_deadline: comp.registration_deadline, force_open: comp.force_open },
        new Date()
      );

      const wc = (res[6] && res[6].data) || {};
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
        items: items,
        currentStep: 'catalog',
        deadlineInfo: deadlineInfo,
        canSubmit: deadlineInfo.ok && items.length > 0,
      });
      this.applyFilter();
    });
  },

  /** 分类 + 类型筛选（对齐 Web 端 referenceCategory / referenceType） */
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
        // 集体项目按「队次」计数，个人项目按「项」计数；均只统计本队
        const isTeamEvent = ev.isIndividual === false || Number(ev.maxAthletes) > 1;
        const filled = items.filter((it) => it.eventId === ev.id).length;
        const filledUnit = isTeamEvent ? '队次' : '项';
        const groupNames = ev.groups.map((g) => g.name).join('、');
        return {
          id: ev.id,
          name: ev.name,
          groups: ev.groups,
          typeText: isTeamEvent ? '每队最多 ' + (ev.maxAthletes || 1) + ' 人' : '个人项目',
          eventLimit: null,
          filled: filled,
          filledUnit: filledUnit,
          groupNames: groupNames || '暂未配置',
          allFull: ev.groups.length === 0,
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

  /** 切换队伍 */
  onTeamChange: function (e) {
    const idx = Number(e.detail.value);
    const team = this.data.teams[idx];
    if (!team) return;
    const app = getApp();
    app.setContext(undefined, team);
    this.setData({ teamIndex: idx, teamProfile: team });
    this.reloadTeamData();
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
      this.setData({
        athletes: res[0].data || [],
        items: items,
        canSubmit: this.data.deadlineInfo && this.data.deadlineInfo.ok && items.length > 0,
      });
      this.applyFilter();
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
    // 已填报过的项目 → 重新选人（覆盖）
    this.setData({
      currentStep: 'picker',
      activeEventId: ev.id,
      activeEventName: ev.name,
      activeGroups: ev.groups.map((g) => ({
        id: g.id,
        name: g.name,
        min_athletes: g.min_athletes,
        max_athletes: g.max_athletes,
        full: false,
      })),
      activeGroupId: '',
      selectedAthleteIds: [],
      maxAthletes: ev.maxAthletes || 0,
    });
    this.refreshEligibleAthletes();
  },

  /** 选组别 */
  onSelectGroup: function (e) {
    const gid = e.currentTarget.dataset.id;
    this.setData({ activeGroupId: gid, selectedAthleteIds: [] });
    this.refreshEligibleAthletes();
  },

  /** 按当前组别过滤可选队员（对齐 Web 端 eligibleAthletes） */
  refreshEligibleAthletes: function () {
    const ev = this.data.allEvents.find((x) => x.id === this.data.activeEventId);
    const group = ev && ev.groups.find((g) => g.id === this.data.activeGroupId);
    if (!ev || !group) {
      this.setData({ eligibleAthletes: [] });
      return;
    }
    const compDate = (this.data.competition && this.data.competition.start_date) || '';

    // 与 Web 端 referenceEligibleAthletes 完全一致：
    // 个人项目精确匹配本组；2-4 人小集体可升组不可降组；5 人及以上大集体只校验性别。
    const eligible = this.data.athletes
      .filter((a) =>
        gm.isGroupEligible(
          { ageMin: group.ageMin, ageMax: group.ageMax, gender: group.gender },
          a.birth_date,
          a.gender,
          compDate,
          ev.maxAthletes,
          ev.isIndividual
        )
      )
      .map((a) => ({ ...a, disabled: false }));

    // 已填报的队员禁用（同一项目不能重复报）
    const filledIds = this.data.items
      .filter((it) => it.eventId === ev.id)
      .reduce((acc, it) => acc.concat(it.athleteIds || []), []);
    const withDisabled = eligible.map((a) => ({ ...a, disabled: filledIds.indexOf(a.id) >= 0 }));

    this.setData({ eligibleAthletes: withDisabled });
  },

  /** 切换运动员选中 */
  onToggleAthlete: function (e) {
    const id = e.currentTarget.dataset.id;
    const athlete = this.data.eligibleAthletes.find((a) => a.id === id);
    if (athlete && athlete.disabled) {
      wx.showToast({ title: '该运动员已填报此项目', icon: 'none' });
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
    this.setData({ selectedAthleteIds: list });
  },

  /** 一键全选符合条件的队员 */
  onSelectAll: function () {
    const max = Number(this.data.maxAthletes || 0);
    const list = this.data.eligibleAthletes
      .filter((a) => !a.disabled)
      .slice(0, max || undefined)
      .map((a) => a.id);
    this.setData({ selectedAthleteIds: list });
  },

  onClearAthletes: function () {
    this.setData({ selectedAthleteIds: [] });
  },

  /** 确认选人 → 进入 Step3 确认页 */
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
    if (maxA && count > maxA) {
      wx.showToast({ title: '该项目最多 ' + maxA + ' 人', icon: 'none' });
      return;
    }
    if (minA && count < minA) {
      wx.showToast({ title: '该项目至少需要 ' + minA + ' 名队员，当前已选 ' + count + ' 人', icon: 'none' });
      return;
    }

    const chosen = this.data.eligibleAthletes.filter((a) => ids.indexOf(a.id) >= 0);
    // 与 Web 端 confirmReferenceAdd 一致：集体混合组必须男女都有
    if (!isIndividual && (group.name || '').indexOf('混合') >= 0) {
      const hasMale = chosen.some((a) => a.gender === 'male');
      const hasFemale = chosen.some((a) => a.gender === 'female');
      if (!hasMale || !hasFemale) {
        wx.showToast({ title: '混合组必须至少包含一名男运动员和一名女运动员', icon: 'none' });
        return;
      }
    }

    const names = chosen.map((a) => a.name);

    this.setData({
      currentStep: 'completed',
      completedEventName: this.data.activeEventName,
      completedGroupName: group ? group.name : '',
      completedAthleteNames: names,
    });
  },

  /** 返回项目列表（不清空已填） */
  onBackToCatalog: function () {
    this.setData({ currentStep: 'catalog', selectedAthleteIds: [] });
  },

  /** 继续填报其他项目 */
  onContinueCurrentEvent: function () {
    this.setData({ currentStep: 'catalog', selectedAthleteIds: [] });
  },

  /** 保存当前填报并返回项目列表 */
  onSaveReturn: function () {
    const ids = this.data.selectedAthleteIds;
    const ev = this.data.allEvents.find((x) => x.id === this.data.activeEventId);
    const group = ev && ev.groups.find((g) => g.id === this.data.activeGroupId);

    const items = this.data.items.filter((it) => it.eventId !== this.data.activeEventId);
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
    this.setData({
      items: items,
      canSubmit: items.length > 0,
      currentStep: 'catalog',
      selectedAthleteIds: [],
    });
    this.applyFilter();
    wx.showToast({ title: '已加入报名清单', icon: 'success' });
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
    this.setData({ items: items, canSubmit: items.length > 0 });
    this.applyFilter();
  },

  /** 提交报名 */
  onSubmit: function () {
    if (this.data.submitting) return;
    const comp = this.data.competition;
    const team = this.data.teamProfile;
    if (!comp || !team) {
      wx.showToast({ title: '请先选择赛事和队伍', icon: 'none' });
      return;
    }
    if (!this.data.items.length) {
      wx.showToast({ title: '请先添加报名项目', icon: 'none' });
      return;
    }

    this.setData({ submitting: true });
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

    // 有已提交记录时走 replace（自助修改窗口内），否则走 batch 新增
    const hasExisting = this.data.items.some((it) => it.registrationId);
    const call = hasExisting ? reg.replace : reg.batchCreate;

    call(payload).then((res) => {
      this.setData({ submitting: false });
      if (res.error) {
        wx.showModal({
          title: '报名失败',
          content: errMsg.lookupErrorMessage(res.error.code, res.error.message || '请稍后重试'),
          showCancel: false,
        });
        return;
      }
      const count = hasExisting ? (res.data.replaced || 0) : (res.data.created || 0);
      // 微信群公告开启时，先展示二维码弹层引导入群，再引导查看报名
      if (this.data.wechatVisible) {
        this.setData({
          showWechat: true,
          wechatPanelTitle: '报名成功，请加入微信群',
          wechatQr: wechat.wechatQrUrl(),
        });
        return;
      }
      wx.showModal({
        title: '报名成功',
        content: (hasExisting ? '报名清单已更新，共 ' : '已成功提交 ') + count + ' 项报名。',
        showCancel: false,
        confirmText: '查看我的报名',
        success: () => {
          wx.navigateTo({ url: '/pages/myregs/myregs' });
        },
      });
    });
  },

  noop: function () {},
});
