/**
 * 赛事在线报名入口（赛事卡片与赛事详情页共用）
 *
 * 按赛事做数据隔离：进入报名页前必须确认当前俱乐部已在该赛事下创建队伍，
 * 否则引导去「我的 → 队伍管理」建队；通过后设置全局赛事上下文再跳转报名页。
 */
const api = require('./api.js');
const data = require('./data.js');
const store = require('./store.js');

function enterRegistration(comp) {
  if (!comp || !comp.id) return Promise.resolve();
  const club = getApp().globalData.club || api.getStoredUser();
  if (!club || !club.id) {
    wx.showToast({ title: '请先登录', icon: 'none' });
    return Promise.resolve();
  }
  wx.showLoading({ title: '检查队伍...' });
  return data.listTeamProfiles(club.id, comp.id).then(function (res) {
    wx.hideLoading();
    if (res.error) {
      wx.showToast({ title: res.error.message || '检查队伍失败', icon: 'none' });
      return;
    }
    if (!res.data || res.data.length === 0) {
      wx.showModal({
        title: '请先创建队伍',
        content: '本次赛事还没有队伍，请先创建队伍并上传运动员信息后再报名。',
        showCancel: true,
        confirmText: '去建队',
        cancelText: '稍后',
        success: function (r) {
          if (!r.confirm) return;
          store.setCompetition(comp);
          wx.navigateTo({ url: '/pages/team/team' });
        },
        fail: function () {
          wx.showToast({ title: '请先到「我的 → 队伍管理」建队', icon: 'none' });
        },
      });
      return;
    }
    store.setCompetition(comp);
    return store.refreshTeams().then(function () {
      wx.navigateTo({ url: '/pages/register/register' });
    });
  }).catch(function () {
    wx.hideLoading();
    wx.showToast({ title: '检查队伍失败，请重试', icon: 'none' });
  });
}

module.exports = { enterRegistration };
