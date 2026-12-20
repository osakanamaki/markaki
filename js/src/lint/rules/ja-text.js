// カテゴリ ja-text（日本語の文章）：Markakiの文法ではないが、日本語の文章として守ったほうがよいもの。
// 直す先が1つに決まるルールだけ、自動修正する（fixBody）。

import { MASK_CHARACTER, columnInLine, linesWithBody, maskUncheckedParts } from './helpers.js';

// ---------------------------------------------------------------------------
// 字の判定
// ---------------------------------------------------------------------------

/** 康熙部首（U+2F00〜U+2FDF）とCJK部首補助（U+2E80〜U+2EFF）。漢字の代わりに使われ、見た目では区別しにくい。 */
function isRadical(ch) {
  const code = ch.codePointAt(0);
  return (code >= 0x2f00 && code <= 0x2fdf) || (code >= 0x2e80 && code <= 0x2eff);
}

/** CJK互換漢字（U+F900〜U+FAFF）のうち、NFC正規化で別の字になるもの。 */
function isReplaceableCompatibilityIdeograph(ch) {
  const code = ch.codePointAt(0);
  return code >= 0xf900 && code <= 0xfaff && ch.normalize('NFC') !== ch;
}

/** 2010年の常用漢字表で追加され、JIS X 0208 にない漢字。Shift_JISでは表せないが、日本語の漢字として許可する。 */
const JOYO_KANJI_OUTSIDE_SHIFT_JIS = new Set(['𠮟', '塡', '剝', '頰']);

/** Shift_JIS（Windows-31J）で表せる漢字の集合。最初に使うときに1回だけ作る。 */
let shiftJisKanji = null;

/**
 * Shift_JIS で表せる漢字の集合を作る。判定表のデータは持たず、TextDecoder で2バイトの組み合わせを総当たりして復号する。
 * 第1バイトは 0x81〜0x9F と 0xE0〜0xFC、第2バイトは 0x40〜0xFC（0x7F を除く）。JIS X 0208 の漢字とIBM拡張の漢字が入る。
 */
function getShiftJisKanji() {
  if (shiftJisKanji !== null) {
    return shiftJisKanji;
  }
  const decoder = new TextDecoder('shift_jis');
  const leadBytes = [];
  for (let byte = 0x81; byte <= 0x9f; byte++) {
    leadBytes.push(byte);
  }
  for (let byte = 0xe0; byte <= 0xfc; byte++) {
    leadBytes.push(byte);
  }
  shiftJisKanji = new Set();
  for (const lead of leadBytes) {
    for (let trail = 0x40; trail <= 0xfc; trail++) {
      if (trail === 0x7f) {
        continue;
      }
      const ch = decoder.decode(new Uint8Array([lead, trail]));
      if (isKanji(ch)) {
        shiftJisKanji.add(ch);
      }
    }
  }
  return shiftJisKanji;
}

/** 漢字（CJK統合漢字）かどうか。 */
function isKanji(ch) {
  return /^\p{Unified_Ideograph}$/u.test(ch);
}

/** 日本語の文字（ひらがな・カタカナ・漢字・長音符）にあたる正規表現。 */
const JAPANESE_SOURCE = '[\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Han}ー]';
const HIRAGANA_SOURCE = '\\p{Script=Hiragana}';

/**
 * 本文の中の字を、位置と一緒に順に返す（「𠮟」のようなUTF-16で2つ分の字も1字として返す）。
 * 検査しない部分（インラインコード・リンク・URL）の字は返さない。
 * @param {string} body
 */
function* checkedCharacters(body) {
  const masked = maskUncheckedParts(body);
  let index = 0;
  for (const ch of body) {
    if (masked[index] !== MASK_CHARACTER) {
      yield { ch, index };
    }
    index += ch.length;
  }
}

/**
 * 本文の字を1字ずつ置き換える。検査しない部分は変えない。
 * @param {string} body
 * @param {(ch: string) => string} replace
 */
function replaceCharacters(body, replace) {
  const masked = maskUncheckedParts(body);
  let result = '';
  let index = 0;
  for (const ch of body) {
    result += masked[index] === MASK_CHARACTER ? ch : replace(ch);
    index += ch.length;
  }
  return result;
}

// ---------------------------------------------------------------------------
// ルール
// ---------------------------------------------------------------------------

/** @type {import('./syntax.js').Rule} */
const jaRadical = {
  name: 'ja-radical',
  category: 'ja-text',
  fixable: true,
  check(document, report) {
    for (const info of linesWithBody(document)) {
      for (const { ch, index } of checkedCharacters(info.body)) {
        if (!isRadical(ch)) {
          continue;
        }
        const kanji = ch.normalize('NFKC');
        const canFix = kanji !== ch;
        const code = 'U+' + ch.codePointAt(0).toString(16).toUpperCase();
        report({
          line: info.line,
          column: columnInLine(info, info.bodyStart + index),
          message: canFix
            ? `「${ch}」（${code}）は漢字ではなく部首の記号です。見た目は同じでも、検索や読み上げで別の字として扱われます。漢字の「${kanji}」に置き換えてください。`
            : `「${ch}」（${code}）は漢字ではなく部首の記号です。見た目は同じでも、検索や読み上げで別の字として扱われます。対応する漢字に置き換えてください。`,
          fixable: canFix,
        });
      }
    }
  },
  fixBody(body) {
    return replaceCharacters(body, (ch) => (isRadical(ch) ? ch.normalize('NFKC') : ch));
  },
};

/** @type {import('./syntax.js').Rule} */
const jaCompatIdeograph = {
  name: 'ja-compat-ideograph',
  category: 'ja-text',
  fixable: true,
  check(document, report) {
    for (const info of linesWithBody(document)) {
      for (const { ch, index } of checkedCharacters(info.body)) {
        if (isReplaceableCompatibilityIdeograph(ch)) {
          const code = 'U+' + ch.codePointAt(0).toString(16).toUpperCase();
          report({
            line: info.line,
            column: columnInLine(info, info.bodyStart + index),
            message: `「${ch}」（${code}）はCJK互換漢字です。正規化（NFC）されると別の字「${ch.normalize('NFC')}」に変わるため、検索や比較で一致しないことがあります。「${ch.normalize('NFC')}」に置き換えてください。`,
          });
        }
      }
    }
  },
  fixBody(body) {
    return replaceCharacters(body, (ch) => (isReplaceableCompatibilityIdeograph(ch) ? ch.normalize('NFC') : ch));
  },
};

/** @type {import('./syntax.js').Rule} */
const jaNonJapaneseKanji = {
  name: 'ja-non-japanese-kanji',
  category: 'ja-text',
  fixable: false,
  check(document, report) {
    const allowed = getShiftJisKanji();
    for (const info of linesWithBody(document)) {
      for (const { ch, index } of checkedCharacters(info.body)) {
        if (isKanji(ch) && !allowed.has(ch) && !JOYO_KANJI_OUTSIDE_SHIFT_JIS.has(ch)) {
          report({
            line: info.line,
            column: columnInLine(info, info.bodyStart + index),
            message: `「${ch}」はShift_JISで表せない漢字です。中国語の簡体字など、日本語では使わない字かもしれません。日本語の漢字に直してください。人名・地名などで意図して使う場合は、このルールを off にしてください。`,
          });
        }
      }
    }
  },
};

/**
 * 半角スペースを指摘するルールを作る。
 * @param {string} name
 * @param {RegExp} pattern 半角スペースの並びに合う正規表現（前後の字は先読み・後読みで書く）
 * @param {string} message
 */
function spaceRule(name, pattern, message) {
  return {
    name,
    category: 'ja-text',
    fixable: true,
    check(document, report) {
      for (const info of linesWithBody(document)) {
        for (const match of maskUncheckedParts(info.body).matchAll(pattern)) {
          report({ line: info.line, column: columnInLine(info, info.bodyStart + match.index), message });
        }
      }
    },
    fixBody(body) {
      // 検査しない部分を除いた文字列で半角スペースの位置を見つけ、その位置を本文から取り除く
      let result = '';
      let copiedUntil = 0;
      for (const match of maskUncheckedParts(body).matchAll(pattern)) {
        result += body.slice(copiedUntil, match.index);
        copiedUntil = match.index + match[0].length;
      }
      return result + body.slice(copiedUntil);
    },
  };
}

/**
 * 日本語どうしの間の半角スペース。前か後がひらがなのときだけ指摘する。
 * 漢字どうし（「山田 太郎」「日本語化 手順」）は、名前や検索の語の区切りとして意味があることが多いため対象にしない。
 */
const jaSpaceBetweenJa = spaceRule(
  'ja-space-between-ja',
  new RegExp(`(?<=${HIRAGANA_SOURCE}) +(?=${JAPANESE_SOURCE})|(?<=${JAPANESE_SOURCE}) +(?=${HIRAGANA_SOURCE})`, 'gu'),
  '日本語の文節の間の半角スペースは、日本語の文章では不要です。スペースを取り除いてください。',
);

/**
 * 日本語と英数字の間の半角スペース。日本語の側がひらがなのときだけ指摘する（「Markdown の」「15 で」）。
 * 漢字やカタカナの側（「GitHub 日本語化」「第 3 章」）は、語の区切りとして意味があることが多いため対象にしない。
 */
const jaSpaceJaAlnum = spaceRule(
  'ja-space-ja-alnum',
  new RegExp(`(?<=${HIRAGANA_SOURCE}) +(?=[A-Za-z0-9])|(?<=[A-Za-z0-9]) +(?=${HIRAGANA_SOURCE})`, 'gu'),
  '日本語と英数字の間の半角スペースは、日本語の文章では不要です。スペースを取り除いてください。',
);

/** @type {import('./syntax.js').Rule[]} */
export const JA_TEXT_RULES = [jaRadical, jaCompatIdeograph, jaNonJapaneseKanji, jaSpaceBetweenJa, jaSpaceJaAlnum];
