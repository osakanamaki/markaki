// カテゴリ markdown（Markdownの癖）：受け付けるMarkdownの記号。Markakiの記号で書く。
// 指摘した記号だけを、Markakiの記号に書き換えて直す（fix）。

import { asciiDigitsToFullwidth } from '../../chars.js';
import { columnInLine, findAll, linesWithBody, maskUncheckedParts } from './helpers.js';

/**
 * 行頭の記号の位置（info.text の添字）。本文の位置から、記号と記号の後の空白の長さを引く。
 * @param {import('../../markaki-to-markdown.js').LineInfo} info
 */
export function markerIndex(info) {
  return info.bodyStart - info.marker.spaceAfter.length - info.marker.text.length;
}

/**
 * 見出しの行（引用の中の見出しを含む）。
 * @param {import('../document.js').LintDocument} document
 */
export function headingLines(document) {
  return document.lines.filter((info) => info.kind === 'heading' || (info.kind === 'quote' && info.quote.block === 'heading'));
}

/**
 * リストの項目の行（引用の中の項目を含む）。
 * @param {import('../document.js').LintDocument} document
 */
export function listItemLines(document) {
  return document.lines.filter((info) => info.kind === 'list-item' || (info.kind === 'quote' && info.quote.block === 'list'));
}

/** 番号の、出力の形の記号（「12」→「１２）」）。 */
export function canonicalOrderedMarker(number) {
  return asciiDigitsToFullwidth(String(number)) + '）';
}

/**
 * 記号と、その後の空白をまとめて書き換える直し方。
 * Markdownの記号の後の空白は記法の一部なので、Markakiの記号に書き換えるときに一緒に取り除く。
 * @param {import('../../markaki-to-markdown.js').LineInfo} info
 * @param {string} replacement
 */
function replaceMarkerWithSpace(info, replacement) {
  return { start: markerIndex(info), end: info.bodyStart, text: replacement };
}

/**
 * 記号の書き方の種類で検査するルールを作る。
 * @param {string} name
 * @param {(document: object) => object[]} selectLines 検査する行を選ぶ
 * @param {string[]} forms 指摘する書き方の種類
 * @param {(info: object) => string} toMarkaki 直した記号
 * @param {(marker: { text: string }, markaki: string) => string} buildMessage
 */
function markerFormRule(name, selectLines, forms, toMarkaki, buildMessage) {
  return {
    name,
    category: 'markdown',
    check(document, report) {
      for (const info of selectLines(document)) {
        if (forms.includes(info.marker.form)) {
          const markaki = toMarkaki(info);
          report({
            line: info.line,
            column: columnInLine(info, markerIndex(info)),
            message: buildMessage(info.marker, markaki),
            fix: replaceMarkerWithSpace(info, markaki),
          });
        }
      }
    },
  };
}

const HEADING_MARKERS = ['■', '◆', '▼', '▼▼', '▼▼▼', '▼▼▼▼'];

const mdHeading = markerFormRule(
  'md-heading',
  headingLines,
  ['markdown'],
  (info) => HEADING_MARKERS[info.marker.text.length - 1],
  (marker, markaki) => `Markdownの見出し「${marker.text} 」は受け付けますが、Markakiでは「${markaki}」で書きます（「${markaki}見出し」）。`,
);

const mdList = markerFormRule(
  'md-list',
  listItemLines,
  ['markdown-bullet'],
  () => '・',
  (marker) => `Markdownの箇条書き「${marker.text} 」は受け付けますが、Markakiでは「・」で書きます（「・項目」）。`,
);

const mdOrderedList = markerFormRule(
  'md-ordered-list',
  listItemLines,
  ['markdown-ordered'],
  (info) => canonicalOrderedMarker(info.item.number),
  (marker, markaki) => `Markdownの番号付きリスト「${marker.text} 」は受け付けますが、Markakiでは「${markaki}」の形で書きます（数字は全角）。`,
);

const mdTask = markerFormRule(
  'md-task',
  listItemLines,
  ['markdown-task'],
  (info) => info.item.taskState.markaki,
  (marker, markaki) => `Markdownのチェックリスト「${marker.text} 」は受け付けますが、Markakiでは「${markaki}」などの記号で書きます。`,
);

/** @type {import('./syntax.js').Rule} */
const mdQuote = {
  name: 'md-quote',
  category: 'markdown',
  check(document, report) {
    for (const info of document.lines) {
      if (info.kind !== 'quote') {
        continue;
      }
      const index = info.quote.markers.indexOf('>');
      if (index !== -1) {
        const markersStart = info.indent.length;
        report({
          line: info.line,
          column: columnInLine(info, markersStart + index),
          message: 'Markdownの引用「> 」は受け付けますが、Markakiでは全角の「＞」で書きます（「＞引用」）。',
          // 引用の記号の並び（「> > 」など）を、深さの数だけの「＞」に書き換える
          fix: { start: markersStart, end: markersStart + info.quote.markers.length, text: '＞'.repeat(info.quote.depth) },
        });
      }
    }
  },
};

/** 区切り線の出力の形。 */
export const CANONICAL_RULE = '＝'.repeat(24);

/** @type {import('./syntax.js').Rule} */
const mdRule = {
  name: 'md-rule',
  category: 'markdown',
  check(document, report) {
    for (const info of document.lines) {
      if (info.kind === 'rule' && info.marker.form === 'markdown') {
        report({
          line: info.line,
          column: 1,
          message: `Markdownの区切り線「${info.marker.text}」は受け付けますが、Markakiでは全角の「＝」を24本並べて書きます。`,
          fix: { start: 0, end: info.text.length, text: CANONICAL_RULE },
        });
      }
    }
  },
};

/** @type {import('./syntax.js').Rule} */
const mdStrong = {
  name: 'md-strong',
  category: 'markdown',
  check(document, report) {
    for (const info of linesWithBody(document)) {
      for (const match of findAll(/\*\*([^*]+?)\*\*/g, maskUncheckedParts(info.body))) {
        const start = info.bodyStart + match.index;
        // 置き換える文字は本文から取る（maskUncheckedParts の結果には、検査しない部分の置き換えが入っているため）
        const inner = info.text.slice(start + 2, start + match[0].length - 2);
        report({
          line: info.line,
          column: columnInLine(info, start),
          message: `Markdownの太字「**${inner}**」は受け付けますが、Markakiでは「【${inner}】」と書きます。`,
          fix: { start, end: start + match[0].length, text: `【${inner}】` },
        });
      }
    }
  },
};

/**
 * 脚注。Markakiの脚注は番号で書くため、番号の脚注（[^1]）だけを指摘する。
 * 「[^note]」のような番号でない脚注はMarkakiで書けないので、Markdownのまま使う。
 * @type {import('./syntax.js').Rule}
 */
const mdFootnote = {
  name: 'md-footnote',
  category: 'markdown',
  check(document, report) {
    for (const info of document.lines) {
      if (info.kind === 'footnote' && info.marker.form === 'markdown' && /^[0-9]+$/.test(info.footnoteLabel)) {
        const markaki = `※${asciiDigitsToFullwidth(info.footnoteLabel)}）`;
        report({
          line: info.line,
          column: columnInLine(info, markerIndex(info)),
          message: `Markdownの脚注の内容「${info.marker.text} 」は受け付けますが、Markakiでは「${markaki}内容」と書きます。`,
          fix: replaceMarkerWithSpace(info, markaki),
        });
      }
    }
    for (const info of linesWithBody(document)) {
      for (const match of findAll(/\[\^([0-9]+)\]/g, maskUncheckedParts(info.body))) {
        const start = info.bodyStart + match.index;
        const markaki = `（※${asciiDigitsToFullwidth(match[1])}）`;
        report({
          line: info.line,
          column: columnInLine(info, start),
          message: `Markdownの脚注の参照「${match[0]}」は受け付けますが、Markakiでは「${markaki}」と書きます。`,
          fix: { start, end: start + match[0].length, text: markaki },
        });
      }
    }
  },
};

/** @type {import('./syntax.js').Rule[]} */
export const MARKDOWN_RULES = [mdHeading, mdList, mdOrderedList, mdTask, mdQuote, mdRule, mdStrong, mdFootnote];
