const api = require('../../utils/api.js');
const data = require('../../utils/data.js');
const competitionStatus = require('../../utils/competitionStatus.js');
const wechat = require('../../utils/wechat.js');
const pageBehavior = require('../../utils/pageBehavior.js');
const store = require('../../utils/store.js');
const errMsg = require('../../utils/errorMessages.js');

const EMPTY_FORM = {
  name: '', gender: 'male', birthDate: '', idCard: '', phone: '', position: '',
  avatarUrl: '', idCardPhoto: '',
};

function showBackendError(title, error) {
  const fallback = (error && (error.message || error.details || error.hint)) || '未知错误';
  const message = errMsg.lookupErrorMessage(error && error.code, fallback);
  wx.showModal({ title: title, content: message, showCancel: false, confirmText: '知道了' });
}

function randSuffix() {
  return Math.random().toString(36).slice(2, 8);
}

function extOf(filePath) {
  const lower = String(filePath).toLowerCase();
  if (lower.indexOf('.png') >= 0) return '.png';
  if (lower.indexOf('.webp') >= 0) return '.webp';
  if (lower.indexOf('.gif') >= 0) return '.gif';
  if (lower.indexOf('.avif') >= 0) return '.avif';
  return '.jpg';
}

/** 队徽预览地址：私有 R2 路径补 token，外链原样 */
function previewLogoUrl(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (/^https?:\/\//i.test(s) && s.indexOf('/api/storage/') < 0) return s;
  return api.mediaUrl(s);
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
    activeTeamId: '',
    teamProfile: null,
    teamIndex: 0,
    activeTab: 'athletes',
    athletes: [],
    coaches: [],
    leaders: [],
    /** 弹层状态：'' | 'athlete' | 'coach' | 'leader' */
    panel: '',
    editingMemberId: '',
    form: Object.assign({}, EMPTY_FORM),
    /** 新选的本地临时图片路径（未上传），有值表示需要上传替换 */
    avatarTempPath: '',
    idCardTempPath: '',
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
    /** 新选的队徽本地临时路径（未上传），与运动员照片一致 */
    teamLogoTempPath: '',
    teamSaving: false,
  },

  onLoad: function () {
    this.loadCompetitions();
  },

  noop: function () {},

  /** 进入页面先加载赛事列表，选定赛事后才加载该赛事的队伍 */
  loadCompetitions: function () {
    this.setData({ loading: true, error: '' });
    const club = getApp().globalData.club || api.getStoredUser();
    if (!club) {
      this.setData({ loading: false, error: '请先登录' });
      return Promise.resolve();
    }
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
        return this.loadData();
      }
      this.setData({ loading: false, teams: [], athletes: [], coaches: [], leaders: [] });
    });
  },

  /** 切换赛事：清空队伍上下文并重新加载 */
  onCompetitionChange: function (e) {
    const idx = Number(e.detail.value);
    const comp = this.data.competitions[idx];
    if (!comp) return;
    store.setCompetition(comp);
    this.setData({
      compIndex: idx,
      competition: comp,
      teams: [],
      teamProfile: null,
      activeTeamId: '',
      teamIndex: 0,
      athletes: [],
      coaches: [],
      leaders: [],
    });
    this.loadData();
  },

  loadData: function () {
    const app = getApp();
    const comp = this.data.competition;
    const club = app.globalData.club || api.getStoredUser();
    if (!comp || !club) {
      this.setData({ loading: false });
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
      // 照片是私有 R2，需把会话 token 拼到 URL 上，<image> 组件才能加载。
      const athletes = (res[0].data || []).map((a) => Object.assign({}, a, {
        avatarUrl: api.mediaUrl(a.avatar_url),
        idCardPhotoUrl: api.mediaUrl(a.id_card_photo),
        avatarFailed: false,
      }));
      this.setData({
        athletes: athletes,
        coaches: res[1].data || [],
        leaders: res[2].data || [],
      });
    });
  },

  /** 头像加载失败时回退到姓名首字，避免出现空白圆 */
  onAvatarError: function (e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    const athletes = (this.data.athletes || []).map((a) =>
      a.id === id ? Object.assign({}, a, { avatarFailed: true, avatarUrl: '' }) : a
    );
    this.setData({ athletes: athletes });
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
    // 保存数据库原值：预览地址带 ?token=，不能回写进库
    this._originalLogoUrl = team ? (team.logo_url || '') : '';
    this.setData({
      teamDialogOpen: true,
      editingTeamId: team ? team.id : '',
      teamForm: {
        teamName: team ? (team.team_name || '') : '',
        slogan: team ? (team.slogan || '') : '',
        logoUrl: team ? previewLogoUrl(team.logo_url) : '',
      },
      teamLogoTempPath: '',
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
    this.setData({ teamDialogOpen: false, teamLogoTempPath: '' });
  },

  onTeamFormInput: function (e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ ['teamForm.' + field]: e.detail.value });
  },

  onSaveTeam: function () {
    const self = this;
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
    const OBJECT_BASE = '/api/storage/athlete-avatars/object/';
    const payload = {
      team_name: name,
      slogan: (form.slogan || '').trim() || null,
      // 未上传新队徽时回写数据库原值；预览地址带 ?token=，不能写进库
      logo_url: form.logoUrl ? (self._originalLogoUrl || null) : null,
    };
    const editingId = this.data.editingTeamId;
    const tempPath = this.data.teamLogoTempPath;
    const uploadJob = tempPath
      ? (function () {
          // 与运动员照片同口径：key 第一段必须是 club.id，才能通过俱乐部会话归属校验
          const path = club.id + '/logo-' + Date.now() + '-' + randSuffix() + extOf(tempPath);
          return api.uploadImage(path, tempPath).then((res) => {
            if (res.error) throw res.error;
            payload.logo_url = OBJECT_BASE + path;
          });
        })()
      : Promise.resolve();

    uploadJob.then(() => {
      return editingId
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
    }).then((r) => {
      self.setData({ teamSaving: false, teamLogoTempPath: '' });
      if (r.error) {
        showBackendError(editingId ? '保存失败' : '创建失败', r.error);
        return;
      }
      self.setData({ teamDialogOpen: false });
      wx.showToast({ title: editingId ? '已保存' : '队伍已创建', icon: 'success' });
      store.refreshTeams().then(() => {
        self.loadData();
        if (!editingId) {
          wx.showModal({
            title: '队伍已创建',
            content: '接下来请上传该队伍的运动员、教练员和领队信息，完成之后即可报名。',
            showCancel: false,
            confirmText: '知道了',
          });
        }
      });
    }).catch((err) => {
      self.setData({ teamSaving: false });
      showBackendError('保存失败', err);
    });
  },

  onWechatTap: function () {
    if (!this.data.wechatVisible) return;
    this.setData({ wechatPanelOpen: true, wechatQr: wechat.wechatQrUrl() });
  },

  onCloseWechat: function () {
    this.setData({ wechatPanelOpen: false });
  },

  /** 新增成员（无 data-id）或编辑已有成员（带 data-type + data-id） */
  openPanel: function (e) {
    const ds = e.currentTarget.dataset;
    const type = ds.type;
    const id = ds.id || '';
    if (!type) return;
    if (id) {
      const list = type === 'athlete' ? this.data.athletes : (type === 'coach' ? this.data.coaches : this.data.leaders);
      const item = (list || []).find((m) => m.id === id);
      if (!item) return;
      this.setData({
        panel: type,
        editingMemberId: id,
        avatarTempPath: '',
        idCardTempPath: '',
        form: {
          name: item.name || '',
          gender: item.gender || 'male',
          birthDate: item.birth_date || '',
          idCard: item.id_card || '',
          phone: item.phone || '',
          position: item.position || '',
          // 编辑态保留已存照片地址；显示用带 token 的 URL（athletes 已处理）
          avatarUrl: type === 'athlete' ? (item.avatarUrl || '') : '',
          idCardPhoto: type === 'athlete' ? (item.idCardPhotoUrl || '') : '',
        },
      });
      return;
    }
    this.setData({
      panel: type,
      editingMemberId: '',
      avatarTempPath: '',
      idCardTempPath: '',
      form: Object.assign({}, EMPTY_FORM),
    });
  },

  closePanel: function () {
    this.setData({ panel: '', editingMemberId: '', avatarTempPath: '', idCardTempPath: '' });
  },

  /** 选择免冠照片（运动员） */
  onChooseAvatar: function () {
    const self = this;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: function (res) {
        const file = res.tempFiles && res.tempFiles[0];
        if (file) self.setData({ avatarTempPath: file.tempFilePath });
      },
    });
  },

  /** 选择身份证照片（运动员，敏感） */
  onChooseIdCard: function () {
    const self = this;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: function (res) {
        const file = res.tempFiles && res.tempFiles[0];
        if (file) self.setData({ idCardTempPath: file.tempFilePath });
      },
    });
  },

  /** 选择队徽：与运动员免冠照片一致，相册/拍照直接上传 */
  onChooseTeamLogo: function () {
    const self = this;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: function (res) {
        const file = res.tempFiles && res.tempFiles[0];
        if (file) self.setData({ teamLogoTempPath: file.tempFilePath });
      },
    });
  },

  onRemoveTeamLogo: function () {
    this.setData({ teamLogoTempPath: '', 'teamForm.logoUrl': '' });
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
    // 免冠照、身份证照必填：新增必须两张都选；编辑时已有旧照或者本次新选也可通过
    if (type === 'athlete') {
      const hasOldAvatar = !!(form.avatarUrl || '').split('?')[0];
      const hasOldIdCard = !!(form.idCardPhoto || '').split('?')[0];
      if (!this.data.avatarTempPath && !hasOldAvatar) {
        wx.showToast({ title: '请上传免冠照片（必填）', icon: 'none' });
        return;
      }
      if (!this.data.idCardTempPath && !hasOldIdCard) {
        wx.showToast({ title: '请上传身份证照片（必填）', icon: 'none' });
        return;
      }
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
    const self = this;
    const app = getApp();
    const comp = this.data.competition;
    const club = app.globalData.club || api.getStoredUser();
    const teamId = this.data.activeTeamId;
    const editingId = this.data.editingMemberId;

    let table, payload;
    if (type === 'athlete') {
      table = data.TABLES.athletes;
      payload = {
        name: form.name.trim(),
        gender: form.gender,
        birth_date: form.birthDate,
        id_card: form.idCard.trim(),
      };
      if (!editingId) {
        payload.club_id = club.id;
        payload.competition_id = comp.id;
        payload.team_profile_id = teamId;
      }
    } else if (type === 'leader') {
      table = data.TABLES.team_leaders;
      payload = { name: form.name.trim(), phone: form.phone.trim(), position: form.position.trim() };
      if (!editingId) {
        payload.club_id = club.id;
        payload.competition_id = comp.id;
        payload.team_profile_id = teamId;
      }
    } else {
      table = data.TABLES.coaches;
      payload = { name: form.name.trim(), phone: form.phone.trim() || null };
      if (!editingId) {
        payload.club_id = club.id;
        payload.competition_id = comp.id;
        payload.team_profile_id = teamId;
      }
    }

    // 运动员：先上传新选的照片（如有），拿到可存库的地址，再写记录。
  const uploadJobs = [];
  // 与网页端 ClubTeamManage 同构：对象 key 为 `<clubId>/<时间>-<随机>.<ext>` 与 `idcard/<clubId>/...`，
  // 存库地址为相对路径 `/api/storage/athlete-avatars/object/<key>`。
  // 不要在这里再拼 `athlete-avatars/` 前缀，也不要把域名写进库：后端 key 一律是 `athlete-avatars/<key>`，
  // 多拼一层前缀会让网页端取到 404（历史事故：小程序新增运动员导致照片打不开）。
  const OBJECT_BASE = '/api/storage/athlete-avatars/object/';
  if (type === 'athlete' && this.data.avatarTempPath) {
    const path = club.id + '/' + Date.now() + '-' + randSuffix() + extOf(this.data.avatarTempPath);
    uploadJobs.push(api.uploadImage(path, this.data.avatarTempPath).then((res) => {
      if (res.error) throw res.error;
      payload.avatar_url = OBJECT_BASE + path;
    }));
  }
  if (type === 'athlete' && this.data.idCardTempPath) {
    const path = 'idcard/' + club.id + '/' + Date.now() + '-' + randSuffix() + extOf(this.data.idCardTempPath);
    uploadJobs.push(api.uploadImage(path, this.data.idCardTempPath).then((res) => {
      if (res.error) throw res.error;
      payload.id_card_photo = OBJECT_BASE + path;
    }));
  }

    Promise.all(uploadJobs).then(() => {
      const action = editingId ? 'update' : 'insert';
      const body = { action: action, payload: payload };
      if (editingId) body.filters = [{ op: 'eq', column: 'id', value: editingId }];
      return api.request('/data/' + table + '/query', { method: 'POST', data: body });
    }).then((r) => {
      self.setData({ saving: false });
      if (r.error) {
        // 后端限报等原因必须让用户看到，不静默关闭弹窗
        showBackendError('保存失败', r.error);
        return;
      }
      self.setData({ panel: '', editingMemberId: '', avatarTempPath: '', idCardTempPath: '' });
      wx.showToast({ title: editingId ? '已更新' : '已保存', icon: 'success' });
      self.loadTeamMembers(teamId);
    }).catch((err) => {
      self.setData({ saving: false });
      showBackendError('照片上传失败', err);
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
          timeout: 60000,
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
