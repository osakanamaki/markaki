#!/usr/bin/env node
// Markaki のコマンドラインツール。
//
//   markaki lint [ファイル...] [--preset recommended|strict] [--format text|json] [--fix] [--no-front-matter-config]
//
// ファイルを指定しないときは、標準入力から読む。
// 終了コード：0 は問題なし（warning だけを含む）、1 は error あり、2 は実行できなかったとき（引数の誤りなど）。
//
// 引数は node:util の parseArgs で読む（実行時の依存パッケージは持たない）。

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isatty } from 'node:tty';
import { parseArgs } from 'node:util';
import { LintConfigError, fix, lint } from './src/index.js';

const EXIT_OK = 0;
const EXIT_LINT_ERROR = 1;
const EXIT_CANNOT_RUN = 2;

/** parseArgs が、引数の誤りのときに投げる例外のコード。 */
const PARSE_ARGS_ERROR_CODES = ['ERR_PARSE_ARGS_UNKNOWN_OPTION', 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE', 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL'];

const USAGE = `使い方：markaki lint [ファイル...] [オプション]

Markakiの文章を検査します。ファイルを指定しないときは、標準入力から読みます。

オプション：
  --preset <名前>             recommended（既定）か strict。AIに書かせた文章は strict で検査する
  --format <形式>             text（既定）か json
  --fix                       直せるものを直す。ファイルは上書きし、標準入力なら直した文章を標準出力に出す
  --no-front-matter-config    front matter の設定（markaki-lint.〜）を無視する
  -h, --help                  この説明を出す

終了コード：0 は問題なし（warning だけを含む）、1 は error あり、2 は実行できなかったとき`;

const OPTIONS = {
  preset: { type: 'string' },
  format: { type: 'string', default: 'text' },
  fix: { type: 'boolean', default: false },
  'no-front-matter-config': { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

/** 実行できなかったことを表す例外（終了コード2）。 */
class UsageError extends Error {}

/**
 * コマンドを実行し、終了コードを返す。
 * @param {string[]} args コマンドの引数（node とスクリプトの名前を除く）
 * @param {{ stdout: (text: string) => void, stderr: (text: string) => void, readStdin: () => Promise<string> }} io
 * @returns {Promise<number>}
 */
async function run(args, io) {
  try {
    return await runCommand(args, io);
  } catch (error) {
    // 使い方の誤り（引数・設定・読み書きできないファイル）は、メッセージだけを出す
    if (error instanceof UsageError || error instanceof LintConfigError || PARSE_ARGS_ERROR_CODES.includes(error.code)) {
      io.stderr(`markaki: ${error.message}\n`);
      return EXIT_CANNOT_RUN;
    }
    // それ以外はリンターの不具合なので、原因を追えるようスタックトレースを出す
    io.stderr(`markaki: 内部エラーが起きました。不具合の可能性があります。\n${error.stack ?? error}\n`);
    return EXIT_CANNOT_RUN;
  }
}

async function runCommand(args, io) {
  const { values, positionals } = parseArgs({ args, options: OPTIONS, allowPositionals: true });
  if (values.help) {
    io.stdout(USAGE + '\n');
    return EXIT_OK;
  }
  const [command, ...files] = positionals;
  if (command !== 'lint') {
    throw new UsageError(command === undefined ? 'コマンドを指定してください。\n\n' + USAGE : `知らないコマンドです：${command}\n\n${USAGE}`);
  }
  if (!['text', 'json'].includes(values.format)) {
    throw new UsageError(`知らない形式です：${values.format}（text か json）`);
  }

  const options = { useFrontMatterConfig: !values['no-front-matter-config'] };
  if (values.preset !== undefined) {
    options.preset = values.preset;
  }

  const inputs = files.length === 0 ? [{ name: '<stdin>', text: await io.readStdin(), isStdin: true }] : uniqueFiles(files).map(readInputFile);
  // すべての入力を検査し終えてから、まとめて書き込む（途中の入力で失敗したときに、一部のファイルだけが書き換わらないように）
  const reports = inputs.map((input) => checkInput(input, options, values.fix));
  writeFixedFiles(reports.filter((report) => report.fixed && !report.isStdin));

  // 標準入力を直したときは、直した文章を標準出力に出す。検査結果は（text 形式なら）標準エラー出力に出す
  const fixedStdin = reports.find((report) => report.isStdin && values.fix);
  if (values.format === 'json') {
    io.stdout(JSON.stringify(reports.map(toJsonReport), null, 2) + '\n');
  } else if (fixedStdin !== undefined) {
    io.stdout(fixedStdin.output);
    io.stderr(formatText(reports));
  } else {
    io.stdout(formatText(reports));
  }

  const hasError = reports.some((report) => report.diagnostics.some((diagnostic) => diagnostic.severity === 'error'));
  return hasError ? EXIT_LINT_ERROR : EXIT_OK;
}

/**
 * 同じファイルの重複を除く（「a.txt」と「./a.txt」のような別の書き方も、同じファイルとして扱う）。名前は先に指定したほうを使う。
 * @param {string[]} files
 * @returns {string[]}
 */
function uniqueFiles(files) {
  const nameByPath = new Map();
  for (const name of files) {
    const path = resolve(name);
    if (!nameByPath.has(path)) {
      nameByPath.set(path, name);
    }
  }
  return [...nameByPath.values()];
}

/** ファイルを読む。読めなければ UsageError にする。 */
function readInputFile(name) {
  try {
    return { name, text: readFileSync(name, 'utf8'), isStdin: false };
  } catch (error) {
    throw new UsageError(`ファイルを読めません：${name}（${error.code ?? error.message}）`);
  }
}

/**
 * 直した文章を、それぞれのファイルに書き込む。
 * 書き込めないファイルがあれば、残りのファイルには書き込まずに UsageError にする。先に書き込んだファイルは名前を知らせる。
 * @param {{ name: string, output: string }[]} reports
 */
function writeFixedFiles(reports) {
  const writtenNames = [];
  for (const report of reports) {
    try {
      writeFileSync(report.name, report.output, 'utf8');
    } catch (error) {
      const written = writtenNames.length === 0 ? '' : `\n次のファイルは、すでに直しました：${writtenNames.join('、')}`;
      throw new UsageError(`ファイルに書き込めません：${report.name}（${error.code ?? error.message}）${written}`);
    }
    writtenNames.push(report.name);
  }
}

/**
 * 1つの入力を検査する（--fix なら、直した文章も作る。ファイルにはまだ書き込まない）。
 * @returns {{ name: string, isStdin: boolean, fixed: boolean, output: string, diagnostics: object[], frontMatterConfig: object }}
 */
function checkInput(input, options, shouldFix) {
  if (!shouldFix) {
    const result = lint(input.text, options);
    return { name: input.name, isStdin: input.isStdin, fixed: false, output: input.text, ...result };
  }
  const result = fix(input.text, options);
  return { name: input.name, isStdin: input.isStdin, fixed: result.fixed, output: result.text, diagnostics: result.diagnostics, frontMatterConfig: result.frontMatterConfig };
}

/** JSON で出す形。標準入力を直したときだけ、直した文章（output）を含める。 */
function toJsonReport(report) {
  const json = { file: report.name, diagnostics: report.diagnostics, frontMatterConfig: report.frontMatterConfig };
  if (report.fixed || report.isStdin) {
    json.fixed = report.fixed;
  }
  if (report.isStdin && report.fixed) {
    json.output = report.output;
  }
  return json;
}

/**
 * 人間とAIが読む text 形式。問題がなければ何も出さない。
 *   ファイル:行:桁  深刻度  メッセージ  (ルール)
 */
function formatText(reports) {
  const lines = [];
  let errorCount = 0;
  let warningCount = 0;
  for (const report of reports) {
    if (report.fixed) {
      lines.push(`${report.name}: 直しました`);
    }
    for (const entry of report.frontMatterConfig.invalid) {
      lines.push(`${report.name}:${entry.line}:1  warning  front matter の設定を読めないため無視しました：${entry.text}`);
    }
    if (report.frontMatterConfig.disabled.length > 0) {
      lines.push(`${report.name}: front matter で off にしています：${report.frontMatterConfig.disabled.join('、')}`);
    }
    for (const diagnostic of report.diagnostics) {
      lines.push(`${report.name}:${diagnostic.line}:${diagnostic.column}  ${diagnostic.severity}  ${diagnostic.message}  (${diagnostic.rule})`);
      if (diagnostic.severity === 'error') {
        errorCount += 1;
      } else {
        warningCount += 1;
      }
    }
  }
  if (errorCount + warningCount > 0) {
    lines.push(`${errorCount + warningCount}件（error ${errorCount}件、warning ${warningCount}件）`);
  }
  return lines.length === 0 ? '' : lines.join('\n') + '\n';
}

/**
 * 標準入力をすべて読む。
 * - 端末につながっている（何も渡されていない）ときは、使い方の誤りにする。空の文章として「問題なし」にはしない。
 * - readFileSync(0) は使わない。パイプのデータがまだ届いていないときに EAGAIN で失敗することがあるため、
 *   ストリームで終わりまで待って読む。
 * @returns {Promise<string>}
 */
async function readStdin() {
  if (isatty(0)) {
    throw new UsageError('検査するファイルを指定するか、標準入力に文章を渡してください。\n\n' + USAGE);
  }
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  // 文字の途中で分かれて届くことがあるので、すべてつないでから文字列にする
  return Buffer.concat(chunks).toString('utf8');
}

process.exitCode = await run(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  readStdin,
});
