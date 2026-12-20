// カテゴリ canonical（正規形）：受け付けるが、往復変換で変わるMarkakiの書き方。
// 指摘した箇所だけを、出力の形（一通りの書き方）に書き換えて直す（fix）。

import { FULLWIDTH_SPACE, asciiDigitsToFullwidth } from '../../chars.js';
import { columnInLine, findAll, linesWithBody, maskUncheckedParts } from './helpers.js';
import { CANONICAL_RULE, canonicalOrderedMarker, listItemLines, markerIndex } from './markdown.js';

/** Markakiの記号の書き方の種類（記号の後の空白を検査するもの）。 */
const MARKAKI_ITEM_FORMS = ['markaki-task', 'markaki-bullet', 'markaki-number', 'markaki-period', 'markaki-paren', 'markaki-circled'];

/**
 * @param {string} name
 * @param {(document: object, report: Function) => void} check
 * @returns {import('./syntax.js').Rule}
 */
function canonicalRule(name, check) {
  return { name, category: 'canonical', check };
}

/**
 * 行頭の記号だけ（記号の後の空白は含めない）を書き換える直し方。記号の後の空白は marker-space で直す。
 * @param {import('../../markaki-to-markdown.js').LineInfo} info
 * @param {string} replacement
 */
function replaceMarker(info, replacement) {
  const start = markerIndex(info);
  return { start, end: start + info.marker.text.length, text: replacement };
}

const orderedMarker = canonicalRule('ordered-marker', (document, report) => {
  for (const info of listItemLines(document)) {
    if (['markaki-period', 'markaki-paren', 'markaki-circled'].includes(info.marker.form)) {
      const markaki = canonicalOrderedMarker(info.item.number);
      report({
        line: info.line,
        column: columnInLine(info, markerIndex(info)),
        message: `番号「${info.marker.text}」は受け付けますが、出力の形は「${markaki}」です。`,
        fix: replaceMarker(info, markaki),
      });
    }
  }
});

const halfwidthNumber = canonicalRule('halfwidth-number', (document, report) => {
  // 全角の記号の中の半角数字（1） 1． （1） ※1））
  for (const info of document.lines) {
    if (info.marker === null || !/[0-9]/.test(info.marker.text)) {
      continue;
    }
    const isMarkakiNumber = ['markaki-number', 'markaki-period', 'markaki-paren'].includes(info.marker.form);
    const isMarkakiFootnote = info.kind === 'footnote' && info.marker.form === 'markaki';
    if (isMarkakiNumber || isMarkakiFootnote) {
      report({
        line: info.line,
        column: columnInLine(info, markerIndex(info)),
        message: `記号「${info.marker.text}」の中の半角数字は受け付けますが、出力の形では数字を全角にします。`,
        fix: replaceMarker(info, asciiDigitsToFullwidth(info.marker.text)),
      });
    }
  }
  // 脚注の参照（※1）
  for (const info of linesWithBody(document)) {
    for (const match of findAll(/（※[0-9]+）/g, maskUncheckedParts(info.body))) {
      const start = info.bodyStart + match.index;
      report({
        line: info.line,
        column: columnInLine(info, start),
        message: `脚注の参照「${match[0]}」の中の半角数字は受け付けますが、出力の形では数字を全角にします。`,
        fix: { start, end: start + match[0].length, text: asciiDigitsToFullwidth(match[0]) },
      });
    }
  }
});

const taskBullet = canonicalRule('task-bullet', (document, report) => {
  for (const info of listItemLines(document)) {
    if (info.marker.form === 'markaki-task' && info.marker.text.startsWith('・')) {
      const start = markerIndex(info);
      report({
        line: info.line,
        column: columnInLine(info, start),
        message: `「${info.marker.text}」は受け付けますが、出力の形では「・」を付けずに「${info.marker.text.slice(1)}」と書きます。`,
        fix: { start, end: start + 1, text: '' },
      });
    }
  }
});

const taskHalfwidth = canonicalRule('task-halfwidth', (document, report) => {
  for (const info of listItemLines(document)) {
    if (info.marker.form === 'markaki-task' && info.marker.text.includes('?')) {
      const start = markerIndex(info) + info.marker.text.indexOf('?');
      report({
        line: info.line,
        column: columnInLine(info, start),
        message: '半角の「?）」は受け付けますが、出力の形は全角の「？）」です。',
        fix: { start, end: start + 1, text: '？' },
      });
    }
  }
});

const ruleLength = canonicalRule('rule-length', (document, report) => {
  for (const info of document.lines) {
    if (info.kind === 'rule' && info.marker.form === 'markaki' && info.marker.text !== CANONICAL_RULE) {
      report({
        line: info.line,
        column: 1,
        message: '区切り線は「＝」が3本以上なら受け付けますが、出力の形は「＝」を24本です。',
        fix: { start: 0, end: info.text.length, text: CANONICAL_RULE },
      });
    }
  }
});

const markerSpace = canonicalRule('marker-space', (document, report) => {
  for (const info of document.lines) {
    // 引用の記号の後の空白（＞ あ）。全角の「＞」だけで書いた引用を見る（半角の「>」は md-quote）
    if (info.kind === 'quote' && !info.quote.markers.includes('>') && info.quote.markers.includes(' ')) {
      const markersStart = info.indent.length;
      report({
        line: info.line,
        column: columnInLine(info, markersStart + info.quote.markers.indexOf(' ')),
        message: '「＞」の後の空白は不要です。出力の形では空白を入れずに「＞引用」と書きます。',
        fix: { start: markersStart, end: markersStart + info.quote.markers.length, text: '＞'.repeat(info.quote.depth) },
      });
    }
    if (info.marker === null || info.marker.spaceAfter === '' || info.body === '') {
      continue;
    }
    const isMarkakiItem = MARKAKI_ITEM_FORMS.includes(info.marker.form);
    const isMarkakiHeadingOrFootnote = ['heading', 'footnote', 'quote'].includes(info.kind) && info.marker.form === 'markaki';
    if (isMarkakiItem || isMarkakiHeadingOrFootnote) {
      const start = info.bodyStart - info.marker.spaceAfter.length;
      report({
        line: info.line,
        column: columnInLine(info, start),
        message: `記号「${info.marker.text}」の後の空白は不要です。出力の形では空白を入れずに続けて書きます。`,
        fix: { start, end: info.bodyStart, text: '' },
      });
    }
  }
});

/** 項目の記号の、出力の形での文字数（親の本文の位置を求めるのに使う）。 */
function canonicalMarkerLength(item) {
  if (item.type === 'bullet') {
    return '・'.length;
  }
  if (item.type === 'task') {
    return '未）'.length;
  }
  return canonicalOrderedMarker(item.number).length;
}

const indentStyle = canonicalRule('indent-style', (document, report) => {
  // 各階層の項目の、出力の形での本文の位置（全角スペースの数）。添字0が1段目
  let contentPositions = [];
  for (const info of document.lines) {
    if (info.kind === 'list-item') {
      contentPositions = contentPositions.slice(0, info.item.level - 1);
      const expectedWidth = info.item.level === 1 ? 0 : contentPositions[info.item.level - 2];
      contentPositions.push(expectedWidth + canonicalMarkerLength(info.item));
      reportIfNotCanonical(info, expectedWidth, '項目', report);
    } else if (info.kind === 'list-continuation') {
      reportIfNotCanonical(info, contentPositions[contentPositions.length - 1], '項目の続きの行', report);
    } else if (info.kind === 'code' && info.isInListItem && info.text !== info.indent) {
      // 項目の字下げだけを直すと、コードブロックが項目の外に出てしまうので、コードの行も一緒にそろえる（コードの中身の字下げは変えない）
      reportIfNotCanonical(info, contentPositions[contentPositions.length - 1], '項目の中のコードブロックの行', report);
    } else if (info.kind === 'footnote-continuation') {
      reportIfNotCanonical(info, 1, '脚注の続きの行', report);
    }
  }
});

/**
 * 字下げが、全角スペース expectedWidth 個でなければ指摘する。
 * @param {import('../../markaki-to-markdown.js').LineInfo} info
 * @param {number} expectedWidth
 * @param {string} what
 * @param {Function} report
 */
function reportIfNotCanonical(info, expectedWidth, what, report) {
  const expected = FULLWIDTH_SPACE.repeat(expectedWidth);
  if (info.indent !== expected) {
    report({
      line: info.line,
      column: 1,
      message: `${what}の字下げは受け付けますが、出力の形は全角スペース${expectedWidth}つです（親の本文の位置にそろえる）。`,
      fix: { start: 0, end: info.indent.length, text: expected },
    });
  }
}

const blankLines = canonicalRule('blank-lines', (document, report) => {
  const lines = document.lines;
  // 空の文書（行が1つだけで中身がない）は、空行とはみなさない
  if (lines.length === 1 && lines[0].text === '') {
    return;
  }
  const firstContent = lines.findIndex((info) => info.kind !== 'blank');
  let lastContent = -1;
  lines.forEach((info, index) => {
    if (info.kind !== 'blank') {
      lastContent = index;
    }
  });
  lines.forEach((info, index) => {
    if (info.kind !== 'blank') {
      return;
    }
    // front matter の直後の空行は、変換でもそのまま残るので対象にしない
    const isLeading = document.frontMatterLines === null && (firstContent === -1 || index < firstContent);
    // front matter の後ろが空行だけのときも、変換でそのまま残る
    const isTrailing = index > lastContent && !(document.frontMatterLines !== null && lastContent === -1);
    const followsBlank = index > 0 && lines[index - 1].kind === 'blank';
    if (isLeading || isTrailing || followsBlank) {
      report({
        line: info.line,
        column: 1,
        message: '連続した空行や、文書の先頭・末尾の空行は受け付けますが、出力の形では空行を1つにまとめ、先頭と末尾の空行はなくします。',
        fix: { deleteLine: true },
      });
    }
  });
});

/** @type {import('./syntax.js').Rule[]} */
export const CANONICAL_RULES = [
  orderedMarker,
  halfwidthNumber,
  taskBullet,
  taskHalfwidth,
  ruleLength,
  markerSpace,
  indentStyle,
  blankLines,
];
