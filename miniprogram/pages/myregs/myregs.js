/**
 * 我的报名 —— 对齐 Web 端 src/sections/club/ClubMyRegistrations.tsx
 * 双视图：按项目 / 按运动员；待审核支持修改运动员与教练、单条撤销；未通过支持重新提交。
 */
const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const reg = require('../../utils/registration.js');
const competitionStatus = require('../../utils/competitionStatus.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const store = require('../../utils/store.js');
const xlsx = require('../../utils/xlsx.js');
const errMsg = require('../../utils/errorMessages.js');

const STATUS_META = {
  pending: { label: '待审核', cls: 'badge-warning' },
  confirmed: { label: '已确认', cls: 'badge-success' },
  rejected: { label: '未通过', cls: 'badge-danger' },
  cancelled: { label: '已取消', cls: 'badge-muted' },
};

function athleteIdOf(a) {
  return a && (a.athleteId || a.athlete_id || a.id) || '';
}

function showError(title, error) {
  const fallback = (error && (error.message || error.details || error.hint)) || '未知错误';
  const message = errMsg.lookupErrorMessage(error && error.code, fallback);
  wx.showModal({ title: title, content: message, showCancel: false, confirmText: '知道了' });
}

Page({
  behaviors: [pageBehavior],
  data: {
    loading: true,
    error: '',
    competitions: [],
    compIndex: -1,
    competition: null,
    teamProfile: null,
    teams: [],
    teamIndex: 0,
    registrations: [],
    eventGroups: [],
    athleteGroups: [],
    totalAthletes: 0,
    viewMode: 'event',
    /** 是否处于自助修改窗口（含管理员解锁） */
    selfEditOpen: false,
    selfEditDeadline: '',
    canCancelAll: false,
    events: [],
    /** 修改弹层 */
    editOpen: false,
    editTarget: null,
    editAthletes: [],
    editCoaches: [],
    editAthleteIds: [],
    editCoachId: '_none_',
    editMaxAthletes: 1,
    editSaving: false,
    exporting: false,
  },

  onShow: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.loadCompetitions();
  },

  onPullDownRefresh: function () {
    this.loadCompetitions().then(() => wx.stopPullDownRefresh());
  },

  /** 进入页面先加载赛事列表，选定赛事后才读取报名数据 */
  loadCompetitions: function () {
    this.setData({ loading: true, error: '' });
    return data.listCompetitions().then((res) => {
      if (res.error) {
        this.setData({ loading: false, error: res.error.message || '赛事列表加载失败' });
        return;
      }
      const competitions = res.data || [];
      const prevId = this.data.competition && this.data.competition.id;
      let idx = prevId ? competitions.findIndex((c) => c.id === prevId) : -1;
      // 默认选中当前正在报名的赛事，没有则保留未选状态让用户自己选
      if (idx < 0) {
        const open = competitions.find((c) => competitionStatus.getDisplayStatus(c) === 'open');
        idx = open ? competitions.indexOf(open) : -1;
      }
      this.setData({ competitions: competitions, compIndex: idx });
      if (idx >= 0) {
        this.setData({ competition: competitions[idx] });
        return this.loadData();
      }
      this.setData({ loading: false });
    });
  },

  /** 下拉框切换赛事 */
  onCompetitionChange: function (e) {
    const idx = Number(e.detail.value);
    const comp = this.data.competitions[idx];
    if (!comp) return;
    store.setCompetition(comp);
    this.setData({ compIndex: idx, competition: comp, teamProfile: null, teams: [] });
    this.loadData();
  },

  loadData: function () {
    const app = getApp();
    const comp = this.data.competition;
    if (!comp) {
      this.setData({ loading: false });
      return Promise.resolve();
    }
    this.setData({ loading: true, error: '', competition: comp });

    const clubId = (app.globalData.club || {}).id;
    return data.listTeamProfiles(clubId, comp.id).then((teamRes) => {
      if (teamRes.error) {
        this.setData({ loading: false, error: teamRes.error.message || '队伍加载失败' });
        return;
      }
      const teams = teamRes.data || [];
      const currentTeam = app.globalData.teamProfile || this.data.teamProfile;
      const activeTeam = (currentTeam && teams.find((t) => t.id === currentTeam.id)) || teams[0] || null;
      if (activeTeam) store.setTeam(activeTeam);
      this.setData({
        teams: teams,
        teamProfile: activeTeam,
        teamIndex: Math.max(0, teams.findIndex((t) => t.id === (activeTeam && activeTeam.id))),
      });
      if (!activeTeam) {
        this.setData({
          loading: false,
          registrations: [],
          eventGroups: [],
          athleteGroups: [],
          totalAthletes: 0,
          editAthletes: [],
          editCoaches: [],
        });
        return;
      }

      const teamId = activeTeam.id;
      return Promise.all([
        data.listRegistrations(clubId, comp.id, teamId),
        reg.getEditState(comp.id, teamId),
        data.listEvents(comp.id),
        data.listAthletes(clubId, comp.id, teamId),
        data.listCoaches(clubId, comp.id, teamId),
      ]).then((res) => {
        const registrations = (res[0].data || []).map((r) => {
          const meta = STATUS_META[r.status] || { label: r.status || '未知', cls: 'badge-muted' };
          const athletes = r.athletes || [];
          return {
            id: r.id,
            eventId: r.event_id || '',
            eventName: r.event_name || '',
            groupName: r.group_name || '',
            status: r.status || '',
            statusLabel: meta.label,
            statusCls: meta.cls,
            athletes: athletes,
            athleteNames: athletes.map((a) => a.name).filter(Boolean),
            coachId: r.coach_id || '',
            coachName: r.coach_name || '',
            rejectReason: r.reject_reason || '',
            startOrder: r.start_order || '',
            bibNumber: r.bib_number || '',
            createdAt: r.created_at || '',
          };
        });

        const editState = res[1].data || {};
        this.setData({
          loading: false,
          registrations: registrations,
          eventGroups: this.buildEventGroups(registrations),
          athleteGroups: this.buildAthleteGroups(registrations),
          totalAthletes: registrations.reduce((sum, r) => sum + r.athleteNames.length, 0),
          selfEditOpen: !!editState.selfEditOpen,
          selfEditDeadline: editState.selfEditDeadline || '',
          canCancelAll: !!(editState.selfEditOpen || editState.unlocked),
          events: res[2].data || [],
          editAthletes: res[3].data || [],
          editCoaches: res[4].data || [],
        });
      });
    });
  },

  /** 按项目归并 */
  buildEventGroups: function (registrations) {
    const map = {};
    registrations.forEach((r) => {
      const key = r.eventId || r.eventName;
      if (!map[key]) map[key] = { eventId: key, eventName: r.eventName, entries: [] };
      map[key].entries.push(r);
    });
    return Object.keys(map).map((key) => {
      const group = map[key];
      group.entries.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return group;
    });
  },

  /** 按运动员归并 */
  buildAthleteGroups: function (registrations) {
    const map = {};
    registrations.forEach((r) => {
      r.athletes.forEach((a) => {
        const id = athleteIdOf(a);
        if (!id) return;
        if (!map[id]) map[id] = { athleteId: id, name: a.name || '未命名', entries: [] };
        map[id].entries.push({
          key: r.id + ':' + id,
          id: r.id,
          eventName: r.eventName,
          groupName: r.groupName,
          coachName: r.coachName,
          statusLabel: r.statusLabel,
          statusCls: r.statusCls,
        });
      });
    });
    return Object.keys(map)
      .map((key) => map[key])
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  },

  /** 顶部队伍切换：同步全局状态并重新加载报名清单 */
  onSwitchTeam: function (e) {
    const idx = Number(e.detail.value);
    const team = this.data.teams[idx];
    if (!team) return;
    store.setTeam(team);
    this.setData({ teamProfile: team, teamIndex: idx }, () => this.loadData());
  },

  onViewChange: function (e) {
    this.setData({ viewMode: e.currentTarget.dataset.mode });
  },

  /** 取消本队全部报名 */
  onCancelAll: function () {
    const comp = this.data.competition;
    const team = this.data.teamProfile;
    wx.showModal({
      title: '取消全部报名',
      content: '将取消本队在当前赛事下的全部报名项目。取消后可重新填报，确定继续吗？',
      confirmText: '确定取消',
      confirmColor: '#dc2626',
      success: (res) => {
        if (!res.confirm) return;
        reg.cancelAll(comp.id, team && team.id).then((r) => {
          if (r.error) {
            showError('取消失败', r.error);
            return;
          }
          wx.showToast({ title: '已取消 ' + (r.data.deleted || 0) + ' 项', icon: 'success' });
          this.loadData();
        });
      },
      fail: () => wx.showToast({ title: '确认窗口未能显示，请重试', icon: 'none' }),
    });
  },

  /** 撤销单条报名（仅待审核） */
  onDeleteOne: function (e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({
      title: '撤销报名',
      content: '确定撤销这条报名吗？撤销后可重新填报。',
      confirmText: '确定撤销',
      confirmColor: '#dc2626',
      success: (res) => {
        if (!res.confirm) return;
        reg.removeOne(id).then((r) => {
          if (r.error) {
            showError('撤销失败', r.error);
            return;
          }
          wx.showToast({ title: '已撤销', icon: 'success' });
          this.loadData();
        });
      },
    });
  },

  /** 重新提交被驳回的报名 */
  onResubmit: function (e) {
    const id = e.currentTarget.dataset.id;
    reg.resubmit(id).then((r) => {
      if (r.error) {
        showError('重提失败', r.error);
        return;
      }
      wx.showToast({ title: '已重新提交', icon: 'success' });
      this.loadData();
    });
  },

  /** 打开待审核报名的修改弹层 */
  onOpenEdit: function (e) {
    const id = e.currentTarget.dataset.id;
    const target = this.data.registrations.find((r) => r.id === id);
    if (!target) return;
    const ev = this.data.events.find((x) => x.id === target.eventId);
    const ids = target.athletes.map(athleteIdOf).filter(Boolean);
    this.setData({
      editOpen: true,
      editTarget: target,
      editAthleteIds: ids,
      editCoachId: target.coachId || '_none_',
      editMaxAthletes: Number(ev && ev.max_athletes) || 1,
    }, () => this.syncEditAthleteSelected());
  },

  /** 同步编辑弹层运动员的 selected 字段（WXML 不能调用 indexOf） */
  syncEditAthleteSelected: function () {
    const selected = {};
    (this.data.editAthleteIds || []).forEach((id) => { selected[id] = true; });
    const list = (this.data.editAthletes || []).map((a) => ({ ...a, selected: !!selected[a.id] }));
    this.setData({ editAthletes: list });
  },

  onCloseEdit: function () {
    this.setData({ editOpen: false, editTarget: null });
  },

  onToggleEditAthlete: function (e) {
    const id = e.currentTarget.dataset.id;
    const list = this.data.editAthleteIds.slice();
    const idx = list.indexOf(id);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      if (list.length >= this.data.editMaxAthletes) {
        wx.showToast({ title: '最多选择 ' + this.data.editMaxAthletes + ' 名运动员', icon: 'none' });
        return;
      }
      list.push(id);
    }
    this.setData({ editAthleteIds: list }, () => this.syncEditAthleteSelected());
  },

  onSelectCoach: function (e) {
    this.setData({ editCoachId: e.currentTarget.dataset.id || '_none_' });
  },

  onSaveEdit: function () {
    const target = this.data.editTarget;
    if (!target || this.data.editSaving) return;
    if (!this.data.editAthleteIds.length) {
      wx.showToast({ title: '请至少选择一名运动员', icon: 'none' });
      return;
    }
    this.setData({ editSaving: true });
    reg.updateOne(target.id, {
      athleteIds: this.data.editAthleteIds,
      coachId: this.data.editCoachId === '_none_' ? null : this.data.editCoachId,
    }).then((r) => {
      this.setData({ editSaving: false });
      if (r.error) {
        showError('修改失败', r.error);
        return;
      }
      this.setData({ editOpen: false, editTarget: null });
      wx.showToast({ title: '修改已保存', icon: 'success' });
      this.loadData();
    });
  },

  /** 直接生成标准 .xlsx 并调用微信文档查看器打开 */
  onExport: function () {
    const rows = this.data.registrations;
    if (this.data.exporting) return;
    if (!rows.length) {
      wx.showToast({ title: '暂无报名记录可导出', icon: 'none' });
      return;
    }

    const now = new Date();
    const pad = (n) => (n < 10 ? '0' + n : String(n));
    const exportedAt = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate())
      + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
    const stamp = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate())
      + '-' + pad(now.getHours()) + pad(now.getMinutes());
    const club = getApp().globalData.club || api.getStoredUser() || {};
    const clubName = club.username || club.club_name || club.clubName || '参赛单位';
    const competitionName = (this.data.competition && this.data.competition.name) || '赛事';
    const safeName = (value) => String(value || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    const fileName = safeName(clubName + '_' + competitionName + '_报名表_' + stamp) + '.xlsx';
    const filePath = wx.env.USER_DATA_PATH + '/' + fileName;

    this.setData({ exporting: true });
    wx.showLoading({ title: '正在生成 Excel', mask: true });
    try {
      const buffer = xlsx.buildRegistrationXlsx({
        title: clubName + ' 报名详情表',
        eventName: competitionName,
        exportedAt: exportedAt,
        rows: rows.map((r) => ({
          eventName: r.eventName,
          groupName: r.groupName,
          athleteNames: r.athleteNames,
          coachName: r.coachName,
          createdAt: String(r.createdAt || '').slice(0, 10),
        })),
      });
      wx.getFileSystemManager().writeFileSync(filePath, buffer);
      wx.hideLoading();
      this.setData({ exporting: false });
      wx.openDocument({
        filePath: filePath,
        fileType: 'xlsx',
        showMenu: true,
        success: () => wx.showToast({ title: '报名表已打开', icon: 'success' }),
        fail: () => wx.showModal({
          title: '打开失败',
          content: 'Excel 文件已生成，但微信未能打开。请重试或更新微信版本。',
          showCancel: false,
        }),
      });
    } catch (error) {
      wx.hideLoading();
      this.setData({ exporting: false });
      showError('导出失败', error);
    }
  },

  onGoRegister: function () {
    wx.navigateTo({ url: '/pages/register/register' });
  },

  onGoTeam: function () {
    wx.navigateTo({ url: '/pages/team/team' });
  },

  noop: function () {},
});
