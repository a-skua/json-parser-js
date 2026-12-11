/**
 * The parser: builds a tree of {@link Node}s from tokens, then turns it into
 * JavaScript values or back into JSON text.
 *
 * ```ts
 * const node = parseNode('{"a": [1, "x"]}');
 * console.log(node.type, toValue(node), stringify(node));
 * ```
 *
 * @module
 */

import { JsonSyntaxError, type Token, Tokenizer, TokenType, unescapeString } from "./token.ts";

/** A JSON object: its members in the order they are written. */
export interface ObjectNode {
  type: "object";
  members: Member[];
}

/** A member of an {@link ObjectNode}. */
export interface Member {
  key: string;
  value: Node;
}

/** A JSON array. */
export interface ArrayNode {
  type: "array";
  elements: Node[];
}

/** A JSON string, with its escapes decoded. */
export interface StringNode {
  type: "string";
  value: string;
}

/** A JSON number, with the text it was written as. */
export interface NumberNode {
  type: "number";
  value: number;
  raw: string;
}

/** `true` or `false`. */
export interface BooleanNode {
  type: "boolean";
  value: boolean;
}

/** `null`. */
export interface NullNode {
  type: "null";
}

/** Any JSON value. */
export type Node =
  | ObjectNode
  | ArrayNode
  | StringNode
  | NumberNode
  | BooleanNode
  | NullNode;

/** The JavaScript value of a JSON value. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/** Reads the tokens of a value, skipping whitespace. */
class Parser {
  #tokenizer: Tokenizer;
  #peeked: Token | undefined;

  constructor(input: string) {
    this.#tokenizer = new Tokenizer(input);
  }

  /** The next token that is not whitespace, without consuming it. */
  peek(): Token | undefined {
    if (this.#peeked) return this.#peeked;
    let t = this.#tokenizer.next();
    while (t?.type === TokenType.Whitespace) t = this.#tokenizer.next();
    return this.#peeked = t;
  }

  /** The next token that is not whitespace. */
  take(): Token | undefined {
    const t = this.peek();
    this.#peeked = undefined;
    return t;
  }

  /** Takes the next token, which must be of type `type`. */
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

  /** array = '[' ( value ( ',' value )* )? ']', after the '[' */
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

  /** object = '{' ( member ( ',' member )* )? '}', after the '{' */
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
 * Parses JSON text into a tree of {@link Node}s. The text must hold exactly
 * one value, with whitespace around it allowed. Throws
 * {@link JsonSyntaxError} otherwise.
 *
 * ```test
 * ("null"): { type: "null" }
 * (" true "): { type: "boolean", value: true }
 * ("-1.5e2"): { type: "number", value: -150, raw: "-1.5e2" }
 * ('"a\\tb"'): { type: "string", value: "a\tb" }
 * ("[]"): { type: "array", elements: [] }
 * ('{"a": [1]}'): { type: "object", members: [{ key: "a", value: { type: "array", elements: [{ type: "number", value: 1, raw: "1" }] } }] }
 * // Duplicate keys are kept, in order
 * ('{"a": 1, "a": 2}'): { type: "object", members: [{ key: "a", value: { type: "number", value: 1, raw: "1" } }, { key: "a", value: { type: "number", value: 2, raw: "2" } }] }
 * ("[1,]"): throws
 * ("[,1]"): throws
 * ("[1 2]"): throws
 * ('{"a" 1}'): throws
 * ('{"a": 1,}'): throws
 * ("{1: 2}"): throws
 * ("[1"): throws
 * ("1 2"): throws
 * (""): throws
 * ("truex"): throws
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
 * Turns a {@link Node} into a JavaScript value. When a key appears more than
 * once, the last one wins. A `"__proto__"` key becomes an own property, not
 * the prototype.
 *
 * ```test
 * ({ type: "null" }): null
 * ({ type: "array", elements: [{ type: "boolean", value: false }, { type: "string", value: "x" }] }): [false, "x"]
 * ({ type: "object", members: [{ key: "a", value: { type: "null" } }] }): { a: null }
 * ```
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

/**
 * Writes a string as a JSON string literal.
 *
 * ```test
 * ("abc"): '"abc"'
 * ('say "hi"\n'): '"say \\"hi\\"\\n"'
 * ("\u0001"): '"\\u0001"'
 * ("é😀"): '"é😀"'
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
        out += c < " " ? "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0") : c;
    }
  }
  return out + '"';
}

/**
 * Writes a {@link Node} as compact JSON text. Numbers keep the text they
 * were written as.
 *
 * ```test
 * (parseNode(' { "a" : [ 1.0 , true , null ] , "b" : "x\\ny" } ')): '{"a":[1.0,true,null],"b":"x\\ny"}'
 * (parseNode("[]")): "[]"
 * (parseNode("{}")): "{}"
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
