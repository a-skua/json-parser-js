/**
 * TypeScript で書いた JSON パーサ。組み込みの `JSON` API（`JSON.parse` /
 * `JSON.stringify`）は使わずに、JSON テキストを 1 文字ずつ読んで解析する。
 * Go で書かれた [a-skua/json-parser](https://github.com/a-skua/json-parser)
 * の移植で、文法は [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259)
 * （[json.org](https://www.json.org/json-ja.html)）に従う。
 *
 * このページは [testscript](https://jsr.io/@askua/testscript) が JSDoc から
 * 生成したもので、ドキュメントとテスト結果を兼ねている。読み方は末尾の
 * 「このページの読み方」を参照。
 *
 * ## インストール
 *
 * Node.js 22.18 以上（または 23.6 以上）で動く。npm には公開していないので、
 * GitHub から入れる。インストール時に `dist/` へビルドされる。
 *
 * ```sh
 * npm install github:a-skua/json-parser-js
 * ```
 *
 * パッケージ名は `json-parser` で、ES モジュールとして読み込む。
 *
 * ```ts ignore
 * import { parse } from "json-parser";
 * ```
 *
 * ## 使い方
 *
 * ### JSON テキストを値にする
 *
 * ほとんどの場合は {@link parse} だけで足りる。`JSON.parse`（reviver なし）と
 * 同じ値を返す。
 *
 * ```ts
 * const config = parse('{"name": "json-parser", "tags": ["ts", "node"], "stars": 0}');
 * console.log(config);
 * ```
 *
 * 返り値の型は {@link JsonValue}。中身の型は実行時に確かめてから使う。
 *
 * ```ts
 * const value = parse('{"port": 8080}');
 * if (typeof value === "object" && value !== null && !Array.isArray(value)) {
 *   console.log("port:", value.port);
 * }
 * ```
 *
 * ### 不正なテキストを扱う
 *
 * JSON として正しくないテキストは {@link JsonSyntaxError} を投げる。
 * `SyntaxError` のサブクラスなので、`JSON.parse` と同じように捕まえられる。
 * `offset` に問題の位置（入力の何文字目か、0 始まり）が入っている。
 *
 * ```ts
 * try {
 *   parse('{"a": 1,}');
 *   throw new Error("unreachable");
 * } catch (e) {
 *   if (!(e instanceof JsonSyntaxError)) throw e;
 *   console.log(e.message);
 *   console.log("offset:", e.offset);
 * }
 * ```
 *
 * ### 構文木を使う
 *
 * 値ではなく構文木（{@link Node}）が欲しいときは {@link parseNode} を使う。
 * 数値が書かれたときの文字列（`1.0` など）や、重複したキーも残る。
 * {@link toValue} で値に、{@link stringify} で JSON テキストに変換できる。
 *
 * ```ts
 * const node = parseNode('{ "price": 1.0, "price": 2.50 }');
 * console.log(node);
 * console.log(toValue(node)); // 重複したキーは最後のものが勝つ
 * console.log(stringify(node)); // 空白を詰めて、書かれたとおりに戻す
 * ```
 *
 * ### トークンを使う
 *
 * 字句解析の結果だけが欲しいときは {@link tokenize}（または
 * {@link Tokenizer}）を使う。空白もトークンとして残り、それぞれ位置を持つ。
 *
 * ```ts
 * for (const t of tokenize('[1, "a"]')) console.log(t);
 * ```
 *
 * ## API
 *
 * | 関数・クラス | 説明 |
 * | --- | --- |
 * | {@link parse} | JSON テキスト → JavaScript の値 |
 * | {@link parseNode} | JSON テキスト → 構文木（{@link Node}） |
 * | {@link toValue} | 構文木 → JavaScript の値 |
 * | {@link stringify} | 構文木 → JSON テキスト（空白なし） |
 * | {@link quote} | 文字列 → JSON の文字列リテラル |
 * | {@link tokenize} / {@link Tokenizer} | JSON テキスト → トークン |
 * | {@link JsonSyntaxError} | 不正な入力のときに投げるエラー |
 *
 * ## 仕組み
 *
 * 処理は 3 段階に分かれていて、ファイルもそれに合わせている。
 *
 * 1. 字句解析（`src/token.ts`）：テキストをトークンに分割する。数値と文字列は
 *    Go 版と同じく小さな状態機械で読む。
 * 2. 構文解析（`src/node.ts`）：トークンを再帰下降で読み、構文木を作る。
 * 3. 変換（`src/node.ts`）：構文木を JavaScript の値や JSON テキストにする。
 *
 * ## `JSON.parse` との違い
 *
 * - reviver（第 2 引数）はない。
 * - エラーは `JsonSyntaxError` で、メッセージは `JSON.parse` と違う。
 * - 構文解析は再帰で行うので、入れ子が深すぎる（数千段）と
 *   `RangeError: Maximum call stack size exceeded` になる。
 *
 * 受け付けるテキストと返す値は `JSON.parse` と同じ。重複したキーは最後のものが
 * 勝ち、`"__proto__"` キーはプロトタイプではなく普通のプロパティになる。
 *
 * ## このページの読み方
 *
 * 各関数の説明の中にあるコードブロックは、すべて実行されたテスト。
 *
 * - `test` ブロックは 1 行が 1 つのテストケースで、`(引数): 期待値` の形をしている。
 *   説明している関数をその引数で呼んで、返り値が期待値と（構造的に）等しければ
 *   成功。`throws` は例外を投げることを期待する。`//` で始まる行はコメント。
 * - `ts` ブロックはそのまま実行され、例外を投げずに終われば成功。
 *   `console.log` の出力もページに載る。
 * - `ignore` が付いたブロックは実行しない。
 *
 * たとえば {@link parse} の説明にある次の行は、`parse("[1, 2]")` が `[1, 2]`
 * を返すことを確かめている。
 *
 * ```test ignore
 * ("[1, 2]"): [1, 2]
 * ```
 *
 * PR のレポートでは、その PR で変わった宣言やテストケースに印が付く。
 *
 * @module
 */

import { type JsonValue, parseNode, toValue } from "./src/node.ts";

export { JsonSyntaxError, type Token, TokenType, Tokenizer, tokenize } from "./src/token.ts";
export {
  type ArrayNode,
  type BooleanNode,
  type JsonValue,
  type Member,
  type Node,
  type NullNode,
  type NumberNode,
  type ObjectNode,
  parseNode,
  quote,
  type StringNode,
  stringify,
  toValue,
} from "./src/node.ts";

/**
 * JSON テキストを解析して JavaScript の値にする。reviver なしの `JSON.parse`
 * 相当。
 *
 * リテラルは `null`、`true`、`false` になる。
 *
 * ```test
 * ("null"): null
 * ("true"): true
 * ("false"): false
 * ```
 *
 * 数値は `number` になる。`-0` も区別して残る。大きすぎる数は `Infinity`、
 * 細かすぎる桁は丸められる（`JSON.parse` と同じ）。
 *
 * ```test
 * ("0"): 0
 * ("-0"): -0
 * ("3.14"): 3.14
 * ("1e3"): 1000
 * ("-2.5E-3"): -0.0025
 * ("1e400"): Infinity
 * ("12345678901234567890"): 12345678901234567000
 * ```
 *
 * 文字列は、エスケープをデコードした `string` になる。
 *
 * ```test
 * ('"hello"'): "hello"
 * ('"\\u3042\\u3044"'): "あい"
 * ('"line1\\nline2"'): "line1\nline2"
 * ```
 *
 * 配列は配列に、オブジェクトはプレーンなオブジェクトになる。入れ子にもできる。
 *
 * ```test
 * ("[]"): []
 * ("{}"): {}
 * ("[1, [2, [3]]]"): [1, [2, [3]]]
 * ('{"a": {"b": {"c": null}}}'): { a: { b: { c: null } } }
 * ('[{"id": 1, "tags": ["x"]}, {"id": 2, "tags": []}]'): [{ id: 1, tags: ["x"] }, { id: 2, tags: [] }]
 * ```
 *
 * 値の前後やトークンの間には、空白を置ける。
 *
 * ```test
 * ('\n\t{ "x" : [ true , false ] }\r\n'): { x: [true, false] }
 * ```
 *
 * オブジェクトに同じキーが複数あると、最後のものが勝つ。
 *
 * ```test
 * ('{"a": 1, "a": 2}'): { a: 2 }
 * ```
 *
 * 空の入力や、値が 2 つ以上ある入力はエラー。
 *
 * ```test
 * (""): throws
 * ("   "): throws
 * ("[] []"): throws
 * ```
 *
 * JavaScript では書けても、JSON では書けない数値はエラー。
 *
 * ```test
 * ("01"): throws
 * ("+1"): throws
 * (".5"): throws
 * ("1."): throws
 * ("0x10"): throws
 * ("NaN"): throws
 * ("Infinity"): throws
 * ```
 *
 * 文字列は `"` で囲む。シングルクォートや、エスケープしない制御文字はエラー。
 *
 * ```test
 * ("'a'"): throws
 * ('"tab\there"'): throws
 * ('"\\x41"'): throws
 * ```
 *
 * 末尾のカンマ、閉じていない括弧、コメントもエラー。
 *
 * ```test
 * ("[1, 2,]"): throws
 * ('{"a": 1,}'): throws
 * ("[1, 2"): throws
 * ("[1] // comment"): throws
 * ```
 */
export function parse(text: string): JsonValue {
  return toValue(parseNode(text));
}
