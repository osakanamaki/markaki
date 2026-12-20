// リンターの共通テストスイート（tests/lint/*.json）をJS版のリンターで実行する。
// 形式は tests/README.md の「リンターのテストケース」を参照。

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lint } from '../src/index.js';

const LINT_CASES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests', 'lint');

/** 検査結果のうち、ケースで比べる項目だけを取り出す（message は比べない）。 */
function pickComparedFields(diagnostic) {
  return { rule: diagnostic.rule, severity: diagnostic.severity, line: diagnostic.line, column: diagnostic.column };
}

const fileNames = readdirSync(LINT_CASES_DIR)
  .filter((fileName) => fileName.endsWith('.json'))
  .sort();
const seenIds = new Set();

for (const fileName of fileNames) {
  const suite = JSON.parse(readFileSync(join(LINT_CASES_DIR, fileName), 'utf8'));

  describe(`lint/${fileName}（${suite.title}）`, () => {
    for (const testCase of suite.cases) {
      assert.ok(!seenIds.has(testCase.id), `${testCase.id}: id が重複しています`);
      seenIds.add(testCase.id);

      test(`${testCase.id}（${testCase.description}）`, () => {
        const result = lint(testCase.markaki, testCase.options ?? {});
        assert.deepEqual(result.diagnostics.map(pickComparedFields), testCase.diagnostics);

        if (testCase.frontMatterConfig !== undefined) {
          assert.deepEqual(
            {
              applied: result.frontMatterConfig.applied,
              disabled: result.frontMatterConfig.disabled,
              invalid: result.frontMatterConfig.invalid.map((entry) => entry.line),
            },
            testCase.frontMatterConfig,
          );
        }
      });
    }
  });
}

test('検査結果には、どう解釈されるかを説明するメッセージが付く', () => {
  for (const fileName of fileNames) {
    const suite = JSON.parse(readFileSync(join(LINT_CASES_DIR, fileName), 'utf8'));
    for (const testCase of suite.cases) {
      for (const diagnostic of lint(testCase.markaki, testCase.options ?? {}).diagnostics) {
        assert.ok(diagnostic.message.length > 0, `${testCase.id}: ${diagnostic.rule} のメッセージが空です`);
      }
    }
  }
});

test('spec と README のサンプル（tests/cases/sample.json）は、strict でも指摘がない', () => {
  const sampleSuite = JSON.parse(readFileSync(join(LINT_CASES_DIR, '..', 'cases', 'sample.json'), 'utf8'));
  for (const testCase of sampleSuite.cases) {
    assert.deepEqual(lint(testCase.markaki, { preset: 'strict' }).diagnostics, [], testCase.id);
  }
});

test('引数の設定が誤っていれば、例外を投げる', () => {
  assert.throws(() => lint('あ', { preset: 'loose' }), TypeError);
  assert.throws(() => lint('あ', { categories: { style: 'error' } }), TypeError);
  assert.throws(() => lint('あ', { rules: { 'no-such-rule': 'error' } }), TypeError);
  assert.throws(() => lint('あ', { rules: { 'tab-indent': 'on' } }), TypeError);
});
