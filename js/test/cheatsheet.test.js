// プレイグラウンドの早見表（playground/cheatsheet.js）の各例が、
// 往復変換で元に戻ることを確かめる（tests/cases の direction: both と同じ考え方）。
// 変換器を直したときに、早見表が古くならないようにするため。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHEATSHEET_ENTRIES, buildCheatsheetRows } from '../../playground/cheatsheet.js';
import { toMarkaki } from '../src/index.js';

test('早見表に例が1つ以上ある', () => {
  assert.ok(CHEATSHEET_ENTRIES.length > 0);
});

for (const row of buildCheatsheetRows()) {
  test(`早見表「${row.label}」：Markdownに変換して戻すと元の例になる`, () => {
    assert.equal(toMarkaki(row.markdown), row.markaki);
  });

  test(`早見表「${row.label}」：Markdown列が例と同じではない（記法として変換されている）`, () => {
    assert.notEqual(row.markdown, row.markaki);
  });
}
