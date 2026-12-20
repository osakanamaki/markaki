// リンターの共通テストスイート（tests/lint/*.json）をJS版のリンターで実行する。
// 形式は tests/README.md の「リンターのテストケース」を参照。

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fix, lint } from '../src/index.js';

const LINT_CASES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests', 'lint');

/** ケースの設定：ファイル全体の options に、ケースの options を重ねる。 */
function caseOptions(suite, testCase) {
  return { ...(suite.options ?? {}), ...(testCase.options ?? {}) };
}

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
        const result = lint(testCase.markaki, caseOptions(suite, testCase));
        assert.deepEqual(result.diagnostics.map(pickComparedFields), testCase.diagnostics);

        if (testCase.fixed !== undefined) {
          assert.equal(fix(testCase.markaki, caseOptions(suite, testCase)).text, testCase.fixed);
        }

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
      for (const diagnostic of lint(testCase.markaki, caseOptions(suite, testCase)).diagnostics) {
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

test('fix() は syntax の指摘があると、文章を変えない', () => {
  const text = '- a\n1)b';
  const result = fix(text, { preset: 'strict' });
  assert.equal(result.text, text);
  assert.equal(result.fixed, false);
  assert.ok(result.diagnostics.some((diagnostic) => diagnostic.rule === 'marker-without-space'));
});

test('fix() は markdown と canonical が off なら、往復変換をしない', () => {
  const text = '- a';
  const result = fix(text, { categories: { markdown: 'off', canonical: 'off' } });
  assert.equal(result.text, text);
  assert.equal(result.fixed, false);
});

// 変換器の共通テストスイートの Markaki の文章（入力として受け付ける書き方を多く含む）で、
// fix() の後に markdown と canonical の指摘が残らないことを確かめる。往復変換と検出がずれていないことの確認。
test('fix() の後には、markdown と canonical の指摘が残らない（tests/cases の Markaki の文章）', () => {
  const casesDir = join(LINT_CASES_DIR, '..', 'cases');
  const strict = { preset: 'strict' };
  let checkedCount = 0;
  for (const fileName of readdirSync(casesDir).filter((name) => name.endsWith('.json'))) {
    const suite = JSON.parse(readFileSync(join(casesDir, fileName), 'utf8'));
    for (const testCase of suite.cases) {
      const result = fix(testCase.markaki, strict);
      if (!result.fixed && result.diagnostics.some((diagnostic) => diagnostic.category === 'syntax')) {
        continue;
      }
      checkedCount += 1;
      const remaining = result.diagnostics.filter((diagnostic) => ['markdown', 'canonical'].includes(diagnostic.category));
      assert.deepEqual(remaining.map((diagnostic) => `${diagnostic.rule}@${diagnostic.line}`), [], `${testCase.id}: ${JSON.stringify(result.text)}`);
    }
  }
  assert.ok(checkedCount > 100, `確かめた文章が少なすぎます：${checkedCount}件`);
});
