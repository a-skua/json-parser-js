# json-parser-js

TypeScript で書いた JSON パーサです。組み込みの `JSON` API は使っていません。
Go 版の [a-skua/json-parser](https://github.com/a-skua/json-parser) を参考に、
トークナイザ（数値・文字列は状態機械）→ 構文木 → JavaScript の値、の順に処理します。

## インストール

Node.js 22.18+ / 23.6+ が必要です。npm には公開していないので GitHub から入れます。

```sh
npm install github:a-skua/json-parser-js
```

## 使い方

```ts
import { parse, parseNode, stringify } from "json-parser";

parse('{"a": [1, true, null]}'); // { a: [1, true, null] }
stringify(parseNode(' [ 1.0 , "x" ] ')); // '[1.0,"x"]'
```

- `parse(text)`: JSON テキスト → JavaScript の値（`JSON.parse` 相当、reviver なし）
- `parseNode(text)` / `toValue(node)` / `stringify(node)`: 構文木を扱う API
- `tokenize(text)` / `Tokenizer`: トークン列
- 不正な入力は `JsonSyntaxError`（`SyntaxError` のサブクラス、`offset` 付き）を投げます

使い方の詳しい説明、仕様、テストは JSDoc に書いてあり、[testscript](https://jsr.io/@askua/testscript)
で実行してドキュメントと結果を `test.html` にまとめます。

## 開発

Node.js 22.18+ / 23.6+（TypeScript を type stripping で実行します）

```sh
npm ci
npm run check:types  # tsc --noEmit
npm run build        # dist/ に JS と型定義を出力（npm install / pack 時にも実行）
npm test             # testscript → test.html
npm run check        # すべて
```

ソースは type stripping でそのまま実行できますが、Node.js は `node_modules`
内の `.ts` の型を取り除かないため、パッケージとしては `dist/` のビルド結果を
公開します（`exports` は `dist/mod.js`）。

PR では `Check` ワークフローが `npm run check` を、`Report` ワークフローが PR
の差分に印を付けた `test.html` を作って artifact としてアップロードし、リンクを
PR にコメントします。

## License

[MIT](LICENSE)
