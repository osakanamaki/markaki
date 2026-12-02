// 文字の種類の判定と、数字・字下げなどの共通部品。

export const FULLWIDTH_SPACE = '　';

/**
 * 入力を行に分ける。BOMと改行コード（CRLF／CR）を正規化する。
 * @param {string} source
 * @returns {{ lines: string[], endsWithNewline: boolean }}
 */
export function splitLines(source) {
  let text = source.replace(/^﻿/, '');
  text = text.replace(/\r\n?/g, '\n');
  const endsWithNewline = text.endsWith('\n');
  if (endsWithNewline) {
    text = text.slice(0, -1);
  }
  return { lines: text.split('\n'), endsWithNewline };
}

/**
 * 行の配列を1つの文字列に戻す。
 * @param {string[]} lines
 * @param {boolean} endsWithNewline
 */
export function joinLines(lines, endsWithNewline) {
  const text = lines.join('\n');
  return endsWithNewline ? text + '\n' : text;
}

/**
 * Markakiの番号・脚注の数字にあたる正規表現（spec「Markdownの記法を入力として受け付ける」）。
 * 全角の記号の中の数字は、全角でも半角でも受け付ける。
 * ただし1つの番号の中で全角と半角が混ざったもの（「1０」）は受け付けない。
 */
export const MARKAKI_NUMBER_SOURCE = '(?:[０-９]+|[0-9]+)';

/** 全角数字を半角数字にする（例：「１２」→「12」）。半角数字はそのまま残す。 */
export function fullwidthDigitsToAscii(text) {
  return text.replace(/[０-９]/g, (ch) => String(ch.charCodeAt(0) - 0xff10));
}

/** 半角数字を全角数字にする（例：「12」→「１２」）。 */
export function asciiDigitsToFullwidth(text) {
  return text.replace(/[0-9]/g, (ch) => String.fromCharCode(0xff10 + Number(ch)));
}

/** 丸数字（①〜㊿）にあたる正規表現の文字クラス。 */
export const CIRCLED_NUMBER_CLASS = '[①-⑳㉑-㉟㊱-㊿]';

/**
 * 丸数字を数値にする。①〜⑳、㉑〜㉟、㊱〜㊿ はUnicode上で3つの範囲に分かれている。
 * @param {string} ch
 * @returns {number | null}
 */
export function circledNumberToInteger(ch) {
  const code = ch.codePointAt(0);
  if (code >= 0x2460 && code <= 0x2473) {
    return code - 0x2460 + 1;
  }
  if (code >= 0x3251 && code <= 0x325f) {
    return code - 0x3251 + 21;
  }
  if (code >= 0x32b1 && code <= 0x32bf) {
    return code - 0x32b1 + 36;
  }
  return null;
}

/**
 * 字下げの幅を数える。全角スペースは2、半角スペースは1。
 * タブは字下げに使わない約束だが、数えるときは全角スペースと同じ2とする。
 * @param {string} indent
 */
export function measureIndentWidth(indent) {
  let width = 0;
  for (const ch of indent) {
    if (ch === FULLWIDTH_SPACE || ch === '\t') {
      width += 2;
    } else if (ch === ' ') {
      width += 1;
    }
  }
  return width;
}

/** CommonMarkでいう句読点・記号（Unicodeの P と S カテゴリ）かどうか。 */
export function isPunctuation(ch) {
  return /[\p{P}\p{S}]/u.test(ch);
}

/** CommonMarkでいう空白（全角スペースを含む）かどうか。 */
export function isWhitespace(ch) {
  return /\s/u.test(ch);
}
