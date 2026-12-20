/**
 * Markaki（マーク書き）変換ライブラリの公開API。
 *
 * - toMarkdown(markakiText, options) : Markaki → Markdown
 * - toMarkaki(markdownText, options) : Markdown → Markaki
 * - lint(markakiText, options)       : Markakiの文章を検査する（js/src/lint/）
 * - fix(markakiText, options)        : 直せるものを直す（js/src/lint/）
 *
 * 文書の先頭の front matter（YAML・TOML）は、両方向とも一字も変えずに出力する。
 * options.onWarning を渡すと、変換中の警告を { code, line, message } の形で受け取れる。
 */

import { convertKeepingFrontMatter } from './front-matter.js';
import { markakiToMarkdown } from './markaki-to-markdown.js';
import { markdownToMarkaki } from './markdown-to-markaki.js';

export { LintConfigError, fix, lint } from './lint/index.js';

// package.json の version と同じ値にする（js/test/version.test.js で確かめる）。
// ブラウザでもそのまま読み込めるよう、package.json を読まずに直接書く。
export const VERSION = '0.3.0';

/**
 * @typedef {object} Warning
 * @property {string} code     警告の種類（例：'tab-indent'）
 * @property {number} line     入力の行番号（1始まり）
 * @property {string} message  人間向けの説明
 */

/**
 * @typedef {object} ConvertOptions
 * @property {(warning: Warning) => void} [onWarning]
 */

/**
 * MarkakiをMarkdownに変換する。
 * @param {string} markakiText
 * @param {ConvertOptions} [options]
 * @returns {string}
 */
export function toMarkdown(markakiText, options = {}) {
  return convertKeepingFrontMatter(markakiText, options, markakiToMarkdown);
}

/**
 * MarkdownをMarkakiに変換する。
 * @param {string} markdownText
 * @param {ConvertOptions} [options]
 * @returns {string}
 */
export function toMarkaki(markdownText, options = {}) {
  return convertKeepingFrontMatter(markdownText, options, markdownToMarkaki);
}
