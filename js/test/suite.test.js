// 共通テストスイート（tests/cases/*.json）をJS版の変換器で実行する。
// 形式は tests/README.md を参照。

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toMarkaki, toMarkdown } from '../src/index.js';

const CASES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests', 'cases');
const DIRECTIONS = ['both', 'toMarkdown', 'toMarkaki'];

function listCaseFiles() {
  if (!existsSync(CASES_DIR)) {
    return [];
  }
  return readdirSync(CASES_DIR)
    .filter((fileName) => fileName.endsWith('.json'))
    .sort();
}

function convertCollectingWarnings(convert, input) {
  const warnings = [];
  const output = convert(input, {
    onWarning: (warning) => warnings.push({ code: warning.code, line: warning.line }),
  });
  return { output, warnings };
}

const seenIds = new Set();

for (const fileName of listCaseFiles()) {
  const suite = JSON.parse(readFileSync(join(CASES_DIR, fileName), 'utf8'));

  describe(`${fileName}（${suite.title}）`, () => {
    for (const testCase of suite.cases) {
      assert.ok(DIRECTIONS.includes(testCase.direction), `${testCase.id}: direction が不正です`);
      assert.ok(!seenIds.has(testCase.id), `${testCase.id}: id が重複しています`);
      seenIds.add(testCase.id);

      const runsToMarkdown = testCase.direction === 'both' || testCase.direction === 'toMarkdown';
      const runsToMarkaki = testCase.direction === 'both' || testCase.direction === 'toMarkaki';

      if (runsToMarkdown) {
        test(`${testCase.id}：Markaki → Markdown（${testCase.description}）`, () => {
          const result = convertCollectingWarnings(toMarkdown, testCase.markaki);
          assert.equal(result.output, testCase.markdown);
          assert.deepEqual(result.warnings, testCase.warnings ?? []);
        });
      }

      if (runsToMarkaki) {
        test(`${testCase.id}：Markdown → Markaki（${testCase.description}）`, () => {
          const result = convertCollectingWarnings(toMarkaki, testCase.markdown);
          assert.equal(result.output, testCase.markaki);
          assert.deepEqual(result.warnings, testCase.toMarkakiWarnings ?? []);
        });
      }
    }
  });
}
