const api = require('../../utils/api.js');
const data = require('../../utils/data.js');

const EMPTY_FORM = { name: '', gender: 'male', birthDate: '', idCard: '', phone: '', position: '' };

function showBackendError(title, error) {
  const message = (error && (error.message || error.details || error.hint)) || '未知错误';
  wx.showModal({ title: title, content: message, showCancel: false, confirmText: '知道了' });
}

Page({
  data: {
    loading: true,
    error: '',
    competition: null,
    teams: [],
    activeTeamId: '',
    activeTab: 'athletes',
    athletes: [],
    coaches: [],
    leaders: [],
    /** 弹层状态：'' | 'athlete' | 'coach' | 'leader' */
    panel: '',
    form: Object.assign({}, EMPTY_FORM),
    saving: false,
    inheriting: false,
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

    return data.listTeamProfiles(club.id, comp.id).then((res) => {
      if (res.error) {
        this.setData({ loading: false, error: res.error.message || '队伍加载失败' });
        return;
      }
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

  onTabChange: function (e) {
    this.setData({ activeTab: e.currentTarget.dataset.tab });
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
            showBackendError('创建失败', r.error);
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
