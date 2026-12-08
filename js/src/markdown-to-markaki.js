// Markdown → Markaki の変換。
//
// 1. 入力を1行ずつ読み、行の種類を判定して「レコード」にする。
// 2. 空行をまとめ、不要な引用の空行を取り除いて出力する。
// 出力はMarkakiの標準形（全角スペースで字下げ、記号の後に空白なし、区切り線は＝24本、番号は１））。

import {
  CIRCLED_NUMBER_CLASS,
  FULLWIDTH_SPACE,
  MARKAKI_NUMBER_SOURCE,
  asciiDigitsToFullwidth,
  joinLines,
  splitLines,
} from './chars.js';
import { isFenceClosing, parseFenceOpening } from './fence.js';
import { CODE_SPAN_PATTERN, convertInlineToMarkaki } from './inline.js';
import { MARKAKI_TASK_CHARACTER_CLASS, MARKDOWN_TASK_BOX_CLASS, taskStateFromMarkdownBox } from './task-states.js';

// ---------------------------------------------------------------------------
// 行の判定に使うパターン
// ---------------------------------------------------------------------------

const BLANK_PATTERN = /^[ \t]*$/;
const HEADING_PATTERN = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE_PATTERN = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FOOTNOTE_PATTERN = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
const QUOTE_PATTERN = /^ {0,3}>/;
// 記号の前の字下げには、半角スペースとタブ（幅4）を使える
const LIST_ITEM_PATTERN = /^([ \t]*)([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
// チェックボックス（[ ] [x] [-] [/] [>] [<] [?]）。ほかの文字（[!] など）はチェックリストにせず、文字のまま残す
const TASK_PATTERN = new RegExp(`^\\[(${MARKDOWN_TASK_BOX_CLASS})\\](?: +(.*))?$`);
/** 行頭にあるとMarkakiのチェックリストとして読まれる記号（未） 済） ？） ?） など）。 */
const MARKAKI_TASK_MARKER_PATTERN = new RegExp(`^${MARKAKI_TASK_CHARACTER_CLASS}）`);
const TABLE_DELIMITER_PATTERN = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
/** Setext見出しの下線（段落の直後の = や - だけの行）。 */
const SETEXT_UNDERLINE_PATTERN = /^ {0,3}(?:=+|-+)[ \t]*$/;
/** HTMLタグ（エスケープされたものを除く）。1つ目のグループはタグの名前。 */
const HTML_TAG_PATTERN = /(?<!\\)<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s[^<>]*)?\/?>/g;
/** Markakiの記法に変換するHTMLタグ（<strong> は【】、<em> は『』）。 */
const CONVERTED_HTML_TAGS = new Set(['strong', 'em']);

/** Markaki → Markdown で、中身のないチェックリストの項目に置く中身。 */
const EMPTY_TASK_CONTENT = '&nbsp;';

const HEADING_MARKERS = ['■', '◆', '▼', '▼▼', '▼▼▼', '▼▼▼▼'];
const RULE_TEXT = '＝'.repeat(24);

// ---------------------------------------------------------------------------
// 行の解析
// ---------------------------------------------------------------------------

/** i行目から表（GFMのテーブル）が始まるかどうか。 */
function isTableStart(lines, index) {
  if (index + 1 >= lines.length) {
    return false;
  }
  const header = lines[index];
  const delimiter = lines[index + 1].trim();
  return header.includes('|') && delimiter.includes('|') && TABLE_DELIMITER_PATTERN.test(delimiter);
}

/**
 * 引用の行を、ネストの深さと中身に分ける。
 * @param {string} line QUOTE_PATTERN に合う行
 */
function parseQuote(line) {
  let rest = line.replace(/^ {0,3}/, '');
  let depth = 0;
  while (rest.startsWith('>')) {
    rest = rest.slice(1);
    if (rest.startsWith(' ')) {
      rest = rest.slice(1);
    }
    depth += 1;
    // 「> > 文」のように記号の間に空白があっても、ネストとして読む
    if (/^ *>/.test(rest)) {
      rest = rest.replace(/^ */, '');
    }
  }
  return { depth, content: rest };
}

/** 行頭の半角スペースの幅（タブは4）。 */
function measureLeadingSpaces(line) {
  let width = 0;
  for (const ch of /^[ \t]*/.exec(line)[0]) {
    width += ch === '\t' ? 4 : 1;
  }
  return width;
}

/** 字下げのコードブロックになる、行頭の空白の幅。 */
const INDENTED_CODE_WIDTH = 4;
/** GFMで、空行の後の行を脚注の2つ目以降の段落にするのに必要な字下げの幅。 */
const FOOTNOTE_PARAGRAPH_INDENT_WIDTH = 4;

/**
 * @typedef {object} ListItem
 * @property {number} indent            記号の前の字下げの幅（タブは4）
 * @property {string} marker            記号（- * + 1. 1)）
 * @property {number} spacesAfterMarker 記号の後の半角スペースの数
 * @property {string} rest              記号と空白の後の中身
 */

/**
 * 行がリストの項目なら、その字下げ・記号・中身に分ける。
 * 字下げが maxIndent より深い行は、項目にしない（字下げのコードブロックや、前の行の続きになる）。
 * @param {string} line
 * @param {number} maxIndent 項目として受け付ける字下げの最大の幅
 * @returns {ListItem | null}
 */
function parseListItem(line, maxIndent) {
  const match = LIST_ITEM_PATTERN.exec(line);
  if (match === null) {
    return null;
  }
  const indent = measureLeadingSpaces(match[1]);
  if (indent > maxIndent) {
    return null;
  }
  return { indent, marker: match[2], spacesAfterMarker: match[3].length, rest: match[4] };
}

/**
 * 行に、Markakiの記法に変換しないHTMLタグがあるかどうか（インラインコードの中は除く）。
 * @param {string} line
 */
function containsUnsupportedHtmlTag(line) {
  const withoutCode = line.replace(CODE_SPAN_PATTERN, '');
  for (const match of withoutCode.matchAll(HTML_TAG_PATTERN)) {
    if (!CONVERTED_HTML_TAGS.has(match[1])) {
      return true;
    }
  }
  return false;
}

/**
 * 空行の後の字下げした行が、どの項目の続きの段落かを求める。
 * 最も深い項目から祖先へさかのぼり、本文の開始列が字下げ以下の最初の項目を探す。
 * その項目の本文の開始列から4つ以上深い字下げ（字下げのコードブロック）は、どの項目の段落にもしない。
 * @param {{ markdownContentColumn: number }[]} items 1段目から最も深い項目まで
 * @param {number} leadingSpaces 行頭の空白の幅
 * @returns {number} 項目の添字。どの項目の段落でもなければ -1
 */
function findOwnerItemDepth(items, leadingSpaces) {
  for (let depth = items.length - 1; depth >= 0; depth--) {
    const column = items[depth].markdownContentColumn;
    if (leadingSpaces >= column) {
      return leadingSpaces < column + INDENTED_CODE_WIDTH ? depth : -1;
    }
  }
  return -1;
}

/**
 * 項目が段落を中断できるかどうか（CommonMarkの規則）。
 * 段落の直後では、「1」以外の番号で始まる番号付きリストと、中身のない項目は、リストにならず段落の続きになる。
 * @param {ListItem} listItem
 */
function canInterruptParagraph(listItem) {
  if (listItem.rest === '') {
    return false;
  }
  const isOrdered = /^\d/.test(listItem.marker);
  return !isOrdered || Number(listItem.marker.slice(0, -1)) === 1;
}

/**
 * 項目として受け付ける字下げの最大の幅。
 * リストの外では、半角スペース4つ以上の字下げは字下げのコードブロックになる。
 * リストの中では、開いている項目の本文の開始列から数える。
 * @param {{ markdownContentColumn: number } | null} openItem 開いているリストの最後の項目
 */
function maxListItemIndent(openItem) {
  const base = openItem === null ? 0 : openItem.markdownContentColumn;
  return base + INDENTED_CODE_WIDTH - 1;
}

/**
 * 行頭から、指定した幅の分だけ空白を取り除く（タブは幅4）。
 * 途中で切れるタブは、残りの幅の半角スペースにする。
 * @param {string} line
 * @param {number} columns 取り除く幅
 */
function removeLeadingColumns(line, columns) {
  let width = 0;
  let position = 0;
  while (position < line.length && width < columns) {
    const ch = line[position];
    if (ch === ' ') {
      width += 1;
    } else if (ch === '\t') {
      width += 4;
    } else {
      break;
    }
    position += 1;
  }
  const overshoot = Math.max(width - columns, 0);
  return ' '.repeat(overshoot) + line.slice(position);
}

/**
 * i行目から始まる字下げのコードブロックの行を集める（行頭の半角スペース4つ以上の行と、間の空行）。
 * 末尾の空行はコードブロックに含めない。
 * @param {string[]} lines
 * @param {number} startIndex
 * @returns {string[]} 字下げを取り除いた中身の行
 */
function collectIndentedCode(lines, startIndex) {
  const codeLines = [];
  let index = startIndex;
  while (index < lines.length) {
    const rawLine = lines[index];
    if (BLANK_PATTERN.test(rawLine)) {
      codeLines.push('');
    } else if (measureLeadingSpaces(rawLine) >= 4) {
      codeLines.push(removeLeadingColumns(rawLine, 4));
    } else {
      break;
    }
    index += 1;
  }
  while (codeLines.length > 0 && codeLines[codeLines.length - 1] === '') {
    codeLines.pop();
  }
  return codeLines;
}

/**
 * コードブロックの囲みの記号を決める。中身に ``` の行があれば、それより長くする。
 * @param {string[]} codeLines
 */
function chooseFenceMarker(codeLines) {
  let length = 3;
  for (const codeLine of codeLines) {
    const run = /^ {0,3}(`+)/.exec(codeLine);
    if (run !== null && run[1].length >= length) {
      length = run[1].length + 1;
    }
  }
  return '`'.repeat(length);
}

/**
 * 次の行が、今の行と同じブロック（段落・引用・項目）の続きかどうか。
 * 行末の「\」が改行の記号になるのは、続きの行があるときだけ。
 * @param {string | undefined} nextLine
 * @param {boolean} isQuote 今の行が引用かどうか
 */
function isContinuedByNextLine(nextLine, isQuote) {
  if (nextLine === undefined || BLANK_PATTERN.test(nextLine)) {
    return false;
  }
  if (QUOTE_PATTERN.test(nextLine)) {
    return isQuote;
  }
  return !(
    HEADING_PATTERN.test(nextLine) ||
    RULE_PATTERN.test(nextLine) ||
    parseFenceOpening(nextLine) !== null ||
    parseListItem(nextLine, Infinity) !== null ||
    FOOTNOTE_PATTERN.test(nextLine)
  );
}

/**
 * 行末の改行の記号（行末の「\」）を取り除く。続きの行がないときの「\」は文字なので残す。
 * 行末の半角スペースは先に取り除いてある。
 */
function removeHardBreakBackslash(text, isContinued) {
  if (isContinued && /(?<!\\)\\$/.test(text)) {
    return text.slice(0, -1);
  }
  return text;
}

/** 行頭の文字参照 &#32; &#9;（Markaki → Markdown でのエスケープ）を元の文字に戻す。 */
function restoreLeadingEntity(text) {
  if (text.startsWith('&#32;')) {
    return ' ' + text.slice('&#32;'.length);
  }
  if (text.startsWith('&#9;')) {
    return '\t' + text.slice('&#9;'.length);
  }
  return text;
}

/** 本文をMarkakiのインラインに変換する。 */
function convertBodyText(text, isContinued) {
  return convertInlineToMarkaki(removeHardBreakBackslash(text, isContinued));
}

/**
 * 行頭の記号の並びをインラインコードで囲む。
 * Markakiにはエスケープがないため、記号を文字のまま残すときはコードとして逃がす（spec 変換方針2）。
 * @param {string} text
 * @param {RegExp} leadingSymbols 行頭の記号の並びに合うパターン（^ 付き）
 */
function protectLeadingSymbols(text, leadingSymbols) {
  const match = leadingSymbols.exec(text);
  if (match === null) {
    return text;
  }
  return '`' + match[0] + '`' + text.slice(match[0].length);
}

/**
 * 見出しをMarkakiの1行にする。
 * 中身が「▼」で始まると記号とつながって階層が変わるため、中身の「▼」はコードで囲む。
 * @param {RegExpExecArray} heading HEADING_PATTERN の結果
 */
function renderHeading(heading) {
  const marker = HEADING_MARKERS[heading[1].length - 1];
  let content = convertInlineToMarkaki(heading[2] ?? '');
  if (marker.endsWith('▼')) {
    content = protectLeadingSymbols(content, /^▼+/);
  }
  return marker + content;
}

// ---------------------------------------------------------------------------
// リストの状態
// ---------------------------------------------------------------------------

/**
 * リストの階層を覚えておく。本文のリストと、引用の中のリストで別々に使う。
 * 各階層の項目について、Markdown側の本文の開始列と、Markaki側の本文の開始位置（全角の文字数）を持つ。
 */
class MarkakiListState {
  constructor() {
    /** @type {{ markdownContentColumn: number, markakiContentPosition: number }[]} */
    this.stack = [];
  }

  reset() {
    this.stack = [];
  }

  isOpen() {
    return this.stack.length > 0;
  }

  lastItem() {
    return this.stack[this.stack.length - 1];
  }

  /** 開いている最後の項目。リストが開いていなければ null。 */
  openItemOrNull() {
    return this.isOpen() ? this.lastItem() : null;
  }

  /**
   * 項目をMarkakiの1行にする。
   * @param {ListItem} listItem parseListItem の結果
   * @param {boolean} isContinued 次の行が項目の続きかどうか
   */
  renderItem(listItem, isContinued) {
    const { indent, marker, rest } = listItem;
    let spacesAfterMarker = listItem.spacesAfterMarker;
    // 記号の後の空白が5つ以上（字下げのコード）や、中身がないときは、本文は記号の1つ後から
    if (spacesAfterMarker >= 5 || rest === '') {
      spacesAfterMarker = 1;
    }
    const markdownContentColumn = indent + marker.length + spacesAfterMarker;

    // 親の項目：本文の開始列が、この項目の字下げ以下である最も深い項目
    let level = 1;
    for (let depthIndex = this.stack.length - 1; depthIndex >= 0; depthIndex--) {
      if (indent >= this.stack[depthIndex].markdownContentColumn) {
        level = depthIndex + 2;
        break;
      }
    }
    this.stack = this.stack.slice(0, level - 1);

    let markakiMarker;
    let content = rest;
    const isBullet = /^[-*+]$/.test(marker);
    const task = isBullet ? TASK_PATTERN.exec(rest) : null;
    if (task) {
      markakiMarker = taskStateFromMarkdownBox(task[1]).markaki;
      content = task[2] ?? '';
      // 中身のないチェックリストの項目に置いた空白の文字参照（Markaki → Markdown の出力）は、中身なしに戻す
      if (content === EMPTY_TASK_CONTENT) {
        content = '';
      }
    } else if (isBullet) {
      markakiMarker = '・';
    } else {
      markakiMarker = asciiDigitsToFullwidth(marker.slice(0, -1)) + '）';
    }

    const markakiIndent = level === 1 ? 0 : this.stack[level - 2].markakiContentPosition;
    this.stack.push({
      markdownContentColumn,
      markakiContentPosition: markakiIndent + markakiMarker.length,
    });
    // 箇条書きの中身が「未）」「続）」などで始まると、チェックリストとして読まれてしまうため、コードで囲む
    let body = convertBodyText(content, isContinued);
    if (markakiMarker === '・') {
      body = body.replace(MARKAKI_TASK_MARKER_PATTERN, (symbols) => '`' + symbols + '`');
    }
    return FULLWIDTH_SPACE.repeat(markakiIndent) + markakiMarker + body;
  }
}

/**
 * 行頭にあるとMarkakiのブロックの記法として読まれてしまう書き出し。
 * Markakiは、Markdownの書き方（- 1. # >）も入力として受け付けるため、それも含める。
 */
const MARKAKI_LINE_START_PATTERNS = [
  // 見出し（■ ◆ ▼）
  /^[■◆▼]+/,
  // 区切り線（＝ を3本以上。行末の全角スペースは無視される）
  /^＝{3,}　*$/,
  // 脚注の内容（※１） ※1））
  new RegExp(`^※${MARKAKI_NUMBER_SOURCE}）`),
  // 引用（＞ と、半角の「> 」）
  /^＞+/,
  /^>(?=[ >＞]|$)/,
  // チェックリスト（未） 続） ？） ・未） など）
  new RegExp(`^・?${MARKAKI_TASK_CHARACTER_CLASS}）`),
  // 箇条書き（・）
  /^・/,
  // 番号付きリスト（１） 1） １． ①）。
  // 「．」の直後が数字のときと、「．」の後に中身がないときは本文（１．５倍、２０２６．）
  new RegExp(`^${MARKAKI_NUMBER_SOURCE}）`),
  new RegExp(`^${MARKAKI_NUMBER_SOURCE}．(?![０-９0-9])(?=.*[^ 　])`),
  // 番号付きリスト（（１））
  new RegExp(`^（${MARKAKI_NUMBER_SOURCE}）`),
  new RegExp(`^${CIRCLED_NUMBER_CLASS}`, 'u'),
  // Markdownの箇条書き・番号付きリスト（- 1.）。記号の後に空白があるときだけ項目になる
  /^[-*+](?= )/,
  /^\d{1,9}[.)](?= )/,
  // Markdownの見出し（#）。「#」だけの行も見出しになる
  /^#{1,6}(?= |$)/,
  // Markdownの区切り線（--- ***）
  /^(?:-{3,}|\*{3,})$/,
  // Markdownの脚注の内容（[^1]:）
  /^\[\^[^\]\s]+\]:/,
];

/** 引用の外の本文では、~~~ もコードブロックの始まりとして読まれる（引用の中では読まれない）。 */
const MARKAKI_LINE_START_PATTERNS_OUTSIDE_QUOTE = [...MARKAKI_LINE_START_PATTERNS, /^~{3,}/];

/**
 * 行頭がMarkakiのブロックの記法として読まれてしまう場合は、その記号をコードで囲む。
 * Markakiにはエスケープがないため、記号を文字のまま残すときはコードとして逃がす（spec 変換方針2）。
 * 段落・引用の中身・項目の続きの行など、本文の行に使う。
 * @param {string} text Markakiのインラインに変換済みの文字列
 * @param {RegExp[]} patterns 記法として読まれる書き出しのパターン
 */
function protectMarkakiLineStart(text, patterns) {
  const [, indent, rest] = /^([ 　\t]*)(.*)$/.exec(text);
  for (const pattern of patterns) {
    const match = pattern.exec(rest);
    if (match !== null) {
      return indent + '`' + match[0] + '`' + rest.slice(match[0].length);
    }
  }
  return text;
}

/**
 * 本文の行（段落・項目の続きの行）をMarkakiに変換する（インライン変換＋行頭の記号を逃がす）。
 * @param {string} text
 * @param {boolean} isContinued 次の行が同じブロックの続きかどうか
 */
function convertBodyLine(text, isContinued) {
  return protectMarkakiLineStart(convertBodyText(text, isContinued), MARKAKI_LINE_START_PATTERNS_OUTSIDE_QUOTE);
}

/**
 * 引用の中身の行をMarkakiに変換する（インライン変換＋行頭の記号を逃がす）。
 * @param {string} text
 * @param {boolean} isContinued 次の行が引用の続きかどうか
 */
function convertQuoteBodyLine(text, isContinued) {
  return protectMarkakiLineStart(convertBodyText(text, isContinued), MARKAKI_LINE_START_PATTERNS);
}

// ---------------------------------------------------------------------------
// 変換の本体
// ---------------------------------------------------------------------------

/**
 * @typedef {object} MarkakiRecord
 * @property {string} kind  'blank' | 'code' | 'table' | 'heading' | 'rule' | 'footnote' | 'quote' | 'list' | 'paragraph'
 * @property {string} text
 * @property {number} [depth]       引用の深さ
 * @property {string} [quoteBlock]  引用の中身の種類 'empty' | 'heading' | 'list' | 'text'
 * @property {boolean} [isCode]     リスト項目の中のコードブロックの行
 * @property {string} [markakiIndent] 空行を挟んだ項目の続きの段落の字下げ（全角スペース）
 */

/**
 * MarkdownをMarkakiに変換する。
 * @param {string} source
 * @param {{ onWarning?: (warning: { code: string, line: number, message: string }) => void }} options
 */
export function markdownToMarkaki(source, options = {}) {
  const warn = options.onWarning ?? (() => {});
  /**
   * まだ通知していない警告（行の順）。変換の最後にまとめて通知する。
   * @type {{ code: string, line: number, message: string }[]}
   */
  let pendingWarnings = [];
  const { lines, endsWithNewline } = splitLines(source);

  /** @type {MarkakiRecord[]} */
  const records = [];
  const list = new MarkakiListState();
  const quoteList = new MarkakiListState();
  let quoteListDepth = 0;

  /**
   * 開いているコードブロック。リストの中なら、Markdown側で取り除く字下げの列と、Markaki側の字下げを持つ。
   * @type {{ fence: import('./fence.js').Fence, column: number | null, markakiIndent: string } | null}
   */
  let openCode = null;

  /**
   * 空行の直前で開いていたリストの項目（1段目から最も深い項目まで）。空行の後の、項目の続きの段落の判定に使う。
   * @type {{ markdownContentColumn: number, markakiContentPosition: number }[]}
   */
  let itemsBeforeBlank = [];

  /** 空行の直前が脚注の内容（またはその段落）だったかどうか。空行の後の、脚注の2つ目以降の段落の判定に使う。 */
  let footnoteBeforeBlank = false;

  let index = 0;
  while (index < lines.length) {
    const rawLine = lines[index];
    const nextLine = lines[index + 1];

    // コードブロックの中は、そのまま通す
    if (openCode !== null) {
      if (openCode.column === null) {
        records.push({ kind: 'code', text: rawLine });
        if (isFenceClosing(rawLine, openCode.fence)) {
          openCode = null;
        }
      } else {
        // 項目の本文の開始列に届かない行が来たら、項目もコードブロックも終わる。その行は改めて判定する
        if (!BLANK_PATTERN.test(rawLine) && measureLeadingSpaces(rawLine) < openCode.column) {
          openCode = null;
          continue;
        }
        const content = removeLeadingColumns(rawLine, openCode.column);
        records.push({ kind: 'list', text: content === '' ? '' : openCode.markakiIndent + content, isCode: true });
        if (isFenceClosing(content, openCode.fence)) {
          openCode = null;
        }
      }
      index += 1;
      continue;
    }

    // 行末の半角スペース（Markdownの改行の記号）は取り除く
    const line = rawLine.replace(/[ \t]+$/, '');
    const previous = records[records.length - 1];
    const lineNumber = index + 1;

    // 受け付けない構文の警告。変換は止めず、Markakiの記法か本文として出力する。
    // 行の種類が決まった後で取り消すことがあるため、いったん pendingWarnings にためる
    if (previous !== undefined && previous.kind === 'paragraph' && SETEXT_UNDERLINE_PATTERN.test(line)) {
      pendingWarnings.push({
        code: 'setext-heading',
        line: lineNumber,
        message: 'Setext見出し（下線式の見出し）には対応していません。見出しは「# 」で書いてください。',
      });
    }
    if (containsUnsupportedHtmlTag(line)) {
      pendingWarnings.push({
        code: 'html-tag',
        line: lineNumber,
        message: 'HTMLタグはMarkakiでは文字として扱われ、Markdownに戻すとエスケープされます。',
      });
    }

    if (!QUOTE_PATTERN.test(line)) {
      quoteList.reset();
    }

    // リストの項目の中のコードブロック（項目の本文の開始列まで字下げした囲み）
    if (previous !== undefined && previous.kind === 'list' && list.isOpen()) {
      const column = list.lastItem().markdownContentColumn;
      if (measureLeadingSpaces(line) >= column) {
        const fenceLine = removeLeadingColumns(line, column);
        const fence = parseFenceOpening(fenceLine);
        if (fence !== null) {
          const markakiIndent = FULLWIDTH_SPACE.repeat(list.lastItem().markakiContentPosition);
          openCode = { fence, column, markakiIndent };
          records.push({ kind: 'list', text: markakiIndent + fenceLine, isCode: true });
          index += 1;
          continue;
        }
      }
    }

    const fence = parseFenceOpening(line);
    if (fence !== null) {
      list.reset();
      openCode = { fence, column: null, markakiIndent: '' };
      records.push({ kind: 'code', text: rawLine });
      index += 1;
      continue;
    }

    if (BLANK_PATTERN.test(line)) {
      // 項目の続きの段落（markakiIndent を持つ段落）の後の空行では、項目とのつながりを保つ
      const followsItemParagraph = previous !== undefined && previous.kind === 'paragraph' && previous.markakiIndent !== undefined;
      if (list.isOpen()) {
        itemsBeforeBlank = [...list.stack];
      } else if (previous === undefined || (previous.kind !== 'blank' && !followsItemParagraph)) {
        itemsBeforeBlank = [];
      }
      // 脚注の段落の後の空行でも、脚注とのつながりを保つ
      if (previous !== undefined && previous.kind === 'footnote') {
        footnoteBeforeBlank = true;
      } else if (previous === undefined || (previous.kind !== 'blank' && !followsItemParagraph)) {
        footnoteBeforeBlank = false;
      }
      list.reset();
      records.push({ kind: 'blank', text: '' });
      index += 1;
      continue;
    }

    // 表は、そのまま通す
    if (isTableStart(lines, index)) {
      list.reset();
      while (index < lines.length && lines[index].includes('|') && !BLANK_PATTERN.test(lines[index])) {
        records.push({ kind: 'table', text: lines[index] });
        index += 1;
      }
      continue;
    }

    // 見出し
    const heading = HEADING_PATTERN.exec(line);
    if (heading) {
      list.reset();
      records.push({ kind: 'heading', text: renderHeading(heading) });
      index += 1;
      continue;
    }

    // 区切り線（Setext見出しには対応しないので、文字の行の直後でも区切り線）
    if (RULE_PATTERN.test(line)) {
      list.reset();
      records.push({ kind: 'rule', text: RULE_TEXT });
      index += 1;
      continue;
    }

    // 脚注の内容
    const footnote = FOOTNOTE_PATTERN.exec(line);
    if (footnote) {
      list.reset();
      const label = footnote[1];
      const content = convertBodyText(footnote[2], isContinuedByNextLine(nextLine, false));
      const text = /^\d+$/.test(label) ? `※${asciiDigitsToFullwidth(label)}）${content}` : `[^${label}]: ${content}`;
      records.push({ kind: 'footnote', text });
      index += 1;
      continue;
    }

    // 引用
    if (QUOTE_PATTERN.test(line)) {
      list.reset();
      const quote = parseQuote(line);
      if (quote.depth !== quoteListDepth) {
        quoteList.reset();
        quoteListDepth = quote.depth;
      }
      records.push(convertQuoteLine(quote, quoteList, isContinuedByNextLine(nextLine, true)));
      index += 1;
      continue;
    }

    // リストの項目。空行の直後は、空行の前の項目の中の入れ子になれる
    const lastItemBeforeBlank = itemsBeforeBlank.length > 0 ? itemsBeforeBlank[itemsBeforeBlank.length - 1] : null;
    const openItem = list.isOpen() ? list.lastItem() : previous !== undefined && previous.kind === 'blank' ? lastItemBeforeBlank : null;
    const listItem = parseListItem(line, maxListItemIndent(openItem));
    // 段落（脚注の内容を含む）の直後では、段落を中断できない項目は段落の続きになる
    const followsParagraph = previous !== undefined && (previous.kind === 'paragraph' || previous.kind === 'footnote');
    if (listItem && (!followsParagraph || canInterruptParagraph(listItem))) {
      records.push({ kind: 'list', text: list.renderItem(listItem, isContinuedByNextLine(nextLine, false)) });
      index += 1;
      continue;
    }

    // 脚注の続きの行（字下げした行と、Markdownの遅延継続の行）。全角スペース1つで字下げする。
    // Markakiでは脚注の直後の字下げした行はすべて脚注の続きになるため、行頭の記号をコードで囲む必要はない
    if (previous !== undefined && previous.kind === 'footnote') {
      const content = convertBodyText(line.replace(/^[ \t]+/, ''), isContinuedByNextLine(nextLine, false));
      records.push({ kind: 'footnote', text: FULLWIDTH_SPACE + content });
      index += 1;
      continue;
    }

    // 項目の続きの行（字下げした行と、Markdownの遅延継続の行）
    // ただしコードブロックの直後は遅延継続にならず、本文の開始列まで字下げした行だけが続き
    const followsCode = previous !== undefined && previous.isCode === true;
    if (
      previous !== undefined &&
      previous.kind === 'list' &&
      list.isOpen() &&
      (!followsCode || measureLeadingSpaces(line) >= list.lastItem().markdownContentColumn)
    ) {
      const content = convertBodyLine(line.replace(/^[ \t]+/, ''), isContinuedByNextLine(nextLine, false));
      records.push({ kind: 'list', text: FULLWIDTH_SPACE.repeat(list.lastItem().markakiContentPosition) + content });
      index += 1;
      continue;
    }

    // 引用の遅延継続の行（「>」のない行が引用の直後に続く）
    if (previous !== undefined && previous.kind === 'quote' && previous.quoteBlock !== 'empty') {
      const content = convertQuoteBodyLine(line.replace(/^[ \t]+/, ''), isContinuedByNextLine(nextLine, true));
      records.push({ kind: 'quote', text: '＞'.repeat(previous.depth) + content, depth: previous.depth, quoteBlock: 'text' });
      index += 1;
      continue;
    }

    // 空行を挟んだ、リスト項目の続きの段落（項目の本文の開始列から、4つ未満の字下げ）。
    // Markakiでは空行でリストが終わるため、項目の本文の位置まで全角スペースで字下げした段落にする
    // 段落が属する項目は、最も深い項目から祖先へさかのぼって、本文の開始列が字下げ以下の項目とする
    const leadingSpaces = measureLeadingSpaces(line);
    const ownerDepth = previous !== undefined && previous.kind === 'blank' ? findOwnerItemDepth(itemsBeforeBlank, leadingSpaces) : -1;
    if (ownerDepth >= 0) {
      const ownerItem = itemsBeforeBlank[ownerDepth];
      // 祖先の項目の段落が来たら、それより深い項目は終わる
      itemsBeforeBlank = itemsBeforeBlank.slice(0, ownerDepth + 1);
      const markakiIndent = FULLWIDTH_SPACE.repeat(ownerItem.markakiContentPosition);
      const content = convertBodyLine(line.replace(/^[ \t]+/, ''), isContinuedByNextLine(nextLine, false));
      records.push({ kind: 'paragraph', text: markakiIndent + content, markakiIndent });
      index += 1;
      continue;
    }

    // 空行を挟んだ、脚注の2つ目以降の段落（GFMでは半角スペース4つから8つ未満の字下げ）。
    // Markakiでは空行で脚注が終わるため、リストの項目の続きの段落と同じく、全角スペース1つで字下げした段落にする
    if (
      previous !== undefined &&
      previous.kind === 'blank' &&
      footnoteBeforeBlank &&
      leadingSpaces >= FOOTNOTE_PARAGRAPH_INDENT_WIDTH &&
      leadingSpaces < FOOTNOTE_PARAGRAPH_INDENT_WIDTH + INDENTED_CODE_WIDTH
    ) {
      const markakiIndent = FULLWIDTH_SPACE;
      const content = convertBodyLine(line.replace(/^[ \t]+/, ''), isContinuedByNextLine(nextLine, false));
      records.push({ kind: 'paragraph', text: markakiIndent + content, markakiIndent });
      index += 1;
      continue;
    }

    // 字下げのコードブロック（行頭の半角スペース4つ以上）。段落の途中では段落の続きになる。
    // Markakiには字下げのコードブロックがないため、``` の囲みにする
    if (leadingSpaces >= 4 && (previous === undefined || previous.kind !== 'paragraph')) {
      list.reset();
      // コードブロックの中のHTMLタグは文字のまま正しく残るため、この行のHTMLタグの警告は取り消す。
      // 2行目からはこの分岐でまとめて読むため、行の先頭の警告の判定は通らない
      pendingWarnings = pendingWarnings.filter((warning) => !(warning.code === 'html-tag' && warning.line === lineNumber));
      const codeLines = collectIndentedCode(lines, index);
      const marker = chooseFenceMarker(codeLines);
      records.push({ kind: 'code', text: marker });
      for (const codeLine of codeLines) {
        records.push({ kind: 'code', text: codeLine });
      }
      records.push({ kind: 'code', text: marker });
      index += codeLines.length;
      continue;
    }

    // 段落。項目の続きの段落の後の行は、同じ字下げにそろえる
    list.reset();
    const paragraphIndent = previous !== undefined && previous.kind === 'paragraph' ? previous.markakiIndent ?? '' : '';
    if (paragraphIndent !== '') {
      const content = convertBodyLine(line.replace(/^[ \t]+/, ''), isContinuedByNextLine(nextLine, false));
      records.push({ kind: 'paragraph', text: paragraphIndent + content, markakiIndent: paragraphIndent });
    } else {
      records.push({
        kind: 'paragraph',
        text: convertBodyLine(restoreLeadingEntity(line), isContinuedByNextLine(nextLine, false)),
      });
    }
    index += 1;
  }

  for (const warning of pendingWarnings) {
    warn(warning);
  }
  return joinLines(layoutRecords(records), endsWithNewline);
}

/**
 * 引用の1行を変換する。中身が見出しやリストの項目なら、引用の中の見出し・リストにする。
 * @param {{ depth: number, content: string }} quote
 * @param {MarkakiListState} quoteList 同じ深さの引用の中のリストの状態
 * @param {boolean} isContinued 次の行が引用の続きかどうか
 * @returns {MarkakiRecord}
 */
function convertQuoteLine(quote, quoteList, isContinued) {
  const prefix = '＞'.repeat(quote.depth);
  const record = { kind: 'quote', depth: quote.depth };

  const heading = HEADING_PATTERN.exec(quote.content);
  if (heading) {
    quoteList.reset();
    return { ...record, text: prefix + renderHeading(heading), quoteBlock: 'heading' };
  }
  const listItem = parseListItem(quote.content, maxListItemIndent(quoteList.openItemOrNull()));
  if (listItem) {
    return { ...record, text: prefix + quoteList.renderItem(listItem, isContinued), quoteBlock: 'list' };
  }
  quoteList.reset();
  // 中身の行頭がMarkakiの記法（＞ ■ ・ など）として読まれる場合は、コードで囲む
  const content = convertQuoteBodyLine(restoreLeadingEntity(quote.content), isContinued);
  return { ...record, text: prefix + content, quoteBlock: content === '' ? 'empty' : 'text' };
}

// ---------------------------------------------------------------------------
// 出力の組み立て
// ---------------------------------------------------------------------------

/**
 * Markaki → Markdown で遅延継続を防ぐために入れた、中身のない引用の行かどうか。Markakiには不要。
 * - ネストが浅くなる所（「> > 文」「>」「> 文」の「>」）
 * - 引用の中のリストの直後に文が続く所（「> - 項目」「>」「> 文」の「>」）
 * - 引用の中の文の直後にリストが続く所（「> 文」「>」「> 2. 項目」の「>」）
 */
function isSeparatorQuote(previous, current, next) {
  if (current.kind !== 'quote' || current.quoteBlock !== 'empty') {
    return false;
  }
  if (previous === undefined || previous.kind !== 'quote' || previous.quoteBlock === 'empty') {
    return false;
  }
  if (next === undefined || next.kind !== 'quote' || next.quoteBlock === 'empty' || next.depth !== current.depth) {
    return false;
  }
  if (previous.depth > current.depth) {
    return true;
  }
  if (previous.depth !== current.depth) {
    return false;
  }
  const listThenText = previous.quoteBlock === 'list' && next.quoteBlock === 'text';
  const textThenList = previous.quoteBlock === 'text' && next.quoteBlock === 'list';
  return listThenText || textThenList;
}

/**
 * レコードの並びから、Markakiの行を組み立てる。
 * 連続した空行は1つにまとめ、先頭と末尾の空行は取り除く。
 * @param {MarkakiRecord[]} records
 * @returns {string[]}
 */
function layoutRecords(records) {
  /** @type {MarkakiRecord[]} */
  const kept = [];
  for (let index = 0; index < records.length; index++) {
    const current = records[index];
    if (current.kind === 'blank') {
      const previous = kept[kept.length - 1];
      if (previous !== undefined && previous.kind !== 'blank') {
        kept.push(current);
      }
      continue;
    }
    if (isSeparatorQuote(records[index - 1], current, records[index + 1])) {
      continue;
    }
    kept.push(current);
  }
  while (kept.length > 0 && kept[kept.length - 1].kind === 'blank') {
    kept.pop();
  }
  return kept.map((record) => record.text);
}
