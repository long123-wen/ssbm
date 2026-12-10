const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const wechat = require('../../utils/wechat.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const store = require('../../utils/store.js');

const EMPTY_FORM = { name: '', gender: 'male', birthDate: '', idCard: '', phone: '', position: '' };

function showBackendError(title, error) {
  const message = (error && (error.message || error.details || error.hint)) || '未知错误';
  wx.showModal({ title: title, content: message, showCancel: false, confirmText: '知道了' });
}

Page({
  behaviors: [pageBehavior],
  data: {
    loading: true,
    error: '',
    competition: null,
    teams: [],
    activeTeamId: '',
    teamProfile: null,
    teamIndex: 0,
    activeTab: 'athletes',
    athletes: [],
    coaches: [],
    leaders: [],
    /** 弹层状态：'' | 'athlete' | 'coach' | 'leader' */
    panel: '',
    form: Object.assign({}, EMPTY_FORM),
    saving: false,
    inheriting: false,
    /** 微信群公告：null=配置加载中，避免关闭时闪现 */
    wechatVisible: null,
    wechatTitle: '',
    wechatPanelOpen: false,
    wechatQr: '',
    /** 队伍资料弹层（新增/编辑） */
    teamDialogOpen: false,
    editingTeamId: '',
    teamForm: { teamName: '', slogan: '', logoUrl: '' },
    teamSaving: false,
  },

  onLoad: function () {
    this.loadData();
  },

  noop: function () {},

  loadData: function () {
    const app = getApp();
    const comp = app.globalData.competition;
    const club = app.globalData.club || api.getStoredUser();
    if (!comp || !club) {
      this.setData({ loading: false, error: '请先选择赛事并登录' });
      return Promise.resolve();
    }
    this.setData({ loading: true, error: '', competition: comp });

    return Promise.all([
      data.listTeamProfiles(club.id, comp.id),
      wechat.getWechatConfig(),
    ]).then((res) => {
      if (res[0].error) {
        this.setData({ loading: false, error: res[0].error.message || '队伍加载失败' });
        return;
      }
      const teams = res[0].data || [];
      let active = app.globalData.teamProfile;
      if (!active || !teams.some((t) => t.id === active.id)) active = teams[0] || null;
      app.setContext(undefined, active);
      const wc = (res[1] && res[1].data) || {};
      this.setData({
        loading: false,
        teams: teams,
        activeTeamId: active ? active.id : '',
        teamProfile: active,
        teamIndex: Math.max(0, teams.findIndex((t) => t.id === (active && active.id))),
        wechatVisible: !!wc.visible,
        wechatTitle: wc.title || '',
      });
      return this.loadTeamMembers(active && active.id);
    });
  },

  loadTeamMembers: function (teamId) {
    const app = getApp();
    const comp = this.data.competition;
    const club = app.globalData.club || api.getStoredUser();
    if (!teamId) {
      this.setData({ athletes: [], coaches: [], leaders: [] });
      return Promise.resolve();
    }
    return Promise.all([
      data.listAthletes(club.id, comp.id, teamId),
      data.listCoaches(club.id, comp.id, teamId),
      data.listTeamLeaders(club.id, comp.id, teamId),
    ]).then((res) => {
      this.setData({
        athletes: res[0].data || [],
        coaches: res[1].data || [],
        leaders: res[2].data || [],
      });
    });
  },

  onTeamSelect: function (e) {
    const id = e.currentTarget.dataset.id;
    const team = this.data.teams.find((t) => t.id === id);
    store.setTeam(team);
    this.setData({ activeTeamId: id });
    this.loadTeamMembers(id);
  },

  /** 顶部队伍切换：同步全局状态与当前页成员 */
  onSwitchTeam: function (e) {
    const idx = Number(e.detail.value);
    const team = this.data.teams[idx];
    if (!team) return;
    store.setTeam(team);
    this.setData({ activeTeamId: team.id, teamProfile: team, teamIndex: idx });
    this.loadTeamMembers(team.id);
  },

  onTabChange: function (e) {
    this.setData({ activeTab: e.currentTarget.dataset.tab });
  },

  /** 打开队伍资料弹层（新增或编辑） */
  openTeamDialog: function (team) {
    this.setData({
      teamDialogOpen: true,
      editingTeamId: team ? team.id : '',
      teamForm: {
        teamName: team ? (team.team_name || '') : '',
        slogan: team ? (team.slogan || '') : '',
        logoUrl: team ? (team.logo_url || '') : '',
      },
    });
  },

  onAddTeam: function () {
    this.openTeamDialog(null);
  },

  onEditTeam: function (e) {
    const id = e.currentTarget.dataset.id || this.data.activeTeamId;
    const team = this.data.teams.find((t) => t.id === id);
    if (team) this.openTeamDialog(team);
  },

  onCloseTeamDialog: function () {
    if (this.data.teamSaving) return;
    this.setData({ teamDialogOpen: false });
  },

  onTeamFormInput: function (e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ ['teamForm.' + field]: e.detail.value });
  },

  onSaveTeam: function () {
    const form = this.data.teamForm;
    const name = (form.teamName || '').trim();
    if (!name) {
      wx.showToast({ title: '请输入队伍名称', icon: 'none' });
      return;
    }
    this.setData({ teamSaving: true });
    const app = getApp();
    const comp = this.data.competition;
    const club = app.globalData.club || api.getStoredUser();
    const payload = {
      team_name: name,
      slogan: (form.slogan || '').trim() || null,
      logo_url: form.logoUrl || null,
    };
    const editingId = this.data.editingTeamId;
    const request = editingId
      ? api.request('/data/' + data.TABLES.team_profiles + '/query', {
          method: 'POST',
          data: { action: 'update', payload: payload, filters: [{ op: 'eq', column: 'id', value: editingId }] },
        })
      : api.request('/data/' + data.TABLES.team_profiles + '/query', {
          method: 'POST',
          data: {
            action: 'insert',
            payload: Object.assign({ club_id: club.id, competition_id: comp.id }, payload),
          },
        });

    request.then((r) => {
      this.setData({ teamSaving: false });
      if (r.error) {
        showBackendError(editingId ? '保存失败' : '创建失败', r.error);
        return;
      }
      this.setData({ teamDialogOpen: false });
      wx.showToast({ title: editingId ? '已保存' : '已创建', icon: 'success' });
      store.refreshTeams().then(() => this.loadData());
    });
  },

  onWechatTap: function () {
    if (!this.data.wechatVisible) return;
    this.setData({ wechatPanelOpen: true, wechatQr: wechat.wechatQrUrl() });
  },

  onCloseWechat: function () {
    this.setData({ wechatPanelOpen: false });
  },

  openPanel: function (e) {
    const type = e.currentTarget.dataset.type;
    this.setData({ panel: type, form: Object.assign({}, EMPTY_FORM) });
  },

  closePanel: function () {
    this.setData({ panel: '' });
  },

  onFormInput: function (e) {
    const field = e.currentTarget.dataset.field;
    const value = e.detail.value;
    this.setData({ ['form.' + field]: value });
  },

  onGenderChange: function (e) {
    // WXML 用 data-gender + bindtap，点击事件的 detail 没有 value
    const gender = e.currentTarget.dataset.gender;
    if (gender) this.setData({ 'form.gender': gender });
  },

  onSaveMember: function () {
    const form = this.data.form;
    const type = this.data.panel;
    if (!form.name.trim()) {
      wx.showToast({ title: '请输入姓名', icon: 'none' });
      return;
    }
    if (type === 'athlete' && !form.birthDate) {
      wx.showToast({ title: '请选择出生日期', icon: 'none' });
      return;
    }
    if (type === 'athlete' && !form.idCard.trim()) {
      wx.showToast({ title: '请输入身份证号', icon: 'none' });
      return;
    }
    if (type === 'leader' && !form.phone.trim()) {
      wx.showToast({ title: '请输入联系电话', icon: 'none' });
      return;
    }
    if (type === 'leader' && !form.position.trim()) {
      wx.showToast({ title: '请输入职位', icon: 'none' });
      return;
    }

    this.setData({ saving: true });
    const app = getApp();
    const comp = this.data.competition;
    const club = app.globalData.club || api.getStoredUser();
    const teamId = this.data.activeTeamId;

    let table, payload;
    if (type === 'athlete') {
      table = data.TABLES.athletes;
      payload = {
        club_id: club.id,
        competition_id: comp.id,
        team_profile_id: teamId,
        name: form.name.trim(),
        gender: form.gender,
        birth_date: form.birthDate,
        id_card: form.idCard.trim(),
      };
    } else if (type === 'leader') {
      table = data.TABLES.team_leaders;
      payload = {
        club_id: club.id,
        competition_id: comp.id,
        team_profile_id: teamId,
        name: form.name.trim(),
        phone: form.phone.trim(),
        position: form.position.trim(),
      };
    } else {
      table = data.TABLES.coaches;
      payload = {
        club_id: club.id,
        competition_id: comp.id,
        team_profile_id: teamId,
        name: form.name.trim(),
        phone: form.phone.trim() || null,
      };
    }

    api.request('/data/' + table + '/query', {
      method: 'POST',
      data: { action: 'insert', payload: payload },
    }).then((r) => {
      this.setData({ saving: false });
      if (r.error) {
        // 后端限报等原因必须让用户看到，不静默关闭弹窗
        showBackendError('保存失败', r.error);
        return;
      }
      this.setData({ panel: '' });
      wx.showToast({ title: '已保存', icon: 'success' });
      this.loadTeamMembers(teamId);
    });
  },

  onInheritAthletes: function () {
    const teamId = this.data.activeTeamId;
    const comp = this.data.competition;
    if (!teamId || !comp) {
      wx.showToast({ title: '请先选择队伍', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '从往期赛事导入',
      content: '将本俱乐部历史赛事的运动员复制到当前队伍，按身份证号去重；只新增，不修改或删除现有数据。确认继续？',
      confirmText: '导入',
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ inheriting: true });
        api.request('/club/athletes/inherit', {
          method: 'POST',
          data: { competitionId: comp.id, teamProfileId: teamId },
          timeout: 120000,
        }).then((r) => {
          this.setData({ inheriting: false });
          if (r.error) {
            showBackendError('导入失败', r.error);
            return;
          }
          const copied = (r.data && r.data.copied) || 0;
          wx.showToast({ title: copied > 0 ? ('已导入 ' + copied + ' 人') : '没有可导入的运动员', icon: copied > 0 ? 'success' : 'none' });
          this.loadTeamMembers(teamId);
        });
      },
    });
  },

  onDeleteMember: function (e) {
    const { table, id } = e.currentTarget.dataset;
    wx.showModal({
      title: '确认删除',
      content: '删除后不可恢复，确定继续吗？',
      confirmColor: '#dc2626',
      success: (res) => {
        if (!res.confirm) return;
        api.request('/data/' + table + '/query', {
          method: 'POST',
          data: { action: 'delete', filters: [{ op: 'eq', column: 'id', value: id }] },
        }).then((r) => {
          if (r.error) {
            showBackendError('删除失败', r.error);
            return;
          }
          wx.showToast({ title: '已删除', icon: 'success' });
          this.loadTeamMembers(this.data.activeTeamId);
        });
      },
    });
  },
});
