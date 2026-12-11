/**
 * 字句解析：JSON テキストをトークン（{@link Token}）に分割する。
 *
 * {@link parseNode} がこのモジュールを使って構文木を作る。ふつうは直接使う
 * 必要はないが、字句解析の結果だけが欲しいときは {@link tokenize} を使う。
 *
 * ```ts
 * for (const t of tokenize('{"a": [1, true]}')) {
 *   console.log(t.type, t.value, "at", t.offset);
 * }
 * ```
 *
 * ## トークンの種類
 *
 * | 種類（{@link TokenType}） | 例 |
 * | --- | --- |
 * | `LeftBrace` `RightBrace` `LeftBracket` `RightBracket` `Colon` `Comma` | `{` `}` `[` `]` `:` `,` |
 * | `True` `False` `Null` | `true` `false` `null` |
 * | `Number` | `-1.5e3` |
 * | `String` | `"a\n"`（引用符も含む） |
 * | `Whitespace` | 続いた空白（スペース、タブ、LF、CR）をまとめて 1 つ |
 *
 * ## 数値と文字列の読み方
 *
 * 数値と文字列は、Go 版と同じく小さな状態機械で 1 文字ずつ読む。数値の状態
 * 遷移は {@link nextNumberState} にテストとして全部書いてあり、
 * {@link readNumber} がそれを使う。文字列は {@link readString} が読み、
 * {@link unescapeString} がエスケープをデコードする。
 *
 * トークナイザは文法（括弧の対応や値の並び）を検査しない。それは
 * {@link parseNode} の仕事。
 *
 * @module
 */

/** {@link Token} の種類。 */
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

/** {@link TokenType} の値のいずれか。 */
export type TokenType = typeof TokenType[keyof typeof TokenType];

/** JSON テキストの断片。 */
export interface Token {
  /** トークンの種類。 */
  type: TokenType;
  /** 書かれたままのトークンの文字列（文字列トークンは引用符を含む）。 */
  value: string;
  /** トークンの開始位置。入力のインデックス（UTF-16 コード単位）。 */
  offset: number;
}

/**
 * 入力が正しい JSON でないときに投げるエラー。
 *
 * `SyntaxError` のサブクラスなので、`JSON.parse` のエラーと同じく
 * `instanceof SyntaxError` でも捕まえられる。`offset` は問題が見つかった位置
 * （入力のインデックス、0 始まり）で、メッセージの末尾にも付く。
 *
 * ```ts
 * try {
 *   tokenize("[1, @]");
 *   throw new Error("unreachable");
 * } catch (e) {
 *   if (!(e instanceof JsonSyntaxError)) throw e;
 *   if (!(e instanceof SyntaxError)) throw new Error("not a SyntaxError");
 *   console.log(e.message); // Unexpected character '@' at offset 4
 *   console.log(e.offset); // 4
 * }
 * ```
 */
export class JsonSyntaxError extends SyntaxError {
  /** エラーが見つかった位置。入力のインデックス。 */
  readonly offset: number;

  constructor(message: string, offset: number) {
    super(`${message} at offset ${offset}`);
    this.name = "JsonSyntaxError";
    this.offset = offset;
  }
}

/**
 * `c` が JSON の空白かどうか。
 *
 * JSON で空白として扱われるのは、スペース、タブ、LF、CR の 4 文字だけ。
 *
 * ```test
 * (" "): true
 * ("\t"): true
 * ("\n"): true
 * ("\r"): true
 * ```
 *
 * 全角スペースやノーブレークスペースのような Unicode の空白、垂直タブ、
 * 改ページは JSON の空白ではない。
 *
 * ```test
 * ("　"): false
 * (" "): false
 * ("\v"): false
 * ("\f"): false
 * ```
 *
 * 1 文字ずつ判定するので、空文字列や 2 文字以上の文字列は `false` になる。
 *
 * ```test
 * (""): false
 * ("  "): false
 * ("a"): false
 * ```
 */
export function isWhitespace(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r";
}

/**
 * `c` が ASCII の数字（`0`〜`9`）かどうか。
 *
 * ```test
 * ("0"): true
 * ("5"): true
 * ("9"): true
 * ```
 *
 * `0` と `9` のすぐ外側の文字（`/` と `:`）は数字ではない。
 *
 * ```test
 * ("/"): false
 * (":"): false
 * ```
 *
 * アラビア・インド数字や全角数字も、JSON の数値には使えないので `false`。
 *
 * ```test
 * ("٣"): false
 * ("５"): false
 * ```
 *
 * 1 文字でなければ `false`。
 *
 * ```test
 * (""): false
 * ("12"): false
 * ```
 */
export function isDigit(c: string): boolean {
  return c >= "0" && c <= "9" && c.length === 1;
}

/**
 * `c` が 16 進数の数字かどうか。`\uXXXX` エスケープの検査に使う。
 *
 * 数字と、大文字・小文字の `a`〜`f` が 16 進数の数字。
 *
 * ```test
 * ("0"): true
 * ("9"): true
 * ("a"): true
 * ("f"): true
 * ("A"): true
 * ("F"): true
 * ```
 *
 * `f` の次の `g` や、範囲のすぐ外側の記号は 16 進数の数字ではない。
 *
 * ```test
 * ("g"): false
 * ("G"): false
 * ("@"): false
 * ("`"): false
 * ```
 */
export function isHex(c: string): boolean {
  return isDigit(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
}

/** 数値の状態機械の状態。{@link nextNumberState} で遷移する。 */
export const NumberState = {
  Start: "Start",
  Sign: "Sign",
  Zero: "Zero",
  Integer: "Integer",
  FractionSymbol: "FractionSymbol",
  Fraction: "Fraction",
  ExponentSymbol: "ExponentSymbol",
  ExponentSign: "ExponentSign",
  Exponent: "Exponent",
  End: "End",
} as const;
/** {@link NumberState} の値のいずれか。 */
export type NumberState = typeof NumberState[keyof typeof NumberState];

/**
 * 数値の状態機械を 1 文字進める。`c` が次に来られない文字なら `undefined`
 * を返す。{@link readNumber} はこれを 1 文字ずつ呼んで数値を読む。
 *
 * 数値は `-`、`0`、または `1`〜`9` で始まる。`+` や `.` では始められない。
 *
 * ```test
 * (NumberState.Start, "-"): NumberState.Sign
 * (NumberState.Start, "0"): NumberState.Zero
 * (NumberState.Start, "7"): NumberState.Integer
 * (NumberState.Start, "+"): undefined
 * (NumberState.Start, "."): undefined
 * ```
 *
 * `-` の後には数字が必要。
 *
 * ```test
 * (NumberState.Sign, "0"): NumberState.Zero
 * (NumberState.Sign, "7"): NumberState.Integer
 * (NumberState.Sign, "-"): undefined
 * ```
 *
 * 先頭の `0` の後に続けられるのは、小数点と指数だけ。数字が来るとそこで数値は
 * 終わる（`01` は `0` と `1` の 2 つになり、パーサがエラーにする）。
 *
 * ```test
 * (NumberState.Zero, "."): NumberState.FractionSymbol
 * (NumberState.Zero, "e"): NumberState.ExponentSymbol
 * (NumberState.Zero, "1"): NumberState.End
 * (NumberState.Zero, ","): NumberState.End
 * ```
 *
 * 整数部には数字が続き、小数点か指数に進むか、それ以外の文字で終わる。
 *
 * ```test
 * (NumberState.Integer, "9"): NumberState.Integer
 * (NumberState.Integer, "."): NumberState.FractionSymbol
 * (NumberState.Integer, "E"): NumberState.ExponentSymbol
 * (NumberState.Integer, "]"): NumberState.End
 * ```
 *
 * 小数点の後には数字が 1 つ以上必要。小数部の後は指数に進むか、終わる。
 *
 * ```test
 * (NumberState.FractionSymbol, "5"): NumberState.Fraction
 * (NumberState.FractionSymbol, "e"): undefined
 * (NumberState.Fraction, "5"): NumberState.Fraction
 * (NumberState.Fraction, "e"): NumberState.ExponentSymbol
 * (NumberState.Fraction, "."): NumberState.End
 * ```
 *
 * 指数記号の後には、符号を 1 つ置いてもよい。その後には数字が必要。
 *
 * ```test
 * (NumberState.ExponentSymbol, "+"): NumberState.ExponentSign
 * (NumberState.ExponentSymbol, "-"): NumberState.ExponentSign
 * (NumberState.ExponentSymbol, "3"): NumberState.Exponent
 * (NumberState.ExponentSymbol, "x"): undefined
 * (NumberState.ExponentSign, "3"): NumberState.Exponent
 * (NumberState.ExponentSign, "+"): undefined
 * ```
 *
 * 指数部は数字が続く限り続き、それ以外の文字で終わる。
 *
 * ```test
 * (NumberState.Exponent, "3"): NumberState.Exponent
 * (NumberState.Exponent, "e"): NumberState.End
 * ```
 */
export function nextNumberState(s: NumberState, c: string): NumberState | undefined {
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

/** 数値を終えてよい状態かどうか。 */
function isCompleteNumber(s: NumberState): boolean {
  return s === NumberState.Zero || s === NumberState.Integer ||
    s === NumberState.Fraction || s === NumberState.Exponent ||
    s === NumberState.End;
}

/**
 * `input` の `offset` から数値を読み取り、その文字列を返す。
 *
 * 整数、負の数、小数、指数表記を読める。
 *
 * ```test
 * ("0", 0): "0"
 * ("42", 0): "42"
 * ("-7", 0): "-7"
 * ("3.14", 0): "3.14"
 * ("1e10", 0): "1e10"
 * ("6.02E+23", 0): "6.02E+23"
 * ("-1.5e-3", 0): "-1.5e-3"
 * ```
 *
 * 数値の後に続く文字は読まない。`offset` で途中から読み始めることもできる。
 *
 * ```test
 * ("12,", 0): "12"
 * ("[1E2]", 1): "1E2"
 * ("-0.5}", 0): "-0.5"
 * ```
 *
 * 先頭の `0` の後に数字が続くと、`0` だけで数値は終わる。
 *
 * ```test
 * ("012", 0): "0"
 * ```
 *
 * 途中で終わる数値はエラー。
 *
 * ```test
 * // 符号だけ
 * ("-", 0): throws
 * // 小数点の後に数字がない
 * ("1.", 0): throws
 * ("1.e3", 0): throws
 * // 指数の後に数字がない
 * ("1e", 0): throws
 * ("1e+", 0): throws
 * ```
 *
 * `+` や `.` からは始められない。
 *
 * ```test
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

/** 文字列の状態機械の状態。 */
const StringState = {
  Start: 0,
  Codepoint: 1,
  EscapeSymbol: 2,
  HexDigit: 3,
  End: 4,
} as const;
type StringState = typeof StringState[keyof typeof StringState];

/**
 * `input` の `offset` から文字列を読み取り、引用符付きで返す。エスケープは
 * 検査するがデコードはしない（{@link unescapeString} を参照）。
 *
 * 閉じる `"` までを読む。後に続く文字は読まない。
 *
 * ```test
 * ('"abc"', 0): '"abc"'
 * ('""', 0): '""'
 * ('["x", "y"]', 1): '"x"'
 * ('["x", "y"]', 6): '"y"'
 * ```
 *
 * `\` の後の文字は、閉じる `"` とは見なさない。
 *
 * ```test
 * ('"a\\"b"', 0): '"a\\"b"'
 * ('"\\\\"', 0): '"\\\\"'
 * ```
 *
 * 使えるエスケープは `\"` `\\` `\/` `\b` `\f` `\n` `\r` `\t` と、16 進数 4 桁の
 * `\uXXXX`。
 *
 * ```test
 * ('"\\"\\\\\\/\\b\\f\\n\\r\\t"', 0): '"\\"\\\\\\/\\b\\f\\n\\r\\t"'
 * ('"\\u00e9\\u00E9"', 0): '"\\u00e9\\u00E9"'
 * ```
 *
 * ASCII 以外の文字や DEL（U+007F）は、そのまま書ける。
 *
 * ```test
 * ('"日本語"', 0): '"日本語"'
 * ('"😀"', 0): '"😀"'
 * ('"\u007f"', 0): '"\u007f"'
 * ```
 *
 * 閉じていない文字列や、`"` で始まらない入力はエラー。
 *
 * ```test
 * ('"abc', 0): throws
 * ('"abc\\"', 0): throws
 * ("abc", 0): throws
 * ```
 *
 * 不明なエスケープや、桁の足りない・16 進数でない `\u` はエラー。
 *
 * ```test
 * ('"\\x"', 0): throws
 * ('"\\U0041"', 0): throws
 * ('"\\u12"', 0): throws
 * ('"\\uZZZZ"', 0): throws
 * ```
 *
 * U+0000〜U+001F の制御文字は、エスケープせずに書くとエラー。
 *
 * ```test
 * ('"a\nb"', 0): throws
 * ('"a\tb"', 0): throws
 * ('"\u0000"', 0): throws
 * ('"\u001f"', 0): throws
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

/** `\` によるエスケープが表す文字。 */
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
 * 文字列トークン（引用符付き）を、それが表す文字列にデコードする。
 *
 * エスケープがなければ、引用符を外すだけ。
 *
 * ```test
 * ('"abc"'): "abc"
 * ('""'): ""
 * ('"日本語"'): "日本語"
 * ```
 *
 * 1 文字のエスケープは、それぞれが表す文字になる。`\/` は `/` になる。
 *
 * ```test
 * ('"a\\nb"'): "a\nb"
 * ('"\\""'): '"'
 * ('"\\\\"'): "\\"
 * ('"\\/"'): "/"
 * ('"\\b\\f\\r\\t"'): "\b\f\r\t"
 * ```
 *
 * `\uXXXX` はその UTF-16 コード単位になる。16 進数の大文字・小文字は問わない。
 *
 * ```test
 * ('"\\u0041"'): "A"
 * ('"\\u00e9\\u00E9"'): "éé"
 * ('"\\u3042"'): "あ"
 * ```
 *
 * サロゲートペアの 2 つのエスケープは、合わせて 1 文字になる。対のない
 * サロゲートは、`JSON.parse` と同じくそのまま残す。
 *
 * ```test
 * ('"\\ud83d\\ude00"'): "😀"
 * ('"\\ud800"'): "\ud800"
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

/** 1 文字のトークン。 */
const PUNCTUATION: Readonly<Record<string, TokenType>> = {
  "{": TokenType.LeftBrace,
  "}": TokenType.RightBrace,
  "[": TokenType.LeftBracket,
  "]": TokenType.RightBracket,
  ":": TokenType.Colon,
  ",": TokenType.Comma,
};

/** リテラル名。 */
const LITERALS: ReadonlyArray<[string, TokenType]> = [
  ["true", TokenType.True],
  ["false", TokenType.False],
  ["null", TokenType.Null],
];

/**
 * トークンを 1 つずつ読み取る。
 *
 * {@link tokenize} と違って、必要な分だけ読める。{@link Tokenizer#next} が
 * `undefined` を返したら入力の終わり。
 *
 * ```ts
 * const t = new Tokenizer("[1, 2]");
 * const types: string[] = [];
 * for (let token = t.next(); token; token = t.next()) types.push(token.type);
 * console.log(types.join(" "));
 * if (types.length !== 6) throw new Error("expected 6 tokens");
 * ```
 *
 * 不正な文字に当たると、そこで {@link JsonSyntaxError} を投げる。それまでに
 * 読んだトークンは使える。
 *
 * ```ts
 * const t = new Tokenizer("[1, @]");
 * const read: string[] = [];
 * try {
 *   for (let token = t.next(); token; token = t.next()) read.push(token.value);
 *   throw new Error("unreachable");
 * } catch (e) {
 *   if (!(e instanceof JsonSyntaxError)) throw e;
 *   console.log(e.message);
 * }
 * console.log(read); // [ '[', '1', ',', ' ' ]
 * ```
 */
export class Tokenizer {
  #input: string;
  #offset = 0;

  constructor(input: string) {
    this.#input = input;
  }

  /** 次のトークンの開始位置。 */
  get offset(): number {
    return this.#offset;
  }

  /**
   * 次のトークン。入力の終わりでは `undefined`。入力がトークンでなければ
   * {@link JsonSyntaxError} を投げる。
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
 * `input` を空白も含めてトークンに分割する。
 *
 * 空の入力はトークンなし。リテラル `true` `false` `null` は 1 つのトークンになる。
 *
 * ```test
 * (""): []
 * ("true"): [{ type: "True", value: "true", offset: 0 }]
 * ("false"): [{ type: "False", value: "false", offset: 0 }]
 * ("null"): [{ type: "Null", value: "null", offset: 0 }]
 * ```
 *
 * 数値と文字列は書かれたままの文字列を持つ。文字列トークンは引用符も含む。
 *
 * ```test
 * ("-1.5e3"): [{ type: "Number", value: "-1.5e3", offset: 0 }]
 * ('"a\\nb"'): [{ type: "String", value: '"a\\nb"', offset: 0 }]
 * ```
 *
 * 区切り記号はそれぞれ 1 文字のトークンになる。`offset` は各トークンの開始位置。
 *
 * ```test
 * ("{}[]:,"): [{ type: "LeftBrace", value: "{", offset: 0 }, { type: "RightBrace", value: "}", offset: 1 }, { type: "LeftBracket", value: "[", offset: 2 }, { type: "RightBracket", value: "]", offset: 3 }, { type: "Colon", value: ":", offset: 4 }, { type: "Comma", value: ",", offset: 5 }]
 * ('{"k":-0.5}'): [{ type: "LeftBrace", value: "{", offset: 0 }, { type: "String", value: '"k"', offset: 1 }, { type: "Colon", value: ":", offset: 4 }, { type: "Number", value: "-0.5", offset: 5 }, { type: "RightBrace", value: "}", offset: 9 }]
 * ```
 *
 * 続いた空白は 1 つのトークンにまとまる。
 *
 * ```test
 * (" \t\r\n "): [{ type: "Whitespace", value: " \t\r\n ", offset: 0 }]
 * ("[1, null]"): [{ type: "LeftBracket", value: "[", offset: 0 }, { type: "Number", value: "1", offset: 1 }, { type: "Comma", value: ",", offset: 2 }, { type: "Whitespace", value: " ", offset: 3 }, { type: "Null", value: "null", offset: 4 }, { type: "RightBracket", value: "]", offset: 8 }]
 * ```
 *
 * トークナイザは文法を検査せず、トークンだけを検査する。並びがおかしくても、
 * トークンとして正しければ分割できる。
 *
 * ```test
 * ("]]"): [{ type: "RightBracket", value: "]", offset: 0 }, { type: "RightBracket", value: "]", offset: 1 }]
 * ("nullnull"): [{ type: "Null", value: "null", offset: 0 }, { type: "Null", value: "null", offset: 4 }]
 * ```
 *
 * どのトークンにもならない文字があるとエラー。リテラルは小文字だけで、
 * 途中で切れていてもいけない。
 *
 * ```test
 * ("nul"): throws
 * ("True"): throws
 * ("NULL"): throws
 * ("truex"): throws
 * ("'a'"): throws
 * ("[1, @]"): throws
 * ```
 */
export function tokenize(input: string): Token[] {
  const tokenizer = new Tokenizer(input);
  const tokens: Token[] = [];
  for (let t = tokenizer.next(); t; t = tokenizer.next()) tokens.push(t);
  return tokens;
}
