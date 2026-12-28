/**
 * 计分表自助生成 —— 对齐 Web 端 src/sections/club/ClubScorecards.tsx
 * 查询能力一致：按队伍 / 按运动员，仅显示计数赛项目，支持选择与导出清单。
 * 小程序不内嵌 PDF，提供文本预览与复制，方便转到电脑端打印。
 */
const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const competitionStatus = require('../../utils/competitionStatus.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const store = require('../../utils/store.js');
const errMsg = require('../../utils/errorMessages.js');

function namesOf(value) {
  if (Array.isArray(value)) return value.filter(Boolean).map(String);
  if (!value) return [];
  return String(value).split(/[、,，\/]/).map((s) => s.trim()).filter(Boolean);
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
    teams: [],
    teamId: '',
    teamIndex: 0,
    mode: 'team',
    athleteName: '',
    allAthleteNames: [],
    entries: [],
    displayEntries: [],
    selected: {},
    selectedCount: 0,
    allSelected: false,
    imported: null,
    eventsLoaded: false,
    events: [],
    previewOpen: false,
    previewText: '',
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

  /** 进入页面先加载赛事列表，选定赛事后才读取计分表数据 */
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
      if (idx < 0) {
        const open = competitions.find((c) => competitionStatus.getDisplayStatus(c) === 'open');
        idx = open ? competitions.indexOf(open) : -1;
      }
      this.setData({ competitions: competitions, compIndex: idx });
      if (idx >= 0) {
        this.setData({ competition: competitions[idx] });
        return this.init();
      }
      this.setData({ loading: false, teams: [], entries: [], displayEntries: [] });
    });
  },

  /** 下拉框切换赛事 */
  onCompetitionChange: function (e) {
    const idx = Number(e.detail.value);
    const comp = this.data.competitions[idx];
    if (!comp) return;
    store.setCompetition(comp);
    this.setData({ compIndex: idx, competition: comp, teams: [], teamId: '', entries: [], displayEntries: [] });
    this.init();
  },

  init: function () {
    const app = getApp();
    const comp = this.data.competition;
    if (!comp) {
      this.setData({ loading: false });
      return Promise.resolve();
    }
    this.setData({ loading: true, error: '', competition: comp });
    const clubId = (app.globalData.club || {}).id;

    return Promise.all([
      data.listTeamProfiles(clubId, comp.id),
      data.listEvents(comp.id),
    ]).then((res) => {
      if (res[0].error) {
        this.setData({ loading: false, error: res[0].error.message || '队伍加载失败' });
        return;
      }
      const teams = res[0].data || [];
      let team = app.globalData.teamProfile;
      if (!team || !teams.some((t) => t.id === team.id)) team = teams[0] || null;
      app.setContext(undefined, team);
      this.setData({
        loading: false,
        teams: teams,
        teamId: team ? team.id : '',
        teamIndex: Math.max(0, teams.findIndex((t) => t.id === (team && team.id))),
        events: res[1].data || [],
        eventsLoaded: !res[1].error,
      });
      return this.loadEntries();
    });
  },

  /** 查询计分表条目（服务端已按当前俱乐部 + 队伍隔离） */
  loadEntries: function () {
    const comp = this.data.competition;
    if (!comp) return Promise.resolve();
    const params = ['competitionId=' + encodeURIComponent(comp.id)];
    if (this.data.teamId) params.push('teamProfileId=' + encodeURIComponent(this.data.teamId));
    if (this.data.mode === 'athlete' && this.data.athleteName.trim()) {
      params.push('athleteName=' + encodeURIComponent(this.data.athleteName.trim()));
    }
    this.setData({ loading: true, error: '' });

    return api.request('/club/scorecards/entries?' + params.join('&'), { method: 'GET' }).then((res) => {
      this.setData({ loading: false });
      if (res.error) {
        this.setData({ error: res.error.message || '读取计分表数据失败' });
        return;
      }
      const payload = res.data || {};
      const entries = (payload.entries || []).map((e) => ({
        id: e.id,
        eventName: e.event_name || '',
        groupName: e.group_name || '',
        sessionLabel: e.session_label || '',
        teamName: e.team_name || e.club_name || '',
        athleteNames: namesOf(e.athlete_names),
        venueNumber: e.venue_number || '',
      }));
      const imported = payload.import || null;
      this.setData({
        entries: entries,
        imported: imported,
        selected: {},
        selectedCount: 0,
        allSelected: false,
      });
      this.applyCountingFilter();
    });
  },

  /** 与 Web 端一致：只显示计数赛（速度类）项目，events 缺失时不过滤 */
  applyCountingFilter: function () {
    const events = this.data.events || [];
    const displayEntries = this.data.entries.filter((entry) => {
      if (!events.length) return true;
      const ev = events.find((x) => x.name === entry.eventName);
      return !ev || ev.category === '计数赛';
    });
    const names = [];
    displayEntries.forEach((entry) => {
      entry.athleteNames.forEach((name) => {
        if (names.indexOf(name) < 0) names.push(name);
      });
    });
    names.sort((a, b) => String(a).localeCompare(String(b), 'zh-CN'));
    this.setData({
      displayEntries: displayEntries,
      allAthleteNames: names,
    });
  },

  onModeChange: function (e) {
    this.setData({
      mode: e.currentTarget.dataset.mode,
      athleteName: '',
      selected: {},
      selectedCount: 0,
    }, () => this.loadEntries());
  },

  onTeamChange: function (e) {
    const idx = Number(e.detail.value);
    const team = this.data.teams[idx];
    if (!team) return;
    getApp().setContext(undefined, team);
    this.setData({ teamId: team.id, teamIndex: idx }, () => this.loadEntries());
  },

  /** 顶部队伍切换：同步全局状态并重新查询 */
  onSwitchTeam: function (e) {
    pageBehavior.methods.onSwitchTeam.call(this, e);
    const idx = e.detail.value;
    const team = this.data.teams[idx];
    if (team) this.setData({ teamId: team.id, teamIndex: idx }, () => this.loadEntries());
  },

  onAthleteInput: function (e) {
    this.setData({ athleteName: e.detail.value });
  },

  onSearch: function () {
    this.loadEntries();
  },

  onPickAthlete: function (e) {
    const name = e.currentTarget.dataset.name;
    this.setData({ athleteName: name }, () => this.loadEntries());
  },

  onToggleEntry: function (e) {
    const id = e.currentTarget.dataset.id;
    const selected = Object.assign({}, this.data.selected);
    if (selected[id]) delete selected[id];
    else selected[id] = true;
    const count = Object.keys(selected).length;
    this.setData({
      selected: selected,
      selectedCount: count,
      allSelected: count > 0 && count === this.data.displayEntries.length,
    });
  },

  onToggleAll: function () {
    if (this.data.allSelected) {
      this.setData({ selected: {}, selectedCount: 0, allSelected: false });
      return;
    }
    const selected = {};
    this.data.displayEntries.forEach((entry) => { selected[entry.id] = true; });
    this.setData({ selected: selected, selectedCount: this.data.displayEntries.length, allSelected: true });
  },

  onClearSelected: function () {
    this.setData({ selected: {}, selectedCount: 0, allSelected: false });
  },

  /** 选中的条目；未选时按全量预览，与 Web 端预览按钮行为一致 */
  rowsForExport: function () {
    const selected = this.data.selected;
    const rows = this.data.displayEntries.filter((e) => selected[e.id]);
    return rows.length ? rows : this.data.displayEntries;
  },

  buildText: function (rows) {
    const lines = ['计分表清单', ''];
    rows.forEach((row, index) => {
      lines.push((index + 1) + '. ' + row.eventName);
      lines.push('   组别：' + row.groupName + '　场次：' + row.sessionLabel);
      lines.push('   单位：' + row.teamName);
      lines.push('   运动员：' + (row.athleteNames.length >= 3 ? row.athleteNames[0] + '等' : row.athleteNames.join('、')));
      lines.push('');
    });
    return lines.join('\n');
  },

  onPreview: function () {
    const rows = this.rowsForExport();
    if (!rows.length) {
      wx.showToast({ title: '请先选择至少一条出场记录', icon: 'none' });
      return;
    }
    this.setData({ previewOpen: true, previewText: this.buildText(rows) });
  },

  onClosePreview: function () {
    this.setData({ previewOpen: false });
  },

  onCopyPreview: function () {
    if (!this.data.previewText) return;
    wx.setClipboardData({
      data: this.data.previewText,
      success: () => wx.showToast({ title: '已复制，可粘贴到电脑导出', icon: 'success' }),
    });
  },

  /** 生成原版三联 PDF 并用系统查看器打开（与网页端同一模板） */
  onExportPdf: function () {
    const rows = this.rowsForExport();
    if (!rows.length || this.data.exporting) return;
    const comp = this.data.competition;
    if (!comp || !this.data.teamId) {
      wx.showToast({ title: '请先选择赛事和队伍', icon: 'none' });
      return;
    }
    const params = [
      'competitionId=' + encodeURIComponent(comp.id),
      'teamProfileId=' + encodeURIComponent(this.data.teamId),
      'ids=' + encodeURIComponent(rows.map((r) => r.id).join(',')),
    ];
    this.setData({ exporting: true });
    wx.showLoading({ title: '正在生成计分表' });
    api.downloadBinary('/club/scorecards/export-pdf?' + params.join('&')).then((res) => {
      wx.hideLoading();
      this.setData({ exporting: false });
      if (res.error || !res.data) {
        showError('导出失败', res.error || { message: '未收到文件内容' });
        return;
      }
      const filePath = wx.env.USER_DATA_PATH + '/scorecards-' + Date.now() + '.pdf';
      try {
        wx.getFileSystemManager().writeFileSync(filePath, res.data);
        wx.openDocument({
          filePath: filePath,
          fileType: 'pdf',
          showMenu: true,
          fail: () => wx.showToast({ title: 'PDF 打开失败，请重试', icon: 'none' }),
        });
      } catch (e) {
        showError('PDF 保存失败', e);
      }
    });
  },

  onChangeCompetition: function () {
    wx.switchTab({ url: '/pages/competition/competition' });
  },

  noop: function () {},
});
