// Markakiのリンター（spec「リンター」）。
//
// - lint(text, options) : 文章を検査し、検査結果を返す
// - fix(text, options)  : 直せるものを直し、直した文章と、残った検査結果を返す
//
// 行の読み方は変換器から受け取る（document.js）。ルールはカテゴリごとのファイル（rules/）に置く。

import { joinLines, splitLines } from '../chars.js';
import { convertKeepingFrontMatter, findFrontMatterEnd } from '../front-matter.js';
import { markakiToMarkdown } from '../markaki-to-markdown.js';
import { markdownToMarkaki } from '../markdown-to-markaki.js';
import { readFrontMatterSettings, resolveSeverities, validateSettings } from './config.js';
import { parseDocument } from './document.js';
import { CANONICAL_RULES } from './rules/canonical.js';
import { JA_TEXT_RULES } from './rules/ja-text.js';
import { MARKDOWN_RULES } from './rules/markdown.js';
import { SYNTAX_RULES } from './rules/syntax.js';

/** すべてのルール。カテゴリの順に並べる。 */
export const RULES = [...SYNTAX_RULES, ...MARKDOWN_RULES, ...CANONICAL_RULES, ...JA_TEXT_RULES];

/** 往復変換で直すカテゴリ。 */
const ROUND_TRIP_CATEGORIES = ['markdown', 'canonical'];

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
 * @property {boolean} fixable fix() で直せるか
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
 * - markdown と canonical は、往復変換（Markaki → Markdown → Markaki）で直す。
 * - ja-text は、ルールごとに本文を置き換える（部首記号・互換漢字の置き換え、半角スペースの削除）。往復変換の後に行う。
 * - syntax の検査結果が1つでもあれば、書いた人の意図が分からないので、何も変えない。
 * @param {string} text Markakiの文章
 * @param {LintOptions} [options]
 * @returns {FixResult}
 */
export function fix(text, options = {}) {
  const before = runLint(text, options);
  const hasSyntaxProblem = before.result.diagnostics.some((diagnostic) => diagnostic.category === 'syntax');
  if (hasSyntaxProblem) {
    return { text, fixed: false, ...before.result };
  }

  let fixedText = text;
  const usesRoundTrip = RULES.some((rule) => ROUND_TRIP_CATEGORIES.includes(rule.category) && before.severities.get(rule.name) !== 'off');
  if (usesRoundTrip) {
    fixedText = roundTrip(fixedText);
  }
  const bodyFixRules = RULES.filter((rule) => rule.fixBody !== undefined && before.severities.get(rule.name) !== 'off');
  if (bodyFixRules.length > 0) {
    fixedText = fixBodies(fixedText, bodyFixRules);
  }

  const after = runLint(fixedText, options);
  return { text: fixedText, fixed: fixedText !== text, ...after.result };
}

/**
 * Markaki → Markdown → Markaki の往復変換。変換器は出力を一通りの書き方にそろえるので、これで正規形になる。
 * front matter は変えない（toMarkdown・toMarkaki と同じ）。
 *
 * 元の文書に front matter がないときは、戻すときも front matter の判定をしない。
 * 「---」で始まる文書は、Markdownにすると区切り線が2本とも「---」になり、戻すときに front matter と読まれてしまうため。
 * @param {string} text
 */
function roundTrip(text) {
  const hasFrontMatter = findFrontMatterEnd(splitLines(text).lines) !== null;
  if (!hasFrontMatter) {
    return markdownToMarkaki(markakiToMarkdown(text, {}), {});
  }
  const markdown = convertKeepingFrontMatter(text, {}, markakiToMarkdown);
  return convertKeepingFrontMatter(markdown, {}, markdownToMarkaki);
}

/**
 * 本文を持つ行の本文を、ルールの fixBody で直す。コードブロック・テーブル・front matter は本文を持たないので変わらない。
 * @param {string} text
 * @param {{ fixBody: (body: string) => string }[]} rules
 */
function fixBodies(text, rules) {
  const { lines, endsWithNewline } = splitLines(text);
  for (const info of parseDocument(text).lines) {
    if (info.body === null) {
      continue;
    }
    let body = info.body;
    for (const rule of rules) {
      body = rule.fixBody(body);
    }
    if (body !== info.body) {
      const line = lines[info.line - 1];
      lines[info.line - 1] = line.slice(0, info.bodyStart) + body + line.slice(info.bodyStart + info.body.length);
    }
  }
  return joinLines(lines, endsWithNewline);
}

/**
 * 検査の本体。fix() が深刻度を使うため、検査結果と一緒に返す。
 * @param {string} text
 * @param {LintOptions} options
 * @returns {{ result: LintResult, severities: Map<string, string> }}
 */
function runLint(text, options) {
  const argumentSettings = { preset: options.preset, categories: options.categories, rules: options.rules };
  validateSettings(argumentSettings, RULE_NAMES);

  const document = parseDocument(text);
  const frontMatter = readFrontMatterSettings(document.frontMatterLines ?? [], 2, RULE_NAMES);
  const applied = options.useFrontMatterConfig !== false;

  const layers = applied ? [argumentSettings, frontMatter.settings] : [argumentSettings];
  const severities = resolveSeverities(RULES, layers);

  const diagnostics = [];
  for (const rule of RULES) {
    const severity = severities.get(rule.name);
    if (severity === 'off') {
      continue;
    }
    rule.check(document, (problem) => {
      diagnostics.push({
        rule: rule.name,
        category: rule.category,
        severity,
        line: problem.line,
        column: problem.column,
        message: problem.message,
        fixable: problem.fixable ?? rule.fixable,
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
  return { result, severities };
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
