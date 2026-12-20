// リンターのテストケースファイル（tests/lint/*.json）が、tests/lint.schema.json に合っているかを確かめる。

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES } from '../src/lint/index.js';
import { validate } from './schema-validator.js';

const TESTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests');
const LINT_CASES_DIR = join(TESTS_DIR, 'lint');
const SCHEMA = JSON.parse(readFileSync(join(TESTS_DIR, 'lint.schema.json'), 'utf8'));

const fileNames = readdirSync(LINT_CASES_DIR)
  .filter((fileName) => fileName.endsWith('.json'))
  .sort();

describe('tests/lint/*.json が lint.schema.json に合う', () => {
  for (const fileName of fileNames) {
    test(fileName, () => {
      const suite = JSON.parse(readFileSync(join(LINT_CASES_DIR, fileName), 'utf8'));
      const errors = [];
      validate(suite, SCHEMA, fileName, errors);
      assert.deepEqual(errors, []);
    });
  }
});

test('すべてのルールに、検査結果が出るケースが1つ以上ある', () => {
  const coveredRules = new Set();
  for (const fileName of fileNames) {
    const suite = JSON.parse(readFileSync(join(LINT_CASES_DIR, fileName), 'utf8'));
    for (const testCase of suite.cases) {
      for (const diagnostic of testCase.diagnostics) {
        coveredRules.add(diagnostic.rule);
      }
    }
  }
  const uncovered = RULES.map((rule) => rule.name).filter((name) => !coveredRules.has(name));
  assert.deepEqual(uncovered, []);
});
