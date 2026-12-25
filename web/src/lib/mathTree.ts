export type MathNodeKind =
  | "equation"
  | "group"
  | "fraction"
  | "power"
  | "subscript"
  | "subsuperscript"
  | "root"
  | "sum"
  | "integral"
  | "product"
  | "limit"
  | "function"
  | "operator"
  | "symbol"
  | "number"
  | "identifier"
  | "sequence";

export interface MathNode {
  id: string;
  kind: MathNodeKind;
  roleLabel: string;
  latex: string;
  spoken: string;
  nemeth: string;
  children: MathNode[];
  parentId: string | null;
  indexInParent: number;
}

export interface MathTreeIndex {
  root: MathNode;
  byId: Record<string, MathNode>;
  getParent: (id: string) => MathNode | null;
  getFirstChild: (id: string) => MathNode | null;
  getPrevSibling: (id: string) => MathNode | null;
  getNextSibling: (id: string) => MathNode | null;
  getBreadcrumb: (id: string) => MathNode[];
  getNavigationHint: (id: string) => string;
}

interface Token {
  type: "command" | "lbrace" | "rbrace" | "lparen" | "rparen" | "lbracket" | "rbracket" | "bar" | "caret" | "underscore" | "operator" | "number" | "letter" | "other";
  value: string;
  raw: string;
}

const GREEK_SPOKEN: Record<string, string> = {
  alpha: "alpha",
  beta: "beta",
  gamma: "gamma",
  delta: "delta",
  epsilon: "epsilon",
  varepsilon: "epsilon",
  zeta: "zeta",
  eta: "eta",
  theta: "theta",
  vartheta: "theta",
  iota: "iota",
  kappa: "kappa",
  lambda: "lambda",
  mu: "mu",
  nu: "nu",
  xi: "xi",
  omicron: "omicron",
  pi: "pi",
  varpi: "pi",
  rho: "rho",
  varrho: "rho",
  sigma: "sigma",
  varsigma: "sigma",
  tau: "tau",
  upsilon: "upsilon",
  phi: "phi",
  varphi: "phi",
  chi: "chi",
  psi: "psi",
  omega: "omega",
  Alpha: "capital alpha",
  Beta: "capital beta",
  Gamma: "capital gamma",
  Delta: "capital delta",
  Epsilon: "capital epsilon",
  Zeta: "capital zeta",
  Eta: "capital eta",
  Theta: "capital theta",
  Iota: "capital iota",
  Kappa: "capital kappa",
  Lambda: "capital lambda",
  Mu: "capital mu",
  Nu: "capital nu",
  Xi: "capital xi",
  Omicron: "capital omicron",
  Pi: "capital pi",
  Rho: "capital rho",
  Sigma: "capital sigma",
  Tau: "capital tau",
  Upsilon: "capital upsilon",
  Phi: "capital phi",
  Chi: "capital chi",
  Psi: "capital psi",
  Omega: "capital omega",
};

const SYMBOL_SPOKEN: Record<string, string> = {
  hbar: "h bar",
  infty: "infinity",
  partial: "partial",
  nabla: "del",
  ell: "script l",
  Re: "real part",
  Im: "imaginary part",
  aleph: "aleph",
  pm: "plus or minus",
  mp: "minus or plus",
  times: "times",
  cdot: "times",
  div: "divided by",
  ast: "star",
  star: "star",
  circ: "composed with",
  bullet: "bullet",
  oplus: "direct sum",
  otimes: "tensor product",
  leq: "is less than or equal to",
  le: "is less than or equal to",
  geq: "is greater than or equal to",
  ge: "is greater than or equal to",
  neq: "is not equal to",
  ne: "is not equal to",
  approx: "is approximately equal to",
  equiv: "is equivalent to",
  sim: "is similar to",
  simeq: "is asymptotically equal to",
  cong: "is congruent to",
  propto: "is proportional to",
  ll: "is much less than",
  gg: "is much greater than",
  to: "goes to",
  rightarrow: "implies",
  leftarrow: "from",
  leftrightarrow: "corresponds to",
  Rightarrow: "implies",
  Leftarrow: "is implied by",
  Leftrightarrow: "if and only if",
  iff: "if and only if",
  in: "is in",
  notin: "is not in",
  ni: "contains",
  subset: "is a subset of",
  subseteq: "is a subset of or equal to",
  supset: "is a superset of",
  supseteq: "is a superset of or equal to",
  cup: "union",
  cap: "intersection",
  emptyset: "the empty set",
  varnothing: "the empty set",
  forall: "for all",
  exists: "there exists",
  neg: "not",
  land: "and",
  lor: "or",
  perp: "is perpendicular to",
  parallel: "is parallel to",
  angle: "angle",
  triangle: "triangle",
  degree: "degrees",
  prime: "prime",
  ldots: "dot dot dot",
  cdots: "dot dot dot",
  vdots: "vertical dots",
  ddots: "diagonal dots",
  quad: " ",
  qquad: " ",
  ",": "",
  ";": "",
  ":": "",
  "!": "",
  " ": " ",
  "{": "open brace",
  "}": "close brace",
  "%": "percent",
  "&": "and",
};

const RELATION_COMMANDS = new Set([
  "leq",
  "le",
  "geq",
  "ge",
  "neq",
  "ne",
  "approx",
  "equiv",
  "sim",
  "simeq",
  "cong",
  "propto",
  "ll",
  "gg",
  "rightarrow",
  "leftarrow",
  "leftrightarrow",
  "Rightarrow",
  "Leftarrow",
  "Leftrightarrow",
  "iff",
  "to",
  "in",
  "notin",
  "subset",
  "subseteq",
  "supset",
  "supseteq",
  "perp",
  "parallel",
]);

const RELATION_CHARS = new Set(["=", "<", ">"]);

const BIG_OPERATORS: Record<string, { kind: MathNodeKind; label: string; spoken: string; nemeth: string }> = {
  sum: { kind: "sum", label: "Summation", spoken: "the sum", nemeth: "⠨⠠⠎" },
  int: { kind: "integral", label: "Integral", spoken: "the integral", nemeth: "⠮" },
  iint: { kind: "integral", label: "Double Integral", spoken: "the double integral", nemeth: "⠮⠮" },
  iiint: { kind: "integral", label: "Triple Integral", spoken: "the triple integral", nemeth: "⠮⠮⠮" },
  oint: { kind: "integral", label: "Contour Integral", spoken: "the contour integral", nemeth: "∮" },
  prod: { kind: "product", label: "Product", spoken: "the product", nemeth: "⠨⠠⠏" },
  lim: { kind: "limit", label: "Limit", spoken: "the limit", nemeth: "⠇⠊⠍" },
};

const NAMED_FUNCTIONS: Record<string, string> = {
  sin: "sine",
  cos: "cosine",
  tan: "tangent",
  csc: "cosecant",
  sec: "secant",
  cot: "cotangent",
  arcsin: "arc sine",
  arccos: "arc cosine",
  arctan: "arc tangent",
  sinh: "hyperbolic sine",
  cosh: "hyperbolic cosine",
  tanh: "hyperbolic tangent",
  log: "log",
  ln: "natural log",
  lg: "log base 10",
  exp: "exponential",
  min: "minimum",
  max: "maximum",
  sup: "supremum",
  inf: "infimum",
  det: "determinant",
  dim: "dimension",
  ker: "kernel",
  gcd: "greatest common divisor",
  deg: "degree",
  mod: "modulo",
  erf: "error function",
};

const ACCENT_COMMANDS: Record<string, { spoken: (s: string) => string; nemeth: (n: string) => string }> = {
  vec: { spoken: (s) => `vector ${s}`, nemeth: (n) => `${n}⠱` },
  hat: { spoken: (s) => `${s} hat`, nemeth: (n) => `${n}⠘⠩` },
  bar: { spoken: (s) => `${s} bar`, nemeth: (n) => `${n}⠱` },
  overline: { spoken: (s) => `${s} bar`, nemeth: (n) => `${n}⠱` },
  underline: { spoken: (s) => `${s} underlined`, nemeth: (n) => `${n}⠩` },
  dot: { spoken: (s) => `${s} dot`, nemeth: (n) => `${n}⠈` },
  ddot: { spoken: (s) => `${s} double dot`, nemeth: (n) => `${n}⠈⠈` },
  tilde: { spoken: (s) => `${s} tilde`, nemeth: (n) => `${n}⠈⠱` },
  widetilde: { spoken: (s) => `${s} tilde`, nemeth: (n) => `${n}⠈⠱` },
  widehat: { spoken: (s) => `${s} hat`, nemeth: (n) => `${n}⠘⠩` },
};

const TEXT_WRAPPER_COMMANDS = new Set([
  "text",
  "textrm",
  "textit",
  "textbf",
  "mathrm",
  "mathit",
  "mathbf",
  "mathsf",
  "mathtt",
  "mathcal",
  "mathbb",
  "mathfrak",
  "boldsymbol",
  "bm",
  "operatorname",
  "mbox",
]);

const SIZING_COMMANDS = new Set([
  "left",
  "right",
  "big",
  "Big",
  "bigg",
  "Bigg",
  "bigl",
  "bigr",
  "Bigl",
  "Bigr",
  "biggl",
  "biggr",
  "Biggl",
  "Biggr",
  "displaystyle",
  "textstyle",
  "scriptstyle",
  "scriptscriptstyle",
]);

// Standard Nemeth Braille dot mappings for ASCII letters a-z
const LETTER_TO_BRAILLE: Record<string, string> = {
  a: "⠁", b: "⠃", c: "⠉", d: "⠙", e: "⠑",
  f: "⠋", g: "⠛", h: "⠓", i: "⠊", j: "⠚",
  k: "⠅", l: "⠇", m: "⠍", n: "⠝", o: "⠕",
  p: "⠏", q: "⠟", r: "⠗", s: "⠎", t: "⠞",
  u: "⠥", v: "⠧", w: "⠺", x: "⠭", y: "⠽",
  z: "⠵",
};

// Nemeth lowered digits (0-9)
const DIGIT_TO_NEMETH: Record<string, string> = {
  "0": "⠴", "1": "⠂", "2": "⠆", "3": "⠒", "4": "⠲",
  "5": "⠢", "6": "⠖", "7": "⠶", "8": "⠦", "9": "⠔",
  ".": "⠨",
};

const GREEK_TO_NEMETH: Record<string, string> = {
  alpha: "⠨⠁", beta: "⠨⠃", gamma: "⠨⠛", delta: "⠨⠙", epsilon: "⠨⠑",
  varepsilon: "⠨⠑", zeta: "⠨⠵", eta: "⠨⠱", theta: "⠨⠹", vartheta: "⠨⠹",
  iota: "⠨⠊", kappa: "⠨⠅", lambda: "⠨⠇", mu: "⠨⠍", nu: "⠨⠝",
  xi: "⠨⠭", omicron: "⠨⠕", pi: "⠨⠏", varpi: "⠨⠏", rho: "⠨⠗",
  varrho: "⠨⠗", sigma: "⠨⠎", varsigma: "⠨⠎", tau: "⠨⠞", upsilon: "⠨⠥",
  phi: "⠨⠋", varphi: "⠨⠋", chi: "⠨⠯", psi: "⠨⠽", omega: "⠨⠺",
  Alpha: "⠨⠠⠁", Beta: "⠨⠠⠃", Gamma: "⠨⠠⠛", Delta: "⠨⠠⠙", Epsilon: "⠨⠠⠑",
  Zeta: "⠨⠠⠵", Eta: "⠨⠠⠱", Theta: "⠨⠠⠹", Iota: "⠨⠠⠊", Kappa: "⠨⠠⠅",
  Lambda: "⠨⠠⠇", Mu: "⠨⠠⠍", Nu: "⠨⠠⠝", Xi: "⠨⠠⠭", Omicron: "⠨⠠⠕",
  Pi: "⠨⠠⠏", Rho: "⠨⠠⠗", Sigma: "⠨⠠⠎", Tau: "⠨⠠⠞", Upsilon: "⠨⠠⠥",
  Phi: "⠨⠠⠋", Chi: "⠨⠠⠯", Psi: "⠨⠠⠽", Omega: "⠨⠠⠺",
};

const SYMBOL_TO_NEMETH: Record<string, string> = {
  hbar: "⠈⠓",
  infty: "⠠⠿",
  partial: "⠈⠙",
  nabla: "⠨⠫",
  pm: "⠬⠤",
  mp: "⠤⠬",
  times: "⠈⠡",
  cdot: "⠈⠲",
  div: "⠸⠌",
  leq: "⠀⠐⠅⠱⠀",
  le: "⠀⠐⠅⠱⠀",
  geq: "⠀⠨⠂⠱⠀",
  ge: "⠀⠨⠂⠱⠀",
  neq: "⠀⠌⠨⠅⠀",
  ne: "⠀⠌⠨⠅⠀",
  approx: "⠀⠈⠹⠀",
  equiv: "⠀⠸⠅⠀",
  sim: "⠀⠈⠱⠀",
  propto: "⠀⠸⠉⠀",
  rightarrow: "⠀⠕⠀",
  to: "⠀⠕⠀",
  leftarrow: "⠀⠪⠀",
  Rightarrow: "⠀⠶⠕⠀",
  Leftrightarrow: "⠀⠪⠶⠕⠀",
  iff: "⠀⠪⠶⠕⠀",
  in: "⠀⠈⠑⠀",
  notin: "⠀⠌⠈⠑⠀",
  subset: "⠀⠘⠒⠀",
  subseteq: "⠀⠘⠒⠱⠀",
  supset: "⠀⠐⠒⠀",
  supseteq: "⠀⠐⠒⠱⠀",
  cup: "⠀⠨⠥⠀",
  cap: "⠀⠨⠉⠀",
  forall: "⠠⠁",
  exists: "⠠⠑",
  prime: "⠄",
  ldots: "⠄⠄⠄",
  cdots: "⠄⠄⠄",
  degree: "⠘⠨⠡",
  "{": "⠸⠷",
  "}": "⠸⠾",
};

function lettersToNemeth(text: string): string {
  let out = "";
  for (const ch of text) {
    if (ch >= "a" && ch <= "z") {
      out += LETTER_TO_BRAILLE[ch] ?? ch;
    } else if (ch >= "A" && ch <= "Z") {
      out += "⠠" + (LETTER_TO_BRAILLE[ch.toLowerCase()] ?? ch);
    } else if (ch >= "0" && ch <= "9") {
      out += DIGIT_TO_NEMETH[ch] ?? ch;
    } else if (ch === ".") {
      out += "⠨";
    } else if (ch === " ") {
      out += "⠀";
    } else if (ch === "+") {
      out += "⠬";
    } else if (ch === "-") {
      out += "⠤";
    } else if (ch === "=") {
      out += "⠀⠨⠅⠀";
    } else if (ch === ",") {
      out += "⠠⠀";
    } else if (ch === "'") {
      out += "⠄";
    } else {
      out += ch;
    }
  }
  return out;
}

function numberToNemeth(numStr: string): string {
  let out = "⠼";
  for (const ch of numStr) {
    out += DIGIT_TO_NEMETH[ch] ?? ch;
  }
  return out;
}

function charOperatorToSpoken(op: string): string {
  switch (op) {
    case "+": return "plus";
    case "-": return "minus";
    case "*": return "times";
    case "/": return "divided by";
    case "=": return "equals";
    case "<": return "is less than";
    case ">": return "is greater than";
    case ",": return ",";
    case ";": return ";";
    case ":": return "such that";
    case "!": return "factorial";
    case "'": return "prime";
    default: return op;
  }
}

function charOperatorToNemeth(op: string): string {
  switch (op) {
    case "+": return "⠬";
    case "-": return "⠤";
    case "*": return "⠈⠡";
    case "/": return "⠸⠌";
    case "=": return "⠀⠨⠅⠀";
    case "<": return "⠀⠐⠅⠀";
    case ">": return "⠀⠨⠂⠀";
    case ",": return "⠠⠀";
    case ";": return "⠆⠀";
    case ":": return "⠒";
    case "!": return "⠯";
    case "'": return "⠄";
    default: return op;
  }
}

function sanitizeLatexInput(latex: string): string {
  let s = latex.trim();
  // Strip outer display delimiters if present
  if (s.startsWith("$$") && s.endsWith("$$") && s.length > 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith("\\[") && s.endsWith("\\]") && s.length > 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith("$") && s.endsWith("$") && s.length > 2) {
    s = s.slice(1, -1).trim();
  } else if (s.startsWith("\\(") && s.endsWith("\\)") && s.length > 4) {
    s = s.slice(2, -2).trim();
  }
  return s;
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i];

    // Skip whitespace
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // Backslash commands
    if (ch === "\\") {
      if (i + 1 >= n) {
        i += 1;
        continue;
      }
      const next = input[i + 1];
      if (/[a-zA-Z]/.test(next)) {
        let j = i + 1;
        while (j < n && /[a-zA-Z]/.test(input[j])) j += 1;
        const name = input.slice(i + 1, j);
        tokens.push({ type: "command", value: name, raw: `\\${name}` });
        i = j;
        continue;
      }
      // Single non-alpha control symbol (e.g. \{, \}, \, \;)
      tokens.push({ type: "command", value: next, raw: `\\${next}` });
      i += 2;
      continue;
    }

    // Numbers (integers & decimals)
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < n && /[0-9]/.test(input[i + 1]))) {
      let j = i;
      let seenDot = false;
      while (j < n) {
        const c = input[j];
        if (/[0-9]/.test(c)) {
          j += 1;
        } else if (c === "." && !seenDot) {
          seenDot = true;
          j += 1;
        } else {
          break;
        }
      }
      const num = input.slice(i, j);
      tokens.push({ type: "number", value: num, raw: num });
      i = j;
      continue;
    }

    if (ch === "{") {
      tokens.push({ type: "lbrace", value: ch, raw: ch });
    } else if (ch === "}") {
      tokens.push({ type: "rbrace", value: ch, raw: ch });
    } else if (ch === "(") {
      tokens.push({ type: "lparen", value: ch, raw: ch });
    } else if (ch === ")") {
      tokens.push({ type: "rparen", value: ch, raw: ch });
    } else if (ch === "[") {
      tokens.push({ type: "lbracket", value: ch, raw: ch });
    } else if (ch === "]") {
      tokens.push({ type: "rbracket", value: ch, raw: ch });
    } else if (ch === "|") {
      tokens.push({ type: "bar", value: ch, raw: ch });
    } else if (ch === "^") {
      tokens.push({ type: "caret", value: ch, raw: ch });
    } else if (ch === "_") {
      tokens.push({ type: "underscore", value: ch, raw: ch });
    } else if (/[+\-*/=<>,;:!']/.test(ch)) {
      tokens.push({ type: "operator", value: ch, raw: ch });
    } else if (/[a-zA-Z]/.test(ch)) {
      tokens.push({ type: "letter", value: ch, raw: ch });
    } else {
      tokens.push({ type: "other", value: ch, raw: ch });
    }
    i += 1;
  }

  return tokens;
}

function tokensToLatex(tokens: Token[]): string {
  if (tokens.length === 0) return "";
  let out = "";
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    if (prev && prev.type === "command" && /^[a-zA-Z]+$/.test(prev.value)) {
      if (t.type === "letter" || t.type === "number") {
        out += " ";
      }
    }
    out += t.raw;
  }
  return out.trim();
}

function joinSpoken(parts: string[]): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+,/g, ",")
    .replace(/\s+;/g, ";")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function joinNemeth(parts: string[]): string {
  return parts.join("").replace(/⠀{2,}/g, "⠀").trim();
}

function isRelationToken(t: Token): boolean {
  if (t.type === "operator" && RELATION_CHARS.has(t.value)) return true;
  if (t.type === "command" && RELATION_COMMANDS.has(t.value)) return true;
  return false;
}

function isPlusMinusToken(t: Token): boolean {
  if (t.type === "operator" && (t.value === "+" || t.value === "-")) return true;
  if (t.type === "command" && (t.value === "pm" || t.value === "mp")) return true;
  return false;
}

function isClosingDelimiter(t: Token): boolean {
  return t.type === "rbrace" || t.type === "rparen" || t.type === "rbracket" || (t.type === "command" && t.value === "right");
}

function extractBalancedGroup(tokens: Token[], startIdx: number): { inner: Token[]; nextIdx: number } {
  if (startIdx >= tokens.length) return { inner: [], nextIdx: startIdx };
  const open = tokens[startIdx];
  if (open.type !== "lbrace") {
    return { inner: [open], nextIdx: startIdx + 1 };
  }
  let depth = 1;
  let i = startIdx + 1;
  while (i < tokens.length && depth > 0) {
    if (tokens[i].type === "lbrace") depth += 1;
    else if (tokens[i].type === "rbrace") depth -= 1;
    i += 1;
  }
  const endIdx = depth === 0 ? i - 1 : i;
  return { inner: tokens.slice(startIdx + 1, endIdx), nextIdx: i };
}

function extractBracketGroup(tokens: Token[], startIdx: number): { inner: Token[]; nextIdx: number } | null {
  if (startIdx >= tokens.length || tokens[startIdx].type !== "lbracket") return null;
  let depth = 1;
  let i = startIdx + 1;
  while (i < tokens.length && depth > 0) {
    if (tokens[i].type === "lbracket") depth += 1;
    else if (tokens[i].type === "rbracket") depth -= 1;
    i += 1;
  }
  if (depth !== 0) return null;
  return { inner: tokens.slice(startIdx + 1, i - 1), nextIdx: i };
}

function extractRawText(tokens: Token[]): string {
  return tokens
    .map((t) => {
      if (t.type === "command" && /^[a-zA-Z]+$/.test(t.value)) {
        return GREEK_SPOKEN[t.value] ?? SYMBOL_SPOKEN[t.value] ?? t.value;
      }
      return t.value;
    })
    .join("")
    .trim();
}

function extractParenGroup(
  tokens: Token[],
  startIdx: number
): { inner: Token[]; nextIdx: number; openLabel: string; closeLabel: string; openNemeth: string; closeNemeth: string; openLatex: string; closeLatex: string } | null {
  const tok = tokens[startIdx];
  if (!tok) return null;

  // Handle \left <delim> ... \right <delim>
  if (tok.type === "command" && tok.value === "left") {
    const delim = tokens[startIdx + 1];
    if (!delim) return null;
    let depth = 1;
    let i = startIdx + 2;
    while (i < tokens.length && depth > 0) {
      if (tokens[i].type === "command" && tokens[i].value === "left") {
        depth += 1;
        i += 2;
        continue;
      }
      if (tokens[i].type === "command" && tokens[i].value === "right") {
        depth -= 1;
        if (depth === 0) {
          const closeDelim = tokens[i + 1];
          const inner = tokens.slice(startIdx + 2, i);
          const openCh = delim.raw;
          const closeCh = closeDelim ? closeDelim.raw : ")";
          const meta = getDelimMeta(openCh, closeCh);
          return {
            inner,
            nextIdx: closeDelim ? i + 2 : i + 1,
            ...meta,
          };
        }
        i += 2;
        continue;
      }
      i += 1;
    }
    // Unclosed \left: fall through gracefully
    return {
      inner: tokens.slice(startIdx + 2),
      nextIdx: tokens.length,
      ...getDelimMeta(delim.raw, ""),
    };
  }

  if (tok.type === "lparen") {
    let depth = 1;
    let i = startIdx + 1;
    while (i < tokens.length && depth > 0) {
      if (tokens[i].type === "lparen") depth += 1;
      else if (tokens[i].type === "rparen") depth -= 1;
      i += 1;
    }
    return {
      inner: tokens.slice(startIdx + 1, depth === 0 ? i - 1 : i),
      nextIdx: i,
      ...getDelimMeta("(", ")"),
    };
  }

  if (tok.type === "lbracket") {
    let depth = 1;
    let i = startIdx + 1;
    while (i < tokens.length && depth > 0) {
      if (tokens[i].type === "lbracket") depth += 1;
      else if (tokens[i].type === "rbracket") depth -= 1;
      i += 1;
    }
    return {
      inner: tokens.slice(startIdx + 1, depth === 0 ? i - 1 : i),
      nextIdx: i,
      ...getDelimMeta("[", "]"),
    };
  }

  if (tok.type === "command" && tok.value === "{") {
    let depth = 1;
    let i = startIdx + 1;
    while (i < tokens.length && depth > 0) {
      if (tokens[i].type === "command" && tokens[i].value === "{") depth += 1;
      else if (tokens[i].type === "command" && tokens[i].value === "}") depth -= 1;
      i += 1;
    }
    return {
      inner: tokens.slice(startIdx + 1, depth === 0 ? i - 1 : i),
      nextIdx: i,
      ...getDelimMeta("\\{", "\\}"),
    };
  }

  return null;
}

function getDelimMeta(open: string, close: string) {
  if (open === "(" || open === "\\(") {
    return {
      openLabel: "open parenthesis",
      closeLabel: close ? "close parenthesis" : "",
      openNemeth: "⠷",
      closeNemeth: close ? "⠾" : "",
      openLatex: "(",
      closeLatex: close || ")",
    };
  }
  if (open === "[") {
    return {
      openLabel: "open bracket",
      closeLabel: close ? "close bracket" : "",
      openNemeth: "⠈⠷",
      closeNemeth: close ? "⠈⠾" : "",
      openLatex: "[",
      closeLatex: close || "]",
    };
  }
  if (open === "\\{") {
    return {
      openLabel: "open brace",
      closeLabel: close ? "close brace" : "",
      openNemeth: "⠸⠷",
      closeNemeth: close ? "⠸⠾" : "",
      openLatex: "\\{",
      closeLatex: close || "\\}",
    };
  }
  if (open === "|") {
    return {
      openLabel: "absolute value of",
      closeLabel: "",
      openNemeth: "⠳",
      closeNemeth: close ? "⠳" : "",
      openLatex: "|",
      closeLatex: close || "|",
    };
  }
  return {
    openLabel: open === "." ? "" : `open ${open}`,
    closeLabel: close && close !== "." ? `close ${close}` : "",
    openNemeth: open === "." ? "" : "⠷",
    closeNemeth: close && close !== "." ? "⠾" : "",
    openLatex: open === "." ? "" : open,
    closeLatex: close === "." ? "" : close,
  };
}

class TreeBuilder {
  private seq = 0;

  private nextId(): string {
    this.seq += 1;
    return `m-${this.seq}`;
  }

  makeNode(
    kind: MathNodeKind,
    roleLabel: string,
    latex: string,
    spoken: string,
    nemeth: string,
    children: MathNode[] = []
  ): MathNode {
    const id = this.nextId();
    const node: MathNode = {
      id,
      kind,
      roleLabel,
      latex: latex.trim(),
      spoken: spoken.trim() || latex.trim(),
      nemeth: nemeth.trim(),
      children,
      parentId: null,
      indexInParent: 0,
    };
    children.forEach((child, idx) => {
      child.parentId = id;
      child.indexInParent = idx;
    });
    return node;
  }

  relabel(node: MathNode, roleLabel: string): MathNode {
    return { ...node, roleLabel };
  }

  parseEquation(tokens: Token[]): MathNode {
    const filtered = tokens.filter(
      (t) => !(t.type === "command" && SIZING_COMMANDS.has(t.value) && t.value !== "left" && t.value !== "right")
    );
    if (filtered.length === 0) {
      return this.makeNode("identifier", "Empty Expression", "", "empty expression", "");
    }

    // Split top-level relations at depth 0
    const segments: Array<{ tokens: Token[]; rel?: Token }> = [];
    let braceDepth = 0;
    let parenDepth = 0;
    let bracketDepth = 0;
    let leftRightDepth = 0;
    let start = 0;

    for (let i = 0; i < filtered.length; i += 1) {
      const t = filtered[i];
      if (t.type === "command" && t.value === "left") leftRightDepth += 1;
      else if (t.type === "command" && t.value === "right") leftRightDepth = Math.max(0, leftRightDepth - 1);
      else if (t.type === "lbrace") braceDepth += 1;
      else if (t.type === "rbrace") braceDepth = Math.max(0, braceDepth - 1);
      else if (t.type === "lparen") parenDepth += 1;
      else if (t.type === "rparen") parenDepth = Math.max(0, parenDepth - 1);
      else if (t.type === "lbracket") bracketDepth += 1;
      else if (t.type === "rbracket") bracketDepth = Math.max(0, bracketDepth - 1);

      const atTop = braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && leftRightDepth === 0;
      if (atTop && isRelationToken(t)) {
        segments.push({ tokens: filtered.slice(start, i), rel: t });
        start = i + 1;
      }
    }

    if (segments.length === 0) {
      const expr = this.parseExpression(filtered, "Full Equation");
      return expr;
    }

    const lastTokens = filtered.slice(start);
    const children: MathNode[] = [];
    const totalSides = segments.length + 1;

    segments.forEach((seg, idx) => {
      const sideLabel =
        totalSides === 2
          ? idx === 0
            ? "Left Side"
            : "Right Side"
          : `Part ${idx + 1}`;
      if (seg.tokens.length > 0) {
        children.push(this.parseExpression(seg.tokens, sideLabel));
      }
      if (seg.rel) {
        const relSpoken =
          seg.rel.type === "command"
            ? SYMBOL_SPOKEN[seg.rel.value] ?? seg.rel.value
            : charOperatorToSpoken(seg.rel.value);
        const relNemeth =
          seg.rel.type === "command"
            ? SYMBOL_TO_NEMETH[seg.rel.value] ?? `⠀${seg.rel.raw}⠀`
            : charOperatorToNemeth(seg.rel.value);
        children.push(
          this.makeNode("operator", "Relation", seg.rel.raw, relSpoken, relNemeth)
        );
      }
    });

    if (lastTokens.length > 0) {
      const lastLabel = totalSides === 2 ? "Right Side" : `Part ${totalSides}`;
      children.push(this.parseExpression(lastTokens, lastLabel));
    }

    return this.makeNode(
      "equation",
      "Full Equation",
      tokensToLatex(filtered),
      joinSpoken(children.map((c) => c.spoken)),
      joinNemeth(children.map((c) => c.nemeth)),
      children
    );
  }

  parseExpression(tokens: Token[], roleLabel: string): MathNode {
    if (tokens.length === 0) {
      return this.makeNode("identifier", roleLabel, "", "blank", "");
    }

    // Split top-level additive operators (+, -, \pm, \mp) except leading unary sign
    const parts: Array<{ tokens: Token[]; op?: Token }> = [];
    let braceDepth = 0;
    let parenDepth = 0;
    let bracketDepth = 0;
    let leftRightDepth = 0;
    let start = 0;

    for (let i = 0; i < tokens.length; i += 1) {
      const t = tokens[i];
      if (t.type === "command" && t.value === "left") leftRightDepth += 1;
      else if (t.type === "command" && t.value === "right") leftRightDepth = Math.max(0, leftRightDepth - 1);
      else if (t.type === "lbrace") braceDepth += 1;
      else if (t.type === "rbrace") braceDepth = Math.max(0, braceDepth - 1);
      else if (t.type === "lparen") parenDepth += 1;
      else if (t.type === "rparen") parenDepth = Math.max(0, parenDepth - 1);
      else if (t.type === "lbracket") bracketDepth += 1;
      else if (t.type === "rbracket") bracketDepth = Math.max(0, bracketDepth - 1);

      const atTop = braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && leftRightDepth === 0;
      if (atTop && i > start && isPlusMinusToken(t)) {
        // Do not split if this is a unary sign right after another operator or ^/_
        const prev = tokens[i - 1];
        const afterOp =
          prev &&
          (prev.type === "operator" ||
            prev.type === "caret" ||
            prev.type === "underscore" ||
            (prev.type === "command" && (RELATION_COMMANDS.has(prev.value) || prev.value in BIG_OPERATORS)));
        if (!afterOp) {
          parts.push({ tokens: tokens.slice(start, i), op: t });
          start = i + 1;
        }
      }
    }

    if (parts.length > 0) {
      const children: MathNode[] = [];
      let termNum = 1;
      for (const part of parts) {
        if (part.tokens.length > 0) {
          children.push(this.parseTermSequence(part.tokens, `Term ${termNum}`));
          termNum += 1;
        }
        if (part.op) {
          const opSpoken =
            part.op.type === "command"
              ? SYMBOL_SPOKEN[part.op.value] ?? part.op.value
              : charOperatorToSpoken(part.op.value);
          const opNemeth =
            part.op.type === "command"
              ? SYMBOL_TO_NEMETH[part.op.value] ?? part.op.raw
              : charOperatorToNemeth(part.op.value);
          children.push(this.makeNode("operator", "Operator", part.op.raw, opSpoken, opNemeth));
        }
      }
      const tail = tokens.slice(start);
      if (tail.length > 0) {
        children.push(this.parseTermSequence(tail, `Term ${termNum}`));
      }
      if (children.length === 1) {
        return this.relabel(children[0], roleLabel);
      }
      return this.makeNode(
        "sequence",
        roleLabel,
        tokensToLatex(tokens),
        joinSpoken(children.map((c) => c.spoken)),
        joinNemeth(children.map((c) => c.nemeth)),
        children
      );
    }

    return this.parseTermSequence(tokens, roleLabel);
  }

  private parseTermSequence(tokens: Token[], roleLabel: string): MathNode {
    const items: MathNode[] = [];
    let i = 0;

    while (i < tokens.length) {
      const res = this.parseAtomWithScripts(tokens, i);
      if (res.node) {
        items.push(res.node);
      }
      if (res.nextIdx <= i) {
        // Safety guard against infinite loop
        i += 1;
      } else {
        i = res.nextIdx;
      }
    }

    if (items.length === 0) {
      return this.makeNode("identifier", roleLabel, tokensToLatex(tokens), tokensToLatex(tokens), "");
    }
    if (items.length === 1) {
      return this.relabel(items[0], roleLabel);
    }

    return this.makeNode(
      "sequence",
      roleLabel,
      tokensToLatex(tokens),
      joinSpoken(items.map((n) => n.spoken)),
      joinNemeth(items.map((n) => n.nemeth)),
      items
    );
  }

  private parseAtomWithScripts(tokens: Token[], startIdx: number): { node: MathNode | null; nextIdx: number } {
    const baseRes = this.parseAtom(tokens, startIdx);
    if (!baseRes.node) return baseRes;

    // Big operators (\sum, \int, \prod, \lim) own their bounds AND their body/integrand
    const baseNode = baseRes.node;
    if (
      baseNode.kind === "sum" ||
      baseNode.kind === "integral" ||
      baseNode.kind === "product" ||
      baseNode.kind === "limit"
    ) {
      return this.finishBigOperator(baseNode, tokens, baseRes.nextIdx);
    }

    let i = baseRes.nextIdx;
    let subNode: MathNode | null = null;
    let supNode: MathNode | null = null;
    const rawParts: Token[] = tokens.slice(startIdx, i);

    while (i < tokens.length && (tokens[i].type === "underscore" || tokens[i].type === "caret")) {
      const scriptType = tokens[i].type;
      rawParts.push(tokens[i]);
      i += 1;
      if (i >= tokens.length) break;

      let scriptTokens: Token[];
      if (tokens[i].type === "lbrace") {
        const grp = extractBalancedGroup(tokens, i);
        scriptTokens = grp.inner;
        rawParts.push(...tokens.slice(i, grp.nextIdx));
        i = grp.nextIdx;
      } else {
        scriptTokens = [tokens[i]];
        rawParts.push(tokens[i]);
        i += 1;
      }

      if (scriptType === "underscore") {
        subNode = this.parseExpression(scriptTokens, "Subscript");
      } else {
        supNode = this.parseExpression(scriptTokens, "Exponent");
      }
    }

    if (!subNode && !supNode) {
      return { node: baseNode, nextIdx: i };
    }

    const baseLabeled = this.relabel(baseNode, "Base");
    const fullLatex = tokensToLatex(rawParts);

    if (subNode && supNode) {
      const expSpoken = this.formatExponentSpoken(supNode);
      return {
        node: this.makeNode(
          "subsuperscript",
          "Subscript & Power",
          fullLatex,
          `${baseLabeled.spoken} sub ${subNode.spoken} ${expSpoken}`,
          `${baseLabeled.nemeth}⠰${subNode.nemeth}⠘${supNode.nemeth}⠐`,
          [baseLabeled, subNode, supNode]
        ),
        nextIdx: i,
      };
    }

    if (subNode) {
      return {
        node: this.makeNode(
          "subscript",
          "Subscript",
          fullLatex,
          `${baseLabeled.spoken} sub ${subNode.spoken}`,
          `${baseLabeled.nemeth}⠰${subNode.nemeth}⠐`,
          [baseLabeled, subNode]
        ),
        nextIdx: i,
      };
    }

    const expNode = supNode!;
    const expSpoken = this.formatExponentSpoken(expNode);
    return {
      node: this.makeNode(
        "power",
        "Power",
        fullLatex,
        `${baseLabeled.spoken} ${expSpoken}`,
        `${baseLabeled.nemeth}⠘${expNode.nemeth}⠐`,
        [baseLabeled, expNode]
      ),
      nextIdx: i,
    };
  }

  private formatExponentSpoken(expNode: MathNode): string {
    const t = expNode.latex.trim();
    if (t === "2") return "squared";
    if (t === "3") return "cubed";
    if (t === "-1") return "inverse";
    if (t === "\\prime" || t === "'") return "prime";
    return `to the power of ${expNode.spoken}`;
  }

  private finishBigOperator(
    opNode: MathNode,
    tokens: Token[],
    startIdx: number
  ): { node: MathNode; nextIdx: number } {
    let i = startIdx;
    let lowerNode: MathNode | null = null;
    let upperNode: MathNode | null = null;
    const rawParts: Token[] = [];

    // Ignore optional \limits / \nolimits
    if (i < tokens.length && tokens[i].type === "command" && (tokens[i].value === "limits" || tokens[i].value === "nolimits")) {
      i += 1;
    }

    while (i < tokens.length && (tokens[i].type === "underscore" || tokens[i].type === "caret")) {
      const scriptType = tokens[i].type;
      rawParts.push(tokens[i]);
      i += 1;
      if (i >= tokens.length) break;

      let scriptTokens: Token[];
      if (tokens[i].type === "lbrace") {
        const grp = extractBalancedGroup(tokens, i);
        scriptTokens = grp.inner;
        rawParts.push(...tokens.slice(i, grp.nextIdx));
        i = grp.nextIdx;
      } else {
        scriptTokens = [tokens[i]];
        rawParts.push(tokens[i]);
        i += 1;
      }

      if (scriptType === "underscore") {
        lowerNode = this.parseExpression(scriptTokens, opNode.kind === "limit" ? "Approaching" : "Lower Bound");
      } else {
        upperNode = this.parseExpression(scriptTokens, "Upper Bound");
      }
    }

    // Collect body/integrand until top-level relation, +, -, or closing delimiter
    const bodyStart = i;
    let braceDepth = 0;
    let parenDepth = 0;
    let bracketDepth = 0;
    let leftRightDepth = 0;

    while (i < tokens.length) {
      const t = tokens[i];
      if (t.type === "command" && t.value === "left") leftRightDepth += 1;
      else if (t.type === "command" && t.value === "right") {
        if (leftRightDepth === 0) break;
        leftRightDepth -= 1;
      } else if (t.type === "lbrace") braceDepth += 1;
      else if (t.type === "rbrace") {
        if (braceDepth === 0) break;
        braceDepth -= 1;
      } else if (t.type === "lparen") parenDepth += 1;
      else if (t.type === "rparen") {
        if (parenDepth === 0) break;
        parenDepth -= 1;
      } else if (t.type === "lbracket") bracketDepth += 1;
      else if (t.type === "rbracket") {
        if (bracketDepth === 0) break;
        bracketDepth -= 1;
      } else if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && leftRightDepth === 0) {
        if (isRelationToken(t) || isClosingDelimiter(t)) break;
        if (i > bodyStart && isPlusMinusToken(t)) break;
      }
      i += 1;
    }

    const bodyTokens = tokens.slice(bodyStart, i);
    const bodyLabel = opNode.kind === "integral" ? "Integrand" : opNode.kind === "sum" ? "Summand" : "Body";
    const bodyNode = bodyTokens.length > 0 ? this.parseExpression(bodyTokens, bodyLabel) : null;

    const children: MathNode[] = [];
    const spokenParts: string[] = [opNode.spoken];
    let nemeth = opNode.nemeth;

    if (lowerNode) {
      children.push(lowerNode);
      spokenParts.push(opNode.kind === "limit" ? `as ${lowerNode.spoken}` : `from ${lowerNode.spoken}`);
      nemeth += `⠰${lowerNode.nemeth}`;
    }
    if (upperNode) {
      children.push(upperNode);
      spokenParts.push(`to ${upperNode.spoken}`);
      nemeth += `⠘${upperNode.nemeth}`;
    }
    if (lowerNode || upperNode) {
      nemeth += "⠐";
    }
    if (bodyNode) {
      children.push(bodyNode);
      spokenParts.push(`of ${bodyNode.spoken}`);
      nemeth += `⠀${bodyNode.nemeth}`;
    }

    const latex = [opNode.latex, tokensToLatex(rawParts), tokensToLatex(bodyTokens)]
      .filter(Boolean)
      .join(" ");

    return {
      node: this.makeNode(
        opNode.kind,
        opNode.roleLabel,
        latex,
        joinSpoken(spokenParts),
        nemeth,
        children
      ),
      nextIdx: i,
    };
  }

  private parseAtom(tokens: Token[], i: number): { node: MathNode | null; nextIdx: number } {
    const tok = tokens[i];
    if (!tok) return { node: null, nextIdx: i + 1 };

    // Skip stray sizing commands
    if (tok.type === "command" && SIZING_COMMANDS.has(tok.value) && tok.value !== "left") {
      return { node: null, nextIdx: i + 1 };
    }

    // Parenthesized / bracketed / \left..\right groups
    const parenGrp = extractParenGroup(tokens, i);
    if (parenGrp) {
      const inner = this.parseExpression(parenGrp.inner, "Inner Expression");
      const spoken = joinSpoken([parenGrp.openLabel, inner.spoken, parenGrp.closeLabel]);
      const nemeth = `${parenGrp.openNemeth}${inner.nemeth}${parenGrp.closeNemeth}`;
      const latex = `${parenGrp.openLatex}${tokensToLatex(parenGrp.inner)}${parenGrp.closeLatex}`;
      return {
        node: this.makeNode(
          "group",
          parenGrp.openLatex === "[" ? "Bracketed Group" : parenGrp.openLatex === "\\{" ? "Braced Group" : parenGrp.openLatex === "|" ? "Absolute Value" : "Parenthesized Group",
          latex,
          spoken,
          nemeth,
          [inner]
        ),
        nextIdx: parenGrp.nextIdx,
      };
    }

    // Bare braced group { ... }
    if (tok.type === "lbrace") {
      const grp = extractBalancedGroup(tokens, i);
      const inner = this.parseExpression(grp.inner, "Group");
      return { node: inner, nextIdx: grp.nextIdx };
    }

    // Numbers
    if (tok.type === "number") {
      return {
        node: this.makeNode("number", "Number", tok.value, tok.value, numberToNemeth(tok.value)),
        nextIdx: i + 1,
      };
    }

    // Letters
    if (tok.type === "letter") {
      const spoken = tok.value === tok.value.toUpperCase() ? tok.value : tok.value;
      return {
        node: this.makeNode("identifier", "Variable", tok.value, spoken, lettersToNemeth(tok.value)),
        nextIdx: i + 1,
      };
    }

    // Operators
    if (tok.type === "operator") {
      return {
        node: this.makeNode("operator", "Operator", tok.value, charOperatorToSpoken(tok.value), charOperatorToNemeth(tok.value)),
        nextIdx: i + 1,
      };
    }

    // Commands
    if (tok.type === "command") {
      const cmd = tok.value;

      // Spacing commands -> ignore
      if (cmd === "," || cmd === ";" || cmd === "!" || cmd === "quad" || cmd === "qquad" || cmd === " ") {
        return { node: null, nextIdx: i + 1 };
      }

      // Fractions
      if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac" || cmd === "cfrac") {
        const numGrp = extractBalancedGroup(tokens, i + 1);
        const denGrp = extractBalancedGroup(tokens, numGrp.nextIdx);
        const numNode = this.parseExpression(numGrp.inner, "Numerator");
        const denNode = this.parseExpression(denGrp.inner, "Denominator");
        const latex = `\\${cmd}{${tokensToLatex(numGrp.inner)}}{${tokensToLatex(denGrp.inner)}}`;
        return {
          node: this.makeNode(
            "fraction",
            "Fraction",
            latex,
            `the fraction ${numNode.spoken} over ${denNode.spoken}`,
            `⠹${numNode.nemeth}⠌${denNode.nemeth}⠼`,
            [numNode, denNode]
          ),
          nextIdx: denGrp.nextIdx,
        };
      }

      // Roots
      if (cmd === "sqrt") {
        let idxNode: MathNode | null = null;
        let next = i + 1;
        const opt = extractBracketGroup(tokens, next);
        if (opt) {
          idxNode = this.parseExpression(opt.inner, "Index");
          next = opt.nextIdx;
        }
        const radGrp = extractBalancedGroup(tokens, next);
        const radNode = this.parseExpression(radGrp.inner, "Radicand");
        if (idxNode) {
          const latex = `\\sqrt[${tokensToLatex(opt!.inner)}]{${tokensToLatex(radGrp.inner)}}`;
          return {
            node: this.makeNode(
              "root",
              "Nth Root",
              latex,
              `the ${idxNode.spoken} root of ${radNode.spoken}`,
              `⠣${idxNode.nemeth}⠜${radNode.nemeth}⠻`,
              [idxNode, radNode]
            ),
            nextIdx: radGrp.nextIdx,
          };
        }
        const latex = `\\sqrt{${tokensToLatex(radGrp.inner)}}`;
        return {
          node: this.makeNode(
            "root",
            "Square Root",
            latex,
            `the square root of ${radNode.spoken}`,
            `⠜${radNode.nemeth}⠻`,
            [radNode]
          ),
          nextIdx: radGrp.nextIdx,
        };
      }

      // Big operators
      if (cmd in BIG_OPERATORS) {
        const meta = BIG_OPERATORS[cmd];
        return {
          node: this.makeNode(meta.kind, meta.label, `\\${cmd}`, meta.spoken, meta.nemeth),
          nextIdx: i + 1,
        };
      }

      // Named math functions
      if (cmd in NAMED_FUNCTIONS) {
        return {
          node: this.makeNode("function", "Function", `\\${cmd}`, NAMED_FUNCTIONS[cmd], lettersToNemeth(cmd)),
          nextIdx: i + 1,
        };
      }

      // Accents (\vec, \hat, \bar, ...)
      if (cmd in ACCENT_COMMANDS) {
        const grp = extractBalancedGroup(tokens, i + 1);
        const inner = this.parseExpression(grp.inner, "Base");
        const fn = ACCENT_COMMANDS[cmd];
        return {
          node: this.makeNode(
            "symbol",
            "Symbol",
            `\\${cmd}{${tokensToLatex(grp.inner)}}`,
            fn.spoken(inner.spoken),
            fn.nemeth(inner.nemeth),
            inner.children.length > 0 ? [inner] : []
          ),
          nextIdx: grp.nextIdx,
        };
      }

      // Text / font wrappers (\text, \mathrm, \mathbf, ...)
      if (TEXT_WRAPPER_COMMANDS.has(cmd)) {
        const grp = extractBalancedGroup(tokens, i + 1);
        const raw = extractRawText(grp.inner);
        return {
          node: this.makeNode(
            "identifier",
            "Text",
            `\\${cmd}{${tokensToLatex(grp.inner)}}`,
            raw,
            lettersToNemeth(raw)
          ),
          nextIdx: grp.nextIdx,
        };
      }

      // Greek letters
      if (cmd in GREEK_SPOKEN) {
        return {
          node: this.makeNode(
            "symbol",
            "Symbol",
            `\\${cmd}`,
            GREEK_SPOKEN[cmd],
            GREEK_TO_NEMETH[cmd] ?? `⠨${lettersToNemeth(cmd.slice(0, 1))}`
          ),
          nextIdx: i + 1,
        };
      }

      // Known math symbols & operators
      if (cmd in SYMBOL_SPOKEN) {
        const spoken = SYMBOL_SPOKEN[cmd];
        if (!spoken) return { node: null, nextIdx: i + 1 };
        return {
          node: this.makeNode(
            RELATION_COMMANDS.has(cmd) ? "operator" : "symbol",
            RELATION_COMMANDS.has(cmd) ? "Relation" : "Symbol",
            `\\${cmd}`,
            spoken,
            SYMBOL_TO_NEMETH[cmd] ?? cmd
          ),
          nextIdx: i + 1,
        };
      }

      // Unknown command fallback: speak command name cleanly without throwing
      return {
        node: this.makeNode("symbol", "Symbol", `\\${cmd}`, cmd, lettersToNemeth(cmd)),
        nextIdx: i + 1,
      };
    }

    // Any other literal character
    return {
      node: this.makeNode("symbol", "Symbol", tok.raw, tok.value, lettersToNemeth(tok.value)),
      nextIdx: i + 1,
    };
  }
}

export function buildMathTree(latex: string, spokenFallback?: string): MathTreeIndex {
  let root: MathNode;
  try {
    const cleaned = sanitizeLatexInput(latex || "");
    const tokens = tokenize(cleaned);
    const builder = new TreeBuilder();
    root = builder.parseEquation(tokens);
    // Ensure root is always labelled "Full Equation"
    root = { ...root, roleLabel: "Full Equation" };
  } catch {
    root = {
      id: "m-root-fallback",
      kind: "equation",
      roleLabel: "Full Equation",
      latex: latex || "",
      spoken: spokenFallback || latex || "Equation",
      nemeth: lettersToNemeth(latex || ""),
      children: [],
      parentId: null,
      indexInParent: 0,
    };
  }

  const byId: Record<string, MathNode> = {};
  const index = (node: MathNode) => {
    byId[node.id] = node;
    for (const child of node.children) {
      index(child);
    }
  };
  index(root);

  const getParent = (id: string): MathNode | null => {
    const node = byId[id];
    if (!node || !node.parentId) return null;
    return byId[node.parentId] ?? null;
  };

  const getFirstChild = (id: string): MathNode | null => {
    const node = byId[id];
    if (!node || node.children.length === 0) return null;
    return node.children[0];
  };

  const getPrevSibling = (id: string): MathNode | null => {
    const node = byId[id];
    if (!node || !node.parentId) return null;
    const parent = byId[node.parentId];
    if (!parent || node.indexInParent <= 0) return null;
    return parent.children[node.indexInParent - 1] ?? null;
  };

  const getNextSibling = (id: string): MathNode | null => {
    const node = byId[id];
    if (!node || !node.parentId) return null;
    const parent = byId[node.parentId];
    if (!parent || node.indexInParent >= parent.children.length - 1) return null;
    return parent.children[node.indexInParent + 1] ?? null;
  };

  const getBreadcrumb = (id: string): MathNode[] => {
    const path: MathNode[] = [];
    let current: MathNode | null = byId[id] ?? null;
    const seen = new Set<string>();
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      path.push(current);
      current = current.parentId ? byId[current.parentId] ?? null : null;
    }
    return path.reverse();
  };

  const getNavigationHint = (id: string): string => {
    const node = byId[id];
    if (!node) return "";
    const hints: string[] = [];
    if (node.children.length > 0) {
      hints.push(`${node.children.length} ${node.children.length === 1 ? "part" : "parts"} inside`);
    }
    const parent = getParent(id);
    if (parent) {
      hints.push(`item ${node.indexInParent + 1} of ${parent.children.length}`);
    }
    return hints.join(", ");
  };

  return {
    root,
    byId,
    getParent,
    getFirstChild,
    getPrevSibling,
    getNextSibling,
    getBreadcrumb,
    getNavigationHint,
  };
}
