/**
 * 構文解析と変換：トークンから構文木（{@link Node}）を作り、JavaScript の値や
 * JSON テキストに変換する。
 *
 * ```ts
 * const node = parseNode('{"a": [1, "x"]}');
 * console.log(node);
 * console.log(toValue(node));
 * console.log(stringify(node));
 * ```
 *
 * ## 構文木
 *
 * {@link Node} は `type` で種類を見分ける判別共用体（discriminated union）。
 *
 * | `type` | 中身 |
 * | --- | --- |
 * | `"object"` | `members`：キーと値（{@link Member}）の配列。書かれた順で、重複も残る |
 * | `"array"` | `elements`：要素のノードの配列 |
 * | `"string"` | `value`：エスケープをデコードした文字列 |
 * | `"number"` | `value`：数値、`raw`：書かれたときの文字列 |
 * | `"boolean"` | `value`：`true` か `false` |
 * | `"null"` | なし |
 *
 * `switch (node.type)` で分岐すると、TypeScript がそれぞれの中身の型を
 * 絞り込んでくれる。
 *
 * ```ts
 * function count(node: Node): number {
 *   switch (node.type) {
 *     case "array":
 *       return 1 + node.elements.reduce((n, e) => n + count(e), 0);
 *     case "object":
 *       return 1 + node.members.reduce((n, m) => n + count(m.value), 0);
 *     default:
 *       return 1;
 *   }
 * }
 * console.log(count(parseNode('{"a": [1, 2], "b": null}')));
 * ```
 *
 * ## 文法
 *
 * 再帰下降で、次の文法どおりに読む。
 *
 * ```text
 * value  = object | array | string | number | true | false | null
 * object = "{" ( member ( "," member )* )? "}"
 * member = string ":" value
 * array  = "[" ( value ( "," value )* )? "]"
 * ```
 *
 * @module
 */

import { JsonSyntaxError, type Token, Tokenizer, TokenType, unescapeString } from "./token.ts";

/** JSON のオブジェクト。メンバーは書かれた順に並ぶ。 */
export interface ObjectNode {
  type: "object";
  members: Member[];
}

/** {@link ObjectNode} のメンバー。 */
export interface Member {
  key: string;
  value: Node;
}

/** JSON の配列。 */
export interface ArrayNode {
  type: "array";
  elements: Node[];
}

/** JSON の文字列。エスケープはデコード済み。 */
export interface StringNode {
  type: "string";
  value: string;
}

/** JSON の数値。書かれたときの文字列も持つ。 */
export interface NumberNode {
  type: "number";
  value: number;
  raw: string;
}

/** `true` または `false`。 */
export interface BooleanNode {
  type: "boolean";
  value: boolean;
}

/** `null`。 */
export interface NullNode {
  type: "null";
}

/** JSON の任意の値。 */
export type Node =
  | ObjectNode
  | ArrayNode
  | StringNode
  | NumberNode
  | BooleanNode
  | NullNode;

/** JSON の値に対応する JavaScript の値。 */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/** 空白を読み飛ばしながら、値のトークンを読む。 */
class Parser {
  #tokenizer: Tokenizer;
  #peeked: Token | undefined;

  constructor(input: string) {
    this.#tokenizer = new Tokenizer(input);
  }

  /** 空白でない次のトークン。消費はしない。 */
  peek(): Token | undefined {
    if (this.#peeked) return this.#peeked;
    let t = this.#tokenizer.next();
    while (t?.type === TokenType.Whitespace) t = this.#tokenizer.next();
    return this.#peeked = t;
  }

  /** 空白でない次のトークン。 */
  take(): Token | undefined {
    const t = this.peek();
    this.#peeked = undefined;
    return t;
  }

  /** 次のトークンを取り出す。種類は `type` でなければならない。 */
  expect(type: TokenType, what: string): Token {
    const t = this.take();
    if (t?.type !== type) throw this.unexpected(t, what);
    return t;
  }

  unexpected(t: Token | undefined, what: string): JsonSyntaxError {
    return t
      ? new JsonSyntaxError(`Unexpected token '${t.value}', expected ${what}`, t.offset)
      : new JsonSyntaxError(`Unexpected end of input, expected ${what}`, this.#tokenizer.offset);
  }

  /** value = object | array | string | number | true | false | null */
  value(): Node {
    const t = this.take();
    switch (t?.type) {
      case TokenType.LeftBrace:
        return this.object();
      case TokenType.LeftBracket:
        return this.array();
      case TokenType.String:
        return { type: "string", value: unescapeString(t.value) };
      case TokenType.Number:
        return { type: "number", value: Number(t.value), raw: t.value };
      case TokenType.True:
        return { type: "boolean", value: true };
      case TokenType.False:
        return { type: "boolean", value: false };
      case TokenType.Null:
        return { type: "null" };
      default:
        throw this.unexpected(t, "a value");
    }
  }

  /** array = '[' ( value ( ',' value )* )? ']'（'[' の後から読む） */
  array(): ArrayNode {
    const elements: Node[] = [];
    if (this.peek()?.type === TokenType.RightBracket) {
      this.take();
      return { type: "array", elements };
    }
    for (;;) {
      elements.push(this.value());
      const t = this.take();
      if (t?.type === TokenType.RightBracket) break;
      if (t?.type !== TokenType.Comma) throw this.unexpected(t, "',' or ']'");
    }
    return { type: "array", elements };
  }

  /** object = '{' ( member ( ',' member )* )? '}'（'{' の後から読む） */
  object(): ObjectNode {
    const members: Member[] = [];
    if (this.peek()?.type === TokenType.RightBrace) {
      this.take();
      return { type: "object", members };
    }
    for (;;) {
      const key = this.expect(TokenType.String, "a string key");
      this.expect(TokenType.Colon, "':'");
      members.push({ key: unescapeString(key.value), value: this.value() });
      const t = this.take();
      if (t?.type === TokenType.RightBrace) break;
      if (t?.type !== TokenType.Comma) throw this.unexpected(t, "',' or '}'");
    }
    return { type: "object", members };
  }
}

/**
 * JSON テキストを解析して {@link Node} の木を作る。テキストはちょうど 1 つの
 * 値でなければならない（前後の空白は可）。そうでなければ
 * {@link JsonSyntaxError} を投げる。
 *
 * リテラルは `null` と `boolean` のノードになる。
 *
 * ```test
 * ("null"): { type: "null" }
 * ("true"): { type: "boolean", value: true }
 * ("false"): { type: "boolean", value: false }
 * ```
 *
 * 数値のノードは、値と書かれたときの文字列の両方を持つ。
 *
 * ```test
 * ("42"): { type: "number", value: 42, raw: "42" }
 * ("1.0"): { type: "number", value: 1, raw: "1.0" }
 * ("-1.5e2"): { type: "number", value: -150, raw: "-1.5e2" }
 * ```
 *
 * 文字列のノードは、エスケープをデコードした値を持つ。
 *
 * ```test
 * ('"a\\tb"'): { type: "string", value: "a\tb" }
 * ('"\\u3042"'): { type: "string", value: "あ" }
 * ```
 *
 * 配列は要素のノードを、オブジェクトはメンバー（キーと値）を、書かれた順に持つ。
 *
 * ```test
 * ("[]"): { type: "array", elements: [] }
 * ("[1, true]"): { type: "array", elements: [{ type: "number", value: 1, raw: "1" }, { type: "boolean", value: true }] }
 * ("{}"): { type: "object", members: [] }
 * ('{"a": null, "b": "x"}'): { type: "object", members: [{ key: "a", value: { type: "null" } }, { key: "b", value: { type: "string", value: "x" } }] }
 * ```
 *
 * 入れ子にもできる。
 *
 * ```test
 * ('{"a": [[]]}'): { type: "object", members: [{ key: "a", value: { type: "array", elements: [{ type: "array", elements: [] }] } }] }
 * ```
 *
 * 値の前後やトークンの間には、空白を置ける。
 *
 * ```test
 * (" \n\ttrue\r\n "): { type: "boolean", value: true }
 * ("[ 1 ]"): { type: "array", elements: [{ type: "number", value: 1, raw: "1" }] }
 * ```
 *
 * オブジェクトに同じキーが複数あっても、順番どおりにすべて残る（どれを使うかは
 * {@link toValue} が決める）。
 *
 * ```test
 * ('{"a": 1, "a": 2}'): { type: "object", members: [{ key: "a", value: { type: "number", value: 1, raw: "1" } }, { key: "a", value: { type: "number", value: 2, raw: "2" } }] }
 * ```
 *
 * 値がない、または値の後に余計なものがあるとエラー。
 *
 * ```test
 * (""): throws
 * ("   "): throws
 * ("1 2"): throws
 * ("[] []"): throws
 * ("[]]"): throws
 * ```
 *
 * 配列の要素はカンマで区切る。カンマの前後には値が必要で、末尾のカンマは
 * 書けない。
 *
 * ```test
 * ("[1 2]"): throws
 * ("[1,]"): throws
 * ("[,1]"): throws
 * ("[1,,2]"): throws
 * ```
 *
 * オブジェクトのキーは文字列だけ。キーと値は `:` で、メンバーはカンマで区切る。
 *
 * ```test
 * ("{1: 2}"): throws
 * ("{a: 1}"): throws
 * ('{"a" 1}'): throws
 * ('{"a": }'): throws
 * ('{"a": 1 "b": 2}'): throws
 * ('{"a": 1,}'): throws
 * ```
 *
 * 閉じていない配列やオブジェクトはエラー。
 *
 * ```test
 * ("[1"): throws
 * ('{"a": 1'): throws
 * ("[{]}"): throws
 * ```
 */
export function parseNode(input: string): Node {
  const parser = new Parser(input);
  const node = parser.value();
  const rest = parser.take();
  if (rest) throw parser.unexpected(rest, "the end of input");
  return node;
}

/**
 * {@link Node} を JavaScript の値に変換する。
 *
 * リテラル、数値、文字列は、その値になる。
 *
 * ```test
 * ({ type: "null" }): null
 * ({ type: "boolean", value: true }): true
 * ({ type: "number", value: -0.5, raw: "-0.5" }): -0.5
 * ({ type: "string", value: "x" }): "x"
 * ```
 *
 * 配列は配列に、オブジェクトはプレーンなオブジェクトになる。
 *
 * ```test
 * ({ type: "array", elements: [{ type: "boolean", value: false }, { type: "string", value: "x" }] }): [false, "x"]
 * ({ type: "object", members: [{ key: "a", value: { type: "null" } }] }): { a: null }
 * (parseNode('{"a": [1, {"b": []}]}')): { a: [1, { b: [] }] }
 * ```
 *
 * 同じキーが複数あるときは、最後のものが勝つ。
 *
 * ```test
 * (parseNode('{"a": 1, "b": 2, "a": 3}')): { a: 3, b: 2 }
 * ```
 *
 * `"__proto__"` キーはプロトタイプを書き換えず、自身のプロパティになる。
 *
 * ```ts
 * const v = toValue(parseNode('{"__proto__": {"polluted": true}}')) as Record<string, unknown>;
 * if (Object.getPrototypeOf(v) !== Object.prototype) throw new Error("prototype changed");
 * if (!Object.hasOwn(v, "__proto__")) throw new Error("key lost");
 * console.log(Object.keys(v));
 * ```
 */
export function toValue(node: Node): JsonValue {
  switch (node.type) {
    case "null":
      return null;
    case "boolean":
    case "number":
    case "string":
      return node.value;
    case "array":
      return node.elements.map(toValue);
    case "object": {
      const obj: { [key: string]: JsonValue } = {};
      for (const { key, value } of node.members) {
        Object.defineProperty(obj, key, {
          value: toValue(value),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return obj;
    }
  }
}

/** `c`（for...of で取り出した 1 文字）が対のないサロゲートかどうか。 */
function isLoneSurrogate(c: string): boolean {
  const code = c.charCodeAt(0);
  return c.length === 1 && code >= 0xd800 && code <= 0xdfff;
}

/**
 * 文字列を JSON の文字列リテラルとして書き出す。
 *
 * 普通の文字は、引用符で囲むだけ。
 *
 * ```test
 * ("abc"): '"abc"'
 * (""): '""'
 * ```
 *
 * `"` と `\` はエスケープする。`/` はエスケープしない。
 *
 * ```test
 * ('say "hi"'): '"say \\"hi\\""'
 * ("a\\b"): '"a\\\\b"'
 * ("a/b"): '"a/b"'
 * ```
 *
 * 1 文字のエスケープがある制御文字は、それを使う。
 *
 * ```test
 * ("\b\f\n\r\t"): '"\\b\\f\\n\\r\\t"'
 * ```
 *
 * それ以外の U+0000〜U+001F は `\u00XX` にする。DEL（U+007F）はそのまま。
 *
 * ```test
 * ("\u0000"): '"\\u0000"'
 * ("\u001f"): '"\\u001f"'
 * ("\u007f"): '"\u007f"'
 * ```
 *
 * ASCII 以外の文字は、エスケープせずにそのまま書く。
 *
 * ```test
 * ("é日本語😀"): '"é日本語😀"'
 * ```
 *
 * 対のないサロゲートは `\uXXXX` にする。そのまま UTF-8 で書き出すと U+FFFD
 * に置き換わって、値が変わってしまうから。対になったサロゲートはそのまま。
 *
 * ```test
 * ("\ud800"): '"\\ud800"'
 * ("a\udfffb"): '"a\\udfffb"'
 * ("\ude00\ud83d"): '"\\ude00\\ud83d"'
 * ("\ud83d\ude00"): '"😀"'
 * ```
 *
 * なので、解析した文字列を書き出すと、対のないサロゲートも元のテキストに戻る。
 *
 * ```test
 * (toValue(parseNode('"\\ud800"')) as string): '"\\ud800"'
 * ```
 */
export function quote(s: string): string {
  let out = '"';
  for (const c of s) {
    switch (c) {
      case '"':
        out += '\\"';
        break;
      case "\\":
        out += "\\\\";
        break;
      case "\b":
        out += "\\b";
        break;
      case "\f":
        out += "\\f";
        break;
      case "\n":
        out += "\\n";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\t":
        out += "\\t";
        break;
      default:
        out += c < " " || isLoneSurrogate(c) ? "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0") : c;
    }
  }
  return out + '"';
}

/**
 * {@link Node} を空白なしの JSON テキストとして書き出す。
 *
 * リテラルと文字列はそのまま書き出す。文字列は {@link quote} でエスケープする。
 *
 * ```test
 * ({ type: "null" }): "null"
 * ({ type: "boolean", value: false }): "false"
 * ({ type: "string", value: "a\nb" }): '"a\\nb"'
 * ```
 *
 * 数値は書かれたときの文字列のまま。`1.0` は `1` にならない。
 *
 * ```test
 * ({ type: "number", value: 1, raw: "1.0" }): "1.0"
 * (parseNode("-1.5E+3")): "-1.5E+3"
 * ```
 *
 * 配列とオブジェクトは、空白を入れずに書き出す。
 *
 * ```test
 * (parseNode("[]")): "[]"
 * (parseNode("{}")): "{}"
 * (parseNode(' { "a" : [ 1.0 , true , null ] , "b" : "x\\ny" } ')): '{"a":[1.0,true,null],"b":"x\\ny"}'
 * ```
 *
 * オブジェクトの重複したキーも、書かれた順に残る。
 *
 * ```test
 * (parseNode('{"a": 1, "a": 2}')): '{"a":1,"a":2}'
 * ```
 */
export function stringify(node: Node): string {
  switch (node.type) {
    case "null":
      return "null";
    case "boolean":
      return node.value ? "true" : "false";
    case "number":
      return node.raw;
    case "string":
      return quote(node.value);
    case "array":
      return "[" + node.elements.map(stringify).join(",") + "]";
    case "object":
      return "{" +
        node.members.map((m) => quote(m.key) + ":" + stringify(m.value)).join(",") +
        "}";
  }
}
