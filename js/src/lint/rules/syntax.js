// カテゴリ syntax（文法）：書いた人の意図と違う解釈になるもの。
// 意図が分からないので、自動修正はしない。

/**
 * @typedef {object} Rule
 * @property {string} name
 * @property {string} category
 * @property {boolean} fixable 自動修正できるか
 * @property {(document: import('../document.js').LintDocument, report: (problem: { line: number, column: number, message: string }) => void) => void} check
 */

/** @type {Rule} */
const tabIndent = {
  name: 'tab-indent',
  category: 'syntax',
  fixable: false,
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

/** @type {Rule[]} */
export const SYNTAX_RULES = [tabIndent];
