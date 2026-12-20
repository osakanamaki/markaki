// カテゴリ markdown（Markdownの癖）：受け付けるMarkdownの記号。Markakiの記号で書く。
// 往復変換（fix()）で、Markakiの記号に直る。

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

/**
 * 記号の書き方の種類で検査するルールを作る。
 * @param {string} name
 * @param {(document: object) => object[]} selectLines 検査する行を選ぶ
 * @param {string[]} forms 指摘する書き方の種類
 * @param {(marker: { text: string }) => string} buildMessage
 */
function markerFormRule(name, selectLines, forms, buildMessage) {
  return {
    name,
    category: 'markdown',
    fixable: true,
    check(document, report) {
      for (const info of selectLines(document)) {
        if (forms.includes(info.marker.form)) {
          report({ line: info.line, column: columnInLine(info, markerIndex(info)), message: buildMessage(info.marker) });
        }
      }
    },
  };
}

const HEADING_MARKERS = ['■', '◆', '▼', '▼▼', '▼▼▼', '▼▼▼▼'];

const mdHeading = markerFormRule('md-heading', headingLines, ['markdown'], (marker) => {
  const markaki = HEADING_MARKERS[marker.text.length - 1];
  return `Markdownの見出し「${marker.text} 」は受け付けますが、Markakiでは「${markaki}」で書きます（「${markaki}見出し」）。`;
});

const mdList = markerFormRule('md-list', listItemLines, ['markdown-bullet'], (marker) => {
  return `Markdownの箇条書き「${marker.text} 」は受け付けますが、Markakiでは「・」で書きます（「・項目」）。`;
});

const mdOrderedList = markerFormRule('md-ordered-list', listItemLines, ['markdown-ordered'], (marker) => {
  return `Markdownの番号付きリスト「${marker.text} 」は受け付けますが、Markakiでは「１）」の形で書きます（数字は全角）。`;
});

const mdTask = markerFormRule('md-task', listItemLines, ['markdown-task'], (marker) => {
  return `Markdownのチェックリスト「${marker.text} 」は受け付けますが、Markakiでは「未）」「済）」などの記号で書きます。`;
});

/** @type {import('./syntax.js').Rule} */
const mdQuote = {
  name: 'md-quote',
  category: 'markdown',
  fixable: true,
  check(document, report) {
    for (const info of document.lines) {
      if (info.kind !== 'quote') {
        continue;
      }
      const index = info.quote.markers.indexOf('>');
      if (index !== -1) {
        report({
          line: info.line,
          column: columnInLine(info, info.indent.length + index),
          message: 'Markdownの引用「> 」は受け付けますが、Markakiでは全角の「＞」で書きます（「＞引用」）。',
        });
      }
    }
  },
};

/** @type {import('./syntax.js').Rule} */
const mdRule = {
  name: 'md-rule',
  category: 'markdown',
  fixable: true,
  check(document, report) {
    for (const info of document.lines) {
      if (info.kind === 'rule' && info.marker.form === 'markdown') {
        report({
          line: info.line,
          column: 1,
          message: `Markdownの区切り線「${info.marker.text}」は受け付けますが、Markakiでは全角の「＝」を24本並べて書きます。`,
        });
      }
    }
  },
};

/** @type {import('./syntax.js').Rule} */
const mdStrong = {
  name: 'md-strong',
  category: 'markdown',
  fixable: true,
  check(document, report) {
    for (const info of linesWithBody(document)) {
      for (const match of findAll(/\*\*([^*]+?)\*\*/g, maskUncheckedParts(info.body))) {
        report({
          line: info.line,
          column: columnInLine(info, info.bodyStart + match.index),
          message: `Markdownの太字「${match[0]}」は受け付けますが、Markakiでは「【${match[1]}】」と書きます。`,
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
  fixable: true,
  check(document, report) {
    for (const info of document.lines) {
      if (info.kind === 'footnote' && info.marker.form === 'markdown' && /^[0-9]+$/.test(info.footnoteLabel)) {
        report({
          line: info.line,
          column: columnInLine(info, markerIndex(info)),
          message: `Markdownの脚注の内容「${info.marker.text} 」は受け付けますが、Markakiでは「※１）内容」と書きます。`,
        });
      }
    }
    for (const info of linesWithBody(document)) {
      for (const match of findAll(/\[\^[0-9]+\]/g, maskUncheckedParts(info.body))) {
        report({
          line: info.line,
          column: columnInLine(info, info.bodyStart + match.index),
          message: `Markdownの脚注の参照「${match[0]}」は受け付けますが、Markakiでは「（※１）」と書きます。`,
        });
      }
    }
  },
};

/** @type {import('./syntax.js').Rule[]} */
export const MARKDOWN_RULES = [mdHeading, mdList, mdOrderedList, mdTask, mdQuote, mdRule, mdStrong, mdFootnote];
