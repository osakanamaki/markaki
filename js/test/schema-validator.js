// テストで使う、小さな JSON Schema の検証（tests/case.schema.json、tests/lint.schema.json のため）。
//
// 実行時の依存パッケージを持たないため、JSON Schema の検証器は使わず、
// スキーマで使っているキーワードだけを読む小さな検証をここに書く。
// スキーマに知らないキーワードが足されたら、検証が黙って甘くならないよう失敗させる。

import assert from 'node:assert/strict';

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
 * @param {object} rootSchema $defs を持つ、スキーマ全体
 */
function resolveReference(schema, rootSchema) {
  if (schema.$ref === undefined) {
    return schema;
  }
  const prefix = '#/$defs/';
  assert.ok(schema.$ref.startsWith(prefix), `読めない参照です：${schema.$ref}`);
  const definition = rootSchema.$defs[schema.$ref.slice(prefix.length)];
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
    case 'boolean':
      return typeof value === 'boolean';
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
 * @param {object} [rootSchema] $defs を持つ、スキーマ全体（省略時は rawSchema）
 */
export function validate(value, rawSchema, path, errors, rootSchema = rawSchema) {
  const schema = resolveReference(rawSchema, rootSchema);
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
        validate(propertyValue, schema.properties[name], `${path}.${name}`, errors, rootSchema);
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}：知らないフィールド ${name} があります`);
      }
    }
  }
  if (schema.items !== undefined) {
    value.forEach((item, index) => validate(item, schema.items, `${path}[${index}]`, errors, rootSchema));
  }
}
