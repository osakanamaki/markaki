// Markaki プレイグラウンド。入力をその場で変換して表示する。
// 変換はすべてブラウザの中で行い、入力をどこにも送信しない。

import { VERSION, toMarkaki, toMarkdown } from '../js/src/index.js';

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

const DIRECTIONS = {
  toMarkdown: { inputLabel: 'Markaki', outputLabel: 'Markdown', convert: toMarkdown },
  toMarkaki: { inputLabel: 'Markdown', outputLabel: 'Markaki', convert: toMarkaki },
};

const STORAGE_KEY = 'markaki-playground';

const elements = {
  input: document.getElementById('input'),
  output: document.getElementById('output'),
  inputLabel: document.getElementById('input-label'),
  outputLabel: document.getElementById('output-label'),
  inputCount: document.getElementById('input-count'),
  toMarkdownButton: document.getElementById('direction-to-markdown'),
  toMarkakiButton: document.getElementById('direction-to-markaki'),
  swapButton: document.getElementById('swap-button'),
  sampleButton: document.getElementById('sample-button'),
  clearButton: document.getElementById('clear-button'),
  copyButton: document.getElementById('copy-button'),
  warnings: document.getElementById('warnings'),
  status: document.getElementById('status'),
  version: document.getElementById('version'),
};

let direction = 'toMarkdown';

// ---------------------------------------------------------------------------
// 保存（閲覧している人のブラウザの中だけ。使えなくても動くようにする）
// ---------------------------------------------------------------------------

function loadSavedState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (saved && typeof saved.text === 'string' && saved.direction in DIRECTIONS) {
      return saved;
    }
  } catch {
    // 保存領域が使えない環境では、保存せずに動かす
  }
  return null;
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ direction, text: elements.input.value }));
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

function updateDirectionButtons() {
  const isToMarkdown = direction === 'toMarkdown';
  elements.toMarkdownButton.setAttribute('aria-checked', String(isToMarkdown));
  elements.toMarkakiButton.setAttribute('aria-checked', String(!isToMarkdown));
  elements.inputLabel.textContent = DIRECTIONS[direction].inputLabel;
  elements.outputLabel.textContent = DIRECTIONS[direction].outputLabel;
}

function convert() {
  const text = elements.input.value;
  const warnings = [];
  try {
    elements.output.value = DIRECTIONS[direction].convert(text, {
      onWarning: (warning) => warnings.push(warning),
    });
    showStatus('');
  } catch (error) {
    elements.output.value = '';
    showStatus(`変換に失敗しました：${error.message}`);
  }
  showWarnings(warnings);
  const lineCount = text === '' ? 0 : text.split('\n').length;
  elements.inputCount.textContent = `${lineCount}行`;
  saveState();
}

function setDirection(nextDirection) {
  direction = nextDirection;
  updateDirectionButtons();
  convert();
}

// ---------------------------------------------------------------------------
// 操作
// ---------------------------------------------------------------------------

elements.input.addEventListener('input', convert);

elements.toMarkdownButton.addEventListener('click', () => setDirection('toMarkdown'));
elements.toMarkakiButton.addEventListener('click', () => setDirection('toMarkaki'));

elements.swapButton.addEventListener('click', () => {
  elements.input.value = elements.output.value;
  setDirection(direction === 'toMarkdown' ? 'toMarkaki' : 'toMarkdown');
});

elements.sampleButton.addEventListener('click', () => {
  elements.input.value = direction === 'toMarkdown' ? SAMPLE_MARKAKI : toMarkdown(SAMPLE_MARKAKI);
  convert();
});

elements.clearButton.addEventListener('click', () => {
  elements.input.value = '';
  convert();
  elements.input.focus();
});

elements.copyButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(elements.output.value);
    showStatus('変換結果をコピーしました。');
  } catch {
    elements.output.select();
    showStatus('コピーできませんでした。選択した範囲を手動でコピーしてください。');
  }
});

// ---------------------------------------------------------------------------
// 起動
// ---------------------------------------------------------------------------

elements.version.textContent = `v${VERSION}`;
const saved = loadSavedState();
if (saved) {
  direction = saved.direction;
  elements.input.value = saved.text;
} else {
  elements.input.value = SAMPLE_MARKAKI;
}
updateDirectionButtons();
convert();
