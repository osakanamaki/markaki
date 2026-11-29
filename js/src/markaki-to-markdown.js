// Markaki → Markdown の変換。
//
// 1. 入力を1行ずつ読み、行の種類（見出し・リスト・引用など）を判定して「レコード」にする。
// 2. レコードの並びを見て、Markdownで必要な空行・行末の改行（半角スペース2つ）を補って出力する。

import {
  CIRCLED_NUMBER_CLASS,
  circledNumberToInteger,
  fullwidthDigitsToAscii,
  joinLines,
  measureIndentWidth,
  splitLines,
} from './chars.js';
import {
  convertInlineToMarkdown,
  escapeMarkdownHeadingEnd,
  escapeMarkdownIndentedCode,
  escapeMarkdownLineStart,
} from './inline.js';
import { ListLevelResolver } from './list-nesting.js';

// ---------------------------------------------------------------------------
// 行の判定に使うパターン
// ---------------------------------------------------------------------------

const FENCE_OPEN_PATTERN = /^(`{3,})/;
const BLANK_PATTERN = /^[ 　\t]*$/;
const TAB_IN_INDENT_PATTERN = /^[ 　]*\t/;

const MARKAKI_HEADING_PATTERN = /^(■|◆|▼+)(.*)$/;
const MARKDOWN_HEADING_PATTERN = /^(#{1,6})(?: +(.*))?$/;

const MARKAKI_RULE_PATTERN = /^＝{3,}$/;
const MARKDOWN_RULE_PATTERN = /^(?:-{3,}|\*{3,})$/;

const MARKAKI_FOOTNOTE_PATTERN = /^※([０-９]+)）(.*)$/;
const MARKDOWN_FOOTNOTE_PATTERN = /^\[\^([^\]\s]+)\]:(?: (.*))?$/;

const ALERT_PATTERN = /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/;

const TABLE_DELIMITER_PATTERN = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;

const INDENT_PATTERN = /^([ 　\t]*)(.*)$/;

// リスト項目の記号。上から順に試す。
const LIST_MARKER_RULES = [
  // チェックリスト（Markaki）：未）済）・未）・済）
  {
    pattern: /^・?(未|済)）(.*)$/,
    toItem: (m) => ({ type: 'task', checked: m[1] === '済', content: m[2] }),
  },
  // 箇条書き（Markaki）：・
  { pattern: /^・(.*)$/, toItem: (m) => ({ type: 'bullet', content: m[1] }) },
  // 番号付きリスト（Markaki）：１）
  {
    pattern: /^([０-９]+)）(.*)$/,
    toItem: (m) => ({ type: 'ordered', number: Number(fullwidthDigitsToAscii(m[1])), content: m[2] }),
  },
  // 番号付きリスト（Markaki）：①
  {
    pattern: new RegExp(`^(${CIRCLED_NUMBER_CLASS})(.*)$`, 'u'),
    toItem: (m) => ({ type: 'ordered', number: circledNumberToInteger(m[1]), content: m[2] }),
  },
  // チェックリスト（Markdown）：- [ ] - [x]
  {
    pattern: /^[-*+] \[([ xX])\](?: +(.*))?$/,
    toItem: (m) => ({ type: 'task', checked: m[1] !== ' ', content: m[2] ?? '' }),
  },
  // 箇条書き（Markdown）：- * +
  { pattern: /^[-*+] +(.*)$/, toItem: (m) => ({ type: 'bullet', content: m[1] }) },
  // 番号付きリスト（Markdown）：1. 1)
  {
    pattern: /^(\d{1,9})[.)] +(.*)$/,
    toItem: (m) => ({ type: 'ordered', number: Number(m[1]), content: m[2] }),
  },
];

// ---------------------------------------------------------------------------
// 行の解析
// ---------------------------------------------------------------------------

/**
 * リスト項目の行なら、その内容を返す。
 * @param {string} line
 */
function parseListItem(line) {
  const [, indent, rest] = INDENT_PATTERN.exec(line);
  for (const rule of LIST_MARKER_RULES) {
    const match = rule.pattern.exec(rest);
    if (match) {
      const item = rule.toItem(match);
      // 記号の後の空白は不要（あっても取り除く）
      item.content = item.content.replace(/^[ 　]+/, '');
      item.indentWidth = measureIndentWidth(indent);
      return item;
    }
  }
  return null;
}

/**
 * 引用の行なら、ネストの深さと中身を返す。
 * 全角の「＞」と、半角の「> 」を受け付ける。
 * @param {string} line
 */
function parseQuote(line) {
  let rest = line;
  let depth = 0;
  while (true) {
    if (rest.startsWith('＞')) {
      rest = rest.slice(1).replace(/^ +/, '');
      depth += 1;
      continue;
    }
    const halfwidth = /^>(?: |(?=[>＞])|$)/.exec(rest);
    if (halfwidth) {
      rest = rest.slice(halfwidth[0].length);
      depth += 1;
      continue;
    }
    break;
  }
  if (depth === 0) {
    return null;
  }
  return { depth, content: rest };
}

/**
 * i行目から表（GFMのテーブル）が始まるかどうか。
 * 1行目に縦線があり、2行目が区切り行であること。
 */
function isTableStart(lines, index) {
  if (index + 1 >= lines.length) {
    return false;
  }
  const header = lines[index];
  const delimiter = lines[index + 1].trim();
  return header.includes('|') && delimiter.includes('|') && TABLE_DELIMITER_PATTERN.test(delimiter);
}

/** 引用の記号の並び（深さ2なら「> >」）。 */
function quotePrefix(depth) {
  return Array(depth).fill('>').join(' ');
}

/** 見出しの記号から階層を求める。 */
function headingLevelFromMarkaki(marker) {
  if (marker === '■') {
    return 1;
  }
  if (marker === '◆') {
    return 2;
  }
  // ▼ が3、▼▼ が4 …… Markdownの上限は6
  return Math.min(marker.length + 2, 6);
}

/** 本文の中身をMarkdownに変換する（インライン変換＋行頭のエスケープ）。 */
function convertBodyText(text) {
  return escapeMarkdownLineStart(convertInlineToMarkdown(text));
}

// ---------------------------------------------------------------------------
// 変換の本体
// ---------------------------------------------------------------------------

/**
 * @typedef {object} MarkdownRecord
 * @property {string} kind  'blank' | 'code' | 'table' | 'heading' | 'rule' | 'footnote' | 'quote' | 'list' | 'paragraph'
 * @property {string} text  出力する行（行末の改行スペースは含まない）
 * @property {number} [depth]          引用の深さ
 * @property {boolean} [isEmptyQuote]  中身のない引用の行
 * @property {boolean} [isAlert]       警告メッセージの1行目（＞[!NOTE]）
 * @property {boolean} [isContinuation] リスト項目の続きの行
 */

/**
 * MarkakiをMarkdownに変換する。
 * @param {string} source
 * @param {{ onWarning?: (warning: { code: string, line: number, message: string }) => void }} options
 */
export function markakiToMarkdown(source, options = {}) {
  const warn = options.onWarning ?? (() => {});
  const { lines, endsWithNewline } = splitLines(source);

  /** @type {MarkdownRecord[]} */
  const records = [];

  // リストの状態
  const levelResolver = new ListLevelResolver();
  /** 各階層の項目の本文が始まる列（Markdown側、半角スペースの数）。添字0が1段目。 */
  let contentColumns = [];
  /** 直前の項目（続きの行の判定に使う）。リストの外では null。 */
  let lastListItem = null;

  const endList = () => {
    levelResolver.reset();
    contentColumns = [];
    lastListItem = null;
  };

  let openFence = null;
  let index = 0;
  while (index < lines.length) {
    const rawLine = lines[index];
    const lineNumber = index + 1;

    // コードブロックの中は、そのまま通す
    if (openFence !== null) {
      records.push({ kind: 'code', text: rawLine });
      const closing = new RegExp(`^${openFence}\`*\\s*$`);
      if (closing.test(rawLine)) {
        openFence = null;
      }
      index += 1;
      continue;
    }

    // 行末の半角スペース・タブは目に見えないため取り除く
    const line = rawLine.replace(/[ \t]+$/, '');

    const fenceMatch = FENCE_OPEN_PATTERN.exec(line);
    if (fenceMatch) {
      endList();
      openFence = fenceMatch[1];
      records.push({ kind: 'code', text: rawLine });
      index += 1;
      continue;
    }

    if (BLANK_PATTERN.test(line)) {
      endList();
      records.push({ kind: 'blank', text: '' });
      index += 1;
      continue;
    }

    if (TAB_IN_INDENT_PATTERN.test(line)) {
      warn({ code: 'tab-indent', line: lineNumber, message: '字下げにタブが使われています。全角スペースか半角スペースを使ってください。' });
    }

    // 表は、そのまま通す
    if (isTableStart(lines, index)) {
      endList();
      while (index < lines.length && lines[index].includes('|') && !BLANK_PATTERN.test(lines[index])) {
        records.push({ kind: 'table', text: lines[index] });
        index += 1;
      }
      continue;
    }

    // 見出し
    const markakiHeading = MARKAKI_HEADING_PATTERN.exec(line);
    const markdownHeading = MARKDOWN_HEADING_PATTERN.exec(line);
    if (markakiHeading || markdownHeading) {
      endList();
      const level = markakiHeading ? headingLevelFromMarkaki(markakiHeading[1]) : markdownHeading[1].length;
      const content = (markakiHeading ? markakiHeading[2] : markdownHeading[2] ?? '').replace(/^[ 　]+/, '');
      const heading = '#'.repeat(level);
      const text = content === '' ? heading : heading + ' ' + escapeMarkdownHeadingEnd(convertInlineToMarkdown(content));
      records.push({ kind: 'heading', text });
      index += 1;
      continue;
    }

    // 区切り線
    if (MARKAKI_RULE_PATTERN.test(line) || MARKDOWN_RULE_PATTERN.test(line)) {
      endList();
      records.push({ kind: 'rule', text: '---' });
      index += 1;
      continue;
    }

    // 脚注の内容
    const markakiFootnote = MARKAKI_FOOTNOTE_PATTERN.exec(line);
    const markdownFootnote = MARKDOWN_FOOTNOTE_PATTERN.exec(line);
    if (markakiFootnote || markdownFootnote) {
      endList();
      const label = markakiFootnote ? fullwidthDigitsToAscii(markakiFootnote[1]) : markdownFootnote[1];
      const content = (markakiFootnote ? markakiFootnote[2] : markdownFootnote[2] ?? '').replace(/^[ 　]+/, '');
      const text = content === '' ? `[^${label}]:` : `[^${label}]: ${convertBodyText(content)}`;
      records.push({ kind: 'footnote', text });
      index += 1;
      continue;
    }

    // 引用
    const quote = parseQuote(line);
    if (quote) {
      endList();
      const isEmptyQuote = quote.content === '';
      const isAlert = ALERT_PATTERN.test(quote.content);
      let text;
      if (isEmptyQuote) {
        text = quotePrefix(quote.depth);
      } else if (isAlert) {
        text = quotePrefix(quote.depth) + ' ' + quote.content;
      } else {
        text = quotePrefix(quote.depth) + ' ' + convertBodyText(quote.content);
      }
      records.push({ kind: 'quote', text, depth: quote.depth, isEmptyQuote, isAlert });
      index += 1;
      continue;
    }

    // リストの項目
    const item = parseListItem(line);
    if (item) {
      const level = levelResolver.resolve(item.indentWidth);
      const indentColumn = level === 1 ? 0 : contentColumns[level - 2];
      let marker;
      if (item.type === 'ordered') {
        marker = `${item.number}.`;
      } else {
        marker = '-';
      }
      contentColumns = contentColumns.slice(0, level - 1);
      contentColumns.push(indentColumn + marker.length + 1);

      let body = item.content === '' ? '' : convertBodyText(item.content);
      if (item.type === 'task') {
        const box = item.checked ? '[x]' : '[ ]';
        body = body === '' ? box : box + ' ' + body;
      }
      const text = ' '.repeat(indentColumn) + marker + (body === '' ? '' : ' ' + body);
      records.push({ kind: 'list', text, isContinuation: false });
      lastListItem = { indentWidth: item.indentWidth, level };
      index += 1;
      continue;
    }

    // 項目の続きの行（項目より2以上深く字下げされた行）
    const [, indent, rest] = INDENT_PATTERN.exec(line);
    if (lastListItem !== null && measureIndentWidth(indent) >= lastListItem.indentWidth + 2) {
      const column = contentColumns[lastListItem.level - 1];
      records.push({ kind: 'list', text: ' '.repeat(column) + convertBodyText(rest), isContinuation: true });
      index += 1;
      continue;
    }

    // 段落
    endList();
    records.push({ kind: 'paragraph', text: escapeMarkdownIndentedCode(convertBodyText(line)) });
    index += 1;
  }

  return joinLines(layoutRecords(records), endsWithNewline);
}

// ---------------------------------------------------------------------------
// 出力の組み立て
// ---------------------------------------------------------------------------

/**
 * 連続した空行を1つにまとめ、先頭と末尾の空行を取り除く。
 * @param {MarkdownRecord[]} records
 */
function collapseBlankRecords(records) {
  const result = [];
  for (const record of records) {
    if (record.kind === 'blank') {
      const previous = result[result.length - 1];
      if (previous !== undefined && previous.kind !== 'blank') {
        result.push(record);
      }
    } else {
      result.push(record);
    }
  }
  while (result.length > 0 && result[result.length - 1].kind === 'blank') {
    result.pop();
  }
  return result;
}

/**
 * 空行なしで隣り合う2つの行の間に、Markdownでは空行が必要かどうか。
 * - 区切り線の前には必ず空行を入れる（文字の行の直後の --- は見出しになるため）
 * - 種類の違うブロックの間には空行を入れる（遅延継続などを防ぐ）
 * - ただし見出しの前後と、区切り線の後は不要
 */
function needsBlankLineBetween(previous, current) {
  if (current.kind === 'rule') {
    return true;
  }
  if (previous.kind === current.kind) {
    return false;
  }
  if (previous.kind === 'heading' || current.kind === 'heading') {
    return false;
  }
  if (previous.kind === 'rule') {
    return false;
  }
  return true;
}

/**
 * 引用のネストが浅くなるとき、間に中身のない引用の行が必要かどうか。
 * （「> > 文」の直後の「> 文」は、遅延継続で深い方の引用に含まれてしまうため）
 */
function needsEmptyQuoteLineBetween(previous, current) {
  return (
    previous.kind === 'quote' &&
    current.kind === 'quote' &&
    current.depth < previous.depth &&
    !previous.isEmptyQuote &&
    !current.isEmptyQuote
  );
}

/**
 * 行末に改行（半角スペース2つ）を付けるかどうか。
 * 次の行が同じ段落・同じ深さの引用・同じ項目の続きのときだけ付ける。
 */
function needsHardLineBreak(current, next) {
  if (next === undefined || next.kind === 'blank') {
    return false;
  }
  if (current.kind === 'paragraph' && next.kind === 'paragraph') {
    return true;
  }
  if (current.kind === 'quote' && next.kind === 'quote') {
    return (
      current.depth === next.depth && !current.isEmptyQuote && !next.isEmptyQuote && !current.isAlert
    );
  }
  if (current.kind === 'list' && next.kind === 'list') {
    return next.isContinuation === true;
  }
  return false;
}

/**
 * レコードの並びから、Markdownの行を組み立てる。
 * @param {MarkdownRecord[]} records
 * @returns {string[]}
 */
function layoutRecords(records) {
  const compact = collapseBlankRecords(records);
  const output = [];
  for (let index = 0; index < compact.length; index++) {
    const current = compact[index];
    if (current.kind === 'blank') {
      output.push('');
      continue;
    }
    const previous = compact[index - 1];
    if (previous !== undefined && previous.kind !== 'blank') {
      if (needsBlankLineBetween(previous, current)) {
        output.push('');
      } else if (needsEmptyQuoteLineBetween(previous, current)) {
        output.push(quotePrefix(current.depth));
      }
    }
    const next = compact[index + 1];
    output.push(current.text + (needsHardLineBreak(current, next) ? '  ' : ''));
  }
  return output;
}
