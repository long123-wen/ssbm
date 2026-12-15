/**
 * 自愿参赛安全承诺责任书（原文照录，一字不改）
 * 对齐 Web 端 src/lib/liabilityAgreement.ts。
 * 版本：2026-11-25 首次上线。若赛事方更换文本，改本文件并升级版本常量。
 */
const AGREEMENT_VERSION = '2026-11-25-v1';
const DEFAULT_AGREEMENT_TITLE = '德州市首届全民跳绳大赛';
const AGREEMENT_SUBTITLE = '自愿参赛安全承诺责任书';

function getAgreementTitle(competitionName) {
  const name = String(competitionName || '').trim();
  return name || DEFAULT_AGREEMENT_TITLE;
}

function getAgreementIntro(competitionName) {
  return '我自愿报名参加' + getAgreementTitle(competitionName) + '，并签署本责任书。对以下内容，我已认真阅读、全面理解且予以确认。';
}

const AGREEMENT_CLAUSES = [
  { no: '一', text: '本人自愿参加本次赛事活动，具有参加本次赛事活动相应的民事行为能力和民事责任能力，全面理解并同意遵守赛事活动组委会所制订的各项规程、规则、规定、要求及采取的措施。' },
  { no: '二', text: '本人明确了解参加本次赛事活动可能发生的一切风险，并同意自行承担参加本次赛事活动所可能存在的风险和责任；承诺已通过正规医疗机构进行体检，并确认自己没有任何身体不适或疾病（包括先天性心脏病、风湿性心脏病、高血压、脑血管疾病、心肌炎、其他心脏病、冠状动脉病、严重心律不齐、血糖过高或过低的糖尿病，以及其它不适合运动的疾病），能够适应于本次赛事活动，可以正常参加本次比赛。' },
  { no: '三', text: '本人授权本次赛事活动主、承办方及指定主流平面、网络媒体、自媒体平台无偿使用本人的肖像、姓名、声音、照片、视频等用于本次活动的宣传与推广。' },
  { no: '四', text: '本人将向主、承办方提供身份证件用于核实本人身份及参赛资格，保证提交的身份证件和文件资料真实有效，并承担因提供不实信息所产生的全部责任。' },
  { no: '五', text: '本人同意在参赛过程中遵守裁判、医疗人员和安保人员的要求，在未完成本次活动、身体不适及出现突发状况时主动退出本次活动，并承担因本人坚持本次活动所产生的全部责任与后果；同意接受主、承办方在本次活动期间提供的现场急救性质的医务治疗，但在医院救治等发生的相关费用由我本人承担。' },
  { no: '六', text: '本人同意主、承办方为被保险人投保人身意外险，确认已知悉并同意保险合同的相关内容。' },
];

const AGREEMENT_CONCLUSION = '本人已认真阅读全面理解以上内容，且对上述所有内容予以确认并承担相应的法律责任，本人签署此责任书纯属自愿。';

const SIGNER_ROLE_OPTIONS = [
  { value: 'leader', label: '领队' },
  { value: 'coach', label: '教练' },
  { value: 'representative', label: '单位负责人' },
];

module.exports = {
  AGREEMENT_VERSION: AGREEMENT_VERSION,
  AGREEMENT_SUBTITLE: AGREEMENT_SUBTITLE,
  getAgreementTitle: getAgreementTitle,
  getAgreementIntro: getAgreementIntro,
  AGREEMENT_CLAUSES: AGREEMENT_CLAUSES,
  AGREEMENT_CONCLUSION: AGREEMENT_CONCLUSION,
  SIGNER_ROLE_OPTIONS: SIGNER_ROLE_OPTIONS,
};
