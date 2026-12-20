// カテゴリ syntax（文法）：書いた人の意図と違う解釈になるもの。
// 意図が分からないので、自動修正はしない。

import { MARKAKI_NUMBER_SOURCE, fullwidthDigitsToAscii, measureIndentWidth } from '../../chars.js';
import { columnInLine, findAll, lineStartBodies, linesWithBody, maskUncheckedParts } from './helpers.js';

/**
 * @typedef {object} Rule
 * @property {string} name
 * @property {string} category
 * @property {(document: import('../document.js').LintDocument, report: (problem: Problem) => void) => void} check
 */

/**
 * ルールが報告する問題。
 * fix を持つものだけが自動修正（fix()）で直る。syntax のルールは意図が分からないので fix を持たない。
 * @typedef {object} Problem
 * @property {number} line
 * @property {number} column
 * @property {string} message
 * @property {{ start: number, end: number, text: string } | { deleteLine: true }} [fix]
 *           直し方。start・end は、その行（LineInfo.text）の中の位置（UTF-16の添字）。deleteLine はその行を消す
 */

/** 1つの番号の中で、全角と半角の数字が混ざったもの（「1０」「１0」）。 */
const MIXED_DIGITS_SOURCE = '(?:[0-9]+[０-９]|[０-９]+[0-9])[0-9０-９]*';

// ---------------------------------------------------------------------------
// 行頭の書き方
// ---------------------------------------------------------------------------

/**
 * 記号の中で全角と半角が混ざった書き出し（spec「Markdownの記法を入力として受け付ける」）。
 * suggestion は「正しい書き方」の案内。
 */
const MIXED_WIDTH_MARKERS = [
  { pattern: new RegExp(`^${MIXED_DIGITS_SOURCE}[）．)]`), suggestion: '数字を全角か半角のどちらかにそろえてください（「１０）」など）' },
  { pattern: new RegExp(`^（${MIXED_DIGITS_SOURCE}）`), suggestion: '数字を全角か半角のどちらかにそろえてください（「（１０）」など）' },
  { pattern: new RegExp(`^※${MIXED_DIGITS_SOURCE}）`), suggestion: '数字を全角か半角のどちらかにそろえてください（「※１０）」など）' },
  { pattern: /^[０-９]+\)/, suggestion: '「１）」か「1) 」と書いてください' },
  { pattern: /^[０-９]+\.(?= )/, suggestion: '「１）」か「1. 」と書いてください' },
  { pattern: /^（[0-9０-９]+\)/, suggestion: '括弧を全角にそろえて「（１）」と書いてください' },
  { pattern: /^\([0-9０-９]+）/, suggestion: '括弧を全角にそろえて「（１）」と書いてください' },
  { pattern: /^\([０-９]+\)/, suggestion: '括弧を全角にそろえて「（１）」と書いてください' },
];

/** @type {Rule} */
const mixedWidthMarker = {
  name: 'mixed-width-marker',
  category: 'syntax',
  check(document, report) {
    for (const { info, text, start } of lineStartBodies(document)) {
      for (const { pattern, suggestion } of MIXED_WIDTH_MARKERS) {
        const match = pattern.exec(text);
        if (match) {
          report({
            line: info.line,
            column: columnInLine(info, start),
            message: `「${match[0]}」は記号の中で全角と半角が混ざっているため、記号ではなく本文になります。${suggestion}。`,
          });
          break;
        }
      }
    }
    // 本文の中の脚注の参照（※1０）
    const mixedReference = new RegExp(`（※${MIXED_DIGITS_SOURCE}）`, 'g');
    for (const info of linesWithBody(document)) {
      for (const match of findAll(mixedReference, maskUncheckedParts(info.body))) {
        report({
          line: info.line,
          column: columnInLine(info, info.bodyStart + match.index),
          message: `「${match[0]}」は数字の全角と半角が混ざっているため、脚注の参照ではなく本文になります。数字を全角か半角のどちらかにそろえてください。`,
        });
      }
    }
  },
};

/** スペースのないMarkdownの記号。記号の直後が文字（数字や記号ではない）のときだけ指摘する（「-5度」「->」は本文）。 */
const MARKERS_WITHOUT_SPACE = [
  { pattern: /^\d{1,9}[.)](?=\p{L})/u, example: '「1. 」' },
  { pattern: /^[-+](?=\p{L})/u, example: '「・」か「- 」' },
  { pattern: /^\*(?=\p{L})(?![^*]*\*)/u, example: '「・」か「* 」' },
  { pattern: /^#{1,6}(?=\p{L})/u, example: '「■」か「# 」' },
  { pattern: /^>(?=\p{L})/u, example: '「＞」か「> 」' },
];

/** @type {Rule} */
const markerWithoutSpace = {
  name: 'marker-without-space',
  category: 'syntax',
  check(document, report) {
    for (const { info, text, start } of lineStartBodies(document)) {
      for (const { pattern, example } of MARKERS_WITHOUT_SPACE) {
        const match = pattern.exec(text);
        if (match) {
          report({
            line: info.line,
            column: columnInLine(info, start),
            message: `「${match[0]}」の後にスペースがないため、記号ではなく本文になります。記号として書くなら ${example} と書いてください。`,
          });
          break;
        }
      }
    }
  },
};

/** @type {Rule} */
const taskWithoutSpace = {
  name: 'task-without-space',
  category: 'syntax',
  check(document, report) {
    for (const info of document.lines) {
      if (info.marker === null || info.marker.form !== 'markdown-bullet') {
        continue;
      }
      const match = /^\[[ xX\-/<>?]\](?=\S)/.exec(info.body);
      if (match) {
        report({
          line: info.line,
          column: columnInLine(info, info.bodyStart),
          message: `「${match[0]}」の後にスペースがないため、チェックリストではなく、中身が「${info.body}」の箇条書きになります。「未）」などの記号で書いてください。`,
        });
      }
    }
  },
};

/** @type {Rule} */
const halfwidthParenNumber = {
  name: 'halfwidth-paren-number',
  category: 'syntax',
  check(document, report) {
    for (const { info, text, start } of lineStartBodies(document)) {
      const match = /^\([0-9]+\)/.exec(text);
      if (match) {
        report({
          line: info.line,
          column: columnInLine(info, start),
          message: `半角括弧の「${match[0]}」は、番号付きリストではなく本文になります。番号付きリストにするなら「１）」と書いてください。`,
        });
      }
    }
  },
};

/** @type {Rule} */
const halfwidthRule = {
  name: 'halfwidth-rule',
  category: 'syntax',
  check(document, report) {
    for (const { info, text, start } of lineStartBodies(document)) {
      if (/^[=＝]{3,}$/.test(text) && text.includes('=')) {
        report({
          line: info.line,
          column: columnInLine(info, start),
          message: '半角の「=」の行は、区切り線ではなく本文になります。区切り線は全角の「＝」で書いてください。',
        });
      }
    }
  },
};

/** @type {Rule} */
const setextHeading = {
  name: 'setext-heading',
  category: 'syntax',
  check(document, report) {
    document.lines.forEach((info, index) => {
      const previous = document.lines[index - 1];
      if (info.kind === 'rule' && /^-+$/.test(info.marker.text) && previous !== undefined && previous.kind === 'paragraph') {
        report({
          line: info.line,
          column: 1,
          message: '文字の行の直後の「---」は、見出しの下線（Setext見出し）ではなく区切り線になります。見出しなら「■」などで書き、区切り線なら全角の「＝」で書いてください。',
        });
      }
    });
  },
};

// ---------------------------------------------------------------------------
// 受け付けないMarkdownの記法
// ---------------------------------------------------------------------------

/** 太字の「**文**」。斜体と対の検査より先に取り除く。 */
const STRONG_PAIR_PATTERN = /\*\*[^*]+?\*\*/g;
/** 斜体の「*文*」：中身の前後が空白でなく、外側が「*」や数字でない（「5*3*2」は計算式）。 */
const ASTERISK_ITALIC_PATTERN = /(?<![*\\\p{N}])\*(?![\s*])[^*]+?(?<![\s*\\])\*(?![*\p{N}])/gu;
/**
 * 斜体の「_文_」：単語の途中から始まる「_」（snake_case、ファイル_名_です）は対象外。
 * 日本語では「_斜体_です」のように閉じる「_」の直後に文字が続くことが多いため、閉じる側は英数字だけを除く。
 */
const UNDERSCORE_ITALIC_PATTERN = /(?<![\p{L}\p{N}_\\])_(?![\s_])[^_]+?(?<![\s_\\])_(?![A-Za-z0-9_])/gu;

/**
 * 顔文字（「(*^_^*)」「（*´ω｀*）」）かどうか。顔文字は斜体のつもりで書いたものではないので、指摘しない。
 * - 記号の間に文字（\p{L}）が1つもない：「*^_^*」
 * - 記号のすぐ外側が括弧で囲まれている：「(*…*)」「（*…*）」
 * @param {string} text
 * @param {number} start 斜体の候補の始まりの位置
 * @param {string} candidate 斜体の候補（記号を含む）
 */
function isKaomoji(text, start, candidate) {
  const inner = candidate.slice(1, -1);
  if (!/\p{L}/u.test(inner)) {
    return true;
  }
  const before = text[start - 1];
  const after = text[start + candidate.length];
  return (before === '(' || before === '（') && (after === ')' || after === '）');
}

/** 太字の対を、同じ長さの空白に置き換える（位置を保つため）。 */
function removeStrongPairs(text) {
  return text.replace(STRONG_PAIR_PATTERN, (match) => ' '.repeat(match.length));
}

/** @type {Rule} */
const unsupportedItalic = {
  name: 'unsupported-italic',
  category: 'syntax',
  check(document, report) {
    for (const info of linesWithBody(document)) {
      const text = removeStrongPairs(maskUncheckedParts(info.body));
      const matches = [...findAll(ASTERISK_ITALIC_PATTERN, text), ...findAll(UNDERSCORE_ITALIC_PATTERN, text)];
      const italics = matches.filter((match) => !isKaomoji(text, match.index, match[0]));
      for (const match of italics.sort((a, b) => a.index - b.index)) {
        const inner = info.body.slice(match.index + 1, match.index + match[0].length - 1);
        report({
          line: info.line,
          column: columnInLine(info, info.bodyStart + match.index),
          message: `「${match[0]}」は斜体ではなく本文になります（Markakiは「*」「_」の斜体を受け付けません）。斜体は「『${inner}』」と書いてください。`,
        });
      }
    }
  },
};

/** @type {Rule} */
const unsupportedIndentedCode = {
  name: 'unsupported-indented-code',
  category: 'syntax',
  check(document, report) {
    for (const info of document.lines) {
      let text;
      if (info.kind === 'paragraph') {
        text = info.body;
      } else if (info.kind === 'quote' && info.quote.block === 'text') {
        text = info.body;
      } else {
        continue;
      }
      const leading = /^[ \t]*/.exec(text)[0];
      // タブは tab-indent で指摘するので、ここでは半角スペースだけを見る
      if (!leading.includes('\t') && leading.length >= 4) {
        report({
          line: info.line,
          column: columnInLine(info, info.bodyStart),
          message: '行頭の半角スペース4つは、コードブロックではなく本文になります。コードは「```」の行で囲んでください。',
        });
      }
    }
  },
};

/** HTMLのタグとコメント。「<https://…>」のような自動リンクは、タグ名の後が「:」なので合わない。 */
const HTML_TAG_PATTERN = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>|<!--/g;

/** @type {Rule} */
const unsupportedHtml = {
  name: 'unsupported-html',
  category: 'syntax',
  check(document, report) {
    for (const info of linesWithBody(document)) {
      for (const match of findAll(HTML_TAG_PATTERN, maskUncheckedParts(info.body))) {
        report({
          line: info.line,
          column: columnInLine(info, info.bodyStart + match.index),
          message: `HTMLタグ「${match[0]}」は、タグではなく文字のまま表示されます。改行はそのまま改行し、太字は「【】」で書いてください。`,
        });
      }
    }
  },
};

/** @type {Rule} */
const unpairedStrong = {
  name: 'unpaired-strong',
  category: 'syntax',
  check(document, report) {
    for (const info of linesWithBody(document)) {
      const text = removeStrongPairs(maskUncheckedParts(info.body));
      for (const match of findAll(/\*\*/g, text)) {
        report({
          line: info.line,
          column: columnInLine(info, info.bodyStart + match.index),
          message: '同じ行の中で対になっていない「**」は、太字ではなく本文になります。太字は「【文】」と書いてください。',
        });
      }
    }
  },
};

const BRACKET_PAIRS = [
  { open: '【', close: '】', meaning: '太字' },
  { open: '『', close: '』', meaning: '斜体' },
];

/** @type {Rule} */
const unclosedBracket = {
  name: 'unclosed-bracket',
  category: 'syntax',
  check(document, report) {
    for (const info of linesWithBody(document)) {
      const text = maskUncheckedParts(info.body);
      for (const { open, close, meaning } of BRACKET_PAIRS) {
        const openPositions = [];
        for (let index = 0; index < text.length; index++) {
          if (text[index] === open) {
            openPositions.push(index);
          } else if (text[index] === close && openPositions.length > 0) {
            openPositions.pop();
          }
        }
        for (const position of openPositions) {
          report({
            line: info.line,
            column: columnInLine(info, info.bodyStart + position),
            message: `同じ行で閉じていない「${open}」は、${meaning}ではなく本文になります。同じ行の中で「${close}」で閉じてください。`,
          });
        }
      }
    }
  },
};

// ---------------------------------------------------------------------------
// 脚注
// ---------------------------------------------------------------------------

const MARKAKI_REFERENCE_PATTERN = new RegExp(`（※(${MARKAKI_NUMBER_SOURCE})）`, 'g');
const MARKDOWN_REFERENCE_PATTERN = /\[\^([^\]\s]+)\]/g;

/**
 * 文書の中の脚注の参照と内容を集める。番号は半角にそろえる。
 * @param {import('../document.js').LintDocument} document
 */
function collectFootnotes(document) {
  const references = [];
  for (const info of linesWithBody(document)) {
    const text = maskUncheckedParts(info.body);
    for (const pattern of [MARKAKI_REFERENCE_PATTERN, MARKDOWN_REFERENCE_PATTERN]) {
      for (const match of findAll(pattern, text)) {
        references.push({ info, index: info.bodyStart + match.index, label: fullwidthDigitsToAscii(match[1]), text: match[0] });
      }
    }
  }
  const definitions = document.lines
    .filter((info) => info.kind === 'footnote')
    .map((info) => ({ info, label: info.footnoteLabel, text: info.marker.text }));
  return { references, definitions };
}

/** @type {Rule} */
const footnoteUndefined = {
  name: 'footnote-undefined',
  category: 'syntax',
  check(document, report) {
    const { references, definitions } = collectFootnotes(document);
    const definedLabels = new Set(definitions.map((definition) => definition.label));
    for (const reference of references) {
      if (!definedLabels.has(reference.label)) {
        report({
          line: reference.info.line,
          column: columnInLine(reference.info, reference.index),
          message: `脚注の参照「${reference.text}」に対応する内容がないため、参照だけが残ります。行頭に「※${reference.label}）内容」の行を書いてください。`,
        });
      }
    }
  },
};

/** @type {Rule} */
const footnoteUnused = {
  name: 'footnote-unused',
  category: 'syntax',
  check(document, report) {
    const { references, definitions } = collectFootnotes(document);
    const referencedLabels = new Set(references.map((reference) => reference.label));
    for (const definition of definitions) {
      if (!referencedLabels.has(definition.label)) {
        report({
          line: definition.info.line,
          column: columnInLine(definition.info, definition.info.indent.length),
          message: `脚注の内容「${definition.text}」は本文のどこからも参照されていないため、表示されないことがあります。本文に「（※${definition.label}）」を書いてください。`,
        });
      }
    }
  },
};

/** @type {Rule} */
const footnoteDuplicate = {
  name: 'footnote-duplicate',
  category: 'syntax',
  check(document, report) {
    const { definitions } = collectFootnotes(document);
    const seenLabels = new Set();
    for (const definition of definitions) {
      if (seenLabels.has(definition.label)) {
        report({
          line: definition.info.line,
          column: columnInLine(definition.info, definition.info.indent.length),
          message: `脚注の内容「${definition.text}」と同じ番号の内容が前にもあるため、どちらか一方しか使われません。番号を振り直してください。`,
        });
      }
      seenLabels.add(definition.label);
    }
  },
};

// ---------------------------------------------------------------------------
// 字下げ
// ---------------------------------------------------------------------------

/** @type {Rule} */
const tabIndent = {
  name: 'tab-indent',
  category: 'syntax',
  check(document, report) {
    // 変換器の警告（tab-indent）をそのまま使う
    for (const warning of document.warnings) {
      if (warning.code === 'tab-indent') {
        report({
          line: warning.line,
          column: 1,
          message: '字下げにタブが使われています。タブの幅は環境によって変わるため、入れ子の階層が意図と違って読まれることがあります。全角スペースで字下げしてください。',
        });
      }
    }
  },
};

/** @type {Rule} */
const ambiguousIndent = {
  name: 'ambiguous-indent',
  category: 'syntax',
  check(document, report) {
    for (const info of document.lines) {
      if (info.kind === 'list-item' && info.item.previousIndentWidth !== null && info.item.indentWidth === info.item.previousIndentWidth + 1) {
        report({
          line: info.line,
          column: 1,
          message: '直前の項目より半角スペース1つ分だけ深い字下げは、入れ子にならず、直前の項目と同じ階層になります。入れ子にするなら全角スペースで親の本文の位置まで字下げし、同じ階層ならそろえてください。',
        });
      }
      if ((info.kind === 'paragraph' || info.kind === 'code') && info.previousIndentWidth !== null) {
        const width = measureIndentWidth(info.indent);
        if (width > 0 && width < info.previousIndentWidth + 2) {
          const outside = info.kind === 'code' ? 'リストの外のコードブロック' : 'リストの外の本文';
          report({
            line: info.line,
            column: 1,
            message: `リストの直後の浅い字下げは、項目の続きの行にならず、${outside}になります。項目の続きにするなら全角スペースで項目の本文の位置まで字下げし、リストの外にするなら字下げをなくしてください。`,
          });
        }
      }
    }
  },
};

/** @type {Rule[]} */
export const SYNTAX_RULES = [
  mixedWidthMarker,
  markerWithoutSpace,
  taskWithoutSpace,
  halfwidthParenNumber,
  halfwidthRule,
  setextHeading,
  unsupportedItalic,
  unsupportedIndentedCode,
  unsupportedHtml,
  unpairedStrong,
  unclosedBracket,
  footnoteUndefined,
  footnoteUnused,
  footnoteDuplicate,
  tabIndent,
  ambiguousIndent,
];
