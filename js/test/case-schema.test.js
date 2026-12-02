// 共通テストスイートのケースファイル（tests/cases/*.json）が、tests/case.schema.json に合っているかを確かめる。
//
// 実行時の依存パッケージを持たないため、JSON Schema の検証器は使わず、
// case.schema.json で使っているキーワードだけを読む小さな検証をここに書く。
// スキーマに知らないキーワードが足されたら、検証が黙って甘くならないよう失敗させる。

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests');
const CASES_DIR = join(TESTS_DIR, 'cases');
const SCHEMA = JSON.parse(readFileSync(join(TESTS_DIR, 'case.schema.json'), 'utf8'));

/** この検証が読めるキーワード。 */
const SUPPORTED_KEYWORDS = new Set([
  '$schema',
  '$defs',
  '$ref',
  'title',
  'type',
  'required',
  'additionalProperties',
  'properties',
  'items',
  'enum',
  'pattern',
  'minimum',
]);

/**
 * 「#/$defs/名前」の形の参照を、スキーマの中の定義に置き換える。
 * @param {object} schema
 */
function resolveReference(schema) {
  if (schema.$ref === undefined) {
    return schema;
  }
  const prefix = '#/$defs/';
  assert.ok(schema.$ref.startsWith(prefix), `読めない参照です：${schema.$ref}`);
  const definition = SCHEMA.$defs[schema.$ref.slice(prefix.length)];
  assert.ok(definition !== undefined, `定義がありません：${schema.$ref}`);
  return definition;
}

/**
 * 値の型が、スキーマの type に合うかどうか。
 * @param {unknown} value
 * @param {string} type
 */
function matchesType(value, type) {
  switch (type) {
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'integer':
      return Number.isInteger(value);
    default:
      throw new Error(`読めない型です：${type}`);
  }
}

/**
 * 値をスキーマで検証し、合わない所の説明を errors に足す。
 * @param {unknown} value
 * @param {object} rawSchema
 * @param {string} path エラーの説明に使う、値の位置
 * @param {string[]} errors
 */
function validate(value, rawSchema, path, errors) {
  const schema = resolveReference(rawSchema);
  for (const keyword of Object.keys(schema)) {
    assert.ok(SUPPORTED_KEYWORDS.has(keyword), `スキーマに読めないキーワードがあります：${keyword}`);
  }

  if (schema.type !== undefined && !matchesType(value, schema.type)) {
    errors.push(`${path}：型が ${schema.type} ではありません`);
    return;
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    errors.push(`${path}：${JSON.stringify(value)} は ${schema.enum.join('／')} のどれでもありません`);
  }
  if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
    errors.push(`${path}：${JSON.stringify(value)} が ${schema.pattern} に合いません`);
  }
  if (schema.minimum !== undefined && value < schema.minimum) {
    errors.push(`${path}：${value} が ${schema.minimum} より小さいです`);
  }
  if (schema.required !== undefined) {
    for (const name of schema.required) {
      if (!Object.hasOwn(value, name)) {
        errors.push(`${path}：${name} がありません`);
      }
    }
  }
  if (schema.properties !== undefined) {
    for (const [name, propertyValue] of Object.entries(value)) {
      if (Object.hasOwn(schema.properties, name)) {
        validate(propertyValue, schema.properties[name], `${path}.${name}`, errors);
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}：知らないフィールド ${name} があります`);
      }
    }
  }
  if (schema.items !== undefined) {
    value.forEach((item, index) => validate(item, schema.items, `${path}[${index}]`, errors));
  }
}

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
