const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const deadline = require('../../utils/deadline.js');

const STATUS_LABEL = {
  draft: { label: '筹备中', cls: 'badge-muted' },
  open: { label: '报名中', cls: 'badge-success' },
  closed: { label: '已截止', cls: 'badge-warning' },
  completed: { label: '已结束', cls: 'badge-muted' },
};

Page({
  data: {
    loading: true,
    error: '',
    competitions: [],
    /** 展示用的行（已解析状态与文案） */
    rows: [],
    /** 微信群公告 */
    wechat: { visible: false, title: '' },
  },

  onShow: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.loadData();
  },

  loadData: function () {
    this.setData({ loading: true, error: '' });
    Promise.all([
      data.listCompetitions(),
      data.getWechatConfig(),
    ]).then((results) => {
      const compRes = results[0];
      const wechatRes = results[1];
      this.setData({ loading: false });

      if (compRes.error) {
        this.setData({ error: compRes.error.message || '加载赛事失败' });
        return;
      }

      const rows = (compRes.data || []).map((c) => {
        const status = deadline.getCompetitionDisplayStatus(c);
        const st = STATUS_LABEL[status] || STATUS_LABEL.draft;
        return {
          id: c.id,
          name: c.name,
          venue: c.venue || '',
          startDate: c.start_date || '',
          endDate: c.end_date || '',
          statusLabel: st.label,
          statusCls: st.cls,
          canRegister: status === 'open',
          deadlineText: deadline.formatDeadlineValue(c.registration_deadline || null),
        };
      });

      const wc = (wechatRes && wechatRes.data) || {};
      this.setData({
        rows,
        wechat: {
          visible: wc.wechat_group_visible !== '0',
          title: wc.wechat_group_title || '',
        },
      });
    });
  },

  onSelect: function (e) {
    const id = e.currentTarget.dataset.id;
    const row = this.data.rows.find((r) => r.id === id);
    if (!row) return;
    if (!row.canRegister) {
      wx.showToast({ title: '该赛事当前' + row.statusLabel, icon: 'none' });
      return;
    }
    const app = getApp();
    app.setContext({ id: row.id, name: row.name, venue: row.venue, start_date: row.startDate, end_date: row.endDate }, undefined);
    wx.switchTab({ url: '/pages/register/register' });
  },

  onRefresh: function () {
    this.loadData();
  },

  onWechatTap: function () {
    if (!this.data.wechat.visible) return;
    wx.showModal({
      title: this.data.wechat.title || '赛事通知群',
      content: '请在报名成功后，通过报名成功页的二维码加入微信群。',
      showCancel: false,
      confirmText: '知道了',
    });
  },
});
