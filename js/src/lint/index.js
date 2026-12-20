// Markakiのリンター（spec「リンター」）。
//
// - lint(text, options) : 文章を検査し、検査結果を返す
//
// 行の読み方は変換器から受け取る（document.js）。ルールはカテゴリごとのファイル（rules/）に置く。

import { readFrontMatterSettings, resolveSeverities, validateSettings } from './config.js';
import { parseDocument } from './document.js';
import { SYNTAX_RULES } from './rules/syntax.js';

/** すべてのルール。カテゴリの順に並べる。 */
export const RULES = [...SYNTAX_RULES];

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
        fixable: rule.fixable,
      });
    });
  }
  diagnostics.sort(compareDiagnostics);

  return {
    diagnostics,
    frontMatterConfig: {
      applied,
      entries: frontMatter.entries,
      disabled: applied ? frontMatter.entries.filter((entry) => entry.value === 'off').map((entry) => entry.key) : [],
      invalid: frontMatter.invalid,
    },
  };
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
