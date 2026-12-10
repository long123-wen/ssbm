const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const reg = require('../../utils/registration.js');

const STATUS_META = {
  pending: { label: '待审核', cls: 'badge-warning' },
  confirmed: { label: '已确认', cls: 'badge-success' },
  rejected: { label: '未通过', cls: 'badge-danger' },
  cancelled: { label: '已取消', cls: 'badge-muted' },
};

Page({
  data: {
    loading: true,
    error: '',
    competition: null,
    teamProfile: null,
    registrations: [],
    totalAthletes: 0,
    /** 是否处于自助修改窗口 */
    selfEditOpen: false,
    selfEditDeadline: '',
    editing: false,
  },

  onShow: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.loadData();
  },

  onPullDownRefresh: function () {
    this.loadData().then(() => wx.stopPullDownRefresh());
  },

  loadData: function () {
    const app = getApp();
    const comp = app.globalData.competition;
    if (!comp) {
      this.setData({ loading: false, error: '请先在「赛事」页选择赛事' });
      return Promise.resolve();
    }
    this.setData({ loading: true, error: '', competition: comp });

    const clubId = (app.globalData.club || {}).id;
    const teamId = app.globalData.teamProfile && app.globalData.teamProfile.id;

    return Promise.all([
      data.listRegistrations(clubId, comp.id, teamId),
      reg.getEditState(comp.id, teamId),
    ]).then((res) => {
      const registrations = (res[0].data || []).map((r) => {
        const meta = STATUS_META[r.status] || { label: r.status || '未知', cls: 'badge-muted' };
        const athletes = r.athletes || [];
        return {
          id: r.id,
          eventName: r.event_name || '',
          groupName: r.group_name || '',
          statusLabel: meta.label,
          statusCls: meta.cls,
          athleteNames: athletes.map((a) => a.name).filter(Boolean),
          coachName: r.coach_name || '',
          rejectReason: r.reject_reason || '',
        };
      });

      const editState = res[1].data || {};
      this.setData({
        loading: false,
        registrations: registrations,
        totalAthletes: registrations.reduce((sum, r) => sum + r.athleteNames.length, 0),
        selfEditOpen: !!editState.selfEditOpen,
        selfEditDeadline: editState.selfEditDeadline || '',
      });
    });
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
            wx.showToast({ title: r.error.message || '取消失败', icon: 'none' });
            return;
          }
          wx.showToast({ title: '已取消 ' + (r.data.deleted || 0) + ' 项', icon: 'success' });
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
        wx.showToast({ title: r.error.message || '重提失败', icon: 'none' });
        return;
      }
      wx.showToast({ title: '已重新提交', icon: 'success' });
      this.loadData();
    });
  },

  onGoRegister: function () {
    wx.switchTab({ url: '/pages/register/register' });
  },
});
