// コマンドラインツール（js/cli.js）を、実際に子プロセスとして起動して確かめる。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli.js');

/**
 * CLIを起動する。
 * @param {string[]} args
 * @param {string} [input] 標準入力に渡す文字列
 */
function runCli(args, input = '') {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], { input, encoding: 'utf8' });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** 一時ディレクトリにファイルを作り、テストの後に消す。 */
function withTempFile(content, callback) {
  const directory = mkdtempSync(join(tmpdir(), 'markaki-cli-'));
  const filePath = join(directory, '文書.kaki.txt');
  writeFileSync(filePath, content, 'utf8');
  try {
    callback(filePath);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('問題がなければ、何も出さずに終了コード0', () => {
  const result = runCli(['lint'], '■見出し\n・りんご\n');
  assert.equal(result.code, 0);
  assert.equal(result.stdout, '');
});

test('error があれば終了コード1。ファイル:行:桁・深刻度・ルール名を出す', () => {
  const result = runCli(['lint'], 'あ\n(1)い\n');
  assert.equal(result.code, 1);
  assert.match(result.stdout, /^<stdin>:2:1 {2}error {2}.+ {2}\(halfwidth-paren-number\)$/m);
  assert.match(result.stdout, /1件（error 1件、warning 0件）/);
});

test('warning だけなら終了コード0', () => {
  const result = runCli(['lint'], '- りんご\n');
  assert.equal(result.code, 0);
  assert.match(result.stdout, /<stdin>:1:1 {2}warning .+\(md-list\)/);
});

test('--preset strict では markdown も error になる', () => {
  const result = runCli(['lint', '--preset', 'strict'], '- りんご\n');
  assert.equal(result.code, 1);
  assert.match(result.stdout, /<stdin>:1:1 {2}error .+\(md-list\)/);
});

test('--format json では、ファイルごとの検査結果を JSON で出す', () => {
  const result = runCli(['lint', '--format', 'json'], '(1)あ\n');
  assert.equal(result.code, 1);
  const reports = JSON.parse(result.stdout);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].file, '<stdin>');
  assert.deepEqual(
    reports[0].diagnostics.map((diagnostic) => [diagnostic.rule, diagnostic.category, diagnostic.severity, diagnostic.line, diagnostic.column, diagnostic.fixable]),
    [['halfwidth-paren-number', 'syntax', 'error', 1, 1, false]],
  );
  assert.ok(reports[0].diagnostics[0].message.length > 0);
});

test('標準入力を --fix すると、直した文章を標準出力に、検査結果を標準エラー出力に出す', () => {
  const result = runCli(['lint', '--fix'], '# 見出し\n- りんご\n');
  assert.equal(result.code, 0);
  assert.equal(result.stdout, '■見出し\n・りんご\n');
  assert.match(result.stderr, /<stdin>: 直しました/);
});

test('標準入力を --fix --format json すると、直した文章を output に入れる', () => {
  const result = runCli(['lint', '--fix', '--format', 'json'], '# 見出し\n');
  const reports = JSON.parse(result.stdout);
  assert.equal(reports[0].fixed, true);
  assert.equal(reports[0].output, '■見出し\n');
});

test('ファイルを --fix すると、ファイルを上書きする', () => {
  withTempFile('# 見出し\n- りんご\n', (filePath) => {
    const result = runCli(['lint', '--fix', filePath]);
    assert.equal(result.code, 0);
    assert.equal(readFileSync(filePath, 'utf8'), '■見出し\n・りんご\n');
    assert.match(result.stdout, /直しました/);
  });
});

test('ファイルを --fix しても、改行（CRLF）とBOMは元のまま', () => {
  withTempFile('\uFEFF今日は 晴れ\r\n- あ\r\n', (filePath) => {
    const result = runCli(['lint', '--preset', 'strict', '--fix', filePath]);
    assert.equal(result.code, 0);
    assert.equal(readFileSync(filePath, 'utf8'), '\uFEFF今日は晴れ\r\n・あ\r\n');
  });
});

test('syntax の指摘があると、--fix してもファイルを変えない', () => {
  withTempFile('- りんご\n(1)あ\n', (filePath) => {
    const result = runCli(['lint', '--fix', filePath]);
    assert.equal(result.code, 1);
    assert.equal(readFileSync(filePath, 'utf8'), '- りんご\n(1)あ\n');
  });
});

test('ファイルを複数渡せる', () => {
  withTempFile('(1)あ\n', (filePath) => {
    const result = runCli(['lint', filePath, filePath]);
    assert.equal(result.code, 1);
    assert.equal(result.stdout.match(/halfwidth-paren-number/g).length, 2);
  });
});

test('front matter で off にしたものを知らせる。--no-front-matter-config で設定を無視する', () => {
  const text = '---\nmarkaki-lint.syntax: off\n---\n(1)あ\n';
  const applied = runCli(['lint'], text);
  assert.equal(applied.code, 0);
  assert.match(applied.stdout, /front matter で off にしています：syntax/);

  const ignored = runCli(['lint', '--no-front-matter-config'], text);
  assert.equal(ignored.code, 1);
  assert.match(ignored.stdout, /halfwidth-paren-number/);
});

test('issue #17 の「AIがよくやるミス」の例を、strict で指摘する', () => {
  const text = ['- 項目', '**太字**', '#見出し', '---', '１)あ', '1)あ', '===', '这是说明', '今日は 晴れです', 'Markdown の弱点'].join('\n') + '\n';
  const result = runCli(['lint', '--preset', 'strict', '--format', 'json'], text);
  const rules = new Set(JSON.parse(result.stdout)[0].diagnostics.map((diagnostic) => diagnostic.rule));
  for (const rule of ['md-list', 'md-strong', 'marker-without-space', 'md-rule', 'mixed-width-marker', 'halfwidth-rule', 'ja-non-japanese-kanji', 'ja-space-between-ja', 'ja-space-ja-alnum']) {
    assert.ok(rules.has(rule), `${rule} が出ていません`);
  }
  assert.equal(result.code, 1);
});

test('実行できないときは終了コード2', () => {
  assert.equal(runCli([]).code, 2);
  assert.equal(runCli(['format']).code, 2);
  assert.equal(runCli(['lint', '--bogus']).code, 2);
  assert.equal(runCli(['lint', '--preset', 'loose']).code, 2);
  assert.equal(runCli(['lint', '--format', 'xml']).code, 2);
  const missing = runCli(['lint', 'no-such-file.kaki']);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /ファイルを読めません/);
});

test('--help は使い方を出して終了コード0', () => {
  const result = runCli(['--help']);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /使い方：markaki lint/);
});
