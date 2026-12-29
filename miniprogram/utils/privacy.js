/**
 * 微信小程序隐私授权状态。
 *
 * 只通过微信官方 wx.getPrivacySetting 判断是否需要用户同意隐私保护指引，
 * 不在本地伪造“已同意”状态。低版本基础库没有该接口时不阻断旧环境，
 * 由后台隐私配置和微信平台能力继续负责接口校验。
 */
function getPrivacyStatus() {
  if (typeof wx === 'undefined' || typeof wx.getPrivacySetting !== 'function') {
    return Promise.resolve({ supported: false, needAuthorization: false, privacyContractName: '' });
  }
  return new Promise((resolve) => {
    wx.getPrivacySetting({
      success: (res) => resolve({
        supported: true,
        needAuthorization: !!(res && res.needAuthorization),
        privacyContractName: (res && res.privacyContractName) || '小程序隐私保护指引',
      }),
      fail: () => resolve({
        supported: true,
        // 查询失败时不伪造“已同意”，让调用方回到登录页重新尝试。
        needAuthorization: true,
        privacyContractName: '小程序隐私保护指引',
        queryFailed: true,
      }),
    });
  });
}

function isAuthorized() {
  return getPrivacyStatus().then((status) => !status.needAuthorization);
}

function openPrivacyContract() {
  if (typeof wx !== 'undefined' && typeof wx.openPrivacyContract === 'function') {
    wx.openPrivacyContract({
      fail: () => wx.showToast({ title: '隐私指引暂时无法打开', icon: 'none' }),
    });
    return;
  }
  wx.showToast({ title: '当前微信版本不支持查看隐私指引', icon: 'none' });
}

module.exports = {
  getPrivacyStatus: getPrivacyStatus,
  isAuthorized: isAuthorized,
  openPrivacyContract: openPrivacyContract,
};
