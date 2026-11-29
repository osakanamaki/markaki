// コードブロックの囲み（``` と ~~~）の判定。CommonMarkの規則にそろえる。

/**
 * @typedef {object} Fence
 * @property {string} character 囲みの文字（` か ~）
 * @property {number} length    囲みの文字の数
 */

/**
 * コードブロックの開始の行なら、囲みの情報を返す。
 * - 行頭の半角スペースは3つまで
 * - ``` の後ろの情報文字列（言語名など）には ` を含められない
 * @param {string} line
 * @returns {Fence | null}
 */
export function parseFenceOpening(line) {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (match === null) {
    return null;
  }
  const marker = match[1];
  const info = match[2];
  if (marker[0] === '`' && info.includes('`')) {
    return null;
  }
  return { character: marker[0], length: marker.length };
}

/**
 * コードブロックの終わりの行かどうか。
 * 開始と同じ文字で、開始以上の数が並び、後ろに空白しかない行（行頭の半角スペースは3つまで）。
 * @param {string} line
 * @param {Fence} fence
 */
export function isFenceClosing(line, fence) {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  if (match === null) {
    return false;
  }
  return match[1][0] === fence.character && match[1].length >= fence.length;
}
