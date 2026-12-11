/**
 * TypeScript で書いた JSON パーサ。組み込みの `JSON` API は使わない。
 *
 * [a-skua/json-parser](https://github.com/a-skua/json-parser)（Go）の移植で、
 * [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259) に従う：
 *
 * 1. {@link tokenize} がテキストをトークンに分割する（[src/token.ts](src/token.ts)）。
 * 2. {@link parseNode} がトークンからノードの木を作る（[src/node.ts](src/node.ts)）。
 * 3. {@link toValue} が木を JavaScript の値に変換し、{@link stringify} が
 *    JSON テキストに戻す。
 *
 * {@link parse} は 1〜3 をまとめて行う：
 *
 * ```ts
 * const config = parse('{"name": "json-parser", "tags": ["ts", "node"]}');
 * console.log(config);
 * ```
 *
 * 不正なテキストは、問題の位置（offset）付きの {@link JsonSyntaxError} を
 * 投げる：
 *
 * ```ts
 * try {
 *   parse('{"a": 1,}');
 *   throw new Error("unreachable");
 * } catch (e) {
 *   if (!(e instanceof JsonSyntaxError)) throw e;
 *   console.log(e.message);
 * }
 * ```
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
