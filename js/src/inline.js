// 行の中の記法（太字・斜体・脚注の参照）と、Markdown向けのエスケープ。

import {
  MARKAKI_NUMBER_SOURCE,
  asciiDigitsToFullwidth,
  fullwidthDigitsToAscii,
  isPunctuation,
  isWhitespace,
} from './chars.js';
import { MARKDOWN_TASK_BOX_CLASS } from './task-states.js';

// ---------------------------------------------------------------------------
// 退避（変換してはいけない部分を一時的に記号に置き換える）
// ---------------------------------------------------------------------------

// 私用領域の文字（U+E000 と U+E001）で「ここに退避した文字列がある」ことを表す。
// 目印は「U+E000 番号 U+E001」の形。
const PLACEHOLDER_START = '\uE000';
const PLACEHOLDER_END = '\uE001';
const PLACEHOLDER_PATTERN = /\uE000(\d+)\uE001/g;
/** 入力にもともと含まれている、目印と同じ文字。目印と取り違えないよう、最初に退避する。 */
const PLACEHOLDER_CHARACTER_PATTERN = /[\uE000\uE001]/g;

/** インラインコード（`文`、``文``）。 */
export const CODE_SPAN_PATTERN = /(`+)(.+?)(?<!`)\1(?!`)/g;
/** リンクと画像（[文字](URL)、![説明](URL)）。 */
export const LINK_PATTERN = /!?\[[^\]\n]*\]\([^)\s]*\)/g;
/** 脚注の参照（Markdownの書き方 [^1]）。 */
export const FOOTNOTE_REFERENCE_PATTERN = /\[\^[^\]\s]+\]/g;
/** 脚注の参照（Markakiの書き方 （※１））。数字は半角でもよい（（※1））。 */
const MARKAKI_FOOTNOTE_REFERENCE_PATTERN = new RegExp(`（※(${MARKAKI_NUMBER_SOURCE})）`, 'g');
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
    // 入力にある目印と同じ文字は、1文字ずつ退避して目印にする（そのままだと目印と区別できない）
    let result = text.replace(PLACEHOLDER_CHARACTER_PATTERN, (ch) => this.store(ch));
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

  /**
   * 目印を元の文字列に戻す。退避した文字列の中に目印があれば、それも戻す。
   * 退避した文字列の中の目印は、それより前に退避したものだけなので、戻す処理は必ず終わる。
   * 範囲外の番号の目印は、そのまま残す。
   */
  restore(text) {
    return text.replace(PLACEHOLDER_PATTERN, (match, index) => {
      const token = this.tokens[Number(index)];
      if (token === undefined) {
        return match;
      }
      return this.restore(token);
    });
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

  // 脚注の参照（※１） → [^1]。数字は半角でもよい（（※1））
  result = result.replace(MARKAKI_FOOTNOTE_REFERENCE_PATTERN, (_, digits) => `[^${fullwidthDigitsToAscii(digits)}]`);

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
    // チェックボックス（[ ] [x] [-] [/] [>] [<] [?]）
    { pattern: new RegExp(`^\\[${MARKDOWN_TASK_BOX_CLASS}\\]( |$)`), replace: (r) => '\\' + r },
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
 * 文字のまま残すために、コードで囲む記号を集める。
 *
 * 記号を1つずつ別々のコードにすると、隣り合ったときに「`】``【`」のように
 * 閉じと開きの ` がつながって `` になり、コードが崩れる。
 * そのため記号はいったん目印に置き換えておき、最後に隣り合う記号を1つのコードにまとめる
 * （例：【重要】【至急】→ `【`重要`】【`至急`】`）。
 */
class LiteralSymbols {
  /** @param {ProtectedTokens} tokens */
  constructor(tokens) {
    this.tokens = tokens;
    /**
     * 記号の目印と、その記号。
     * @type {Map<string, string>}
     */
    this.symbolByMarker = new Map();
    /**
     * インラインコードの目印と、そのコードの中身。
     * @type {Map<string, string>}
     */
    this.codeContentByMarker = new Map();
  }

  /** 記号を1つ退避して、その目印を返す。 */
  store(symbol) {
    const marker = this.tokens.store(symbol);
    this.symbolByMarker.set(marker, symbol);
    return marker;
  }

  /**
   * インラインコードを1つ退避して、その目印を返す。
   * 記号と隣り合ったときに1つのコードにまとめられるよう、コードの中身も覚えておく。
   * @param {string} codeSpan インラインコードの全体（区切りの「`」を含む）
   * @param {string} content  区切りの間の文字列
   */
  storeCodeSpan(codeSpan, content) {
    const marker = this.tokens.store(codeSpan);
    this.codeContentByMarker.set(marker, codeSpanContent(content));
    return marker;
  }

  /**
   * 記号の目印をコードにする。隣り合う記号の目印は、1つのコードにまとめる。
   * 記号と隣り合うインラインコードも、中身を取り出して同じコードにまとめる
   * （別々に並べると「`a``【`」のように「`」がつながって崩れるため）。
   * @param {string} text
   */
  wrapInCode(text) {
    const markerRunPattern = new RegExp(`(?:${PLACEHOLDER_PATTERN.source})+`, 'g');
    return text.replace(markerRunPattern, (run) => {
      const markers = run.match(PLACEHOLDER_PATTERN);
      let output = '';
      /**
       * 隣り合う記号とインラインコード（まだ出力していないもの）。
       * @type {{ marker: string, text: string, isSymbol: boolean }[]}
       */
      let adjacentParts = [];
      const flush = () => {
        output += this.joinIntoCode(adjacentParts);
        adjacentParts = [];
      };
      for (const marker of markers) {
        const symbol = this.symbolByMarker.get(marker);
        if (symbol !== undefined) {
          adjacentParts.push({ marker, text: symbol, isSymbol: true });
          continue;
        }
        const codeContent = this.codeContentByMarker.get(marker);
        if (codeContent !== undefined) {
          adjacentParts.push({ marker, text: codeContent, isSymbol: false });
          continue;
        }
        // 記号でもインラインコードでもない目印（リンクなど）は、そのまま残す
        flush();
        output += marker;
      }
      flush();
      return output;
    });
  }

  /**
   * 隣り合う記号とインラインコードを、1つのコードにする。
   * 記号が1つもなければ、インラインコードは元のまま残す。
   * @param {{ marker: string, text: string, isSymbol: boolean }[]} parts
   */
  joinIntoCode(parts) {
    const hasSymbol = parts.some((part) => part.isSymbol);
    if (!hasSymbol) {
      return parts.map((part) => part.marker).join('');
    }
    const content = parts.map((part) => part.text).join('');
    return this.tokens.store(buildCodeSpan(content));
  }
}

/**
 * インラインコードの区切りの間の文字列から、表示される中身を取り出す。
 * 両端が半角スペースで、スペースだけではないときは、両端のスペースを1つずつ取り除く（CommonMarkの規則）。
 * @param {string} content
 */
function codeSpanContent(content) {
  const isPadded = content.length >= 2 && content.startsWith(' ') && content.endsWith(' ');
  const isOnlySpaces = /^ +$/.test(content);
  if (isPadded && !isOnlySpaces) {
    return content.slice(1, -1);
  }
  return content;
}

/**
 * 中身をそのまま表示するインラインコードを作る。
 * 区切りの「`」は、中身にある「`」の最も長い連続より1つ多くする。
 * 中身が「`」で始まる・終わるときや、両端が半角スペースのときは、区切りとの間に半角スペースを入れる。
 * @param {string} content
 */
function buildCodeSpan(content) {
  const backtickRuns = content.match(/`+/g) ?? [];
  let longestRun = 0;
  for (const backtickRun of backtickRuns) {
    longestRun = Math.max(longestRun, backtickRun.length);
  }
  const fence = '`'.repeat(longestRun + 1);
  const touchesBacktick = content.startsWith('`') || content.endsWith('`');
  const isPadded = content.startsWith(' ') && content.endsWith(' ') && !/^ +$/.test(content);
  const padding = touchesBacktick || isPadded ? ' ' : '';
  return fence + padding + content + padding + fence;
}

/**
 * 文字のまま書かれた【文】『文』の括弧を、コードで囲むために退避する（例：【注意】→ `【`注意`】`）。
 * Markakiで強調になるのは中身のある括弧の組だけなので、中身のない【】や閉じていない【はそのまま残す。
 * 入れ子（【【文】】）は内側の組から順に退避する。
 * @param {string} text
 * @param {LiteralSymbols} literalSymbols
 * @param {string} open  開き括弧
 * @param {string} close 閉じ括弧
 */
function protectLiteralBracketPairs(text, literalSymbols, open, close) {
  const pairPattern = new RegExp(`${open}([^${open}${close}]+)${close}`);
  let result = text;
  let match = pairPattern.exec(result);
  while (match !== null) {
    const before = result.slice(0, match.index);
    const after = result.slice(match.index + match[0].length);
    result = before + literalSymbols.store(open) + match[1] + literalSymbols.store(close) + after;
    match = pairPattern.exec(result);
  }
  return result;
}

/** 打消し線の「~~文~~」（3本以上の「~」は打消し線にならない）。 */
const STRIKETHROUGH_PATTERN = /(?<![\\~])~~(?!~)([^~]+?)(?<![\\~])~~(?!~)/g;
/** Markakiで太字として受け付ける「**文**」（Markaki → Markdown の判定と同じ形）。 */
const MARKAKI_STRONG_PATTERN = /\*\*([^*]+?)\*\*/g;
/** 打消し線として読まれる「~~文~~」（エスケープを外した後の判定に使う）。 */
const LITERAL_STRIKETHROUGH_PATTERN = /(?<!~)~~(?!~)([^~]+?)(?<!~)~~(?!~)/g;

/**
 * Markdownで記法として書かれ、Markakiでもそのまま記法として使うもの（打消し線と、数字でない名前の脚注の参照）を退避する。
 * 打消し線は中身も変換するため、記号の「~~」だけを退避する。
 * @param {string} text
 * @param {ProtectedTokens} tokens
 */
function protectMarkdownSyntaxKeptInMarkaki(text, tokens) {
  let result = text;
  result = result.replace(STRIKETHROUGH_PATTERN, (_, inner) => tokens.store('~~') + inner + tokens.store('~~'));
  result = result.replace(/(?<!\\)\[\^[^\]\s]+\]/g, (reference) => tokens.store(reference));
  return result;
}

/**
 * エスケープを外した後に残った「**文**」「~~文~~」「[^…]」の記号を、コードで囲むために退避する。
 * 記法として書かれたものは、ここまでに変換または退避が済んでいるため、残っているのは文字として書かれたものだけ。
 * @param {string} text
 * @param {LiteralSymbols} literalSymbols
 */
function protectLiteralMarkdownSyntax(text, literalSymbols) {
  let result = text;
  result = result.replace(
    MARKAKI_STRONG_PATTERN,
    (_, inner) => literalSymbols.store('**') + inner + literalSymbols.store('**'),
  );
  result = result.replace(
    LITERAL_STRIKETHROUGH_PATTERN,
    (_, inner) => literalSymbols.store('~~') + inner + literalSymbols.store('~~'),
  );
  result = result.replace(FOOTNOTE_REFERENCE_PATTERN, (reference) => literalSymbols.store(reference));
  return result;
}

/**
 * Markdownの1行（ブロックの記号を除いた中身）を、Markakiのインラインに変換する。
 * @param {string} text
 */
export function convertInlineToMarkaki(text) {
  const tokens = new ProtectedTokens();
  const literalSymbols = new LiteralSymbols(tokens);
  // インラインコードは、記号と隣り合ったときにまとめられるよう、中身を覚えて退避する
  let result = tokens.protect(text, []);
  result = result.replace(CODE_SPAN_PATTERN, (codeSpan, fence, content) =>
    literalSymbols.storeCodeSpan(codeSpan, content),
  );
  result = result.replace(LINK_PATTERN, (link) => tokens.store(link));
  result = result.replace(BARE_URL_PATTERN, (url) => tokens.store(url));

  // 文字のまま書かれたMarkakiの記号は、Markakiでは記法になってしまう。
  // Markakiにはエスケープがないため、コードで囲んで文字のまま残す（spec 変換方針2）
  result = protectLiteralBracketPairs(result, literalSymbols, '【', '】');
  result = protectLiteralBracketPairs(result, literalSymbols, '『', '』');
  result = result.replace(MARKAKI_FOOTNOTE_REFERENCE_PATTERN, (reference) => literalSymbols.store(reference));

  // HTMLタグの強調。エスケープされたタグ（\<strong>）は文字なので変換しない
  result = result.replace(/(?<!\\)<strong>(.*?)(?<!\\)<\/strong>/g, '【$1】');
  result = result.replace(/(?<!\\)<em>(.*?)(?<!\\)<\/em>/g, '『$1』');

  // 太字の斜体（***文*** と ___文___）。先に変換しないと【『文】』のように括弧が交差する
  result = result.replace(/(?<!\\)\*\*\*(?=\S)(.+?)(?<=[^\s\\])\*\*\*/g, '【『$1』】');
  // 「_」は、前後が文字・数字（日本語の文字を含む）のときは強調にならない（CommonMarkの規則）
  result = result.replace(/(?<![\\\p{L}\p{N}])___(?=\S)(.+?)(?<=[^\s\\])___(?![\p{L}\p{N}])/gu, '【『$1』】');

  // 太字（**文** と __文__）
  result = result.replace(/(?<!\\)\*\*(?=\S)(.+?)(?<=[^\s\\])\*\*/g, '【$1】');
  result = result.replace(/(?<![\\\p{L}\p{N}])__(?=\S)(.+?)(?<=[^\s\\])__(?![\p{L}\p{N}])/gu, '【$1】');

  // 斜体（*文* と _文_）
  result = result.replace(/(?<![\\*])\*(?=[^\s*])(.+?)(?<=[^\s\\*])\*(?!\*)/g, '『$1』');
  result = result.replace(/(?<![\\\p{L}\p{N}_])_(?=[^\s_])(.+?)(?<=[^\s\\_])_(?![\p{L}\p{N}_])/gu, '『$1』');

  // 脚注の参照 [^1] → （※１）。数字でない名前はMarkdownの書き方のまま残す
  result = result.replace(/(?<!\\)\[\^(\d+)\]/g, (_, digits) => `（※${asciiDigitsToFullwidth(digits)}）`);

  // エスケープを外した後に残る「~~」「[^…]」と区別するため、記法として書かれたものを先に退避する
  result = protectMarkdownSyntaxKeptInMarkaki(result, tokens);

  // エスケープ（\* など）を外す
  result = result.replace(/\\([!-/:-@[-`{-~])/g, '$1');

  // エスケープを外した結果がMarkakiの記法になる記号は、コードで囲んで文字のまま残す（spec 変換方針2）
  result = protectLiteralMarkdownSyntax(result, literalSymbols);

  // 退避した記号をコードにする（隣り合う記号は1つのコードにまとめる）
  result = literalSymbols.wrapInCode(result);

  return tokens.restore(result);
}
