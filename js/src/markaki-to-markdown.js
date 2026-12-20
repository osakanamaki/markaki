// Markaki → Markdown の変換。
//
// 1. 入力を1行ずつ読み、行の種類（見出し・リスト・引用など）を判定して「レコード」にする。
// 2. レコードの並びを見て、Markdownで必要な空行・行末の改行（半角スペース2つ）を補って出力する。

import {
  CIRCLED_NUMBER_CLASS,
  MARKAKI_NUMBER_SOURCE,
  circledNumberToInteger,
  fullwidthDigitsToAscii,
  joinLines,
  measureIndentWidth,
  splitLines,
} from './chars.js';
import { isFenceClosing, parseFenceOpening } from './fence.js';
import {
  convertInlineToMarkdown,
  escapeMarkdownHeadingEnd,
  escapeMarkdownIndentedCode,
  escapeMarkdownLineStart,
} from './inline.js';
import { ListLevelResolver } from './list-nesting.js';
import {
  MARKAKI_TASK_CHARACTER_CLASS,
  MARKDOWN_TASK_BOX_CLASS,
  taskStateFromMarkaki,
  taskStateFromMarkdownBox,
} from './task-states.js';

// ---------------------------------------------------------------------------
// 行の判定に使うパターン
// ---------------------------------------------------------------------------

const BLANK_PATTERN = /^[ 　\t]*$/;
const TAB_IN_INDENT_PATTERN = /^[ 　]*\t/;

const MARKAKI_HEADING_PATTERN = /^(■|◆|▼+)(.*)$/;
const MARKDOWN_HEADING_PATTERN = /^(#{1,6})(?: +(.*))?$/;

// 行末の全角スペースは、空行の判定と同じく空白として扱う
const MARKAKI_RULE_PATTERN = /^＝{3,}　*$/;
const MARKDOWN_RULE_PATTERN = /^(?:-{3,}|\*{3,})$/;

const MARKAKI_FOOTNOTE_PATTERN = new RegExp(`^※(${MARKAKI_NUMBER_SOURCE})）(.*)$`);
const MARKDOWN_FOOTNOTE_PATTERN = /^\[\^([^\]\s]+)\]:(?: (.*))?$/;

/** 脚注の続きの行とみなす、行頭の字下げの最小の幅（全角スペース1つ）。 */
const FOOTNOTE_CONTINUATION_MIN_WIDTH = 2;
/** Markdownで脚注の続きの行に付ける字下げ。 */
const FOOTNOTE_CONTINUATION_INDENT = '    ';

/** 中身のないチェックリストの項目に置く中身（GFMでチェックボックスにするため）。 */
const EMPTY_TASK_CONTENT = '&nbsp;';

const ALERT_PATTERN = /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/;

const TABLE_DELIMITER_PATTERN = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;

const INDENT_PATTERN = /^([ 　\t]*)(.*)$/;

// リスト項目の記号。上から順に試す。
const LIST_MARKER_RULES = [
  // チェックリスト（Markaki）：未）済）止）続）リ）保）？）と、「・」つきの形（・未））
  {
    form: 'markaki-task',
    pattern: new RegExp(`^・?(${MARKAKI_TASK_CHARACTER_CLASS})）(.*)$`),
    toItem: (m) => ({ type: 'task', taskState: taskStateFromMarkaki(m[1]), content: m[2] }),
  },
  // 箇条書き（Markaki）：・
  { form: 'markaki-bullet', pattern: /^・(.*)$/, toItem: (m) => ({ type: 'bullet', content: m[1] }) },
  // 番号付きリスト（Markaki）：１）。数字は半角でもよい（1））
  {
    form: 'markaki-number',
    pattern: new RegExp(`^(${MARKAKI_NUMBER_SOURCE})）(.*)$`),
    toItem: (m) => ({ type: 'ordered', number: Number(fullwidthDigitsToAscii(m[1])), content: m[2] }),
  },
  // 番号付きリスト（Markaki）：１．
  // 「．」の直後が数字のときは、小数・日付・節の番号なので本文にする（１．５倍）。
  // 「．」の後に中身がないときも、文の終わりの「．」なので本文にする（２０２６．）
  {
    form: 'markaki-period',
    pattern: new RegExp(`^(${MARKAKI_NUMBER_SOURCE})．(?![０-９0-9])(?=.*[^ 　])(.*)$`),
    toItem: (m) => ({ type: 'ordered', number: Number(fullwidthDigitsToAscii(m[1])), content: m[2] }),
  },
  // 番号付きリスト（Markaki）：（１）。脚注の参照（※１）とは「※」で区別される
  {
    form: 'markaki-paren',
    pattern: new RegExp(`^（(${MARKAKI_NUMBER_SOURCE})）(.*)$`),
    toItem: (m) => ({ type: 'ordered', number: Number(fullwidthDigitsToAscii(m[1])), content: m[2] }),
  },
  // 番号付きリスト（Markaki）：①
  {
    form: 'markaki-circled',
    pattern: new RegExp(`^(${CIRCLED_NUMBER_CLASS})(.*)$`, 'u'),
    toItem: (m) => ({ type: 'ordered', number: circledNumberToInteger(m[1]), content: m[2] }),
  },
  // チェックリスト（Markdown）：- [ ] - [x] - [-] - [/] - [>] - [<] - [?]
  {
    form: 'markdown-task',
    pattern: new RegExp(`^[-*+] \\[(${MARKDOWN_TASK_BOX_CLASS})\\](?: +(.*))?$`),
    toItem: (m) => ({ type: 'task', taskState: taskStateFromMarkdownBox(m[1]), content: m[2] ?? '' }),
  },
  // 箇条書き（Markdown）：- * +
  { form: 'markdown-bullet', pattern: /^[-*+] +(.*)$/, toItem: (m) => ({ type: 'bullet', content: m[1] }) },
  // 番号付きリスト（Markdown）：1. 1)
  {
    form: 'markdown-ordered',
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
      const contentWithSpace = item.content;
      item.content = item.content.replace(/^[ 　]+/, '');
      item.indentWidth = measureIndentWidth(indent);
      item.marker = describeMarker(rule.form, rest, contentWithSpace);
      return item;
    }
  }
  return null;
}

/**
 * 行頭の記号の書き方を、リンター向けにまとめる（js/src/lint/ が使う）。
 * @param {string} form 書き方の種類（例：'markaki-bullet'、'markdown-ordered'）
 * @param {string} rest 記号から始まる文字列
 * @param {string} contentWithSpace 記号の後ろの文字列（記号の後の空白を含む）
 * @returns {{ form: string, text: string, spaceAfter: string }}
 */
function describeMarker(form, rest, contentWithSpace) {
  const markerWithSpace = rest.slice(0, rest.length - contentWithSpace.length);
  const text = markerWithSpace.replace(/[ 　]+$/, '');
  const spaceAfter = /^[ 　]*/.exec(rest.slice(text.length))[0];
  return { form, text, spaceAfter };
}

/**
 * 見出しの行なら、階層と中身を返す。
 * @param {string} line
 * @returns {{ level: number, content: string, marker: { form: string, text: string, spaceAfter: string } } | null}
 */
function parseHeading(line) {
  const markaki = MARKAKI_HEADING_PATTERN.exec(line);
  if (markaki) {
    return {
      level: headingLevelFromMarkaki(markaki[1]),
      content: markaki[2].replace(/^[ 　]+/, ''),
      marker: describeMarker('markaki', line, markaki[2]),
    };
  }
  const markdown = MARKDOWN_HEADING_PATTERN.exec(line);
  if (markdown) {
    const contentWithSpace = line.slice(markdown[1].length);
    return {
      level: markdown[1].length,
      content: (markdown[2] ?? '').replace(/^[ 　]+/, ''),
      marker: describeMarker('markdown', line, contentWithSpace),
    };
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
  // markers：行頭の引用の記号の並び（「＞＞」「> > 」など。リンターが書き方を見るために使う）
  return { depth, content: rest, markers: line.slice(0, line.length - rest.length) };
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

/** 見出しをMarkdownの1行にする。 */
function renderHeading(heading) {
  const marker = '#'.repeat(heading.level);
  if (heading.content === '') {
    return marker;
  }
  return marker + ' ' + escapeMarkdownHeadingEnd(convertInlineToMarkdown(heading.content));
}

/** 本文の中身をMarkdownに変換する（インライン変換＋行頭のエスケープ）。 */
function convertBodyText(text) {
  return escapeMarkdownLineStart(convertInlineToMarkdown(text));
}

/** 行頭から、指定した字下げの文字列を取り除く（合わなければ行頭の空白をすべて取り除く）。 */
function removeIndent(line, indent) {
  if (line.startsWith(indent)) {
    return line.slice(indent.length);
  }
  return line.replace(/^[ 　\t]+/, '');
}

// ---------------------------------------------------------------------------
// リストの状態
// ---------------------------------------------------------------------------

/**
 * リストの階層と、Markdown側の字下げの位置を覚えておく。
 * 本文のリストと、引用の中のリストで別々に使う。
 */
class MarkdownListState {
  constructor() {
    this.levelResolver = new ListLevelResolver();
    /** 各階層の項目の本文が始まる列（半角スペースの数）。添字0が1段目。 @type {number[]} */
    this.contentColumns = [];
    /** 直前の項目（続きの行の判定に使う）。リストの外では null。 */
    this.lastItem = null;
  }

  reset() {
    this.levelResolver.reset();
    this.contentColumns = [];
    this.lastItem = null;
  }

  isOpen() {
    return this.lastItem !== null;
  }

  /** 字下げの幅が、直前の項目の続きの行にあたるかどうか（項目より2以上深い）。 */
  isContinuationIndent(indentWidth) {
    return this.lastItem !== null && indentWidth >= this.lastItem.indentWidth + 2;
  }

  /** 直前の項目の本文が始まる列。続きの行はここまで字下げする。 */
  lastContentColumn() {
    return this.contentColumns[this.lastItem.level - 1];
  }

  /**
   * 項目をMarkdownの1行にする。
   * @param {{ type: string, number?: number, taskState?: import('./task-states.js').TaskState, content: string, indentWidth: number }} item
   */
  renderItem(item) {
    const level = this.levelResolver.resolve(item.indentWidth);
    const indentColumn = level === 1 ? 0 : this.contentColumns[level - 2];
    const marker = item.type === 'ordered' ? `${item.number}.` : '-';
    this.contentColumns = this.contentColumns.slice(0, level - 1);
    this.contentColumns.push(indentColumn + marker.length + 1);
    this.lastItem = { indentWidth: item.indentWidth, level };

    let body = item.content === '' ? '' : convertBodyText(item.content);
    if (item.type === 'task') {
      const box = '[' + item.taskState.box + ']';
      // GFMでは、記号の後に中身がないとチェックボックスにならないため、空白の文字参照を置く
      body = box + ' ' + (body === '' ? EMPTY_TASK_CONTENT : body);
    }
    return ' '.repeat(indentColumn) + marker + (body === '' ? '' : ' ' + body);
  }
}

// ---------------------------------------------------------------------------
// 変換の本体
// ---------------------------------------------------------------------------

/**
 * @typedef {object} MarkdownRecord
 * @property {string} kind  'blank' | 'code' | 'table' | 'heading' | 'rule' | 'footnote' | 'quote' | 'list' | 'paragraph'
 * @property {string} text  出力する行（行末の改行スペースは含まない）
 * @property {number} [depth]           引用の深さ
 * @property {string} [quoteBlock]      引用の中身の種類 'empty' | 'alert' | 'heading' | 'list' | 'text'
 * @property {boolean} [isContinuation] リスト項目・脚注の続きの行
 * @property {boolean} [isCode]         リスト項目の中のコードブロックの行
 */

/**
 * MarkakiをMarkdownに変換する。
 * @param {string} source
 * options.onLine は、リンター（js/src/lint/）のための内部用のフック。
 * 入力の各行をどう読んだか（LineInfo）を、1行ずつ通知する。変換の結果には影響しない。
 * @param {string} source
 * @param {{ onWarning?: (warning: { code: string, line: number, message: string }) => void, onLine?: (info: LineInfo) => void }} options
 */
export function markakiToMarkdown(source, options = {}) {
  const warn = options.onWarning ?? (() => {});
  const reportLine = options.onLine ?? (() => {});
  const { lines, endsWithNewline } = splitLines(source);

  /** @type {MarkdownRecord[]} */
  const records = [];
  const list = new MarkdownListState();
  const quoteList = new MarkdownListState();
  let quoteListDepth = 0;

  /**
   * 開いているコードブロック。リストの中なら column（Markdownの字下げ）と indent（Markakiの字下げ）、
   * minimumIndentWidth（項目の中にとどまるのに必要な字下げの幅）を持つ。
   * @type {{ fence: import('./fence.js').Fence, column: number | null, indent: string, minimumIndentWidth: number } | null}
   */
  let openCode = null;

  let index = 0;
  while (index < lines.length) {
    const rawLine = lines[index];
    const lineNumber = index + 1;

    // コードブロックの中は、そのまま通す
    if (openCode !== null) {
      if (openCode.column === null) {
        reportLine(createLineInfo(lineNumber, 'code', rawLine));
        records.push({ kind: 'code', text: rawLine });
        if (isFenceClosing(rawLine, openCode.fence)) {
          openCode = null;
        }
      } else {
        // 項目の字下げに届かない行が来たら、項目もコードブロックも終わる。その行は改めて判定する
        const rawIndent = INDENT_PATTERN.exec(rawLine)[1];
        if (!BLANK_PATTERN.test(rawLine) && measureIndentWidth(rawIndent) < openCode.minimumIndentWidth) {
          openCode = null;
          continue;
        }
        const content = removeIndent(rawLine, openCode.indent);
        const codeIndent = rawLine.slice(0, rawLine.length - content.length);
        reportLine(createLineInfo(lineNumber, 'code', rawLine, { indent: codeIndent, isInListItem: true }));
        const text = content === '' ? '' : ' '.repeat(openCode.column) + content;
        records.push({ kind: 'list', text, isContinuation: true, isCode: true });
        if (isFenceClosing(content, openCode.fence)) {
          openCode = null;
        }
      }
      index += 1;
      continue;
    }

    // 行末の半角スペース・タブは目に見えないため取り除く
    const line = rawLine.replace(/[ \t]+$/, '');
    const [, indent, indentedRest] = INDENT_PATTERN.exec(line);

    if (parseQuote(line) === null) {
      quoteList.reset();
    }

    // リストの項目の中のコードブロック（項目より2以上深く字下げした囲み）
    if (list.isContinuationIndent(measureIndentWidth(indent))) {
      const fence = parseFenceOpening(indentedRest);
      if (fence !== null) {
        const column = list.lastContentColumn();
        openCode = { fence, column, indent, minimumIndentWidth: list.lastItem.indentWidth + 2 };
        reportLine(createLineInfo(lineNumber, 'code', rawLine, { indent, isInListItem: true }));
        records.push({ kind: 'list', text: ' '.repeat(column) + indentedRest, isContinuation: true, isCode: true });
        index += 1;
        continue;
      }
    }

    const fence = parseFenceOpening(line);
    if (fence !== null) {
      const previousIndentWidth = list.isOpen() ? list.lastItem.indentWidth : null;
      list.reset();
      openCode = { fence, column: null, indent: '', minimumIndentWidth: 0 };
      reportLine(createLineInfo(lineNumber, 'code', rawLine, { indent, previousIndentWidth }));
      records.push({ kind: 'code', text: rawLine });
      index += 1;
      continue;
    }

    if (BLANK_PATTERN.test(line)) {
      reportLine(createLineInfo(lineNumber, 'blank', rawLine));
      list.reset();
      records.push({ kind: 'blank', text: '' });
      index += 1;
      continue;
    }

    if (TAB_IN_INDENT_PATTERN.test(line)) {
      warn({ code: 'tab-indent', line: lineNumber, message: '字下げにタブが使われています。全角スペースか半角スペースを使ってください。' });
    }

    // 表は、そのまま通す
    if (isTableStart(lines, index)) {
      list.reset();
      while (index < lines.length && lines[index].includes('|') && !BLANK_PATTERN.test(lines[index])) {
        reportLine(createLineInfo(index + 1, 'table', lines[index]));
        records.push({ kind: 'table', text: lines[index] });
        index += 1;
      }
      continue;
    }

    // 見出し
    const heading = parseHeading(line);
    if (heading !== null) {
      reportLine(createLineInfo(lineNumber, 'heading', rawLine, { marker: heading.marker, body: heading.content }));
      list.reset();
      records.push({ kind: 'heading', text: renderHeading(heading) });
      index += 1;
      continue;
    }

    // 区切り線
    if (MARKAKI_RULE_PATTERN.test(line) || MARKDOWN_RULE_PATTERN.test(line)) {
      const form = MARKAKI_RULE_PATTERN.test(line) ? 'markaki' : 'markdown';
      reportLine(createLineInfo(lineNumber, 'rule', rawLine, { marker: { form, text: line, spaceAfter: '' } }));
      list.reset();
      records.push({ kind: 'rule', text: '---' });
      index += 1;
      continue;
    }

    // 脚注の内容
    const markakiFootnote = MARKAKI_FOOTNOTE_PATTERN.exec(line);
    const markdownFootnote = MARKDOWN_FOOTNOTE_PATTERN.exec(line);
    if (markakiFootnote || markdownFootnote) {
      list.reset();
      const label = markakiFootnote ? fullwidthDigitsToAscii(markakiFootnote[1]) : markdownFootnote[1];
      const contentWithSpace = markakiFootnote ? markakiFootnote[2] : markdownFootnote[2] ?? '';
      const content = contentWithSpace.replace(/^[ 　]+/, '');
      const marker = describeMarker(markakiFootnote ? 'markaki' : 'markdown', line, contentWithSpace);
      reportLine(createLineInfo(lineNumber, 'footnote', rawLine, { marker, body: content, footnoteLabel: label }));
      const text = content === '' ? `[^${label}]:` : `[^${label}]: ${convertBodyText(content)}`;
      records.push({ kind: 'footnote', text });
      index += 1;
      continue;
    }

    // 引用
    const quote = parseQuote(line);
    if (quote !== null) {
      list.reset();
      if (quote.depth !== quoteListDepth) {
        quoteList.reset();
        quoteListDepth = quote.depth;
      }
      reportLine(createQuoteLineInfo(lineNumber, rawLine, quote));
      records.push(convertQuoteLine(quote, quoteList));
      index += 1;
      continue;
    }

    // 脚注の続きの行（脚注の内容の直後の、2以上字下げされた行）。
    // 字下げした「・」「１）」の行も、リストの項目より先にここで脚注の続きとして読む（記号は文字のまま）
    const previous = records[records.length - 1];
    if (previous !== undefined && previous.kind === 'footnote' && measureIndentWidth(indent) >= FOOTNOTE_CONTINUATION_MIN_WIDTH) {
      reportLine(createLineInfo(lineNumber, 'footnote-continuation', rawLine, { indent, body: indentedRest }));
      const text = FOOTNOTE_CONTINUATION_INDENT + convertBodyText(indentedRest);
      records.push({ kind: 'footnote', text, isContinuation: true });
      index += 1;
      continue;
    }

    // リストの項目
    const item = parseListItem(line);
    if (item !== null) {
      const previousIndentWidth = list.isOpen() ? list.lastItem.indentWidth : null;
      records.push({ kind: 'list', text: list.renderItem(item), isContinuation: false });
      reportLine(
        createLineInfo(lineNumber, 'list-item', rawLine, {
          indent,
          marker: item.marker,
          body: item.content,
          item: { ...describeItem(item), level: list.lastItem.level, previousIndentWidth },
        }),
      );
      index += 1;
      continue;
    }

    // 項目の続きの行（項目より2以上深く字下げされた行）
    if (list.isContinuationIndent(measureIndentWidth(indent))) {
      reportLine(createLineInfo(lineNumber, 'list-continuation', rawLine, { indent, body: indentedRest }));
      const text = ' '.repeat(list.lastContentColumn()) + convertBodyText(indentedRest);
      records.push({ kind: 'list', text, isContinuation: true });
      index += 1;
      continue;
    }

    // 段落
    const previousIndentWidth = list.isOpen() ? list.lastItem.indentWidth : null;
    reportLine(createLineInfo(lineNumber, 'paragraph', rawLine, { indent, body: line, item: null, previousIndentWidth }));
    list.reset();
    records.push({ kind: 'paragraph', text: escapeMarkdownIndentedCode(convertBodyText(line)) });
    index += 1;
  }

  return joinLines(layoutRecords(records), endsWithNewline);
}

// ---------------------------------------------------------------------------
// リンター向けの行の情報
// ---------------------------------------------------------------------------

/**
 * @typedef {object} LineInfo
 * @property {number} line   入力の行番号（1始まり）
 * @property {string} kind   'blank' | 'code' | 'table' | 'heading' | 'rule' | 'footnote' | 'footnote-continuation'
 *                           | 'quote' | 'list-item' | 'list-continuation' | 'paragraph'
 * @property {string} text   入力の行（行末の空白を含む）
 * @property {string} indent 行頭の字下げ（字下げを読まない行の種類では ''）。リストの項目の中のコードでは、項目の字下げとして取り除く部分
 * @property {boolean} isInListItem リストの項目の中のコードブロックの行か
 * @property {{ form: string, text: string, spaceAfter: string } | null} marker 行頭の記号（引用の中の見出し・リストの記号を含む）
 * @property {string | null} body 本文（インラインの記法を含む中身）。本文のない行の種類では null
 * @property {number | null} bodyStart 本文が始まる位置（text の中の添字）
 * @property {object | null} item リストの項目の情報（type, number, taskState, indentWidth, level, previousIndentWidth）
 * @property {number | null} previousIndentWidth 段落やコードブロックの始まりの直前がリストなら、その最後の項目の字下げの幅
 * @property {object | null} quote 引用の情報（depth, markers, block）
 * @property {string | null} footnoteLabel 脚注の内容の番号（半角）
 */

/**
 * LineInfo を作る。本文は行の末尾にあるので、本文の位置は行の長さから求める。
 * @param {number} line
 * @param {string} kind
 * @param {string} text
 * @param {Partial<LineInfo>} [details]
 * @returns {LineInfo}
 */
function createLineInfo(line, kind, text, details = {}) {
  const body = details.body ?? null;
  const trimmedText = text.replace(/[ \t]+$/, '');
  return {
    line,
    kind,
    text,
    indent: details.indent ?? '',
    isInListItem: details.isInListItem ?? false,
    marker: details.marker ?? null,
    body,
    bodyStart: body === null ? null : trimmedText.length - body.length,
    item: details.item ?? null,
    previousIndentWidth: details.previousIndentWidth ?? null,
    quote: details.quote ?? null,
    footnoteLabel: details.footnoteLabel ?? null,
  };
}

/**
 * 引用の行の LineInfo を作る。中身が見出しやリストの項目なら、その記号も入れる。
 * @param {number} line
 * @param {string} text
 * @param {{ depth: number, content: string, markers: string }} quote
 * @returns {LineInfo}
 */
function createQuoteLineInfo(line, text, quote) {
  const inner = classifyQuoteContent(quote.content);
  const details = { quote: { depth: quote.depth, markers: quote.markers, block: inner.block }, body: null };
  if (inner.block === 'heading') {
    details.marker = inner.heading.marker;
    details.body = inner.heading.content;
  } else if (inner.block === 'list') {
    details.marker = inner.item.marker;
    details.body = inner.item.content;
    details.item = describeItem(inner.item);
  } else if (inner.block === 'text') {
    details.body = quote.content;
  }
  return createLineInfo(line, 'quote', text, details);
}

/**
 * リストの項目のうち、リンターが使う情報を取り出す。
 * @param {{ type: string, number?: number, taskState?: object, indentWidth: number }} item
 */
function describeItem(item) {
  return { type: item.type, number: item.number ?? null, taskState: item.taskState ?? null, indentWidth: item.indentWidth };
}

/**
 * 引用の1行を変換する。中身が見出しやリストの項目なら、引用の中の見出し・リストにする。
 * @param {{ depth: number, content: string }} quote
 * @param {MarkdownListState} quoteList 同じ深さの引用の中のリストの状態
 * @returns {MarkdownRecord}
 */
function convertQuoteLine(quote, quoteList) {
  const prefix = quotePrefix(quote.depth);
  const record = { kind: 'quote', depth: quote.depth };
  const inner = classifyQuoteContent(quote.content);

  switch (inner.block) {
    case 'empty':
      quoteList.reset();
      return { ...record, text: prefix, quoteBlock: 'empty' };
    case 'alert':
      quoteList.reset();
      return { ...record, text: prefix + ' ' + quote.content, quoteBlock: 'alert' };
    case 'heading':
      quoteList.reset();
      return { ...record, text: prefix + ' ' + renderHeading(inner.heading), quoteBlock: 'heading' };
    case 'list':
      return { ...record, text: prefix + ' ' + quoteList.renderItem(inner.item), quoteBlock: 'list' };
    default: {
      quoteList.reset();
      // 引用の中でも、行頭の半角スペース4つ以上は字下げのコードブロックになるため、段落と同じくエスケープする
      const text = escapeMarkdownIndentedCode(convertBodyText(quote.content));
      return { ...record, text: prefix + ' ' + text, quoteBlock: 'text' };
    }
  }
}

/**
 * 引用の中身の種類を判定する。変換とリンターの両方が使う。
 * @param {string} content 引用の記号を除いた中身
 * @returns {{ block: 'empty' | 'alert' | 'heading' | 'list' | 'text', heading?: object, item?: object }}
 */
function classifyQuoteContent(content) {
  if (content === '') {
    return { block: 'empty' };
  }
  if (ALERT_PATTERN.test(content)) {
    return { block: 'alert' };
  }
  const heading = parseHeading(content);
  if (heading !== null) {
    return { block: 'heading', heading };
  }
  const item = parseListItem(content);
  if (item !== null) {
    return { block: 'list', item };
  }
  return { block: 'text' };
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
 * 引用の行の間に、中身のない引用の行（>）が必要かどうか。
 * - ネストが浅くなるとき：「> > 文」の直後の「> 文」は、遅延継続で深い方の引用に含まれてしまう
 * - 引用の中のリストの直後に文が続くとき：遅延継続で項目に含まれてしまう
 * - 引用の中の文の直後にリストが続くとき：「1.」以外で始まる番号付きリストは段落を中断できず、文の続きになってしまう
 */
function needsEmptyQuoteLineBetween(previous, current) {
  if (previous.kind !== 'quote' || current.kind !== 'quote') {
    return false;
  }
  if (previous.quoteBlock === 'empty' || current.quoteBlock === 'empty') {
    return false;
  }
  if (current.depth < previous.depth) {
    return true;
  }
  if (current.depth !== previous.depth) {
    return false;
  }
  const listThenText = previous.quoteBlock === 'list' && current.quoteBlock === 'text';
  const textThenList = previous.quoteBlock === 'text' && current.quoteBlock === 'list';
  return listThenText || textThenList;
}

/**
 * 行末に改行（半角スペース2つ）を付けるかどうか。
 * 次の行が同じ段落・同じ深さの引用の文・同じ項目の続きのときだけ付ける。
 */
function needsHardLineBreak(current, next) {
  if (next === undefined || next.kind === 'blank') {
    return false;
  }
  if (current.kind === 'paragraph' && next.kind === 'paragraph') {
    return true;
  }
  if (current.kind === 'quote' && next.kind === 'quote') {
    return current.depth === next.depth && current.quoteBlock === 'text' && next.quoteBlock === 'text';
  }
  if (current.kind === 'list' && next.kind === 'list') {
    return next.isContinuation === true && !current.isCode && !next.isCode;
  }
  if (current.kind === 'footnote' && next.kind === 'footnote') {
    // 中身のない脚注の内容（[^1]:）の後は、改行の記号がなくても次の行から内容が始まる
    const isEmptyFootnote = /^\[\^[^\]\s]+\]:$/.test(current.text);
    return next.isContinuation === true && !isEmptyFootnote;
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
