/**
 * 从 Web 端 src/lib/errorMessages.ts 生成小程序端 miniprogram/utils/errorMessages.js
 *
 * 目的：错误提示文案必须两端一致（同一个错误码显示同一句话）。
 *
 * 用法：node scripts/gen-miniprogram-errormessages.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const ROOT = process.cwd();
const source = readFileSync(`${ROOT}/src/lib/errorMessages.ts`, 'utf8');

const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2017,
    module: ts.ModuleKind.CommonJS,
    removeComments: false,
    esModuleInterop: true,
  },
  fileName: 'errorMessages.ts',
}).outputText;

const out = `/**
 * 本文件由 scripts/gen-miniprogram-errormessages.mjs 自动生成，请勿手工修改。
 * 数据来源：src/lib/errorMessages.ts（Web 端），用 TypeScript 编译器转译。
 */
${transpiled}`;

writeFileSync(`${ROOT}/miniprogram/utils/errorMessages.js`, out, 'utf8');
console.log('[gen-miniprogram-errormessages] 已生成 miniprogram/utils/errorMessages.js');
