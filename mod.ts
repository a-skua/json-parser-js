/**
 * A JSON parser written in TypeScript, without the built-in `JSON` API.
 *
 * It is a port of [a-skua/json-parser](https://github.com/a-skua/json-parser)
 * (Go) and follows [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259):
 *
 * 1. {@link tokenize} splits the text into tokens ([src/token.ts](src/token.ts)).
 * 2. {@link parseNode} builds a tree of nodes from them ([src/node.ts](src/node.ts)).
 * 3. {@link toValue} turns the tree into JavaScript values, and
 *    {@link stringify} back into JSON text.
 *
 * {@link parse} does steps 1 to 3 at once:
 *
 * ```ts
 * const config = parse('{"name": "json-parser", "tags": ["ts", "node"]}');
 * console.log(config);
 * ```
 *
 * Invalid text throws a {@link JsonSyntaxError} with the offset of the
 * problem:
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
 * Parses JSON text into a JavaScript value, like `JSON.parse` without a
 * reviver.
 *
 * ```test
 * ("null"): null
 * ("true"): true
 * ("false"): false
 * ("0"): 0
 * ("-0"): -0
 * ("3.14"): 3.14
 * ("1e3"): 1000
 * ("-2.5E-3"): -0.0025
 * ('"hello"'): "hello"
 * ('"\\u3042\\u3044"'): "あい"
 * ("[]"): []
 * ("{}"): {}
 * ("[1, [2, [3]]]"): [1, [2, [3]]]
 * ('{"a": {"b": {"c": null}}}'): { a: { b: { c: null } } }
 * ('\n\t{ "x" : [ true , false ] }\r\n'): { x: [true, false] }
 * // The last of duplicate keys wins
 * ('{"a": 1, "a": 2}'): { a: 2 }
 * // Errors
 * (""): throws
 * ("   "): throws
 * ("01"): throws
 * ("NaN"): throws
 * ("[1, 2"): throws
 * ('{"a": 1,}'): throws
 * ("{'a': 1}"): throws
 * ('"tab\there"'): throws
 * ("[] []"): throws
 * ```
 */
export function parse(text: string): JsonValue {
  return toValue(parseNode(text));
}
