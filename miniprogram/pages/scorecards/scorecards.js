/**
 * 计分表自助生成 —— 按本账号已报名赛事展示。
 * 从「选择已报名赛事」页带 competitionId 进入时只展示查询条件卡与「查询结果」单卡，
 * 默认使用本账号在该赛事下的首选队伍自动查询；未带参数时展示完整查询界面。
 * 有本地秒开缓存时先渲染上次结果（无 loading），后台静默刷新最新数据。
 */
const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const registered = require('../../utils/registeredCompetitions.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const pageCache = require('../../utils/pageCache.js');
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
    /** 是否为从「选择已报名赛事」进入的单赛事详情 */
    scoped: false,
    /** 按已报名赛事分组：[{ comp, teams, teamId, entries, displayEntries, selected, imported, ... }] */
    sections: [],
    mode: 'team',
    athleteName: '',
    previewOpen: false,
    previewText: '',
    previewSection: null,
    exporting: false,
  },

  /** 从「选择已报名赛事」进入时只展示选中的那场赛事；未传则展示全部已报名赛事 */
  onLoad: function (options) {
    const raw = options && (options.competitionId || options.id);
    this.competitionId = raw ? decodeURIComponent(raw) : '';
    this.setData({ scoped: !!this.competitionId });
  },

  onShow: function () {
    if (!api.getToken()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    return this.loadCompetitions();
  },

  onPullDownRefresh: function () {
    this.loadCompetitions().then(() => wx.stopPullDownRefresh());
  },

  /** 按本账号已报名赛事加载；有缓存时先秒开再后台刷新；带 competitionId 时只加载选中的那场赛事 */
  loadCompetitions: function () {
    const cacheKey = 'scorecards:' + (this.competitionId || 'all');
    const cached = pageCache.readCache(cacheKey);
    this._cacheRendered = false;
    if (cached && cached.length) {
      this._cacheRendered = true;
      this.setData({ loading: false, error: '', sections: cached });
    } else {
      this.setData({ loading: true, error: '' });
    }
    return registered.loadRegisteredScope().then((scope) => {
      if (scope.error) {
        if (!this._cacheRendered) {
          this.setData({ loading: false, error: scope.error.message || '赛事加载失败' });
        }
        return;
      }
      const allComps = scope.data.competitions;
      const wanted = this.competitionId || '';
      const comps = wanted ? allComps.filter((c) => c.id === wanted) : allComps;
      if (!comps.length) {
        this.setData({ loading: false, sections: [] });
        pageCache.writeCache(cacheKey, []);
        return;
      }
      const app = getApp();
      const club = app.globalData.club || api.getStoredUser() || {};
      const clubId = club.id;
      const globalTeam = app.globalData.teamProfile;
      return Promise.all(comps.map((comp) => {
        const registeredTeams = scope.data.teamIdsByComp[comp.id] || [];
        return Promise.all([
          data.listTeamProfiles(clubId, comp.id),
          data.listEvents(comp.id),
        ]).then((res) => {
          const teams = res[0].error
            ? []
            : (res[0].data || []).filter((t) => registeredTeams.indexOf(t.id) >= 0);
          const preferred = teams.find((t) => globalTeam && t.id === globalTeam.id) || teams[0] || null;
          return {
            comp: { id: comp.id, name: comp.name || '' },
            teams: teams,
            teamId: preferred ? preferred.id : '',
            teamIndex: Math.max(0, teams.findIndex((t) => t.id === (preferred && preferred.id))),
            events: res[1].data || [],
            eventsLoaded: !res[1].error,
            entries: [],
            displayEntries: [],
            allAthleteNames: [],
            selected: {},
            selectedCount: 0,
            allSelected: false,
            imported: null,
          };
        });
      })).then((sections) => {
        this.setData({ loading: false, sections: sections });
        return Promise.all(sections.map((_, idx) => this.loadSectionEntries(idx)));
      }).then(() => {
        // 全部出场记录加载完成后写入秒开缓存；选择状态不入缓存
        const snapshot = this.data.sections.map((sec) => Object.assign({}, sec, {
          selected: {},
          selectedCount: 0,
          allSelected: false,
        }));
        pageCache.writeCache(cacheKey, snapshot);
      });
    }).catch((err) => {
      if (!this._cacheRendered) {
        this.setData({ loading: false, error: (err && err.message) || '赛事加载失败' });
      }
    });
  },

  /** 切换查询方式 / 运动员姓名时，对所有已报名赛事重新查询条目 */
  reloadEntries: function () {
    return Promise.all((this.data.sections || []).map((_, idx) => this.loadSectionEntries(idx)));
  },

  /** 查询单个赛事当前队伍的计分表条目（服务端已按俱乐部 + 队伍隔离） */
  loadSectionEntries: function (idx) {
    const section = this.data.sections[idx];
    if (!section || !section.teamId) return Promise.resolve();
    const params = [
      'competitionId=' + encodeURIComponent(section.comp.id),
      'teamProfileId=' + encodeURIComponent(section.teamId),
    ];
    if (this.data.mode === 'athlete' && this.data.athleteName.trim()) {
      params.push('athleteName=' + encodeURIComponent(this.data.athleteName.trim()));
    }
    const prefix = 'sections[' + idx + '].';
    return api.request('/club/scorecards/entries?' + params.join('&'), { method: 'GET' }).then((res) => {
      if (res.error) {
        this.setData({
          [prefix + 'imported']: null,
          [prefix + 'entries']: [],
          [prefix + 'displayEntries']: [],
          [prefix + 'allAthleteNames']: [],
        });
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
        // 由后台显式 requires_scorecard 控制，兼容旧数据时才回退到计数赛分类。
        const events = section.events || [];
        const displayEntries = entries.filter((entry) => {
          if (!events.length) return true;
          const ev = events.find((x) => x.name === entry.eventName);
          return !ev || ev.requires_scorecard === true || ev.requires_scorecard === 1 || (!('requires_scorecard' in ev) && ev.category === '计数赛');
        });
      const names = [];
      displayEntries.forEach((entry) => {
        entry.athleteNames.forEach((name) => {
          if (names.indexOf(name) < 0) names.push(name);
        });
      });
      names.sort((a, b) => String(a).localeCompare(String(b), 'zh-CN'));
      this.setData({
        [prefix + 'entries']: entries,
        [prefix + 'displayEntries']: displayEntries,
        [prefix + 'allAthleteNames']: names,
        [prefix + 'imported']: payload.import || null,
        [prefix + 'selected']: {},
        [prefix + 'selectedCount']: 0,
        [prefix + 'allSelected']: false,
      });
    });
  },

  onModeChange: function (e) {
    this.setData({
      mode: e.currentTarget.dataset.mode,
      athleteName: '',
    }, () => this.reloadEntries());
  },

  onAthleteInput: function (e) {
    this.setData({ athleteName: e.detail.value });
  },

  onSearch: function () {
    this.reloadEntries();
  },

  onPickAthlete: function (e) {
    this.setData({ athleteName: e.currentTarget.dataset.name }, () => this.reloadEntries());
  },

  onTeamChange: function (e) {
    const idx = Number(e.currentTarget.dataset.sectionIndex);
    const section = this.data.sections[idx];
    const teamIdx = Number(e.detail.value);
    const team = section && section.teams[teamIdx];
    if (!section || !team) return;
    getApp().setContext(undefined, team);
    this.setData({
      ['sections[' + idx + '].teamId']: team.id,
      ['sections[' + idx + '].teamIndex']: teamIdx,
    }, () => this.loadSectionEntries(idx));
  },

  onToggleEntry: function (e) {
    const idx = Number(e.currentTarget.dataset.sectionIndex);
    const id = e.currentTarget.dataset.id;
    const section = this.data.sections[idx];
    if (!section || !id) return;
    const selected = Object.assign({}, section.selected);
    if (selected[id]) delete selected[id];
    else selected[id] = true;
    const count = Object.keys(selected).length;
    const prefix = 'sections[' + idx + '].';
    this.setData({
      [prefix + 'selected']: selected,
      [prefix + 'selectedCount']: count,
      [prefix + 'allSelected']: count > 0 && count === section.displayEntries.length,
    });
  },

  onToggleAll: function (e) {
    const idx = Number(e.currentTarget.dataset.sectionIndex);
    const section = this.data.sections[idx];
    if (!section) return;
    const prefix = 'sections[' + idx + '].';
    if (section.allSelected) {
      this.setData({ [prefix + 'selected']: {}, [prefix + 'selectedCount']: 0, [prefix + 'allSelected']: false });
      return;
    }
    const selected = {};
    section.displayEntries.forEach((entry) => { selected[entry.id] = true; });
    this.setData({
      [prefix + 'selected']: selected,
      [prefix + 'selectedCount']: section.displayEntries.length,
      [prefix + 'allSelected']: true,
    });
  },

  onClearSelected: function (e) {
    const idx = Number(e.currentTarget.dataset.sectionIndex);
    const prefix = 'sections[' + idx + '].';
    this.setData({ [prefix + 'selected']: {}, [prefix + 'selectedCount']: 0, [prefix + 'allSelected']: false });
  },

  /** 选中的条目；未选时按该赛事全量预览 */
  rowsForExport: function (section) {
    const selected = section.selected || {};
    const rows = section.displayEntries.filter((e) => selected[e.id]);
    return rows.length ? rows : section.displayEntries;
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

  onPreview: function (e) {
    const idx = Number(e.currentTarget.dataset.sectionIndex);
    const section = this.data.sections[idx];
    if (!section) return;
    const rows = this.rowsForExport(section);
    if (!rows.length) {
      wx.showToast({ title: '请先选择至少一条出场记录', icon: 'none' });
      return;
    }
    this.setData({ previewOpen: true, previewText: this.buildText(rows), previewSection: { index: idx } });
  },

  onClosePreview: function () {
    this.setData({ previewOpen: false, previewSection: null });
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
    if (this.data.exporting || !this.data.previewSection) return;
    const idx = Number(this.data.previewSection.index);
    const section = this.data.sections[idx];
    if (!section || !section.teamId) {
      wx.showToast({ title: '请先选择队伍', icon: 'none' });
      return;
    }
    const rows = this.rowsForExport(section);
    if (!rows.length) return;
    const params = [
      'competitionId=' + encodeURIComponent(section.comp.id),
      'teamProfileId=' + encodeURIComponent(section.teamId),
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

  noop: function () {},
});
