// リンターが検査する文書の形を作る。
//
// 行の読み方は、変換器（markaki-to-markdown.js）の onLine から受け取る。
// リンターが自分で行を読み直さないので、リンターと変換器で解釈がずれない。

import { joinLines, splitLines } from '../chars.js';
import { findFrontMatterEnd } from '../front-matter.js';
import { markakiToMarkdown } from '../markaki-to-markdown.js';

/**
 * @typedef {object} LintDocument
 * @property {import('../markaki-to-markdown.js').LineInfo[]} lines 本文の各行（行番号は元の入力の行番号）
 * @property {{ code: string, line: number, message: string }[]} warnings 変換器の警告（行番号は元の入力の行番号）
 * @property {string[] | null} frontMatterLines front matter の中身の行（開始と閉じる行を除く）。front matter がなければ null
 */

/**
 * 文字列を、リンターが検査する文書にする。
 * @param {string} source
 * @returns {LintDocument}
 */
export function parseDocument(source) {
  const { lines, endsWithNewline } = splitLines(source);
  const frontMatterEnd = findFrontMatterEnd(lines);

  // front matter は検査しない。本文だけを変換器に読ませ、行番号を元の入力に合わせる
  const bodyStartIndex = frontMatterEnd === null ? 0 : frontMatterEnd + 1;
  const lineOffset = bodyStartIndex;
  const bodySource = joinLines(lines.slice(bodyStartIndex), endsWithNewline);

  const lineInfos = [];
  const warnings = [];
  markakiToMarkdown(bodySource, {
    onLine: (info) => lineInfos.push({ ...info, line: info.line + lineOffset }),
    onWarning: (warning) => warnings.push({ ...warning, line: warning.line + lineOffset }),
  });

  return {
    lines: lineInfos,
    warnings,
    frontMatterLines: frontMatterEnd === null ? null : lines.slice(1, frontMatterEnd),
  };
}

/**
 * 文字列の中の位置（UTF-16の添字）を、桁（1始まり、コードポイント単位）にする。
 * 「𠮟」のようにUTF-16で2つ分の文字も1桁と数える（言語によらず同じ桁になるように）。
 * @param {string} text
 * @param {number} index
 */
export function columnAt(text, index) {
  return [...text.slice(0, index)].length + 1;
}
