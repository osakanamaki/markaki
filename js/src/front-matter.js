// 文書の先頭の front matter（YAML・TOMLのメタデータ）。
//
// front matter は外部のツール（静的サイトジェネレーター、Obsidian など）が読むものなので、
// 両方向の変換で一字も変えずに出力する（spec「front matter」）。

import { joinLines, splitLines } from './chars.js';

/**
 * front matter の形式。開始の行と、閉じる行として受け付ける行。
 * @type {{ opening: string, closings: string[] }[]}
 */
const FRONT_MATTER_FORMATS = [
  // YAML：「---」で始まり、「---」か「...」（YAMLの文書の終わり）で閉じる
  { opening: '---', closings: ['---', '...'] },
  // TOML：「+++」で始まり、「+++」で閉じる
  { opening: '+++', closings: ['+++'] },
];

/**
 * 文書の先頭が front matter なら、閉じる行の位置（0始まり）を返す。front matter でなければ null。
 * 1行目が開始の行で、その後に閉じる行があるときだけ front matter とみなす。
 * @param {string[]} lines
 * @returns {number | null}
 */
export function findFrontMatterEnd(lines) {
  for (const format of FRONT_MATTER_FORMATS) {
    if (lines[0] !== format.opening) {
      continue;
    }
    for (let index = 1; index < lines.length; index++) {
      if (format.closings.includes(lines[index])) {
        return index;
      }
    }
    return null;
  }
  return null;
}

/**
 * front matter をそのまま残し、その後ろの本文だけを変換する。
 * 本文の警告の行番号は、元の入力の行番号に直して通知する。
 * @param {string} source
 * @param {{ onWarning?: (warning: { code: string, line: number, message: string }) => void }} options
 * @param {(body: string, options: object) => string} convertBody
 * @returns {string}
 */
export function convertKeepingFrontMatter(source, options, convertBody) {
  const { lines, endsWithNewline } = splitLines(source);
  const frontMatterEnd = findFrontMatterEnd(lines);
  if (frontMatterEnd === null) {
    return convertBody(source, options);
  }

  // front matter の直後の空行も、そのまま残す（本文の変換では、先頭の空行は取り除かれるため）
  let bodyStart = frontMatterEnd + 1;
  while (bodyStart < lines.length && lines[bodyStart].trim() === '') {
    bodyStart += 1;
  }
  const frontMatterLines = lines.slice(0, bodyStart);
  const bodyLines = lines.slice(bodyStart);
  if (bodyLines.length === 0) {
    return joinLines(frontMatterLines, endsWithNewline);
  }

  const lineOffset = frontMatterLines.length;
  const bodyOptions = { ...options };
  if (options.onWarning !== undefined) {
    bodyOptions.onWarning = (warning) => options.onWarning({ ...warning, line: warning.line + lineOffset });
  }
  const bodySource = joinLines(bodyLines, endsWithNewline);
  const convertedBody = convertBody(bodySource, bodyOptions);
  return frontMatterLines.join('\n') + '\n' + convertedBody;
}
