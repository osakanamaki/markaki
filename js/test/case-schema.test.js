// 共通テストスイートのケースファイル（tests/cases/*.json）が、tests/case.schema.json に合っているかを確かめる。
// 検証の部品は schema-validator.js にある。

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from './schema-validator.js';

const TESTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests');
const CASES_DIR = join(TESTS_DIR, 'cases');
const SCHEMA = JSON.parse(readFileSync(join(TESTS_DIR, 'case.schema.json'), 'utf8'));

describe('tests/cases/*.json が case.schema.json に合う', () => {
  const fileNames = readdirSync(CASES_DIR)
    .filter((fileName) => fileName.endsWith('.json'))
    .sort();
  for (const fileName of fileNames) {
    test(fileName, () => {
      const suite = JSON.parse(readFileSync(join(CASES_DIR, fileName), 'utf8'));
      const errors = [];
      validate(suite, SCHEMA, fileName, errors);
      assert.deepEqual(errors, []);
    });
  }
});

test('スキーマに合わないケースを見つけられる', () => {
  const brokenSuite = {
    title: '壊れたケース',
    cases: [{ id: 'Upper_Case', description: 'x', direction: 'sideways', markaki: 'a', markdown: 1, extra: true }],
  };
  const errors = [];
  validate(brokenSuite, SCHEMA, 'broken', errors);
  assert.deepEqual(errors, [
    'broken.cases[0].id："Upper_Case" が ^[a-z0-9-]+$ に合いません',
    'broken.cases[0].direction："sideways" は both／toMarkdown／toMarkaki のどれでもありません',
    'broken.cases[0].markdown：型が string ではありません',
    'broken.cases[0]：知らないフィールド extra があります',
  ]);
});
