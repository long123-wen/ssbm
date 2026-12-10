const api = require('../../utils/api.js');
const data = require('../../utils/data.js');

Page({
  data: {
    loading: true,
    competition: null,
    teams: [],
    activeTeamId: '',
    athletes: [],
    coaches: [],
    leaders: [],
    /** 弹层状态：'' | 'athlete' | 'coach' */
    panel: '',
    form: { name: '', gender: 'male', birthDate: '', idCard: '', phone: '', position: '' },
    saving: false,
  },

  onLoad: function () {
    this.loadData();
  },

  loadData: function () {
    const app = getApp();
    const comp = app.globalData.competition;
    const club = app.globalData.club || api.getStoredUser();
    if (!comp || !club) {
      this.setData({ loading: false, error: '请先选择赛事并登录' });
      return Promise.resolve();
    }
    this.setData({ loading: true, competition: comp });

    return data.listTeamProfiles(club.id, comp.id).then((res) => {
      const teams = res.data || [];
      let active = app.globalData.teamProfile;
      if (!active || !teams.some((t) => t.id === active.id)) active = teams[0] || null;
      app.setContext(undefined, active);
      this.setData({
        loading: false,
        teams: teams,
        activeTeamId: active ? active.id : '',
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
    getApp().setContext(undefined, team);
    this.setData({ activeTeamId: id });
    this.loadTeamMembers(id);
  },

  onAddTeam: function () {
    wx.showModal({
      title: '新建队伍',
      editable: true,
      placeholderText: '请输入队伍名称',
      success: (res) => {
        if (!res.confirm) return;
        const name = (res.content || '').trim();
        if (!name) {
          wx.showToast({ title: '队伍名称不能为空', icon: 'none' });
          return;
        }
        const app = getApp();
        const comp = this.data.competition;
        const club = app.globalData.club || api.getStoredUser();
        api.request('/data/' + data.TABLES.team_profiles + '/query', {
          method: 'POST',
          data: {
            action: 'insert',
            payload: {
              club_id: club.id,
              competition_id: comp.id,
              team_name: name,
            },
          },
        }).then((r) => {
          if (r.error) {
            wx.showToast({ title: r.error.message || '创建失败', icon: 'none' });
            return;
          }
          wx.showToast({ title: '已创建', icon: 'success' });
          this.loadData();
        });
      },
    });
  },

  openPanel: function (e) {
    const type = e.currentTarget.dataset.type;
    this.setData({ panel: type, form: { name: '', gender: 'male', birthDate: '', idCard: '', phone: '', position: '' } });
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
    this.setData({ 'form.gender': e.detail.value });
  },

  onSaveMember: function () {
    const form = this.data.form;
    if (!form.name.trim()) {
      wx.showToast({ title: '请输入姓名', icon: 'none' });
      return;
    }
    if (this.data.panel === 'athlete' && !form.birthDate) {
      wx.showToast({ title: '请输入出生日期', icon: 'none' });
      return;
    }
    // id_card 是 NOT NULL 且 (competition_id, id_card) 唯一，必须填
    if (this.data.panel === 'athlete' && !form.idCard.trim()) {
      wx.showToast({ title: '请输入身份证号', icon: 'none' });
      return;
    }

    this.setData({ saving: true });
    const app = getApp();
    const comp = this.data.competition;
    const club = app.globalData.club || api.getStoredUser();
    const teamId = this.data.activeTeamId;

    let table, payload;
    if (this.data.panel === 'athlete') {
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
        wx.showToast({ title: r.error.message || '保存失败', icon: 'none' });
        return;
      }
      this.setData({ panel: '' });
      wx.showToast({ title: '已保存', icon: 'success' });
      this.loadTeamMembers(teamId);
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
            wx.showToast({ title: r.error.message || '删除失败', icon: 'none' });
            return;
          }
          wx.showToast({ title: '已删除', icon: 'success' });
          this.loadTeamMembers(this.data.activeTeamId);
        });
      },
    });
  },
});
