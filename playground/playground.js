// Markaki プレイグラウンド。入力をその場で変換して表示する。
// 変換はすべてブラウザの中で行い、入力をどこにも送信しない。

import { VERSION, toMarkaki, toMarkdown } from '../js/src/index.js';
import { buildCheatsheetRows } from './cheatsheet.js';

const SAMPLE_MARKAKI = [
  '■買い物メモ',
  '',
  '週末の予定をまとめました。',
  '【土曜】は朝から出かけます。',
  '',
  '◆持ち物',
  '・財布',
  '・エコバッグ',
  '　・大きいもの',
  '　・小さいもの',
  '',
  '◆手順',
  '１）スーパーへ行く',
  '２）『特売チラシ』を確認する',
  '',
  '◆やること',
  '未）牛乳を買う',
  '済）卵を買う',
  '',
  '＞店長いわく',
  '＞＞今週は野菜が安い',
  '',
  '＝'.repeat(24),
  '',
  '＞[!NOTE]',
  '＞閉店は２０時です。',
  '',
  'ポイントカードを忘れずに（※１）。',
  '',
  '※１）レジで提示すると５％引き。',
].join('\n');

// 左右の欄。編集した側を「元」とし、反対側へ変換結果を書き込む。
const SIDES = {
  markaki: {
    label: 'Markaki',
    textarea: document.getElementById('markaki-text'),
    count: document.getElementById('markaki-count'),
    copyButton: document.getElementById('markaki-copy-button'),
    opposite: 'markdown',
    // この欄の内容を反対側（Markdown）へ変換する
    convertToOpposite: toMarkdown,
  },
  markdown: {
    label: 'Markdown',
    textarea: document.getElementById('markdown-text'),
    count: document.getElementById('markdown-count'),
    copyButton: document.getElementById('markdown-copy-button'),
    opposite: 'markaki',
    // この欄の内容を反対側（Markaki）へ変換する
    convertToOpposite: toMarkaki,
  },
};

const STORAGE_KEY = 'markaki-playground';

const elements = {
  sampleButton: document.getElementById('sample-button'),
  clearButton: document.getElementById('clear-button'),
  warnings: document.getElementById('warnings'),
  status: document.getElementById('status'),
  version: document.getElementById('version'),
  cheatsheetBody: document.getElementById('cheatsheet-body'),
};

// 最後に編集された欄。保存と、再読み込み時の復元に使う。
let sourceSide = 'markaki';

// ---------------------------------------------------------------------------
// 保存（閲覧している人のブラウザの中だけ。使えなくても動くようにする）
// ---------------------------------------------------------------------------

function loadSavedState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!saved || typeof saved.text !== 'string') {
      return null;
    }
    // 「in」は "toString" などの継承したプロパティでも true になるため、自身のプロパティだけを見る
    if (typeof saved.source === 'string' && Object.hasOwn(SIDES, saved.source)) {
      return { source: saved.source, text: saved.text };
    }
    // 以前の形式（変換の向きを保存していた）からの読み替え
    if (saved.direction === 'toMarkdown') {
      return { source: 'markaki', text: saved.text };
    }
    if (saved.direction === 'toMarkaki') {
      return { source: 'markdown', text: saved.text };
    }
  } catch {
    // 保存領域が使えない環境では、保存せずに動かす
  }
  return null;
}

function saveState() {
  try {
    const text = SIDES[sourceSide].textarea.value;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ source: sourceSide, text }));
  } catch {
    // 保存できなくても変換には影響しない
  }
}

// ---------------------------------------------------------------------------
// 表示
// ---------------------------------------------------------------------------

function showWarnings(warnings) {
  elements.warnings.replaceChildren();
  for (const warning of warnings) {
    const item = document.createElement('li');
    item.textContent = `${warning.line}行目：${warning.message}`;
    elements.warnings.append(item);
  }
}

function showStatus(message) {
  elements.status.textContent = message;
}

function updateCount(sideName) {
  const side = SIDES[sideName];
  const text = side.textarea.value;
  const lineCount = text === '' ? 0 : text.split('\n').length;
  side.count.textContent = `${lineCount}行`;
}

// 指定した欄の内容を変換し、反対側の欄を書き換える。
function convertFrom(sideName) {
  sourceSide = sideName;
  const source = SIDES[sideName];
  const target = SIDES[source.opposite];
  const warnings = [];
  try {
    target.textarea.value = source.convertToOpposite(source.textarea.value, {
      onWarning: (warning) => warnings.push(warning),
    });
    showStatus('');
  } catch (error) {
    target.textarea.value = '';
    showStatus(`変換に失敗しました：${error.message}`);
  }
  showWarnings(warnings.map((warning) => ({ ...warning, message: `${source.label}：${warning.message}` })));
  updateCount('markaki');
  updateCount('markdown');
  saveState();
}

// ---------------------------------------------------------------------------
// 早見表
// ---------------------------------------------------------------------------

/**
 * Markakiの入力欄のカーソル位置に例を挿入し、右側の変換結果を更新する。
 * 入力を消さないよう、置き換えはせずに挿入する（選んでいた範囲も残す）。
 * 例はブロックの記法なので、行の途中に入れるときは前後に改行を補い、例を独立した行にする。
 * @param {string} example
 */
function insertIntoMarkaki(example) {
  const textarea = SIDES.markaki.textarea;
  const text = textarea.value;
  const position = textarea.selectionEnd;
  const before = text.slice(0, position);
  const after = text.slice(position);
  const prefix = before === '' || before.endsWith('\n') ? '' : '\n';
  const suffix = after === '' || after.startsWith('\n') ? '' : '\n';
  textarea.value = before + prefix + example + suffix + after;

  // 挿入した例の直後にカーソルを置く。続けて「試す」を押すと、その後ろに入る
  const cursor = before.length + prefix.length + example.length;
  textarea.focus();
  textarea.setSelectionRange(cursor, cursor);
  convertFrom('markaki');
}

function createCodeBlock(text) {
  const pre = document.createElement('pre');
  const code = document.createElement('code');
  code.textContent = text;
  pre.append(code);
  return pre;
}

function renderCheatsheet() {
  for (const row of buildCheatsheetRows()) {
    const markakiCell = document.createElement('td');
    const label = document.createElement('span');
    label.className = 'cheatsheet-label';
    label.textContent = row.label;
    markakiCell.append(label, createCodeBlock(row.markaki));

    const markdownCell = document.createElement('td');
    markdownCell.append(createCodeBlock(row.markdown));

    const actionCell = document.createElement('td');
    actionCell.className = 'cheatsheet-action';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'small';
    button.textContent = '試す';
    button.setAttribute('aria-label', `${row.label}の例をMarkakiの入力欄に挿入する`);
    button.addEventListener('click', () => insertIntoMarkaki(row.markaki));
    actionCell.append(button);

    const tableRow = document.createElement('tr');
    tableRow.append(markakiCell, markdownCell, actionCell);
    elements.cheatsheetBody.append(tableRow);
  }
}

// ---------------------------------------------------------------------------
// 操作
// ---------------------------------------------------------------------------

for (const sideName of Object.keys(SIDES)) {
  const side = SIDES[sideName];

  // 編集している欄（入力があった欄）を元にして、反対側を更新する
  side.textarea.addEventListener('input', () => convertFrom(sideName));

  side.copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(side.textarea.value);
      showStatus(`${side.label}をコピーしました。`);
    } catch {
      side.textarea.select();
      showStatus('コピーできませんでした。選択した範囲を手動でコピーしてください。');
    }
  });
}

elements.sampleButton.addEventListener('click', () => {
  SIDES.markaki.textarea.value = SAMPLE_MARKAKI;
  convertFrom('markaki');
});

elements.clearButton.addEventListener('click', () => {
  SIDES.markaki.textarea.value = '';
  convertFrom('markaki');
  SIDES.markaki.textarea.focus();
});

// ---------------------------------------------------------------------------
// 起動
// ---------------------------------------------------------------------------

elements.version.textContent = `v${VERSION}`;
renderCheatsheet();
const saved = loadSavedState();
if (saved) {
  SIDES[saved.source].textarea.value = saved.text;
  convertFrom(saved.source);
} else {
  SIDES.markaki.textarea.value = SAMPLE_MARKAKI;
  convertFrom('markaki');
}
