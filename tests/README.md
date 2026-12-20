# 共通テストスイート

Markakiの変換器（JS版、今後のPython版など）が共通で使うテストケースです。言語に依存しないJSONで書き、各実装はこのファイル群を読み込んで実行します。

仕様は [docs/spec.md](../docs/spec.md) を正とし、ここにあるケースは仕様の例をそのまま、または仕様から導いた振る舞いを確認するものです。

## ファイル

- `cases/*.json`：要素ごとのテストケース。ファイル名の順に実行します。
- `case.schema.json`：ケースファイルのJSON Schema。JS版では `js/test/case-schema.test.js` で、各ケースファイルがこれに合うかを確かめます。
- `lint/*.json`：リンターのテストケース（「リンターのテストケース」を参照）。
- `lint.schema.json`：リンターのケースファイルのJSON Schema。JS版では `js/test/lint-schema.test.js` で確かめます。

## 形式

```json
{
  "title": "見出し",
  "cases": [
    {
      "id": "heading-1",
      "description": "■は見出し1",
      "direction": "both",
      "markaki": "■見出し",
      "markdown": "# 見出し"
    }
  ]
}
```

| フィールド | 必須 | 内容 |
| --- | --- | --- |
| `id` | ○ | スイート全体で一意な識別子 |
| `description` | ○ | 何を確かめるケースか |
| `direction` | ○ | `both`／`toMarkdown`／`toMarkaki` |
| `markaki` | ○ | Markakiの文字列 |
| `markdown` | ○ | Markdownの文字列 |
| `warnings` |  | Markaki → Markdown の変換で出るべき警告。`{ "code": "tab-indent", "line": 2 }` の配列。省略時は「警告なし」 |
| `toMarkakiWarnings` |  | Markdown → Markaki の変換で出るべき警告。形式は `warnings` と同じ。省略時は「警告なし」 |

### direction

- `both`：`markaki` をMarkdownに変換すると `markdown` に、`markdown` をMarkakiに変換すると `markaki` になる（往復）。
- `toMarkdown`：`markaki` → `markdown` だけを確かめる。入力でだけ受け付ける書き方（`①`、`・未）`、半角のMarkdown記号など）に使う。
- `toMarkaki`：`markdown` → `markaki` だけを確かめる。

### 文字列の決まり

- 改行は `\n`。
- 文字列の末尾の改行は、入力に末尾の改行があるときだけ出力にも付く。ケースは原則として末尾の改行なしで書く。
- Markdownの改行を表す行末の半角スペース2つは、JSONの文字列にそのまま含める。

## 警告コード

| コード | 内容 |
| --- | --- |
| `tab-indent` | Markaki → Markdown：行頭の字下げにタブが使われている（幅は全角スペース1つ＝2として扱う） |
| `setext-heading` | Markdown → Markaki：Setext見出しの下線（段落の直後の `===` `---`）がある。見出しにはせず、本文か区切り線にする |
| `html-tag` | Markdown → Markaki：`<strong>` `<em>` 以外のHTMLタグがある。文字のまま残す |

## リンターのテストケース

リンター（spec「リンター」）のケースは `lint/*.json` に書きます。

```json
{
  "title": "syntax（文法）",
  "cases": [
    {
      "id": "tab-indent-item",
      "description": "字下げのタブ",
      "markaki": "・a\n\t・b",
      "diagnostics": [{ "rule": "tab-indent", "severity": "error", "line": 2, "column": 1 }]
    }
  ]
}
```

| フィールド | 必須 | 内容 |
| --- | --- | --- |
| `id` | ○ | リンターのスイート全体で一意な識別子 |
| `description` | ○ | 何を確かめるケースか |
| `markaki` | ○ | 検査するMarkakiの文字列 |
| `options` |  | リンターの設定。`preset`（`recommended`／`strict`）、`categories`、`rules`、`useFrontMatterConfig`。省略時は既定の設定（`recommended`） |
| `diagnostics` | ○ | 出るべき検査結果の配列。各要素は `rule`、`severity`、`line`、`column`。行・桁・ルール名の順に並べる。出ないときは `[]` |
| `fixed` |  | 自動修正（`fix`）の後の文章 |
| `frontMatterConfig` |  | front matter の設定の読み取り結果。`applied`（設定を使ったか）、`disabled`（`off` にしたカテゴリ・ルール）、`invalid`（読めなかった設定の行番号） |

- ファイルの最上位にも `options` を書けます。各ケースでは、ファイルの `options` にケースの `options` を重ねた設定を使います（同じキーはケースが優先）。ほかのカテゴリの指摘が混ざらないよう、カテゴリごとのファイルで使います。
- `message` は実装ごとに言い回しが変わりうるため、比べません。
- `column` はコードポイント単位で数えます（spec「リンター」の「検査結果」）。
