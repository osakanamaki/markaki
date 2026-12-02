// バージョンは js/src/index.js の VERSION と package.json の version の2か所にある。
// js/src はブラウザ（プレイグラウンド）でもそのまま読み込むため、package.json を読まずに VERSION を直接持つ。
// 片方だけ更新してずれないよう、ここで一致を確かめる。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../src/index.js';

const PACKAGE_JSON_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json');

test('VERSION と package.json の version が一致する', () => {
  const packageJson = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8'));
  assert.equal(VERSION, packageJson.version);
});
