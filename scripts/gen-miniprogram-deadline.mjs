/**
 * 从 Web 端 src/lib/deadline.ts 生成小程序端 miniprogram/utils/deadline.js
 *
 * 用法：node scripts/gen-miniprogram-deadline.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const ROOT = process.cwd();
const source = readFileSync(`${ROOT}/src/lib/deadline.ts`, 'utf8');

const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2017,
    module: ts.ModuleKind.CommonJS,
    removeComments: false,
    esModuleInterop: true,
  },
  fileName: 'deadline.ts',
}).outputText;

const out = `/**
 * 本文件由 scripts/gen-miniprogram-deadline.mjs 自动生成，请勿手工修改。
 * 数据来源：src/lib/deadline.ts（Web 端），用 TypeScript 编译器转译。
 */
${transpiled}`;

writeFileSync(`${ROOT}/miniprogram/utils/deadline.js`, out, 'utf8');
console.log('[gen-miniprogram-deadline] 已生成 miniprogram/utils/deadline.js');
