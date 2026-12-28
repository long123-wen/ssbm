/**
 * 个人报名通道（无需单位账号）—— 对标 Web 端 src/lib/individualRegistration.ts
 *
 * 复用后端同一套匿名接口：
 *  - GET  /api/individual/config   一体开关（默认开启）
 *  - POST /api/individual/photo    压缩后的 base64 照片写入私有 R2
 *  - POST /api/individual/register 个人信息 + 两张照片 + 个人项目提交
 *  - POST /api/individual/query    身份证号 + 手机号查询本人报名结果
 *
 * 所有请求均 skipAuth，避免带上单位账号 token 造成语义混淆。
 */
const api = require('./api.js');
const errMsg = require('./errorMessages.js');

const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
// 服务端 /individual/photo 的 JSON 请求体上限为 3 MB，base64 会放大约 4/3，
// 因此客户端把压缩后二进制控制在 2 MB 内，留出充足余量。
const MAX_COMPRESSED_BYTES = 2 * 1024 * 1024;
const ID_CARD_RE = /^\d{17}[\dXx]$/;

/** 读取个人报名一体开关；读取失败按关闭处理（与 Web 端 ClubLogin 一致，避免关闭态闪现入口） */
function getChannelEnabled() {
  return api.request('/individual/config', { method: 'GET', skipAuth: true }).then(function (res) {
    if (res.error) return { enabled: false, error: res.error };
    return { enabled: !!(res.data && res.data.enabled === true), error: null };
  });
}

function promisifyWx(fn, options) {
  return new Promise(function (resolve, reject) {
    fn(Object.assign({}, options, {
      success: resolve,
      fail: function (err) { reject(new Error((err && err.errMsg) || '操作失败')); },
    }));
  });
}

/** 根据 base64 头部识别真实图片类型，保证与后端魔数检测一致 */
function detectContentType(base64) {
  if (/^\/9j\//.test(base64)) return 'image/jpeg';
  if (/^iVBOR/.test(base64)) return 'image/png';
  if (/^UklGR/.test(base64)) return 'image/webp';
  return '';
}

/**
 * 压缩照片并读取 base64。
 * 免冠照按 480px 宽、身份证照按 1200px 宽等比缩放；
 * wx.compressImage 不可用时回退原图，再按字节上限拦截。
 */
function preparePhoto(filePath, kind) {
  const targetWidth = kind === 'idcard' ? 1200 : 480;
  const quality = kind === 'idcard' ? 85 : 82;
  return promisifyWx(wx.getFileInfo, { filePath: filePath }).then(function (info) {
    if (info.size > MAX_SOURCE_BYTES) throw new Error('图片不能超过 10 MB');
    return promisifyWx(wx.getImageInfo, { src: filePath }).then(function (img) {
      const width = Number(img.width) || 0;
      const height = Number(img.height) || 0;
      const opts = { src: filePath, quality: quality };
      if (width > 0 && height > 0 && width > targetWidth) {
        const scale = targetWidth / width;
        opts.compressedWidth = targetWidth;
        opts.compressedHeight = Math.max(8, Math.round(height * scale));
      }
      return promisifyWx(wx.compressImage, opts).catch(function () {
        return { tempFilePath: filePath };
      });
    });
  }).then(function (compressed) {
    const finalPath = (compressed && compressed.tempFilePath) || filePath;
    let base64 = '';
    try {
      base64 = wx.getFileSystemManager().readFileSync(finalPath, 'base64');
    } catch (e) {
      throw new Error('读取照片失败，请重新选择');
    }
    const bytes = Math.floor(base64.length * 3 / 4);
    if (bytes > MAX_COMPRESSED_BYTES) throw new Error('图片压缩后仍过大，请换一张图片');
    const contentType = detectContentType(base64);
    if (!contentType) throw new Error('仅支持 JPEG / PNG / WebP 图片');
    return { base64: base64, contentType: contentType };
  });
}

/** 上传个人报名照片，返回 { url, error } */
function uploadPhoto(competitionId, kind, filePath) {
  return preparePhoto(filePath, kind).then(function (prepared) {
    return api.request('/individual/photo', {
      method: 'POST',
      skipAuth: true,
      timeout: 60000,
      data: {
        competitionId: competitionId,
        kind: kind,
        base64: prepared.base64,
        contentType: prepared.contentType,
      },
    });
  }).then(function (res) {
    if (res.error) return { url: '', error: friendlyError(res.error) };
    if (!res.data || !res.data.url) return { url: '', error: new Error('照片上传失败，请重试') };
    return { url: res.data.url, error: null };
  }).catch(function (err) {
    return { url: '', error: err instanceof Error ? err : new Error('照片上传失败') };
  });
}

/** 提交个人报名，返回 { created, registrationIds, error } */
function submitRegistration(payload) {
  return api.request('/individual/register', {
    method: 'POST',
    skipAuth: true,
    timeout: 60000,
    data: payload,
  }).then(function (res) {
    if (res.error) return { created: 0, error: friendlyError(res.error) };
    return { created: (res.data && res.data.created) || 0, registrationIds: (res.data && res.data.registrationIds) || [], error: null };
  });
}

/** 查询个人报名结果，返回 { result, error } */
function queryRegistration(idCard, phone) {
  return api.request('/individual/query', {
    method: 'POST',
    skipAuth: true,
    timeout: 60000,
    data: { idCard: String(idCard || '').trim().toUpperCase(), phone: String(phone || '').trim() },
  }).then(function (res) {
    if (res.error) return { result: null, error: friendlyError(res.error) };
    return { result: res.data, error: null };
  });
}

/** 将后端错误码翻译成中文（与 Web 端 lookupErrorMessage 同字典） */
function friendlyError(error) {
  if (!error) return new Error('操作失败，请重试');
  const message = errMsg.lookupErrorMessage(error.code, error.message || '操作失败，请重试');
  const out = new Error(message);
  out.code = error.code;
  return out;
}

/** 从 18 位身份证号解析出生日期与性别，与 Web 端 extractIndividualIdCardInfo 一致 */
function extractIdCardInfo(idCard) {
  if (!ID_CARD_RE.test(String(idCard || ''))) return null;
  const birthDate = idCard.slice(6, 10) + '-' + idCard.slice(10, 12) + '-' + idCard.slice(12, 14);
  const d = new Date(birthDate + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== birthDate) return null;
  const gender = Number(idCard[16]) % 2 === 1 ? 'male' : 'female';
  return { birthDate: birthDate, gender: gender };
}

module.exports = {
  getChannelEnabled: getChannelEnabled,
  uploadPhoto: uploadPhoto,
  submitRegistration: submitRegistration,
  queryRegistration: queryRegistration,
  extractIdCardInfo: extractIdCardInfo,
  friendlyError: friendlyError,
  detectContentType: detectContentType,
};
