# 🦪マーク書き

Markaki（マーク書き）は、全角記号で書く日本語向けの表記ルールです。

英語前提のMarkdownの弱点を軽減するために考案しました。

- Markdownと相互に変換できます。
- 日本語のメール／社内文書で広く用いられる慣習を採用しています。
- 等幅フォントにおいて、プレーンテキストのまま（プレビュー表示なし）で整形された文章となります。

## プレイグラウンド

ブラウザでMarkakiとMarkdownを相互に変換できます：<https://osakanamaki.github.io/markaki/playground/>

## サンプル

以下をMarkdownへ変換可能です。

```kaki
■定例ミーティングのお知らせ
【明日10時】から会議室Aで行います。

◆アジェンダ
１）新規着任者の紹介
２）各チーム進捗確認
３）課題一覧確認
　　未）Ａ社案件キャッチアップ
　　未）来季プロジェクトメンバー再編

▼Ａ社案件キャッチアップ
＞○○様
＞＞１２月納品としたい。

こちらについて・・・（省略）

▼来季プロジェクトメンバー再編
（省略）

＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝
・ソフトウェア開発チーム
　・おさかなまき
＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝
```

## リンター

Markakiの文章を検査し、Markdownの記号や全角・半角の混在など、意図と違って解釈される書き方を指摘します。AIに書かせた文章の確認にも使えます（Node.js 22 以降）。

```sh
npx github:osakanamaki/markaki lint 文書.kaki.txt
npx github:osakanamaki/markaki lint --preset strict --format json < 文書.kaki.txt
npx github:osakanamaki/markaki lint --fix 文書.kaki.txt
```

ルールと設定は[仕様書の「リンター」](docs/spec.md#リンター)を参照してください。

## ライセンス: MIT

日本語文化発展に寄与することを望みます。

## ToDo

1. [x] [仕様書](docs/spec.md)
2. [x] [共通テストスイート（JSON）](tests/README.md)＋[JSライブラリ](js/src/index.js)（同時進行）
3. [x] GitHub Pagesで[変換プレイグラウンド](https://osakanamaki.github.io/markaki/playground/)公開
4. [ ] Bug fixとspec.md・テストスイートへの反映
5. [ ] Pythonパッケージ
