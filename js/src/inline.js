// 行の中の記法（太字・斜体・脚注の参照）と、Markdown向けのエスケープ。

import { asciiDigitsToFullwidth, fullwidthDigitsToAscii, isPunctuation, isWhitespace } from './chars.js';

// ---------------------------------------------------------------------------
// 退避（変換してはいけない部分を一時的に記号に置き換える）
// ---------------------------------------------------------------------------

// 私用領域の文字で「ここに退避した文字列がある」ことを表す。
const PLACEHOLDER_START = '';
const PLACEHOLDER_END = '';
const PLACEHOLDER_PATTERN = /(\d+)/g;

/** インラインコード（`文`、``文``）。 */
export const CODE_SPAN_PATTERN = /(`+)(.+?)(?<!`)\1(?!`)/g;
/** リンクと画像（[文字](URL)、![説明](URL)）。 */
export const LINK_PATTERN = /!?\[[^\]\n]*\]\([^)\s]*\)/g;
/** 脚注の参照（Markdownの書き方 [^1]）。 */
export const FOOTNOTE_REFERENCE_PATTERN = /\[\^[^\]\s]+\]/g;
/** そのまま書いたURL。 */
export const BARE_URL_PATTERN = /https?:\/\/[A-Za-z0-9\-._~:/?#@!$&'+,;=%]+/g;

/**
 * 退避した文字列を保持する入れ物。
 */
class ProtectedTokens {
  constructor() {
    /** @type {string[]} */
    this.tokens = [];
  }

  /**
   * パターンに合う部分を退避して、目印に置き換える。
   * @param {string} text
   * @param {RegExp[]} patterns
   */
  protect(text, patterns) {
    let result = text;
    for (const pattern of patterns) {
      result = result.replace(pattern, (match) => this.store(match));
    }
    return result;
  }

  /** 文字列を1つ退避して、その目印を返す。 */
  store(text) {
    this.tokens.push(text);
    return PLACEHOLDER_START + (this.tokens.length - 1) + PLACEHOLDER_END;
  }

  /** 目印を元の文字列に戻す。退避した文字列の中に目印があっても戻す。 */
  restore(text) {
    let result = text;
    while (result.includes(PLACEHOLDER_START)) {
      result = result.replace(PLACEHOLDER_PATTERN, (_, index) => this.tokens[Number(index)]);
    }
    return result;
  }
}

// ---------------------------------------------------------------------------
// Markaki → Markdown
// ---------------------------------------------------------------------------

/**
 * Markdownで記法として解釈されてしまう文字をエスケープする。
 * （退避済みのコード・リンク・URLには触れない）
 * @param {string} text
 */
function escapeMarkdownInline(text) {
  let result = text;
  // 記号の前の「\」は、Markdownではエスケープになってしまう
  result = result.replace(/\\(?=[!-/:-@[-`{-~])/g, '\\\\');
  // 行末の「\」は、Markdownでは改行の記号になってしまう
  result = result.replace(/\\$/, '\\\\');
  // 本文中の「*」「_」（斜体として受け付けない記号）
  result = result.replace(/\*/g, '\\*');
  result = result.replace(/_/g, '\\_');
  // 1本だけのチルダ（GFMでは1本でも打消し線になる）。2本は打消し線として通す
  result = result.replace(/~+/g, (run) => (run.length === 1 ? '\\~' : run));
  // HTMLタグに見える「<」
  result = result.replace(/<(?=[A-Za-z/!?])/g, '\\<');
  // 文字参照に見える「&」（&amp; など）
  result = result.replace(/&(?=#?[A-Za-z0-9]+;)/g, '\\&');
  return result;
}

// 隣にあると「**」「*」の判定が崩れる文字。このときはHTMLタグで出力する。
const DELIMITER_BREAKING_CHARACTERS = new Set(['*', '【', '】', '『', '』']);

/**
 * 「**文**」「*文*」がCommonMarkで強調として解釈される位置かどうか。
 * 開く側は left-flanking、閉じる側は right-flanking である必要がある。
 * @param {string} before 直前の文字（行頭なら ''）
 * @param {string} inner  中身
 * @param {string} after  直後の文字（行末なら ''）
 */
function canUseAsteriskDelimiters(before, inner, after) {
  const innerCharacters = Array.from(inner);
  const first = innerCharacters[0];
  const last = innerCharacters[innerCharacters.length - 1];

  for (const ch of [before, first, last, after]) {
    if (DELIMITER_BREAKING_CHARACTERS.has(ch)) {
      return false;
    }
  }
  if (isWhitespace(first) || isWhitespace(last)) {
    return false;
  }
  const beforeIsBoundary = before === '' || isWhitespace(before) || isPunctuation(before);
  const afterIsBoundary = after === '' || isWhitespace(after) || isPunctuation(after);
  const opensCorrectly = !isPunctuation(first) || beforeIsBoundary;
  const closesCorrectly = !isPunctuation(last) || afterIsBoundary;
  return opensCorrectly && closesCorrectly;
}

/**
 * 【文】や『文』を、Markdownの強調に変換する。
 * @param {string} text
 * @param {ProtectedTokens} tokens
 * @param {{ open: string, close: string, delimiter: string, tag: string }} style
 */
function convertBracketEmphasis(text, tokens, style) {
  const pattern = new RegExp(`${style.open}([^${style.open}${style.close}]*)${style.close}`, 'g');
  let result = text;
  // 入れ子（【【文】】など）は内側から順に変換する
  while (pattern.test(result)) {
    pattern.lastIndex = 0;
    result = result.replace(pattern, (match, inner, offset, whole) => {
      if (inner === '') {
        // 中身のない括弧は記号のまま残す
        return tokens.store(match);
      }
      const before = Array.from(tokens.restore(whole.slice(0, offset))).pop() ?? '';
      const after = Array.from(tokens.restore(whole.slice(offset + match.length)))[0] ?? '';
      const visibleInner = tokens.restore(inner);
      if (canUseAsteriskDelimiters(before, visibleInner, after)) {
        return style.delimiter + inner + style.delimiter;
      }
      return `<${style.tag}>` + inner + `</${style.tag}>`;
    });
  }
  return result;
}

const STRONG_STYLE = { open: '【', close: '】', delimiter: '**', tag: 'strong' };
const EMPHASIS_STYLE = { open: '『', close: '』', delimiter: '*', tag: 'em' };

/**
 * Markakiの1行（ブロックの記号を除いた中身）を、Markdownのインラインに変換する。
 * @param {string} text
 */
export function convertInlineToMarkdown(text) {
  const tokens = new ProtectedTokens();
  let result = tokens.protect(text, [CODE_SPAN_PATTERN, LINK_PATTERN, FOOTNOTE_REFERENCE_PATTERN, BARE_URL_PATTERN]);

  // 入力として受け付けるMarkdownの太字「**文**」は、いったん【文】にそろえる
  result = result.replace(/\*\*([^*]+?)\*\*/g, '【$1】');

  result = escapeMarkdownInline(result);
  result = convertBracketEmphasis(result, tokens, STRONG_STYLE);
  result = convertBracketEmphasis(result, tokens, EMPHASIS_STYLE);

  // 脚注の参照（※１） → [^1]
  result = result.replace(/（※([０-９]+)）/g, (_, digits) => `[^${fullwidthDigitsToAscii(digits)}]`);

  return tokens.restore(result);
}

/**
 * 行頭にあるとMarkdownのブロック記法になってしまう書き出しをエスケープする。
 * 段落・引用の中身・リストの項目などの本文に使う。
 * @param {string} text インライン変換済みの文字列
 */
export function escapeMarkdownLineStart(text) {
  // 行頭の半角スペース0〜3個はMarkdownでは無視されるため、その後ろを見る
  const match = /^( {0,3})(.*)$/.exec(text);
  const spaces = match[1];
  const rest = match[2];

  const rules = [
    // 箇条書き・見出しの記号（- + #）
    { pattern: /^([-+]|#{1,6})( |$)/, replace: (r) => '\\' + r },
    // 番号付きリスト（1. 1)）
    { pattern: /^(\d{1,9})([.)])( |$)/, replace: (r) => r.replace(/^(\d{1,9})([.)])/, '$1\\$2') },
    // 引用
    { pattern: /^>/, replace: (r) => '\\' + r },
    // Setext見出しの下線になる行（= や - だけの行）
    { pattern: /^(=+|-+) *$/, replace: (r) => '\\' + r },
    // チルダのコードブロック
    { pattern: /^~{3,}/, replace: (r) => '\\' + r },
    // チェックボックス
    { pattern: /^\[[ xX]\]( |$)/, replace: (r) => '\\' + r },
    // リンク参照の定義（[foo]: url）。定義になると表示から消える
    { pattern: /^\[[^\]]*\]:/, replace: (r) => '\\' + r },
  ];
  for (const rule of rules) {
    if (rule.pattern.test(rest)) {
      return spaces + rule.replace(rest);
    }
  }
  return text;
}

/**
 * 段落の行頭の半角スペース4つ以上（Markdownでは字下げのコードブロック）をエスケープする。
 * 最初の1文字を文字参照 &#32;（タブなら &#9;）にする。
 * @param {string} text
 */
export function escapeMarkdownIndentedCode(text) {
  const leading = /^[ \t]*/.exec(text)[0];
  let width = 0;
  for (const ch of leading) {
    width += ch === '\t' ? 4 : 1;
  }
  if (width < 4) {
    return text;
  }
  const entity = text[0] === '\t' ? '&#9;' : '&#32;';
  return entity + text.slice(1);
}

/**
 * 見出しの末尾の「 #」（Markdownでは閉じの記号として消える）をエスケープする。
 * @param {string} text
 */
export function escapeMarkdownHeadingEnd(text) {
  return text.replace(/(^| )(#+)$/, '$1\\$2');
}

// ---------------------------------------------------------------------------
// Markdown → Markaki
// ---------------------------------------------------------------------------

/**
 * Markdownの1行（ブロックの記号を除いた中身）を、Markakiのインラインに変換する。
 * @param {string} text
 */
export function convertInlineToMarkaki(text) {
  const tokens = new ProtectedTokens();
  let result = tokens.protect(text, [CODE_SPAN_PATTERN, LINK_PATTERN, BARE_URL_PATTERN]);

  // HTMLタグの強調
  result = result.replace(/<strong>(.*?)<\/strong>/g, '【$1】');
  result = result.replace(/<em>(.*?)<\/em>/g, '『$1』');

  // 太字の斜体（***文*** と ___文___）。先に変換しないと【『文】』のように括弧が交差する
  result = result.replace(/(?<!\\)\*\*\*(?=\S)(.+?)(?<=[^\s\\])\*\*\*/g, '【『$1』】');
  result = result.replace(/(?<![\\A-Za-z0-9])___(?=\S)(.+?)(?<=[^\s\\])___(?![A-Za-z0-9])/g, '【『$1』】');

  // 太字（**文** と __文__）
  result = result.replace(/(?<!\\)\*\*(?=\S)(.+?)(?<=[^\s\\])\*\*/g, '【$1】');
  result = result.replace(/(?<![\\A-Za-z0-9])__(?=\S)(.+?)(?<=[^\s\\])__(?![A-Za-z0-9])/g, '【$1】');

  // 斜体（*文* と _文_）
  result = result.replace(/(?<![\\*])\*(?=[^\s*])(.+?)(?<=[^\s\\*])\*(?!\*)/g, '『$1』');
  result = result.replace(/(?<![\\A-Za-z0-9_])_(?=[^\s_])(.+?)(?<=[^\s\\_])_(?![A-Za-z0-9_])/g, '『$1』');

  // 脚注の参照 [^1] → （※１）。数字でない名前はMarkdownの書き方のまま残す
  result = result.replace(/\[\^(\d+)\]/g, (_, digits) => `（※${asciiDigitsToFullwidth(digits)}）`);

  // エスケープ（\* など）を外す
  result = result.replace(/\\([!-/:-@[-`{-~])/g, '$1');

  return tokens.restore(result);
}
