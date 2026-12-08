// プレイグラウンドの早見表のデータ。
//
// 載せるのは、よく使う記法だけ（細かい仕様は仕様書で案内する）。
// Markdown列は手で書かず、表示するときに実際の変換器（toMarkdown）で作る。
// そうすることで、変換器を直したときに早見表が古くならないようにする。
// 各例が往復変換で元に戻ることは js/test/cheatsheet.test.js で確かめる。

import { toMarkdown } from '../js/src/index.js';

/**
 * 早見表の行。
 * @typedef {object} CheatsheetEntry
 * @property {string} label 記法の名前
 * @property {string} markaki Markakiの例（「試す」で入力欄に挿入する文字列）
 */

/** @type {CheatsheetEntry[]} */
export const CHEATSHEET_ENTRIES = [
  { label: '見出し1', markaki: '■見出し' },
  { label: '見出し2', markaki: '◆見出し' },
  { label: '見出し3', markaki: '▼見出し' },
  { label: '太字', markaki: '【重要】なお知らせ' },
  { label: '斜体', markaki: '『吾輩は猫である』を読む' },
  { label: '箇条書き', markaki: '・財布\n・エコバッグ\n　・大きいもの' },
  { label: '番号付きリスト', markaki: '１）スーパーへ行く\n２）特売を確認する' },
  { label: 'チェックリスト', markaki: '未）牛乳を買う\n済）卵を買う' },
  {
    label: 'チェックリスト（状態）',
    markaki: '止）パンを買う\n続）献立を考える\nリ）まとめ買い\n保）冷凍庫の整理\n？）特売の日',
  },
  { label: '引用', markaki: '＞店長いわく\n＞＞今週は野菜が安い' },
  { label: '区切り線', markaki: '＝'.repeat(24) },
  { label: '脚注', markaki: 'ポイントカードを忘れずに（※１）。\n\n※１）レジで提示すると５％引き。' },
];

/**
 * 早見表の各行に、変換器で作ったMarkdownを添えて返す。
 * @returns {{ label: string, markaki: string, markdown: string }[]}
 */
export function buildCheatsheetRows() {
  return CHEATSHEET_ENTRIES.map((entry) => ({
    label: entry.label,
    markaki: entry.markaki,
    markdown: toMarkdown(entry.markaki),
  }));
}
