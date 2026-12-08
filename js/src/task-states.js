// チェックリストの記号（タスクの状態）と、Markdownのチェックボックスの対応（spec「チェックリスト」）。
//
// Markdown側は、バレットジャーナル風のチェックボックス（Obsidian のテーマやプラグインで使われる書き方）で表す。

/**
 * @typedef {object} TaskState
 * @property {string}   markaki        Markakiの記号（出力に使う形）
 * @property {string[]} markakiInputs  Markakiの記号として受け付ける文字（「）」の前の1文字）
 * @property {string}   box            Markdownのチェックボックスの中の文字（出力に使う形）
 * @property {string[]} boxInputs      Markdownのチェックボックスの中の文字として受け付ける文字
 * @property {string}   meaning        意味
 */

/** @type {TaskState[]} */
export const TASK_STATES = [
  { markaki: '未）', markakiInputs: ['未'], box: ' ', boxInputs: [' '], meaning: '未完了' },
  { markaki: '済）', markakiInputs: ['済'], box: 'x', boxInputs: ['x', 'X'], meaning: '完了' },
  { markaki: '止）', markakiInputs: ['止'], box: '-', boxInputs: ['-'], meaning: '中止' },
  { markaki: '続）', markakiInputs: ['続'], box: '/', boxInputs: ['/'], meaning: '継続（着手中）' },
  { markaki: 'リ）', markakiInputs: ['リ'], box: '>', boxInputs: ['>'], meaning: 'リスケ' },
  { markaki: '保）', markakiInputs: ['保'], box: '<', boxInputs: ['<'], meaning: '保留' },
  { markaki: '？）', markakiInputs: ['？', '?'], box: '?', boxInputs: ['?'], meaning: '要確認' },
];

/**
 * 正規表現の文字クラスの中で使えるよう、記号をエスケープする。
 * @param {string} ch
 */
function escapeForCharacterClass(ch) {
  return ch.replace(/[\\\]\[^-]/g, '\\$&');
}

/** Markakiの記号として受け付ける文字（「）」の前の1文字）の文字クラス。例：[未済止続リ保？?] */
export const MARKAKI_TASK_CHARACTER_CLASS =
  '[' + TASK_STATES.flatMap((state) => state.markakiInputs).map(escapeForCharacterClass).join('') + ']';

/** Markdownのチェックボックスの中の文字として受け付ける文字の文字クラス。例：[ xX\-/><?] */
export const MARKDOWN_TASK_BOX_CLASS =
  '[' + TASK_STATES.flatMap((state) => state.boxInputs).map(escapeForCharacterClass).join('') + ']';

/**
 * Markakiの記号の文字（「）」の前の1文字）から、状態を探す。
 * @param {string} ch
 * @returns {TaskState}
 */
export function taskStateFromMarkaki(ch) {
  const state = TASK_STATES.find((candidate) => candidate.markakiInputs.includes(ch));
  if (state === undefined) {
    throw new Error(`チェックリストの記号ではありません：${ch}`);
  }
  return state;
}

/**
 * Markdownのチェックボックスの中の文字から、状態を探す。
 * @param {string} ch
 * @returns {TaskState}
 */
export function taskStateFromMarkdownBox(ch) {
  const state = TASK_STATES.find((candidate) => candidate.boxInputs.includes(ch));
  if (state === undefined) {
    throw new Error(`チェックボックスの中の文字ではありません：${ch}`);
  }
  return state;
}
