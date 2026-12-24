/**
 * 小程序 API 适配层
 *
 * 与 Web 端共用同一套后端（CF Pages Functions + D1）：
 *  - 认证：登录时用 X-Client: miniprogram 让后端返回 token，之后用 Authorization: Bearer 头
 *  - 数据查询：/api/data/<table>/query 与 Web 端完全一致的请求体格式
 *
 * 域名说明：
 *  微信要求 request 合法域名必须与「已登记的服务器域名」完全一致（协议+主机名），
 *  且裸域与 www 视为两个不同域名。当前小程序使用已备案的 www.ropejumpcpy.top
 *  （CNAME 指向 Cloudflare Pages 生产项目，与网页端共用同一套 D1/R2 后端）。
 *  旧的 www.dztsbmxt.top 备案期间停止解析，仅作备选；裸域 dztsbmxt.top
 *  的 TLS 证书链不完整，已移除。
 */

/**
 * 候选后端地址，按优先级排列。
 *
 * 微信要求请求域名必须在「服务器域名」白名单内，且把裸域与 www 视为两个不同域名。
 * 本项目后端在 Cloudflare Pages（www.ropejumpcpy.top）。
 *
 * 优先级说明：
 *  1. www.ropejumpcpy.top —— 当前正式使用域名，需在 mp.weixin.qq.com「服务器域名」中登记
 *  2. www.dztsbmxt.top —— 旧域名，备案恢复后可自动回切
 *  3. 平台反向代理 —— 兜底通道，走第三方平台自有域名（天然在白名单内）
 *
 * resolveBaseUrl() 会依次探测，用「能收到 HTTP 响应」判断是否被放行，
 * 探测成功的域名缓存到 storage，下次启动直接用。
 */
const CANDIDATE_BASE_URLS = [
  'https://www.ropejumpcpy.top',
  'https://www.dztsbmxt.top',
];

/**
 * 平台反向代理地址。
 *
 * 微信小程序只能请求白名单内的域名，而本项目后端在 Cloudflare Pages，
 * 该域名需由第三方平台登记进白名单。当平台未登记时，改走平台自己的域名
 * （第三方平台自有域名天然在白名单内），由平台上的反向代理转发到真实后端。
 *
 * 平台部署应用会生成带 sharecode 的访问地址，sharecode 作为查询参数透传。
 */
const PROXY_BASE_URL = 'https://rope-jump-registration-mp-73436.app.workbuddy.host';
const PROXY_SHARE_CODE = 'SFXOK6XUSD';

const TOKEN_KEY = 'rj_club_token';
const USER_KEY = 'rj_club_user';
// 换主域名后升 key，强制已安装旧版的用户重新探测，避免沿用缓存的旧域名
const BASE_URL_KEY = 'rj_base_url_v2';

// 微信 wx.request 的 timeout 上限为 60 秒，超过会被客户端截断到 60s。
const TIMEOUT_MS = 60000;

// 探测域名用的短超时
const PROBE_TIMEOUT_MS = 8000;

/** 全部候选地址（直连优先，平台代理兜底） */
function allCandidates() {
  return CANDIDATE_BASE_URLS.concat([PROXY_BASE_URL]);
}

/** 当前生效的基址：优先用上次探测成功的，否则用候选列表第一个 */
function currentBaseUrl() {
  try {
    const saved = wx.getStorageSync(BASE_URL_KEY);
    // ⚠️ 代理域名也必须在这里校验通过，否则探测选中的代理会被丢弃、
    // 回落到直连域名（真机上又会被拦）。
    if (saved && allCandidates().indexOf(saved) >= 0) return saved;
  } catch (e) { /* 忽略 */ }
  return allCandidates()[0];
}

/** 探测哪个候选域名在当前微信环境下可用（域名白名单通过） */
function resolveBaseUrl() {
  const saved = currentBaseUrl();
  // 已缓存且就是首选 → 直接用，避免每次启动都发探测请求
  return new Promise(function (resolve) {
    // 直连优先（已解除第三方授权，可自行在 mp.weixin.qq.com 登记域名），
  // 平台代理作为兜底（平台自有域名天然在白名单内）。
  const candidates = allCandidates();
    const tried = [];
    const tryNext = function (index) {
      if (index >= candidates.length) {
        resolve({ baseUrl: saved, ok: false, error: 'ALL_DOMAINS_BLOCKED', tried: tried });
        return;
      }
      const candidate = candidates[index];
      tried.push(candidate);
      const isProxy = candidate === PROXY_BASE_URL;
      const probeUrl = isProxy
        ? candidate + '/proxy-health?sharecode=' + PROXY_SHARE_CODE
        : candidate + '/api/auth/club/login';
      wx.request({
        url: probeUrl,
        method: isProxy ? 'GET' : 'POST',
        header: { 'Content-Type': 'application/json', 'X-Client': 'miniprogram' },
        data: isProxy ? undefined : { username: '__probe__', password: '__probe__' },
        timeout: PROBE_TIMEOUT_MS,
        success: function (res) {
          // 能收到 HTTP 响应说明请求确实发出去了（域名白名单已放行）。
          // 代理端点用 /proxy-health 判断（返回 200 JSON），其余用 401 判断。
          const ok = isProxy ? res.statusCode === 200 : res.statusCode < 500;
          if (!ok) { tryNext(index + 1); return; }
          try { wx.setStorageSync(BASE_URL_KEY, candidate); } catch (e) { /* 忽略 */ }
          resolve({ baseUrl: candidate, ok: true, status: res.statusCode, tried: tried });
        },
        fail: function () {
          // 域名被拦截 / 网络失败 → 试下一个
          tryNext(index + 1);
        },
      });
    };
    tryNext(0);
  });
}

/** 读取本地保存的 token */
function getToken() {
  try {
    return wx.getStorageSync(TOKEN_KEY) || '';
  } catch (e) {
    return '';
  }
}

/** 保存 token */
function setToken(token) {
  try {
    wx.setStorageSync(TOKEN_KEY, token || '');
  } catch (e) { /* 忽略存储失败 */ }
}

/** 清除登录态 */
function clearAuth() {
  try {
    wx.removeStorageSync(TOKEN_KEY);
    wx.removeStorageSync(USER_KEY);
  } catch (e) { /* 忽略 */ }
}

/** 读取当前登录用户 */
function getStoredUser() {
  try {
    return wx.getStorageSync(USER_KEY) || null;
  } catch (e) {
    return null;
  }
}

/** 保存当前登录用户 */
function setStoredUser(user) {
  try {
    wx.setStorageSync(USER_KEY, user || null);
  } catch (e) { /* 忽略 */ }
}

/**
 * 统一的请求封装。
 * 返回 { data, error } 结构，与 Web 端 supabase.ts 保持一致，
 * 这样业务代码的判断逻辑可以平移。
 */
function request(path, options) {
  const opts = options || {};
  const API_BASE = currentBaseUrl() + '/api';
  // 走平台代理时需要带上 sharecode 鉴权参数
  // 经平台代理时把 sharecode 作为查询参数带上。
  // ⚠️ 路径本身可能已带查询参数，要用 & 而不是 ? 拼接。
  const url =
    currentBaseUrl() === PROXY_BASE_URL
      ? API_BASE + path + (path.indexOf('?') >= 0 ? '&' : '?') + 'sharecode=' + PROXY_SHARE_CODE
      : API_BASE + path;
  const method = opts.method || 'GET';
  const header = Object.assign(
    {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Client': 'miniprogram',
      'X-RJ-Portal': 'club',
    },
    opts.header || {}
  );

  const token = getToken();
  if (token) {
    if (currentBaseUrl() === PROXY_BASE_URL) {
      // 经平台代理时不能用标准 Authorization 头 —— 网关会把它替换成自己的 token。
      // 改用自定义头，由代理还原成 Authorization 转发给后端。
      header['x-rj-authorization'] = token;
    } else {
      header.Authorization = 'Bearer ' + token;
    }
  }

  return new Promise(function (resolve) {
    wx.request({
      url: url,
      method: method,
      data: opts.data,
      header: header,
      timeout: opts.timeout || TIMEOUT_MS,
      success: function (res) {
        const body = res.data || {};
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ data: body.data === undefined ? body : body.data, error: null, status: res.statusCode });
        } else {
          const err = body.error || {};
          resolve({
            data: null,
            error: {
              message: err.message || '请求失败（' + res.statusCode + '）',
              code: err.code || 'HTTP_' + res.statusCode,
              status: res.statusCode,
              details: err.details || null,
            },
            status: res.statusCode,
          });
        }
      },
      fail: function (err) {
        resolve({
          data: null,
          error: {
            message: friendlyNetworkMessage(err),
            code: 'NETWORK_ERROR',
            status: 0,
            raw: (err && err.errMsg) || '',
          },
          status: 0,
        });
      },
    });
  });
}

/**
 * 把微信原生的英文错误翻译成用户能看懂的中文。
 *
 * 最常见的是「url not in domain list」——这是微信平台的域名白名单拦截，
 * 请求在客户端层就被拦下，根本没发到服务器，属于配置问题而非代码问题。
 */
function friendlyNetworkMessage(err) {
  const raw = String((err && err.errMsg) || '');
  if (/url not in domain list/i.test(raw)) {
    return '当前小程序未配置服务器域名（微信域名白名单未包含该域名），登录暂时无法使用。请联系管理员在微信开放平台登记域名后重试。';
  }
  if (/timeout/i.test(raw)) {
    return '网络请求超时，请检查网络后重试';
  }
  if (/fail abort/i.test(raw)) {
    return '请求已中断，请重试';
  }
  if (/ssl|https|certificate/i.test(raw)) {
    return '网络连接不安全，请检查网络设置';
  }
  return raw ? '网络请求失败，请检查网络后重试' : '网络请求失败，请检查网络后重试';
}

/** GET 查询（后端 query 接口用 POST，这里统一走 POST） */
function query(table, body) {
  return request('/data/' + table + '/query', {
    method: 'POST',
    data: Object.assign({ action: 'select' }, body || {}),
  });
}

/** 登录 */
function login(username, password) {
  return request('/auth/club/login', {
    method: 'POST',
    data: { username: username, password: password },
  }).then(function (res) {
    if (!res.error && res.data && res.data.token) {
      setToken(res.data.token);
      setStoredUser(res.data.user || null);
    }
    return res;
  });
}

/** 注册参赛单位账号（与 Web 端 clubStore.create 同语义：公开 insert clubs） */
function registerClub(payload) {
  return request('/data/clubs/query', {
    method: 'POST',
    data: {
      action: 'insert',
      payload: [payload],
      single: true,
    },
  });
}

/** 修改俱乐部账号密码（需原密码） */
function changePassword(currentPassword, newPassword, confirmPassword) {
  return request('/auth/club/change-password', {
    method: 'POST',
    data: {
      currentPassword: currentPassword,
      newPassword: newPassword,
      confirmPassword: confirmPassword,
    },
  }).then(function (res) {
    if (!res.error && res.data && res.data.user) setStoredUser(res.data.user);
    return res;
  });
}

/** 退出登录 */
function logout() {
  return request('/auth/logout', { method: 'POST' }).then(function (res) {
    clearAuth();
    return res;
  });
}

/** 文件上传（头像、Excel 等） */
function uploadFile(path, filePath, formData) {
  const API_BASE = currentBaseUrl() + '/api';
  return new Promise(function (resolve) {
    const header = { 'X-Client': 'miniprogram', 'X-RJ-Portal': 'club' };
    const token = getToken();
    const viaProxy = currentBaseUrl() === PROXY_BASE_URL;
    if (token) {
      // 同 request：经平台代理时用自定义头传 token（网关会替换标准 Authorization）
      if (viaProxy) header['x-rj-authorization'] = token;
      else header.Authorization = 'Bearer ' + token;
    }
    wx.uploadFile({
      url: viaProxy
        ? API_BASE + path + (path.indexOf('?') >= 0 ? '&' : '?') + 'sharecode=' + PROXY_SHARE_CODE
        : API_BASE + path,
      filePath: filePath,
      name: 'file',
      formData: formData || {},
      header: header,
      timeout: TIMEOUT_MS,
      success: function (res) {
        let body = {};
        try {
          body = JSON.parse(res.data);
        } catch (e) {
          body = {};
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ data: body.data === undefined ? body : body.data, error: null, status: res.statusCode });
        } else {
          const err = body.error || {};
          resolve({
            data: null,
            error: {
              message: err.message || '上传失败（' + res.statusCode + '）',
              code: err.code || 'HTTP_' + res.statusCode,
              status: res.statusCode,
            },
            status: res.statusCode,
          });
        }
      },
      fail: function (err) {
        resolve({
          data: null,
          error: { message: (err && err.errMsg) || '上传失败', code: 'NETWORK_ERROR', status: 0 },
          status: 0,
        });
      },
    });
  });
}

/**
 * 下载二进制文件（如计分表 PDF）。
 * 鉴权、基址、代理 sharecode 逻辑与 request 保持一致，
 * 但用 responseType=arraybuffer 接收，避免把 PDF 当 JSON 解析。
 * 返回 { data: ArrayBuffer, error, status }。
 */
function downloadBinary(path, options) {
  const opts = options || {};
  const API_BASE = currentBaseUrl() + '/api';
  const viaProxy = currentBaseUrl() === PROXY_BASE_URL;
  const url = viaProxy
    ? API_BASE + path + (path.indexOf('?') >= 0 ? '&' : '?') + 'sharecode=' + PROXY_SHARE_CODE
    : API_BASE + path;
  const header = {
    'X-Client': 'miniprogram',
    'X-RJ-Portal': 'club',
    Accept: 'application/pdf',
  };
  const token = getToken();
  if (token) {
    if (viaProxy) header['x-rj-authorization'] = token;
    else header.Authorization = 'Bearer ' + token;
  }
  return new Promise(function (resolve) {
    wx.request({
      url: url,
      method: opts.method || 'GET',
      header: header,
      responseType: 'arraybuffer',
      timeout: opts.timeout || TIMEOUT_MS,
      success: function (res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ data: res.data, error: null, status: res.statusCode });
          return;
        }
        // 错误响应虽是 JSON，但被当作 ArrayBuffer 返回，这里解码出错误文案。
        let message = '下载失败（' + res.statusCode + '）';
        try {
          const bytes = new Uint8Array(res.data);
          let text = '';
          for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]);
          const body = JSON.parse(decodeURIComponent(escape(text)));
          message = (body.error && body.error.message) || message;
        } catch (e) { /* 保留默认文案 */ }
        resolve({ data: null, error: { message: message, code: 'HTTP_' + res.statusCode, status: res.statusCode }, status: res.statusCode });
      },
      fail: function (err) {
        resolve({
          data: null,
          error: { message: friendlyNetworkMessage(err), code: 'NETWORK_ERROR', status: 0 },
          status: 0,
        });
      },
    });
  });
}

/**
 * 把数据库中存的照片地址转成小程序 <image> 可直接加载的 URL。
 *
 * 背景：avatar_url / id_card_photo 存的是网页端 getPublicUrl 生成的绝对地址
 * （如 https://www.ropejumpcpy.top/api/storage/athlete-avatars/object/<path>，
 * 或历史绝对 URL），
 * 图片是私有 R2，需要会话鉴权。<image> 组件无法携带 Authorization 头，
 * 后端已支持 ?token= 查询参数鉴权，这里把当前会话 token 拼上去。
 * 代理环境下 token 走 sharecode 网关，同样用 query token 传递。
 */
function mediaUrl(urlOrPath) {
  if (!urlOrPath) return '';
  const marker = '/api/storage/';
  let pathOnly = String(urlOrPath);
  const idx = pathOnly.indexOf(marker);
  if (idx >= 0) pathOnly = pathOnly.slice(idx + marker.length);
  else pathOnly = pathOnly.replace(/^\/+/, '');
  // 去掉可能已有的查询串（旧 token / 缓存参数）
  pathOnly = pathOnly.split('?')[0];
  // 统一成 /api/storage/athlete-avatars/object/<key> 结构（后端 objectKey 要求 object 段）
  pathOnly = pathOnly.replace(/^athlete-avatars\/object\//, '');
  pathOnly = pathOnly.replace(/^athlete-avatars\//, '');
  // 图片必须走真实后端域名：WorkBuddy 代理只转发 data/auth，/api/storage/* 会返回 404 HTML，
  // 导致 <image> 静默失败变成空白圆。项目域名已备案并加入微信白名单，因此固定用首选直连域名。
  const base = CANDIDATE_BASE_URLS[0];
  const token = getToken();
  const params = [];
  if (token) params.push('token=' + encodeURIComponent(token));
  return base + '/api/storage/athlete-avatars/object/' + pathOnly + (params.length ? '?' + params.join('&') : '');
}

/**
 * 上传图片到私有 R2（对齐后端 storage PUT：raw bytes + image/* Content-Type）。
 * wx.uploadFile 走 multipart，后端不认；必须读取文件二进制后用 wx.request PUT。
 * 返回 { data, error, status }。
 */
function uploadImage(objectPath, filePath) {
  const base = currentBaseUrl();
  const viaProxy = base === PROXY_BASE_URL;
  let normalized = objectPath.replace(/^\/+/, '').replace(/^athlete-avatars\/object\//, '').replace(/^athlete-avatars\//, '');
  let url = base + '/api/storage/athlete-avatars/object/' + normalized;
  if (viaProxy) url += (url.indexOf('?') >= 0 ? '&' : '?') + 'sharecode=' + PROXY_SHARE_CODE;
  const header = {
    'X-Client': 'miniprogram',
    'X-RJ-Portal': 'club',
  };
  const token = getToken();
  if (token) {
    if (viaProxy) header['x-rj-authorization'] = token;
    else header.Authorization = 'Bearer ' + token;
  }
  return new Promise(function (resolve) {
    try {
      const fileBytes = wx.getFileSystemManager().readFileSync(filePath);
      header['Content-Type'] = guessImageMime(filePath);
      wx.request({
        url: url,
        method: 'PUT',
        header: header,
        data: fileBytes,
        timeout: TIMEOUT_MS,
        success: function (res) {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ data: res.data, error: null, status: res.statusCode });
          } else {
            const err = (res.data && res.data.error) || {};
            resolve({
              data: null,
              error: { message: err.message || '上传失败（' + res.statusCode + '）', code: err.code || 'HTTP_' + res.statusCode, status: res.statusCode },
              status: res.statusCode,
            });
          }
        },
        fail: function (err) {
          resolve({ data: null, error: { message: friendlyNetworkMessage(err), code: 'NETWORK_ERROR', status: 0 }, status: 0 });
        },
      });
    } catch (e) {
      resolve({ data: null, error: { message: '读取照片文件失败', code: 'READ_FILE_ERROR', status: 0 }, status: 0 });
    }
  });
}

function guessImageMime(filePath) {
  const lower = String(filePath).toLowerCase();
  if (lower.indexOf('.png') >= 0) return 'image/png';
  if (lower.indexOf('.webp') >= 0) return 'image/webp';
  if (lower.indexOf('.gif') >= 0) return 'image/gif';
  if (lower.indexOf('.avif') >= 0) return 'image/avif';
  return 'image/jpeg';
}

module.exports = {
  BASE_URL: currentBaseUrl,
  API_BASE: currentBaseUrl() + '/api',
  CANDIDATE_BASE_URLS: CANDIDATE_BASE_URLS,
  PROXY_BASE_URL: PROXY_BASE_URL,
  ALL_CANDIDATE_BASE_URLS: allCandidates(),
  resolveBaseUrl: resolveBaseUrl,
  currentBaseUrl: currentBaseUrl,
  request: request,
  downloadBinary: downloadBinary,
  mediaUrl: mediaUrl,
  uploadImage: uploadImage,
  query: query,
  login: login,
  registerClub: registerClub,
  changePassword: changePassword,
  logout: logout,
  uploadFile: uploadFile,
  getToken: getToken,
  setToken: setToken,
  clearAuth: clearAuth,
  getStoredUser: getStoredUser,
  setStoredUser: setStoredUser,
};
