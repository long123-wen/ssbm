/**
 * 我的报名 —— 展示本账号已报名赛事的报名记录。
 * 从「选择已报名赛事」页进入时只展示所选赛事；未带参数时展示全部已报名赛事。
 * 双视图：按项目 / 按运动员；待审核支持修改运动员与教练、单条撤销；未通过支持重新提交。
 */
const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const reg = require('../../utils/registration.js');
const registered = require('../../utils/registeredCompetitions.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const pageCache = require('../../utils/pageCache.js');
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
    /** 是否为从「选择已报名赛事」进入的单赛事详情 */
    scoped: false,
    /** 按已报名赛事分组：[{ comp, teams, registrations, eventGroups, athleteGroups, ... }] */
    sections: [],
    viewMode: 'event',
    /** 修改弹层 */
    editOpen: false,
    editSectionIndex: -1,
    editTarget: null,
    editAthletes: [],
    editCoaches: [],
    editAthleteIds: [],
    editCoachId: '_none_',
    editMaxAthletes: 1,
    editSaving: false,
    exporting: false,
  },

  /** 从「选择已报名赛事」进入时只展示选中的那场赛事；未传则展示全部已报名赛事 */
  onLoad: function (options) {
    const raw = options && (options.competitionId || options.id);
    this.competitionId = raw ? decodeURIComponent(raw) : '';
    this.setData({ scoped: !!this.competitionId });
  },

  /** 回到「选择已报名赛事」；无返回栈时（如从分享/深链进入）重定向到选择页 */
  onBackToPicker: function () {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    if (pages && pages.length > 1) {
      wx.navigateBack();
      return;
    }
    wx.redirectTo({ url: '/pages/registered-comps/registered-comps?mode=myregs' });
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

  /** 按本账号已报名赛事加载；有缓存时先秒开再后台刷新 */
  loadCompetitions: function () {
    const cacheKey = 'myregs:' + (this.competitionId || 'all');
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
          this.setData({ loading: false, error: scope.error.message || '报名信息加载失败' });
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
      const club = getApp().globalData.club || api.getStoredUser() || {};
      const clubId = club.id;
      return Promise.all(comps.map((comp) => {
        const registeredTeams = scope.data.teamIdsByComp[comp.id] || [];
        return Promise.all([
          data.listRegistrations(clubId, comp.id),
          data.listTeamProfiles(clubId, comp.id),
          reg.getEditState(comp.id),
        ]).then((res) => {
          if (res[0].error) throw new Error(res[0].error.message || '报名记录加载失败');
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
              teamProfileId: r.team_profile_id || '',
            };
          });
          const teams = res[1].error
            ? []
            : (res[1].data || []).filter((t) => registeredTeams.indexOf(t.id) >= 0);
          const editState = res[2].data || {};
          return {
            comp: { id: comp.id, name: comp.name || '' },
            teams: teams,
            registrations: registrations,
            eventGroups: this.buildEventGroups(registrations),
            athleteGroups: this.buildAthleteGroups(registrations),
            totalAthletes: registrations.reduce((sum, r) => sum + r.athleteNames.length, 0),
            selfEditOpen: !!editState.selfEditOpen,
            selfEditDeadline: editState.selfEditDeadline || '',
            canCancelAll: !!(editState.selfEditOpen || editState.unlocked),
          };
        });
      })).then((sections) => {
        this.setData({ loading: false, sections: sections });
        pageCache.writeCache(cacheKey, sections);
      });
    }).catch((err) => {
      if (!this._cacheRendered) {
        this.setData({ loading: false, error: (err && err.message) || '报名信息加载失败' });
      }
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

  onViewChange: function (e) {
    this.setData({ viewMode: e.currentTarget.dataset.mode });
  },

  /** 取消指定队伍在该赛事下的全部报名 */
  onCancelAll: function (e) {
    const idx = Number(e.currentTarget.dataset.sectionIndex);
    const section = this.data.sections[idx];
    const teamId = e.currentTarget.dataset.teamId || (section.teams[0] && section.teams[0].id);
    if (!section || !teamId) return;
    wx.showModal({
      title: '取消全部报名',
      content: '将取消「' + section.comp.name + '」中本队全部报名项目。取消后可重新填报，确定继续吗？',
      confirmText: '确定取消',
      confirmColor: '#dc2626',
      success: (res) => {
        if (!res.confirm) return;
        reg.cancelAll(section.comp.id, teamId).then((r) => {
          if (r.error) {
            showError('取消失败', r.error);
            return;
          }
          wx.showToast({ title: '已取消 ' + (r.data.deleted || 0) + ' 项', icon: 'success' });
          this.loadCompetitions();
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
          this.loadCompetitions();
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
      this.loadCompetitions();
    });
  },

  /** 打开待审核报名的修改弹层（按需加载该报名所属队伍的运动员/教练） */
  onOpenEdit: function (e) {
    const id = e.currentTarget.dataset.id;
    let sIdx = -1;
    let target = null;
    (this.data.sections || []).forEach((sec, i) => {
      const found = sec.registrations.find((r) => r.id === id);
      if (found) { sIdx = i; target = found; }
    });
    if (!target) return;
    const section = this.data.sections[sIdx];
    const app = getApp();
    const club = app.globalData.club || api.getStoredUser() || {};
    const teamId = target.teamProfileId || (section.teams[0] && section.teams[0].id) || '';
    Promise.all([
      data.listEvents(section.comp.id),
      data.listAthletes(club.id, section.comp.id, teamId),
      data.listCoaches(club.id, section.comp.id, teamId),
    ]).then((res) => {
      const ev = (res[0].data || []).find((x) => x.id === target.eventId);
      const ids = target.athletes.map(athleteIdOf).filter(Boolean);
      const selected = {};
      ids.forEach((aid) => { selected[aid] = true; });
      this.setData({
        editOpen: true,
        editSectionIndex: sIdx,
        editTarget: target,
        editAthleteIds: ids,
        editCoachId: target.coachId || '_none_',
        editMaxAthletes: Number(ev && ev.max_athletes) || 1,
        editAthletes: (res[1].data || []).map((a) => ({ ...a, selected: !!selected[a.id] })),
        editCoaches: res[2].data || [],
      });
    });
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

  /** 同步编辑弹层运动员的 selected 字段（WXML 不能调用 indexOf） */
  syncEditAthleteSelected: function () {
    const selected = {};
    (this.data.editAthleteIds || []).forEach((id) => { selected[id] = true; });
    const list = (this.data.editAthletes || []).map((a) => ({ ...a, selected: !!selected[a.id] }));
    this.setData({ editAthletes: list });
  },

  onSelectCoach: function (e) {
    this.setData({ editCoachId: e.currentTarget.dataset.id || '_none_' });
  },

  onCloseEdit: function () {
    this.setData({ editOpen: false, editTarget: null, editSectionIndex: -1 });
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
      this.loadCompetitions();
    });
  },

  /** 直接生成标准 .xlsx 并调用微信文档查看器打开 */
  onExport: function (e) {
    if (this.data.exporting) return;
    const idx = Number(e.currentTarget.dataset.sectionIndex);
    const section = this.data.sections[idx];
    const rows = section && section.registrations;
    if (!rows || !rows.length) {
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
    const competitionName = section.comp.name || '赛事';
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

  onGoRegister: function (e) {
    const idx = Number(e.currentTarget.dataset.sectionIndex);
    const section = this.data.sections[idx];
    if (section && section.comp) store.setCompetition(section.comp);
    wx.navigateTo({ url: '/pages/register/register' });
  },

  onGoTeam: function () {
    wx.navigateTo({ url: '/pages/team/team' });
  },

  noop: function () {},
});
