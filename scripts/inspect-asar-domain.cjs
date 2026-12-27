/**
 * 在 WorkBuddy app.asar 中定位小程序应用创建时是否预留域名。
 * 仅用于排查「小程序服务器域名未放行」的问题。
 */
const fs = require('fs');
const path = require('path');

const ASAR = 'E:/Workbuddy/versions/5.12.3/resources/app.asar';
const s = fs.readFileSync(ASAR).toString('latin1');

function decode(str) {
  return str.replace(/\\u([0-9a-fA-F]{4})/g, (m, g) => String.fromCharCode(parseInt(g, 16)));
}
function clean(str) {
  return decode(str).replace(/[^\x20-\u9fa5\n]/g, ' ');
}

const needles = [
  'appType:`miniprogram`',
  'miniprogramAppOnly',
  'reservedDomain',
  'createApplication({name:',
];

for (const n of needles) {
  let idx = s.indexOf(n);
  let shown = 0;
  while (idx >= 0 && shown < 2) {
    const ctx = clean(s.slice(Math.max(0, idx - 700), idx + 500));
    console.log('=== ' + n + ' @' + idx + ' ===');
    console.log(ctx);
    console.log('');
    idx = s.indexOf(n, idx + 1);
    shown++;
  }
}
