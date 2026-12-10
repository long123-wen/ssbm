const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const reg = require('../../utils/registration.js');
const deadline = require('../../utils/deadline.js');
const gm = require('../../utils/groupMatcher.js');
const errMsg = require('../../utils/errorMessages.js');
const wechat = require('../../utils/wechat.js');

Page({
  data: {
    loading: true,
    error: '',
    competition: null,
    teamProfile: null,
    teams: [],
    teamIndex: 0,
    /** 项目列表（按分类分组展示） */
    categories: [],
    activeCategory: '',
    /** 运动员 */
    athletes: [],
    selectedAthleteIds: [],
    /** 已选项目（暂存报名项） */
    items: [],
    /** 截止提示 */
    deadlineInfo: null,
    canSubmit: false,
    submitting: false,
    /** 报名成功后的微信群弹层 */
    showWechat: false,
    wechatVisible: false,
    wechatTitle: '',
    wechatQr: '',
    /** 当前展开的项目 id（用于选人面板） */
    activeEventId: '',
    activeGroupId: '',
    activeGroupName: '',
    activeEventName: '',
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
      const editState = res[5].data || {};

      // 恢复当前队伍
      let team = app.globalData.teamProfile;
      if (!team || !teams.some((t) => t.id === team.id)) {
        team = teams[0] || null;
      }
      app.setContext(undefined, team);

      // 按分类组织项目
      const byCategory = {};
      events.forEach((ev) => {
        const cat = ev.category || '其它';
        if (!byCategory[cat]) byCategory[cat] = [];
        byCategory[cat].push({
          id: ev.id,
          name: ev.name,
          category: ev.category || '',
          minAthletes: ev.min_athletes === undefined ? null : ev.min_athletes,
          maxAthletes: ev.max_athletes === undefined ? null : ev.max_athletes,
          isIndividual: !!ev.is_individual,
          groups: groups.filter((g) => g.event_id === ev.id),
        });
      });
      const categories = Object.keys(byCategory).map((cat) => ({
        name: cat,
        events: byCategory[cat],
      }));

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

      const comp2 = comp;
      const deadlineInfo = deadline.evaluateDeadline(
        { status: 'open', registration_deadline: comp2.registration_deadline, force_open: comp2.force_open },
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
        categories: categories,
        activeCategory: categories.length ? categories[0].name : '',
        athletes: athletes,
        items: items,
        deadlineInfo: deadlineInfo,
        canSubmit: deadlineInfo.ok && items.length > 0,
      });
    });
  },

  /** 切换队伍 */
  onTeamChange: function (e) {
    const idx = Number(e.detail.value);
    const team = this.data.teams[idx];
    if (!team) return;
    const app = getApp();
    app.setContext(undefined, team);
    this.setData({ teamIndex: idx, teamProfile: team });
    // 切换队伍后重新拉该队伍的运动员与报名
    this.reloadTeamData();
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
    });
  },

  onCategoryChange: function (e) {
    this.setData({ activeCategory: e.currentTarget.dataset.name });
  },

  /** 打开选人面板 */
  onPickGroup: function (e) {
    const { eventId, groupId, groupName, eventName } = e.currentTarget.dataset;
    this.setData({
      activeEventId: eventId,
      activeGroupId: groupId,
      activeGroupName: groupName,
      activeEventName: eventName,
      selectedAthleteIds: [],
    });
  },

  closePanel: function () {
    this.setData({ activeEventId: '', activeGroupId: '', selectedAthleteIds: [] });
  },

  /** 切换运动员选中 */
  onToggleAthlete: function (e) {
    const id = e.currentTarget.dataset.id;
    const list = this.data.selectedAthleteIds.slice();
    const idx = list.indexOf(id);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(id);
    this.setData({ selectedAthleteIds: list });
  },

  /** 确认选人，生成一个待报名项 */
  onConfirmAthletes: function () {
    const ids = this.data.selectedAthleteIds;
    if (!ids.length) {
      wx.showToast({ title: '请至少选择一名运动员', icon: 'none' });
      return;
    }
    const group = this.findGroup(this.data.activeEventId, this.data.activeGroupId);
    const maxAthletes = group && group.max_athletes;
    const minAthletes = group && group.min_athletes;
    const count = ids.length;
    if (maxAthletes && count > Number(maxAthletes)) {
      wx.showToast({ title: '该项目最多 ' + maxAthletes + ' 人', icon: 'none' });
      return;
    }
    if (minAthletes && count < Number(minAthletes)) {
      wx.showToast({ title: '该项目至少 ' + minAthletes + ' 人', icon: 'none' });
      return;
    }

    const items = this.data.items.filter((it) => it.eventId !== this.data.activeEventId);
    items.push({
      eventId: this.data.activeEventId,
      eventName: this.data.activeEventName,
      groupId: this.data.activeGroupId,
      groupName: this.data.activeGroupName,
      athleteIds: ids,
      status: 'draft',
    });
    this.setData({ items: items, canSubmit: true, activeEventId: '' });
    wx.showToast({ title: '已加入报名清单', icon: 'success' });
  },

  findGroup: function (eventId, groupId) {
    for (const cat of this.data.categories) {
      for (const ev of cat.events) {
        if (ev.id === eventId) {
          return ev.groups.find((g) => g.id === groupId) || null;
        }
      }
    }
    return null;
  },

  /** 移除一个待报名项 */
  onRemoveItem: function (e) {
    const idx = Number(e.currentTarget.dataset.index);
    const items = this.data.items.slice();
    items.splice(idx, 1);
    this.setData({ items: items, canSubmit: items.length > 0 });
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
          wx.switchTab({ url: '/pages/myregs/myregs' });
        },
      });
    });
  },
});
