// Markdown → Markaki の変換。
//
// 1. 入力を1行ずつ読み、行の種類を判定して「レコード」にする。
// 2. 空行をまとめ、不要な引用の空行を取り除いて出力する。
// 出力はMarkakiの標準形（全角スペースで字下げ、記号の後に空白なし、区切り線は＝24本、番号は１））。

import { CIRCLED_NUMBER_CLASS, FULLWIDTH_SPACE, asciiDigitsToFullwidth, joinLines, splitLines } from './chars.js';
import { convertInlineToMarkaki } from './inline.js';

// ---------------------------------------------------------------------------
// 行の判定に使うパターン
// ---------------------------------------------------------------------------

const FENCE_OPEN_PATTERN = /^ {0,3}(`{3,}|~{3,})/;
const BLANK_PATTERN = /^[ \t]*$/;
const HEADING_PATTERN = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE_PATTERN = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FOOTNOTE_PATTERN = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
const QUOTE_PATTERN = /^ {0,3}>/;
const LIST_ITEM_PATTERN = /^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const TASK_PATTERN = /^\[([ xX])\](?: +(.*))?$/;
const TABLE_DELIMITER_PATTERN = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;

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
    const nextMarker = /^ *>/.exec(rest);
    if (nextMarker) {
      rest = rest.replace(/^ */, '');
    }
  }
  return { depth, content: rest };
}

/** 行末の改行の記号（行末の「\」）を取り除く。行末の半角スペースは先に取り除いてある。 */
function removeHardBreakBackslash(text) {
  if (/(?<!\\)\\$/.test(text)) {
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
function convertBodyText(text) {
  return convertInlineToMarkaki(removeHardBreakBackslash(text));
}

/**
 * 行頭にあるとMarkakiのブロックの記法として読まれてしまう書き出し。
 * Markakiは、Markdownの書き方（- 1. # >）も入力として受け付けるため、それも含める。
 */
const MARKAKI_LINE_START_PATTERNS = [
  // 見出し（■ ◆ ▼）
  /^[■◆▼]+/,
  // 区切り線（＝ を3本以上）
  /^＝{3,}$/,
  // 脚注の内容（※１））
  /^※[０-９]+）/,
  // 引用（＞ と、半角の「> 」）
  /^＞+/,
  /^>(?=[ >＞]|$)/,
  // チェックリスト（未） 済） ・未））
  /^・?(?:未|済)）/,
  // 箇条書き（・）
  /^・/,
  // 番号付きリスト（１） ①）
  /^[０-９]+）/,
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

/**
 * 行頭がMarkakiのブロックの記法として読まれてしまう場合は、その記号をコードで囲む。
 * Markakiにはエスケープがないため、記号を文字のまま残すときはコードとして逃がす（spec 変換方針2）。
 * 段落・引用の中身・項目の続きの行など、本文の行に使う。
 * @param {string} text Markakiのインラインに変換済みの文字列
 */
function protectMarkakiLineStart(text) {
  const [, indent, rest] = /^([ 　\t]*)(.*)$/.exec(text);
  for (const pattern of MARKAKI_LINE_START_PATTERNS) {
    const match = pattern.exec(rest);
    if (match !== null) {
      return indent + '`' + match[0] + '`' + rest.slice(match[0].length);
    }
  }
  return text;
}

/** 本文の行をMarkakiに変換する（インライン変換＋行頭の記号を逃がす）。 */
function convertBodyLine(text) {
  return protectMarkakiLineStart(convertBodyText(text));
}

// ---------------------------------------------------------------------------
// 変換の本体
// ---------------------------------------------------------------------------

/**
 * @typedef {object} MarkakiRecord
 * @property {string} kind  'blank' | 'code' | 'table' | 'heading' | 'rule' | 'footnote' | 'quote' | 'list' | 'paragraph'
 * @property {string} text
 * @property {number} [depth]          引用の深さ
 * @property {boolean} [isEmptyQuote]  中身のない引用の行
 */

/**
 * MarkdownをMarkakiに変換する。
 * @param {string} source
 * @param {{ onWarning?: (warning: { code: string, line: number, message: string }) => void }} options
 */
export function markdownToMarkaki(source, options = {}) {
  const { lines, endsWithNewline } = splitLines(source);

  /** @type {MarkakiRecord[]} */
  const records = [];

  // リストの状態。各階層の項目について、Markdown側の本文の開始列と、Markaki側の本文の開始位置（全角の文字数）を持つ。
  /** @type {{ markdownContentColumn: number, markakiContentPosition: number }[]} */
  let listStack = [];
  const endList = () => {
    listStack = [];
  };

  let openFence = null;
  let index = 0;
  while (index < lines.length) {
    const rawLine = lines[index];

    // コードブロックの中は、そのまま通す
    if (openFence !== null) {
      records.push({ kind: 'code', text: rawLine });
      const closing = new RegExp(`^ {0,3}${openFence[0] === '`' ? '`' : '~'}{${openFence.length},}\\s*$`);
      if (closing.test(rawLine)) {
        openFence = null;
      }
      index += 1;
      continue;
    }

    // 行末の半角スペース（Markdownの改行の記号）は取り除く
    const line = rawLine.replace(/[ \t]+$/, '');
    const previous = records[records.length - 1];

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
    const heading = HEADING_PATTERN.exec(line);
    if (heading) {
      endList();
      const marker = HEADING_MARKERS[heading[1].length - 1];
      const content = heading[2] ?? '';
      records.push({ kind: 'heading', text: marker + convertInlineToMarkaki(content) });
      index += 1;
      continue;
    }

    // 区切り線（Setext見出しには対応しないので、文字の行の直後でも区切り線）
    if (RULE_PATTERN.test(line)) {
      endList();
      records.push({ kind: 'rule', text: RULE_TEXT });
      index += 1;
      continue;
    }

    // 脚注の内容
    const footnote = FOOTNOTE_PATTERN.exec(line);
    if (footnote) {
      endList();
      const label = footnote[1];
      const content = convertBodyText(footnote[2]);
      const text = /^\d+$/.test(label) ? `※${asciiDigitsToFullwidth(label)}）${content}` : `[^${label}]: ${content}`;
      records.push({ kind: 'footnote', text });
      index += 1;
      continue;
    }

    // 引用
    if (QUOTE_PATTERN.test(line)) {
      endList();
      const quote = parseQuote(line);
      const content = convertBodyLine(quote.content);
      records.push({
        kind: 'quote',
        text: '＞'.repeat(quote.depth) + content,
        depth: quote.depth,
        isEmptyQuote: content === '',
      });
      index += 1;
      continue;
    }

    // リストの項目
    const listItem = LIST_ITEM_PATTERN.exec(line);
    if (listItem) {
      const indent = listItem[1].length;
      const marker = listItem[2];
      let spacesAfterMarker = listItem[3].length;
      const rest = listItem[4];
      // 記号の後の空白が5つ以上（字下げのコード）や、中身がないときは、本文は記号の1つ後から
      if (spacesAfterMarker >= 5 || rest === '') {
        spacesAfterMarker = 1;
      }
      const markdownContentColumn = indent + marker.length + spacesAfterMarker;

      // 親の項目：本文の開始列が、この項目の字下げ以下である最も深い項目
      let level = 1;
      for (let depthIndex = listStack.length - 1; depthIndex >= 0; depthIndex--) {
        if (indent >= listStack[depthIndex].markdownContentColumn) {
          level = depthIndex + 2;
          break;
        }
      }
      listStack = listStack.slice(0, level - 1);

      let markakiMarker;
      let content = rest;
      const task = /^[-*+]$/.test(marker) ? TASK_PATTERN.exec(rest) : null;
      if (task) {
        markakiMarker = task[1] === ' ' ? '未）' : '済）';
        content = task[2] ?? '';
      } else if (/^[-*+]$/.test(marker)) {
        markakiMarker = '・';
      } else {
        markakiMarker = asciiDigitsToFullwidth(marker.slice(0, -1)) + '）';
      }

      const markakiIndent = level === 1 ? 0 : listStack[level - 2].markakiContentPosition;
      listStack.push({
        markdownContentColumn,
        markakiContentPosition: markakiIndent + markakiMarker.length,
      });
      // 箇条書きの中身が「未）」「済）」で始まると、チェックリストとして読まれてしまうため、コードで囲む
      let body = convertBodyText(content);
      if (markakiMarker === '・') {
        body = body.replace(/^(?:未|済)）/, (symbols) => '`' + symbols + '`');
      }
      records.push({
        kind: 'list',
        text: FULLWIDTH_SPACE.repeat(markakiIndent) + markakiMarker + body,
      });
      index += 1;
      continue;
    }

    // 項目の続きの行（字下げした行と、Markdownの遅延継続の行）
    if (previous !== undefined && previous.kind === 'list' && listStack.length > 0) {
      const lastItem = listStack[listStack.length - 1];
      const content = convertBodyLine(line.replace(/^[ \t]+/, ''));
      records.push({ kind: 'list', text: FULLWIDTH_SPACE.repeat(lastItem.markakiContentPosition) + content });
      index += 1;
      continue;
    }

    // 引用の遅延継続の行（「>」のない行が引用の直後に続く）
    if (previous !== undefined && previous.kind === 'quote' && !previous.isEmptyQuote) {
      const content = convertBodyLine(line.replace(/^[ \t]+/, ''));
      records.push({ kind: 'quote', text: '＞'.repeat(previous.depth) + content, depth: previous.depth, isEmptyQuote: false });
      index += 1;
      continue;
    }

    // 段落
    endList();
    records.push({ kind: 'paragraph', text: convertBodyLine(restoreLeadingEntity(line)) });
    index += 1;
  }

  return joinLines(layoutRecords(records), endsWithNewline);
}

// ---------------------------------------------------------------------------
// 出力の組み立て
// ---------------------------------------------------------------------------

/**
 * 引用のネストが浅くなる所に入れた、中身のない引用の行かどうか。
 * （Markaki → Markdown で遅延継続を防ぐために入れる行。Markakiには不要）
 */
function isNestSeparatorQuote(previous, current, next) {
  return (
    current.kind === 'quote' &&
    current.isEmptyQuote &&
    previous !== undefined &&
    previous.kind === 'quote' &&
    !previous.isEmptyQuote &&
    previous.depth > current.depth &&
    next !== undefined &&
    next.kind === 'quote' &&
    !next.isEmptyQuote &&
    next.depth === current.depth
  );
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
    if (isNestSeparatorQuote(records[index - 1], current, records[index + 1])) {
      continue;
    }
    kept.push(current);
  }
  while (kept.length > 0 && kept[kept.length - 1].kind === 'blank') {
    kept.pop();
  }
  return kept.map((record) => record.text);
}
