// Markakiのリンター（spec「リンター」）。
//
// - lint(text, options) : 文章を検査し、検査結果を返す
// - fix(text, options)  : 直せるものを直し、直した文章と、残った検査結果を返す
//
// 行の読み方は変換器から受け取る（document.js）。ルールはカテゴリごとのファイル（rules/）に置く。

import { joinLines, splitLines } from '../chars.js';
import { LintConfigError, readFrontMatterSettings, resolveSeverities, validateSettings } from './config.js';
import { parseDocument } from './document.js';
import { CANONICAL_RULES } from './rules/canonical.js';
import { JA_TEXT_RULES } from './rules/ja-text.js';
import { MARKDOWN_RULES } from './rules/markdown.js';
import { SYNTAX_RULES } from './rules/syntax.js';

export { LintConfigError };

/** すべてのルール。カテゴリの順に並べる。 */
export const RULES = [...SYNTAX_RULES, ...MARKDOWN_RULES, ...CANONICAL_RULES, ...JA_TEXT_RULES];

/** fix() が直しては検査し直すのを繰り返す回数の上限（直すたびに直せるものは減るので、普通は数回で終わる）。 */
const MAX_FIX_PASSES = 10;

const RULE_NAMES = new Set(RULES.map((rule) => rule.name));

/**
 * @typedef {object} LintOptions
 * @property {string} [preset] 'recommended'（既定）| 'strict'
 * @property {Record<string, string>} [categories] カテゴリ名 → 'off' | 'warning' | 'error'
 * @property {Record<string, string>} [rules] ルール名 → 'off' | 'warning' | 'error'
 * @property {boolean} [useFrontMatterConfig] false にすると、front matter の設定を無視する（既定は true）
 */

/**
 * @typedef {object} Diagnostic
 * @property {string} rule
 * @property {string} category
 * @property {string} severity 'warning' | 'error'
 * @property {number} line   行番号（1始まり）
 * @property {number} column 桁（1始まり、コードポイント単位）
 * @property {string} message どう解釈されるかと、正しい書き方
 * @property {boolean} fixable fix() で直せるか（直し方を持つか）
 */

/**
 * @typedef {object} FrontMatterConfigReport
 * @property {boolean} applied front matter の設定を使ったか
 * @property {{ line: number, key: string, value: string }[]} entries 読めた設定
 * @property {string[]} disabled front matter で off にしたカテゴリ・ルール（applied のときだけ）
 * @property {{ line: number, text: string }[]} invalid 読めなかった設定の行
 */

/**
 * @typedef {object} LintResult
 * @property {Diagnostic[]} diagnostics 行・桁・ルール名の順に並べた検査結果
 * @property {FrontMatterConfigReport} frontMatterConfig
 */

/**
 * 文章を検査する。
 * @param {string} text Markakiの文章
 * @param {LintOptions} [options]
 * @returns {LintResult}
 */
export function lint(text, options = {}) {
  const { result } = runLint(text, options);
  return result;
}

/**
 * @typedef {object} FixResult
 * @property {string} text 直した文章（直さなかったときは元の文章）
 * @property {boolean} fixed 文章を変えたか
 * @property {Diagnostic[]} diagnostics 直した後に残った検査結果
 * @property {FrontMatterConfigReport} frontMatterConfig
 */

/**
 * 直せるものを直す（spec「リンター」の「自動修正」）。
 * - 有効なルールの検査結果のうち、直し方を持つものだけを直す。off のルールの対象や、指摘していない箇所は変えない。
 * - 直し方は、その行の記号・字下げなど、指摘した箇所だけを書き換える。直したら検査し直し、直せるものがなくなるまで繰り返す
 *   （記号を書き換えると、ほかのルールの判定が変わることがあるため）。
 * - syntax の検査結果が1つでもあれば、書いた人の意図が分からないので、何も変えない。
 *   直し方は意味を変えないので、直した後に syntax の検査結果が新しく出ることはない（テストで確かめる）。
 * - 繰り返しの上限（MAX_FIX_PASSES）に達したときは、そこまで直した文章を返す。直せずに残ったものは diagnostics に入る。
 * @param {string} text Markakiの文章
 * @param {LintOptions} [options]
 * @returns {FixResult}
 */
export function fix(text, options = {}) {
  let current = runLint(text, options);
  const hasSyntaxProblem = current.result.diagnostics.some((diagnostic) => diagnostic.category === 'syntax');
  if (hasSyntaxProblem) {
    return { text, fixed: false, ...current.result };
  }

  let fixedText = text;
  for (let pass = 0; pass < MAX_FIX_PASSES; pass++) {
    const edits = current.problems.filter((problem) => problem.fix !== undefined);
    if (edits.length === 0) {
      break;
    }
    const nextText = applyFixes(fixedText, edits);
    if (nextText === fixedText) {
      break;
    }
    fixedText = nextText;
    current = runLint(fixedText, options);
  }
  return { text: fixedText, fixed: fixedText !== text, ...current.result };
}

/**
 * 直し方を文章に当てる。
 * 同じ行の中で範囲が重なる直し方は、先のものだけを当てる（残りは検査し直した後の回で直す）。
 * 文章の改行（CRLF か LF）と先頭のBOMは、元のまま保つ（直したところ以外を変えないため）。
 * @param {string} text
 * @param {{ line: number, fix: { start: number, end: number, text: string } | { deleteLine: true } }[]} problems
 * @returns {string}
 */
function applyFixes(text, problems) {
  const { lines, endsWithNewline } = splitLines(text);

  // 行ごとに、範囲の書き換えをまとめる
  const replacementsByLine = new Map();
  const deletedLines = new Set();
  for (const problem of problems) {
    if (problem.fix.deleteLine) {
      deletedLines.add(problem.line);
      continue;
    }
    if (!replacementsByLine.has(problem.line)) {
      replacementsByLine.set(problem.line, []);
    }
    replacementsByLine.get(problem.line).push(problem.fix);
  }

  for (const [lineNumber, replacements] of replacementsByLine) {
    if (deletedLines.has(lineNumber)) {
      continue;
    }
    // 重ならないものだけを選び、後ろから当てる（前を書き換えても、後ろの位置がずれないように）
    const chosen = [];
    for (const replacement of replacements) {
      const overlaps = chosen.some((other) => replacement.start < other.end && other.start < replacement.end);
      if (!overlaps) {
        chosen.push(replacement);
      }
    }
    chosen.sort((a, b) => b.start - a.start);
    let line = lines[lineNumber - 1];
    for (const replacement of chosen) {
      line = line.slice(0, replacement.start) + replacement.text + line.slice(replacement.end);
    }
    lines[lineNumber - 1] = line;
  }

  const keptLines = lines.filter((_, index) => !deletedLines.has(index + 1));
  return restoreTextFormat(joinLines(keptLines, endsWithNewline), text);
}

/**
 * splitLines が LF にそろえ、BOMを取り除いた文章を、元の文章の改行とBOMに戻す。
 * 改行は、元の文章に CRLF が1つでもあれば CRLF にする（Windows のメモ帳などで保存したファイル）。
 * @param {string} normalized LF で、BOMのない文章
 * @param {string} original 元の文章
 */
function restoreTextFormat(normalized, original) {
  let result = normalized;
  if (original.includes('\r\n')) {
    result = result.replace(/\n/g, '\r\n');
  }
  if (original.startsWith('\uFEFF')) {
    result = '\uFEFF' + result;
  }
  return result;
}

/**
 * 検査の本体。fix() が直し方を使うため、検査結果と一緒に、直し方を含む問題の一覧も返す。
 * @param {string} text
 * @param {LintOptions} options
 * @returns {{ result: LintResult, problems: { line: number, fix?: object }[] }}
 */
function runLint(text, options) {
  const argumentSettings = { preset: options.preset, categories: options.categories, rules: options.rules };
  validateSettings(argumentSettings, RULE_NAMES);

  const document = parseDocument(text);
  const frontMatter = readFrontMatterSettings(document.frontMatterLines ?? [], 2, RULE_NAMES);
  const applied = options.useFrontMatterConfig !== false;

  const layers = applied ? [argumentSettings, frontMatter.settings] : [argumentSettings];
  const severities = resolveSeverities(RULES, layers);

  // off のルールは検査しないので、その直し方も集まらない（fix() は有効なルールの対象だけを直す）
  const diagnostics = [];
  const problems = [];
  for (const rule of RULES) {
    const severity = severities.get(rule.name);
    if (severity === 'off') {
      continue;
    }
    rule.check(document, (problem) => {
      problems.push(problem);
      diagnostics.push({
        rule: rule.name,
        category: rule.category,
        severity,
        line: problem.line,
        column: problem.column,
        message: problem.message,
        fixable: problem.fix !== undefined,
      });
    });
  }
  diagnostics.sort(compareDiagnostics);

  const result = {
    diagnostics,
    frontMatterConfig: {
      applied,
      entries: frontMatter.entries,
      disabled: applied ? frontMatter.entries.filter((entry) => entry.value === 'off').map((entry) => entry.key) : [],
      invalid: frontMatter.invalid,
    },
  };
  return { result, problems };
}

/** 検査結果を、行・桁・ルール名の順に並べる。 */
function compareDiagnostics(a, b) {
  if (a.line !== b.line) {
    return a.line - b.line;
  }
  if (a.column !== b.column) {
    return a.column - b.column;
  }
  return a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0;
}
