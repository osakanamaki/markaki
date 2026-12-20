// リンターの共通テストスイート（tests/lint/*.json）をJS版のリンターで実行する。
// 形式は tests/README.md の「リンターのテストケース」を参照。

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LintConfigError, fix, lint, toMarkdown } from '../src/index.js';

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

test('自動修正できるかはカテゴリで決まる（syntax は直さず、markdown と canonical はすべて直せる）', () => {
  for (const fileName of fileNames) {
    const suite = JSON.parse(readFileSync(join(LINT_CASES_DIR, fileName), 'utf8'));
    for (const testCase of suite.cases) {
      for (const diagnostic of lint(testCase.markaki, caseOptions(suite, testCase)).diagnostics) {
        if (diagnostic.category === 'syntax') {
          assert.equal(diagnostic.fixable, false, `${testCase.id}: ${diagnostic.rule}`);
        }
        if (diagnostic.category === 'markdown' || diagnostic.category === 'canonical') {
          assert.equal(diagnostic.fixable, true, `${testCase.id}: ${diagnostic.rule}`);
        }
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
  assert.throws(() => lint('あ', { preset: 'loose' }), LintConfigError);
  assert.throws(() => lint('あ', { categories: { style: 'error' } }), LintConfigError);
  assert.throws(() => lint('あ', { rules: { 'no-such-rule': 'error' } }), LintConfigError);
  assert.throws(() => lint('あ', { rules: { 'tab-indent': 'on' } }), LintConfigError);
});

test('fix() は syntax の指摘があると、文章を変えない', () => {
  const text = '- a\n1)b';
  const result = fix(text, { preset: 'strict' });
  assert.equal(result.text, text);
  assert.equal(result.fixed, false);
  assert.ok(result.diagnostics.some((diagnostic) => diagnostic.rule === 'marker-without-space'));
});

test('fix() は off にしたルールの対象を直さない（引数・front matter）', () => {
  const byOptions = fix('**太字**\n- りんご', { rules: { 'md-strong': 'off' } });
  assert.equal(byOptions.text, '**太字**\n・りんご');

  const byFrontMatter = fix('---\nmarkaki-lint.md-strong: off\n---\n**太字**\n- りんご');
  assert.equal(byFrontMatter.text, '---\nmarkaki-lint.md-strong: off\n---\n**太字**\n・りんご');
});

test('fix() は既定の recommended では canonical（off）の対象を直さない', () => {
  const text = '①りんご\n＝＝＝\n・ みかん';
  const result = fix(text);
  assert.equal(result.text, text);
  assert.equal(result.fixed, false);
});

test('fix() は文章の改行（CRLF）と先頭のBOMを元のまま保つ', () => {
  const result = fix('\uFEFF# 見出し\r\n- りんご\r\n', { preset: 'strict' });
  assert.equal(result.text, '\uFEFF■見出し\r\n・りんご\r\n');
});

test('fix() は検査結果がなければ、文章を1字も変えない', () => {
  // 字下げした「■」は見出しではなく本文。往復変換では「■」がコードで囲まれてしまうが、fix() は往復変換をしない
  const text = '本文\n　■見出しではない';
  const result = fix(text, { preset: 'strict' });
  assert.equal(result.text, text);
  assert.equal(result.fixed, false);
});

// 変換器の共通テストスイートの Markaki の文章（入力として受け付ける書き方を多く含む）で、fix() の性質を確かめる。
// - markdown と canonical の指摘が残らず、syntax の指摘が新しく出ない（検出と直し方がずれていない、繰り返しの上限に達しない）
// - Markdownに変換した結果が変わらない（直しても意味が変わらない）
// - もう一度 fix() しても変わらない（冪等）
// ja-text は本文の字を変える（意味の変わる直し方を含む）ため、ここでは off にする。
test('fix() は指摘を残さず、意味を変えず、冪等である（tests/cases の Markaki の文章）', () => {
  const casesDir = join(LINT_CASES_DIR, '..', 'cases');
  const options = { preset: 'strict', categories: { 'ja-text': 'off' } };
  let checkedCount = 0;
  let fixedCount = 0;
  for (const fileName of readdirSync(casesDir).filter((name) => name.endsWith('.json'))) {
    const suite = JSON.parse(readFileSync(join(casesDir, fileName), 'utf8'));
    for (const testCase of suite.cases) {
      const result = fix(testCase.markaki, options);
      if (!result.fixed && result.diagnostics.some((diagnostic) => diagnostic.category === 'syntax')) {
        continue;
      }
      checkedCount += 1;
      if (result.fixed) {
        fixedCount += 1;
      }
      const label = `${testCase.id}: ${JSON.stringify(result.text)}`;
      const remaining = result.diagnostics.filter((diagnostic) => ['syntax', 'markdown', 'canonical'].includes(diagnostic.category));
      assert.deepEqual(remaining.map((diagnostic) => `${diagnostic.rule}@${diagnostic.line}`), [], label);
      assert.equal(toMarkdown(result.text), toMarkdown(testCase.markaki), label);
      assert.equal(fix(result.text, options).text, result.text, label);
    }
  }
  assert.ok(checkedCount > 100, `確かめた文章が少なすぎます：${checkedCount}件`);
  assert.ok(fixedCount > 30, `直した文章が少なすぎます：${fixedCount}件`);
});
