/**
 * The tokenizer: splits JSON text into {@link Token}s.
 *
 * It follows the grammar of [json.org](https://www.json.org/json-en.html)
 * and RFC 8259. Numbers and strings are read by small state machines, like
 * the ones of [a-skua/json-parser](https://github.com/a-skua/json-parser).
 *
 * ```ts
 * for (const t of tokenize('{"a": [1, true]}')) {
 *   console.log(t.type, t.value);
 * }
 * ```
 *
 * @module
 */

/** The kinds of {@link Token}. */
export const TokenType = {
  Whitespace: "Whitespace",
  True: "True",
  False: "False",
  Null: "Null",
  Number: "Number",
  String: "String",
  LeftBrace: "LeftBrace",
  RightBrace: "RightBrace",
  Colon: "Colon",
  Comma: "Comma",
  LeftBracket: "LeftBracket",
  RightBracket: "RightBracket",
} as const;

/** One of the values of {@link TokenType}. */
export type TokenType = typeof TokenType[keyof typeof TokenType];

/** A piece of JSON text. */
export interface Token {
  /** What the token is. */
  type: TokenType;
  /** The text of the token, as written (strings keep their quotes). */
  value: string;
  /** Where the token starts, as an index of the input (UTF-16 code units). */
  offset: number;
}

/**
 * Thrown when the input is not valid JSON.
 *
 * ```ts
 * try {
 *   tokenize("[1, @]");
 * } catch (e) {
 *   if (!(e instanceof JsonSyntaxError)) throw e;
 *   console.log(e.message, e.offset);
 * }
 * ```
 */
export class JsonSyntaxError extends SyntaxError {
  /** Where the error was found, as an index of the input. */
  readonly offset: number;

  constructor(message: string, offset: number) {
    super(`${message} at offset ${offset}`);
    this.name = "JsonSyntaxError";
    this.offset = offset;
  }
}

/**
 * Whether `c` is JSON whitespace: space, tab, line feed or carriage return.
 *
 * ```test
 * (" "): true
 * ("\t"): true
 * ("\n"): true
 * ("\r"): true
 * // Other Unicode spaces are not JSON whitespace
 * (" "): false
 * ("a"): false
 * ```
 */
export function isWhitespace(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r";
}

/**
 * Whether `c` is an ASCII digit.
 *
 * ```test
 * ("0"): true
 * ("9"): true
 * ("a"): false
 * ("٣"): false
 * ```
 */
export function isDigit(c: string): boolean {
  return c >= "0" && c <= "9" && c.length === 1;
}

/**
 * Whether `c` is a hexadecimal digit.
 *
 * ```test
 * ("7"): true
 * ("a"): true
 * ("F"): true
 * ("g"): false
 * ```
 */
export function isHex(c: string): boolean {
  return isDigit(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
}

/** States of the number state machine. */
const NumberState = {
  Start: 0,
  Sign: 1,
  Zero: 2,
  Integer: 3,
  FractionSymbol: 4,
  Fraction: 5,
  ExponentSymbol: 6,
  ExponentSign: 7,
  Exponent: 8,
  End: 9,
} as const;
type NumberState = typeof NumberState[keyof typeof NumberState];

/**
 * Moves the number state machine by one character. Returns `undefined` when
 * `c` cannot come next.
 */
function nextNumberState(s: NumberState, c: string): NumberState | undefined {
  const isExp = c === "e" || c === "E";
  switch (s) {
    case NumberState.Start: // '-' | '0' | [1-9]
      if (c === "-") return NumberState.Sign;
      if (c === "0") return NumberState.Zero;
      if (isDigit(c)) return NumberState.Integer;
      return undefined;
    case NumberState.Sign: // '0' | [1-9]
      if (c === "0") return NumberState.Zero;
      if (isDigit(c)) return NumberState.Integer;
      return undefined;
    case NumberState.Zero: // '.' | 'e' | 'E' | end
      if (c === ".") return NumberState.FractionSymbol;
      if (isExp) return NumberState.ExponentSymbol;
      return NumberState.End;
    case NumberState.Integer: // [0-9] | '.' | 'e' | 'E' | end
      if (isDigit(c)) return NumberState.Integer;
      if (c === ".") return NumberState.FractionSymbol;
      if (isExp) return NumberState.ExponentSymbol;
      return NumberState.End;
    case NumberState.FractionSymbol: // [0-9]
      if (isDigit(c)) return NumberState.Fraction;
      return undefined;
    case NumberState.Fraction: // [0-9] | 'e' | 'E' | end
      if (isDigit(c)) return NumberState.Fraction;
      if (isExp) return NumberState.ExponentSymbol;
      return NumberState.End;
    case NumberState.ExponentSymbol: // '+' | '-' | [0-9]
      if (c === "+" || c === "-") return NumberState.ExponentSign;
      if (isDigit(c)) return NumberState.Exponent;
      return undefined;
    case NumberState.ExponentSign: // [0-9]
      if (isDigit(c)) return NumberState.Exponent;
      return undefined;
    case NumberState.Exponent: // [0-9] | end
      if (isDigit(c)) return NumberState.Exponent;
      return NumberState.End;
    case NumberState.End:
      return NumberState.End;
  }
}

/** The states a number may end in. */
function isCompleteNumber(s: NumberState): boolean {
  return s === NumberState.Zero || s === NumberState.Integer ||
    s === NumberState.Fraction || s === NumberState.Exponent ||
    s === NumberState.End;
}

/**
 * Reads the number at `offset` of `input` and returns its text.
 *
 * ```test
 * ("0", 0): "0"
 * ("-12.5e+3,", 0): "-12.5e+3"
 * ("[1E2]", 1): "1E2"
 * // A leading zero ends the number: what follows is another token
 * ("012", 0): "0"
 * ("-", 0): throws
 * ("1.", 0): throws
 * ("1.e3", 0): throws
 * ("1e", 0): throws
 * ("+1", 0): throws
 * (".5", 0): throws
 * ```
 */
export function readNumber(input: string, offset: number): string {
  let s: NumberState = NumberState.Start;
  let i = offset;
  for (; i < input.length; i++) {
    const next = nextNumberState(s, input[i]);
    if (next === undefined) {
      throw new JsonSyntaxError(`Invalid number '${input[i]}'`, i);
    }
    if (next === NumberState.End) break;
    s = next;
  }
  if (!isCompleteNumber(s)) {
    throw new JsonSyntaxError("Unexpected end of number", i);
  }
  return input.slice(offset, i);
}

/** States of the string state machine. */
const StringState = {
  Start: 0,
  Codepoint: 1,
  EscapeSymbol: 2,
  HexDigit: 3,
  End: 4,
} as const;
type StringState = typeof StringState[keyof typeof StringState];

/**
 * Reads the string at `offset` of `input` and returns its text with the
 * quotes. Escapes are checked but not decoded: see {@link unescapeString}.
 *
 * ```test
 * ('"abc"', 0): '"abc"'
 * ('["a\\"b"]', 1): '"a\\"b"'
 * ('"\\u00e9\\n"', 0): '"\\u00e9\\n"'
 * ('"日本語"', 0): '"日本語"'
 * // Not closed
 * ('"abc', 0): throws
 * // Unknown escape
 * ('"\\x"', 0): throws
 * // Too few hex digits
 * ('"\\u12"', 0): throws
 * // Control characters must be escaped
 * ('"a\nb"', 0): throws
 * ```
 */
export function readString(input: string, offset: number): string {
  if (input[offset] !== '"') {
    throw new JsonSyntaxError("Expected '\"'", offset);
  }
  let s: StringState = StringState.Codepoint;
  let hex = 0;
  let i = offset + 1;
  for (; i < input.length && s !== StringState.End; i++) {
    const c = input[i];
    switch (s) {
      case StringState.Codepoint:
        if (c === '"') s = StringState.End;
        else if (c === "\\") s = StringState.EscapeSymbol;
        else if (c < " ") {
          throw new JsonSyntaxError("Unescaped control character", i);
        }
        break;
      case StringState.EscapeSymbol:
        if (c === "u") {
          s = StringState.HexDigit;
          hex = 0;
        } else if ('"\\/bfnrt'.includes(c)) {
          s = StringState.Codepoint;
        } else {
          throw new JsonSyntaxError(`Invalid escape '\\${c}'`, i);
        }
        break;
      case StringState.HexDigit:
        if (!isHex(c)) {
          throw new JsonSyntaxError(`Invalid hex digit '${c}'`, i);
        }
        if (++hex === 4) s = StringState.Codepoint;
        break;
    }
  }
  if (s !== StringState.End) {
    throw new JsonSyntaxError("Unterminated string", i);
  }
  return input.slice(offset, i);
}

/** The characters that `\` escapes into. */
const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

/**
 * Decodes a string token (with its quotes) into the string it stands for.
 * `\uXXXX` escapes of a surrogate pair become one character.
 *
 * ```test
 * ('"abc"'): "abc"
 * ('"a\\nb"'): "a\nb"
 * ('"\\"\\\\\\/\\b\\f\\r\\t"'): "\"\\/\b\f\r\t"
 * ('"\\u00e9"'): "é"
 * ('"\\ud83d\\ude00"'): "😀"
 * ('""'): ""
 * ```
 */
export function unescapeString(token: string): string {
  let out = "";
  for (let i = 1; i < token.length - 1; i++) {
    const c = token[i];
    if (c !== "\\") {
      out += c;
      continue;
    }
    const e = token[++i];
    if (e === "u") {
      out += String.fromCharCode(parseInt(token.slice(i + 1, i + 5), 16));
      i += 4;
    } else {
      out += ESCAPES[e];
    }
  }
  return out;
}

/** The single-character tokens. */
const PUNCTUATION: Readonly<Record<string, TokenType>> = {
  "{": TokenType.LeftBrace,
  "}": TokenType.RightBrace,
  "[": TokenType.LeftBracket,
  "]": TokenType.RightBracket,
  ":": TokenType.Colon,
  ",": TokenType.Comma,
};

/** The literal names. */
const LITERALS: ReadonlyArray<[string, TokenType]> = [
  ["true", TokenType.True],
  ["false", TokenType.False],
  ["null", TokenType.Null],
];

/**
 * Reads tokens one by one.
 *
 * ```ts
 * const t = new Tokenizer("[1, 2]");
 * const types: string[] = [];
 * for (let token = t.next(); token; token = t.next()) types.push(token.type);
 * console.log(types.join(" "));
 * if (types.length !== 6) throw new Error("expected 6 tokens");
 * ```
 */
export class Tokenizer {
  #input: string;
  #offset = 0;

  constructor(input: string) {
    this.#input = input;
  }

  /** Where the next token starts. */
  get offset(): number {
    return this.#offset;
  }

  /**
   * The next token, or `undefined` at the end of the input. Throws
   * {@link JsonSyntaxError} when the input is not a token.
   */
  next(): Token | undefined {
    const input = this.#input;
    const offset = this.#offset;
    if (offset >= input.length) return undefined;

    const c = input[offset];
    let type: TokenType;
    let value: string;

    if (isWhitespace(c)) {
      let end = offset;
      while (end < input.length && isWhitespace(input[end])) end++;
      type = TokenType.Whitespace;
      value = input.slice(offset, end);
    } else if (c in PUNCTUATION) {
      type = PUNCTUATION[c];
      value = c;
    } else if (c === '"') {
      type = TokenType.String;
      value = readString(input, offset);
    } else if (c === "-" || isDigit(c)) {
      type = TokenType.Number;
      value = readNumber(input, offset);
    } else {
      const literal = LITERALS.find(([name]) => input.startsWith(name, offset));
      if (!literal) {
        throw new JsonSyntaxError(`Unexpected character '${c}'`, offset);
      }
      [value, type] = literal;
    }

    this.#offset = offset + value.length;
    return { type, value, offset };
  }
}

/**
 * Splits `input` into tokens, whitespace included.
 *
 * ```test
 * (""): []
 * ("true"): [{ type: "True", value: "true", offset: 0 }]
 * ("[1, null]"): [{ type: "LeftBracket", value: "[", offset: 0 }, { type: "Number", value: "1", offset: 1 }, { type: "Comma", value: ",", offset: 2 }, { type: "Whitespace", value: " ", offset: 3 }, { type: "Null", value: "null", offset: 4 }, { type: "RightBracket", value: "]", offset: 8 }]
 * ('{"k":-0.5}'): [{ type: "LeftBrace", value: "{", offset: 0 }, { type: "String", value: '"k"', offset: 1 }, { type: "Colon", value: ":", offset: 4 }, { type: "Number", value: "-0.5", offset: 5 }, { type: "RightBrace", value: "}", offset: 9 }]
 * // The tokenizer does not check the grammar, only the tokens
 * ("]]"): [{ type: "RightBracket", value: "]", offset: 0 }, { type: "RightBracket", value: "]", offset: 1 }]
 * ("nul"): throws
 * ("True"): throws
 * ("'a'"): throws
 * ```
 */
export function tokenize(input: string): Token[] {
  const tokenizer = new Tokenizer(input);
  const tokens: Token[] = [];
  for (let t = tokenizer.next(); t; t = tokenizer.next()) tokens.push(t);
  return tokens;
}
