/**
 * 微信群公告（二维码 + 群名 + 展示开关）
 * 与 Web 端 src/lib/wechatGroup.ts 同源。
 */
const api = require('./api.js');
const data = require('./data.js');

/** 二维码在 R2 上的公开地址（后端对该 key 跳过会话校验） */
const WECHAT_QR_URL = api.BASE_URL + '/storage/athlete-avatars/object/wechat-group/qr.jpg';

const DEFAULT_TITLE = '德州市首届跳绳比赛通知群';

/** 读取群名与展示开关 */
function getWechatConfig() {
  return data.getWechatConfig().then(function (res) {
    if (res.error) return { data: { visible: false, title: DEFAULT_TITLE }, error: res.error };
    const cfg = res.data || {};
    return {
      data: {
        visible: cfg.wechat_group_visible !== '0',
        title: cfg.wechat_group_title || DEFAULT_TITLE,
      },
      error: null,
    };
  });
}

/** 二维码图片地址（加时间戳避免缓存） */
function wechatQrUrl() {
  return WECHAT_QR_URL + '?v=' + Date.now();
}

module.exports = {
  WECHAT_QR_URL: WECHAT_QR_URL,
  DEFAULT_TITLE: DEFAULT_TITLE,
  getWechatConfig: getWechatConfig,
  wechatQrUrl: wechatQrUrl,
};
