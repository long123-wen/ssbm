/**
 * 从 Web 端 src/lib/presets.ts 生成小程序端 miniprogram/utils/presets.js
 *
 * 目的：预设组别/项目数据量大且经常调整，手抄到小程序必然不同步。
 * 这里用 TypeScript 编译器直接转译，保证两端永远一致且不会有人为转写错误。
 *
 * presets.ts 本身零 import，完全自包含，可独立转译。
 *
 * 用法：node scripts/gen-miniprogram-presets.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const ROOT = process.cwd();
const SRC = `${ROOT}/src/lib/presets.ts`;
const OUT = `${ROOT}/miniprogram/utils/presets.js`;

const source = readFileSync(SRC, 'utf8');

// TypeScript 官方转译：保留 ES5 兼容输出，剥掉类型
const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2017,
    module: ts.ModuleKind.CommonJS,
    removeComments: false,
    esModuleInterop: true,
  },
  fileName: 'presets.ts',
}).outputText;

// 转译产物是 CommonJS，直接可 require；补一个 CommonJS 导出说明头
const out = `/**
 * 本文件由 scripts/gen-miniprogram-presets.mjs 自动生成，请勿手工修改。
 * 数据来源：src/lib/presets.ts（Web 端），用 TypeScript 编译器转译，确保两端预设完全一致。
 */
${transpiled}`;

writeFileSync(OUT, out, 'utf8');
console.log('[gen-miniprogram-presets] 已生成 miniprogram/utils/presets.js');
