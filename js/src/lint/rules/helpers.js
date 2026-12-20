// ルールが共通で使う部品。

import { BARE_URL_PATTERN, CODE_SPAN_PATTERN, LINK_PATTERN } from '../../inline.js';
import { columnAt } from '../document.js';

/** 検査しない部分（インラインコード・リンク・URL）を置き換える文字。私用領域の文字なので本文には出てこない。 */
export const MASK_CHARACTER = '\uE002';

/**
 * 本文のうち、検査しない部分（インラインコード・リンク・URL）を同じ長さの記号に置き換える。
 * 文字の位置は変わらないので、置き換えた文字列で見つけた位置をそのまま本文の位置として使える。
 * @param {string} body
 */
export function maskUncheckedParts(body) {
  let result = body;
  for (const pattern of [CODE_SPAN_PATTERN, LINK_PATTERN, BARE_URL_PATTERN]) {
    result = result.replace(new RegExp(pattern.source, pattern.flags), (match) => MASK_CHARACTER.repeat(match.length));
  }
  return result;
}

/**
 * 本文を持つ行（見出し・リスト・引用・脚注・段落など）を順に返す。
 * @param {import('../document.js').LintDocument} document
 */
export function linesWithBody(document) {
  return document.lines.filter((info) => info.body !== null);
}

/**
 * 行頭の記号として読まれうる位置から始まる本文を持つ行（段落と、引用の中の本文）を順に返す。
 * 返す start は、info.text の中で、字下げや引用の記号を除いた本文が始まる位置。
 * @param {import('../document.js').LintDocument} document
 * @returns {{ info: import('../../markaki-to-markdown.js').LineInfo, text: string, start: number }[]}
 */
export function lineStartBodies(document) {
  const result = [];
  for (const info of document.lines) {
    if (info.kind === 'paragraph') {
      result.push({ info, text: info.body.slice(info.indent.length), start: info.bodyStart + info.indent.length });
    } else if (info.kind === 'quote' && info.quote.block === 'text') {
      result.push({ info, text: info.body, start: info.bodyStart });
    }
  }
  return result;
}

/**
 * 行の中の位置（info.text の添字）を、桁にする。
 * @param {import('../../markaki-to-markdown.js').LineInfo} info
 * @param {number} index
 */
export function columnInLine(info, index) {
  return columnAt(info.text, index);
}

/**
 * 正規表現に合うすべての位置を返す。
 * @param {RegExp} pattern g フラグ付きの正規表現
 * @param {string} text
 * @returns {RegExpExecArray[]}
 */
export function findAll(pattern, text) {
  return [...text.matchAll(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'))];
}
