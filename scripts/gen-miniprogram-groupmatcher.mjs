/**
 * 从 Web 端 src/lib/groupMatcher.ts 生成小程序端 miniprogram/utils/groupMatcher.js
 *
 * groupMatcher.ts 依赖 ./presets（小程序端由 gen-miniprogram-presets.mjs 生成），
 * 因此这里转译后需要把 import 改写为 require 小程序端路径。
 *
 * 用法：node scripts/gen-miniprogram-groupmatcher.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const ROOT = process.cwd();
const SRC = `${ROOT}/src/lib/groupMatcher.ts`;
const OUT = `${ROOT}/miniprogram/utils/groupMatcher.js`;

const source = readFileSync(SRC, 'utf8');

const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2017,
    module: ts.ModuleKind.CommonJS,
    removeComments: false,
    esModuleInterop: true,
  },
  fileName: 'groupMatcher.ts',
}).outputText;

// 转译产物里 import { X } from './presets' 变成 require("./presets")
// 小程序端 presets 同样是 CommonJS，直接可用；仅需保证路径正确。
const patched = transpiled.replace(/require\("\.\/presets"\)/g, 'require("./presets")');

const out = `/**
 * 本文件由 scripts/gen-miniprogram-groupmatcher.mjs 自动生成，请勿手工修改。
 * 数据来源：src/lib/groupMatcher.ts（Web 端），用 TypeScript 编译器转译。
 * 依赖：./presets.js（由 gen-miniprogram-presets.mjs 生成）
 */
${patched}`;

writeFileSync(OUT, out, 'utf8');
console.log('[gen-miniprogram-groupmatcher] 已生成 miniprogram/utils/groupMatcher.js');
