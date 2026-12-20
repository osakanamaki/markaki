// リンターの設定：プリセット、カテゴリ、ルールの深刻度を決める（spec「リンター」の「設定」）。
//
// 深刻度はカテゴリで決める。ルールごとの既定値は持たない。
// 上書きの順番は、プリセット → カテゴリ → ルール。front matter の設定は、引数の設定の後に重ねる。

/** カテゴリの名前。spec の表の順。 */
export const CATEGORIES = ['syntax', 'markdown', 'canonical', 'ja-text'];

/** 深刻度。 */
export const SEVERITIES = ['off', 'warning', 'error'];

/** プリセットごとの、カテゴリの深刻度。 */
export const PRESETS = {
  recommended: { syntax: 'error', markdown: 'warning', canonical: 'off', 'ja-text': 'off' },
  strict: { syntax: 'error', markdown: 'error', canonical: 'error', 'ja-text': 'error' },
};

const DEFAULT_PRESET = 'recommended';

/** front matter の設定の行：「markaki-lint.キー: 値」（YAML）か「markaki-lint.キー = "値"」（TOML）。 */
const FRONT_MATTER_SETTING_PATTERN = /^markaki-lint\.([a-z0-9-]+)[ \t]*[:=][ \t]*(["']?)([a-z-]+)\2[ \t]*(?:#.*)?$/;
const FRONT_MATTER_PREFIX = 'markaki-lint.';

/**
 * リンターの設定（引数）の誤り。呼び出し側の誤りなので、例外として投げる。
 * リンターの中の不具合（TypeError など）と区別できるよう、専用の型にする（CLI は、これだけを「使い方の誤り」として扱う）。
 */
export class LintConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LintConfigError';
  }
}

/**
 * @typedef {object} LintSettings
 * @property {string} [preset]
 * @property {Record<string, string>} [categories] カテゴリ名 → 深刻度
 * @property {Record<string, string>} [rules]      ルール名 → 深刻度
 */

/**
 * 引数で渡された設定を確かめる。誤りがあれば例外を投げる（呼び出し側の誤りのため）。
 * @param {LintSettings} settings
 * @param {Set<string>} ruleNames
 */
export function validateSettings(settings, ruleNames) {
  if (settings.preset !== undefined && !Object.hasOwn(PRESETS, settings.preset)) {
    throw new LintConfigError(`知らないプリセットです：${settings.preset}（${Object.keys(PRESETS).join('、')} のどれか）`);
  }
  for (const [name, severity] of Object.entries(settings.categories ?? {})) {
    if (!CATEGORIES.includes(name)) {
      throw new LintConfigError(`知らないカテゴリです：${name}`);
    }
    assertSeverity(name, severity);
  }
  for (const [name, severity] of Object.entries(settings.rules ?? {})) {
    if (!ruleNames.has(name)) {
      throw new LintConfigError(`知らないルールです：${name}`);
    }
    assertSeverity(name, severity);
  }
}

function assertSeverity(name, severity) {
  if (!SEVERITIES.includes(severity)) {
    throw new LintConfigError(`${name} の深刻度が不正です：${severity}（${SEVERITIES.join('、')} のどれか）`);
  }
}

/**
 * front matter の行から、リンターの設定を読む。
 * 「markaki-lint.」で始まる行だけを読み、ほかの行は見ない。読めない行は invalid に入れる。
 * @param {string[]} frontMatterLines front matter の中身の行（開始と閉じる行を除く）
 * @param {number} firstLineNumber frontMatterLines[0] の、元の入力での行番号
 * @param {Set<string>} ruleNames
 * @returns {{ settings: LintSettings, entries: { line: number, key: string, value: string }[], invalid: { line: number, text: string }[] }}
 */
export function readFrontMatterSettings(frontMatterLines, firstLineNumber, ruleNames) {
  const settings = { categories: {}, rules: {} };
  const entries = [];
  const invalid = [];

  frontMatterLines.forEach((text, index) => {
    const line = firstLineNumber + index;
    if (!text.startsWith(FRONT_MATTER_PREFIX)) {
      return;
    }
    const match = FRONT_MATTER_SETTING_PATTERN.exec(text);
    if (match === null) {
      invalid.push({ line, text });
      return;
    }
    const key = match[1];
    const value = match[3];
    if (key === 'preset' && Object.hasOwn(PRESETS, value)) {
      settings.preset = value;
    } else if (CATEGORIES.includes(key) && SEVERITIES.includes(value)) {
      settings.categories[key] = value;
    } else if (ruleNames.has(key) && SEVERITIES.includes(value)) {
      settings.rules[key] = value;
    } else {
      invalid.push({ line, text });
      return;
    }
    entries.push({ line, key, value });
  });

  return { settings, entries, invalid };
}

/**
 * ルールごとの深刻度を決める。
 * @param {{ name: string, category: string }[]} rules
 * @param {LintSettings[]} layers 後ろのものほど優先する設定（引数の設定、front matter の設定の順）
 * @returns {Map<string, string>} ルール名 → 深刻度
 */
export function resolveSeverities(rules, layers) {
  let preset = DEFAULT_PRESET;
  for (const layer of layers) {
    if (layer.preset !== undefined) {
      preset = layer.preset;
    }
  }

  const categorySeverities = { ...PRESETS[preset] };
  for (const layer of layers) {
    Object.assign(categorySeverities, layer.categories ?? {});
  }

  const severities = new Map();
  for (const rule of rules) {
    severities.set(rule.name, categorySeverities[rule.category]);
  }
  for (const layer of layers) {
    for (const [name, severity] of Object.entries(layer.rules ?? {})) {
      severities.set(name, severity);
    }
  }
  return severities;
}
