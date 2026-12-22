"""Deterministic LaTeX -> Math AST -> MathML, Nemeth Braille, UEB Math Braille, and semantic nav tree."""

from __future__ import annotations

import html
import re
from dataclasses import dataclass, field
from typing import Any

# North American Braille Computer Code (NABCC) mapping for Unicode U+2800..U+283F
_BRF_CHARS = " A1B'K2L@CIF/MSP\"E3H9O6R^DJG>NTQ,*5<-U8V.%[$+X!&;:4\\0Z7(_?W]#Y)="


def unicode_braille_to_brf(text: str) -> str:
    """Convert Unicode Braille cells (U+2800..U+283F) into standard ASCII BRF."""
    out: list[str] = []
    for ch in text:
        code = ord(ch)
        if 0x2800 <= code <= 0x283F:
            out.append(_BRF_CHARS[code - 0x2800])
        else:
            out.append(ch)
    return "".join(out)


def brf_to_unicode_braille(text: str) -> str:
    """Convert standard ASCII BRF characters into Unicode Braille cells."""
    lookup = {ch: chr(0x2800 + i) for i, ch in enumerate(_BRF_CHARS)}
    return "".join(lookup.get(ch.upper(), ch) for ch in text)


def _cells(*dot_specs: str) -> str:
    """Build Unicode Braille from dot specs like '123456'."""
    out: list[str] = []
    for spec in dot_specs:
        bits = 0
        for d in spec:
            if d in "123456":
                bits |= 1 << (int(d) - 1)
        out.append(chr(0x2800 + bits))
    return "".join(out)


# Grade-1 English letter -> Unicode Braille
_LETTER_DOTS: dict[str, str] = {
    "a": "1", "b": "12", "c": "14", "d": "145", "e": "15",
    "f": "124", "g": "1245", "h": "125", "i": "24", "j": "245",
    "k": "13", "l": "123", "m": "134", "n": "1345", "o": "135",
    "p": "1234", "q": "12345", "r": "1235", "s": "234", "t": "2345",
    "u": "136", "v": "1236", "w": "2456", "x": "1346", "y": "13456", "z": "1356",
}

# Nemeth lower-cell digits (dropped a-j)
_NEMETH_DIGITS: dict[str, str] = {
    "1": "2", "2": "23", "3": "25", "4": "256", "5": "26",
    "6": "235", "7": "2356", "8": "236", "9": "35", "0": "356",
}

# UEB upper-cell digits (a-j)
_UEB_DIGITS: dict[str, str] = {
    "1": "1", "2": "12", "3": "14", "4": "145", "5": "15",
    "6": "124", "7": "1245", "8": "125", "9": "24", "0": "245",
}

_GREEK_TO_UNICODE: dict[str, tuple[str, str, str]] = {
    # latex cmd -> (unicode char, spoken name, latin base letter)
    "alpha": ("α", "alpha", "a"),
    "beta": ("β", "beta", "b"),
    "gamma": ("γ", "gamma", "g"),
    "delta": ("δ", "delta", "d"),
    "epsilon": ("ε", "epsilon", "e"),
    "varepsilon": ("ε", "epsilon", "e"),
    "zeta": ("ζ", "zeta", "z"),
    "eta": ("η", "eta", "h"),
    "theta": ("θ", "theta", "q"),
    "iota": ("ι", "iota", "i"),
    "kappa": ("κ", "kappa", "k"),
    "lambda": ("λ", "lambda", "l"),
    "mu": ("μ", "mu", "m"),
    "nu": ("ν", "nu", "n"),
    "xi": ("ξ", "xi", "x"),
    "pi": ("π", "pi", "p"),
    "rho": ("ρ", "rho", "r"),
    "sigma": ("σ", "sigma", "s"),
    "tau": ("τ", "tau", "t"),
    "upsilon": ("υ", "upsilon", "u"),
    "phi": ("φ", "phi", "f"),
    "varphi": ("φ", "phi", "f"),
    "chi": ("χ", "chi", "c"),
    "psi": ("ψ", "psi", "y"),
    "omega": ("ω", "omega", "w"),
    "Delta": ("Δ", "capital delta", "D"),
    "Sigma": ("Σ", "capital sigma", "S"),
    "Omega": ("Ω", "capital omega", "W"),
    "Theta": ("Θ", "capital theta", "Q"),
    "Lambda": ("Λ", "capital lambda", "L"),
    "Phi": ("Φ", "capital phi", "F"),
    "Pi": ("Π", "capital pi", "P"),
}

_FUNCTIONS = {"sin", "cos", "tan", "cot", "sec", "csc", "log", "ln", "exp", "lim", "arcsin", "arccos", "arctan", "ce"}

_GREEK_SPEECH_HI: dict[str, str] = {
    "alpha": "अल्फा", "beta": "बीटा", "gamma": "गामा", "delta": "डेल्टा",
    "epsilon": "एप्सिलॉन", "varepsilon": "एप्सिलॉन", "theta": "थीटा",
    "lambda": "लैम्डा", "mu": "म्यू", "nu": "न्यू", "pi": "पाई",
    "rho": "रो", "sigma": "सिग्मा", "tau": "टाऊ", "phi": "फाई",
    "varphi": "फाई", "omega": "ओमेगा", "Delta": "कैपिटल डेल्टा",
    "Sigma": "सिग्मा", "Omega": "ओमेगा", "Theta": "थीटा", "Lambda": "लैम्डा",
}

_OP_SPEECH_HI: dict[str, str] = {
    "+": "जमा", "-": "घटा", "=": "के बराबर", "<": "से कम", ">": "से अधिक",
    "times": "गुणा", "cdot": "गुणा", "div": "भाग", "pm": "जमा या घटा",
    "neq": "के बराबर नहीं", "le": "से कम या बराबर", "leq": "से कम या बराबर",
    "ge": "से अधिक या बराबर", "geq": "से अधिक या बराबर", "approx": "लगभग बराबर",
    "propto": "के समानुपाती", "to": "की ओर", "rightarrow": "देता है",
    "rightleftharpoons": "उत्क्रमणीय अभिक्रिया", "infty": "अनंत",
    "partial": "आंशिक अवकलज", "int": "समाकलन", "sum": "योग", "prod": "गुणनफल",
    "degree": "डिग्री", "circ": "डिग्री",
}

_OPERATORS: dict[str, tuple[str, str, str, str]] = {
    # token -> (unicode, speech, nemeth_cells, ueb_cells)
    "+": ("+", "plus", _cells("346"), _cells("5", "235")),
    "-": ("−", "minus", _cells("36"), _cells("5", "36")),
    "=": ("=", "equals", _cells("", "46", "13", ""), _cells("", "5", "2356", "")),
    "<": ("<", "less than", _cells("", "4", "13", ""), _cells("4", "126")),
    ">": (">", "greater than", _cells("", "46", "2", ""), _cells("4", "345")),
    "times": ("×", "times", _cells("4", "16"), _cells("5", "236")),
    "cdot": ("·", "times", _cells("456", "256"), _cells("5", "256")),
    "div": ("÷", "divided by", _cells("46", "34"), _cells("5", "34")),
    "pm": ("±", "plus or minus", _cells("346", "36"), _cells("456", "235")),
    "neq": ("≠", "not equal to", _cells("", "34", "46", "13", ""), _cells("4", "146", "5", "2356")),
    "le": ("≤", "less than or equal to", _cells("", "4", "13", "156", ""), _cells("456", "4", "126")),
    "leq": ("≤", "less than or equal to", _cells("", "4", "13", "156", ""), _cells("456", "4", "126")),
    "ge": ("≥", "greater than or equal to", _cells("", "46", "2", "156", ""), _cells("456", "4", "345")),
    "geq": ("≥", "greater than or equal to", _cells("", "46", "2", "156", ""), _cells("456", "4", "345")),
    "approx": ("≈", "approximately equal to", _cells("", "4", "156", "4", "156", ""), _cells("4", "35", "5", "2356")),
    "propto": ("∝", "proportional to", _cells("", "45", "13", ""), _cells("456", "1234")),
    "to": ("→", "approaches", _cells("1246", "135"), _cells("1256", "135")),
    "rightarrow": ("→", "gives", _cells("1246", "135"), _cells("1256", "135")),
    "rightleftharpoons": ("⇌", "in equilibrium with", _cells("1246", "135", "246", "135"), _cells("1256", "135", "246", "135")),
    "infty": ("∞", "infinity", _cells("6", "123456"), _cells("45", "123456")),
    "partial": ("∂", "partial", _cells("4", "145"), _cells("4", "145")),
    "int": ("∫", "integral", _cells("2346"), _cells("2346")),
    "sum": ("∑", "sum", _cells("46", "234"), _cells("46", "234")),
    "prod": ("∏", "product", _cells("46", "1234"), _cells("46", "1234")),
    "degree": ("°", "degrees", _cells("45", "12345"), _cells("45", "245")),
    "circ": ("°", "degrees", _cells("45", "12345"), _cells("45", "245")),
}


def text_to_grade1_braille(text: str) -> str:
    """Translate plain English text into uncontracted Grade-1 Unicode Braille."""
    out: list[str] = []
    in_num = False
    for ch in text:
        if ch.isdigit():
            if not in_num:
                out.append(_cells("3456"))
                in_num = True
            out.append(_cells(_UEB_DIGITS[ch]))
        elif ch.isalpha():
            if in_num:
                in_num = False
            if ch.isupper():
                out.append(_cells("6"))
            low = ch.lower()
            out.append(_cells(_LETTER_DOTS[low]) if low in _LETTER_DOTS else ch)
        elif ch == " ":
            in_num = False
            out.append(" ")
        elif ch == ".":
            in_num = False
            out.append(_cells("256"))
        elif ch == ",":
            in_num = False
            out.append(_cells("2"))
        elif ch == ":":
            in_num = False
            out.append(_cells("25"))
        elif ch == ";":
            in_num = False
            out.append(_cells("23"))
        elif ch == "?":
            in_num = False
            out.append(_cells("236"))
        elif ch == "!":
            in_num = False
            out.append(_cells("235"))
        elif ch == "-":
            in_num = False
            out.append(_cells("36"))
        elif ch == "(":
            in_num = False
            out.append(_cells("5", "126"))
        elif ch == ")":
            in_num = False
            out.append(_cells("5", "345"))
        else:
            in_num = False
            out.append(ch)
    return "".join(out)


@dataclass
class MathNode:
    """Single node in the semantic Math AST."""

    kind: str  # row, num, var, sym, op, text, func, frac, sqrt, sup, sub, supsub, group, matrix
    value: str = ""
    children: list[MathNode] = field(default_factory=list)
    meta: dict[str, Any] = field(default_factory=dict)


class _LatexTokenizer:
    _TOKEN_RE = re.compile(
        r"\\begin\{[^}]+\}|\\end\{[^}]+\}|\\[a-zA-Z]+|\\[{} ,;!]|"
        r"\d+(?:\.\d+)?|[a-zA-Z]|[\^_{}()\[\]=+\-*/<>.,:;!&|]"
    )

    def __init__(self, src: str) -> None:
        cleaned = src.strip()
        cleaned = re.sub(r"^(\$\$|\$|\\\[|\\\()", "", cleaned)
        cleaned = re.sub(r"(\$\$|\$|\\\]|\\\))$", "", cleaned)
        self.tokens = self._TOKEN_RE.findall(cleaned)
        self.pos = 0

    def peek(self) -> str | None:
        return self.tokens[self.pos] if self.pos < len(self.tokens) else None

    def next(self) -> str | None:
        tok = self.peek()
        if tok is not None:
            self.pos += 1
        return tok


def _parse_group(tz: _LatexTokenizer) -> MathNode:
    tok = tz.peek()
    if tok == "{":
        tz.next()
        return _parse_row(tz, stop={"}"})
    return _parse_atom(tz)


def _parse_matrix(tz: _LatexTokenizer, env_name: str) -> MathNode:
    rows: list[MathNode] = []
    cur_row: list[MathNode] = []
    cur_cell: list[MathNode] = []
    end_tok = f"\\end{{{env_name}}}"
    while (tok := tz.peek()) is not None:
        if tok == end_tok:
            tz.next()
            break
        if tok == "&":
            tz.next()
            cur_row.append(MathNode("row", children=cur_cell))
            cur_cell = []
        elif tok == "\\\\":
            tz.next()
            cur_row.append(MathNode("row", children=cur_cell))
            rows.append(MathNode("mrow_cell", children=cur_row))
            cur_row = []
            cur_cell = []
        else:
            cur_cell.append(_parse_atom(tz))
    if cur_cell or cur_row:
        cur_row.append(MathNode("row", children=cur_cell))
        rows.append(MathNode("mrow_cell", children=cur_row))
    return MathNode("matrix", value=env_name, children=rows)


def _parse_atom(tz: _LatexTokenizer) -> MathNode:
    tok = tz.next()
    if tok is None:
        return MathNode("row")

    if tok.startswith("\\begin{"):
        env_name = tok[7:-1]
        return _parse_matrix(tz, env_name)

    if tok in {r"\,", r"\;", r"\!", r"\ "}:
        return MathNode("text", value=" ")

    if tok in {r"\left", r"\right"}:
        delim = tz.next() or ""
        return MathNode("op", value=delim if delim != "." else "")

    if tok in {r"\frac", r"\dfrac", r"\tfrac"}:
        num = _parse_group(tz)
        den = _parse_group(tz)
        return MathNode("frac", children=[num, den])

    if tok == r"\sqrt":
        index_node = None
        if tz.peek() == "[":
            tz.next()
            index_node = _parse_row(tz, stop={"]"})
        radicand = _parse_group(tz)
        if index_node is not None:
            return MathNode("sqrt", children=[radicand, index_node], meta={"has_index": True})
        return MathNode("sqrt", children=[radicand])

    if tok in {r"\vec", r"\hat", r"\bar", r"\dot", r"\tilde"}:
        inner = _parse_group(tz)
        return MathNode("accent", value=tok[1:], children=[inner])

    if tok == r"\ce":
        if tz.peek() == "{":
            tz.next()
            parts: list[str] = []
            depth = 1
            while (t := tz.next()) is not None:
                if t == "{":
                    depth += 1
                elif t == "}":
                    depth -= 1
                    if depth == 0:
                        break
                elif t == r"\ ":
                    parts.append(" ")
                else:
                    parts.append(t)
            return MathNode("chem", value=" ".join(parts).strip())
        return MathNode("chem", value="")

    if tok in {r"\mathrm", r"\text", r"\mathbf", r"\operatorname", r"\mathit"}:
        # collect literal text inside braces
        if tz.peek() == "{":
            tz.next()
            parts: list[str] = []
            depth = 1
            while (t := tz.next()) is not None:
                if t == "{":
                    depth += 1
                elif t == "}":
                    depth -= 1
                    if depth == 0:
                        break
                elif t == r"\ ":
                    parts.append(" ")
                else:
                    parts.append(t.lstrip("\\"))
            return MathNode("text", value="".join(parts))
        return MathNode("text", value="")

    if tok == "{":
        return _parse_row(tz, stop={"}"})

    if tok == "(":
        inner = _parse_row(tz, stop={")"})
        return MathNode("group", value="()", children=[inner])

    if tok == "[":
        inner = _parse_row(tz, stop={"]"})
        return MathNode("group", value="[]", children=[inner])

    if tok.startswith("\\"):
        cmd = tok[1:]
        if cmd in _GREEK_TO_UNICODE:
            return MathNode("sym", value=cmd)
        if cmd in _FUNCTIONS:
            return MathNode("func", value=cmd)
        if cmd in _OPERATORS:
            return MathNode("op", value=cmd)
        if cmd in {"{", "}"}:
            return MathNode("op", value=cmd)
        return MathNode("text", value=cmd)

    if tok[0].isdigit():
        return MathNode("num", value=tok)
    if tok.isalpha():
        return MathNode("var", value=tok)
    if tok in _OPERATORS:
        return MathNode("op", value=tok)
    return MathNode("op", value=tok)


def _parse_row(tz: _LatexTokenizer, stop: set[str] | None = None) -> MathNode:
    nodes: list[MathNode] = []
    while (tok := tz.peek()) is not None:
        if stop and tok in stop:
            tz.next()
            break
        if tok == "}":
            break
        base = _parse_atom(tz)
        if base.kind == "text" and base.value == " ":
            continue
        sub_node: MathNode | None = None
        sup_node: MathNode | None = None
        while tz.peek() in {"_", "^"}:
            script = tz.next()
            arg = _parse_group(tz)
            if script == "_":
                sub_node = arg
            else:
                sup_node = arg
        if sub_node and sup_node:
            nodes.append(MathNode("supsub", children=[base, sub_node, sup_node]))
        elif sub_node:
            nodes.append(MathNode("sub", children=[base, sub_node]))
        elif sup_node:
            nodes.append(MathNode("sup", children=[base, sup_node]))
        else:
            nodes.append(base)
    if len(nodes) == 1:
        return nodes[0]
    return MathNode("row", children=nodes)


def parse_latex(latex: str) -> MathNode:
    """Parse LaTeX into a semantic Math AST."""
    tz = _LatexTokenizer(latex)
    return _parse_row(tz)


def _to_mathml(node: MathNode) -> str:
    k = node.kind
    if k == "row":
        return "<mrow>" + "".join(_to_mathml(c) for c in node.children) + "</mrow>"
    if k == "num":
        return f"<mn>{html.escape(node.value)}</mn>"
    if k == "var":
        return f"<mi>{html.escape(node.value)}</mi>"
    if k == "func":
        return f"<mi mathvariant=\"normal\">{html.escape(node.value)}</mi>"
    if k == "text":
        return f"<mtext>{html.escape(node.value)}</mtext>"
    if k == "sym":
        uni = _GREEK_TO_UNICODE.get(node.value, (node.value, node.value, node.value))[0]
        return f"<mi>{html.escape(uni)}</mi>"
    if k == "op":
        uni = _OPERATORS[node.value][0] if node.value in _OPERATORS else node.value
        return f"<mo>{html.escape(uni)}</mo>"
    if k == "frac":
        num, den = node.children[0], node.children[1]
        return f"<mfrac>{_to_mathml(num)}{_to_mathml(den)}</mfrac>"
    if k == "sqrt":
        if node.meta.get("has_index") and len(node.children) == 2:
            return f"<mroot>{_to_mathml(node.children[0])}{_to_mathml(node.children[1])}</mroot>"
        return f"<msqrt>{_to_mathml(node.children[0])}</msqrt>"
    if k == "sup":
        return f"<msup>{_to_mathml(node.children[0])}{_to_mathml(node.children[1])}</msup>"
    if k == "sub":
        return f"<msub>{_to_mathml(node.children[0])}{_to_mathml(node.children[1])}</msub>"
    if k == "supsub":
        return (
            f"<msubsup>{_to_mathml(node.children[0])}"
            f"{_to_mathml(node.children[1])}{_to_mathml(node.children[2])}</msubsup>"
        )
    if k == "group":
        open_d, close_d = node.value[0], node.value[1]
        return f"<mrow><mo>{open_d}</mo>{_to_mathml(node.children[0])}<mo>{close_d}</mo></mrow>"
    if k == "chem":
        return f'<mrow class="chemical-equation"><mtext>{html.escape(node.value)}</mtext></mrow>'
    if k == "accent":
        acc_map = {"vec": "→", "hat": "^", "bar": "¯", "dot": "˙", "tilde": "~"}
        sym = acc_map.get(node.value, "^")
        return f"<mover>{_to_mathml(node.children[0])}<mo>{sym}</mo></mover>"
    if k == "matrix":
        if node.value in {"cases", "aligned", "align", "align*"}:
            open_d = "{" if node.value == "cases" else ""
            close_d = ""
            rows_xml = "".join(
                "<mtr>" + "".join(f"<mtd>{_to_mathml(c)}</mtd>" for c in row.children) + "</mtr>"
                for row in node.children
            )
            return f"<mrow>{f'<mo>{open_d}</mo>' if open_d else ''}<mtable>{rows_xml}</mtable>{f'<mo>{close_d}</mo>' if close_d else ''}</mrow>"
        rows_xml = "".join(
            "<mtr>" + "".join(f"<mtd>{_to_mathml(c)}</mtd>" for c in row.children) + "</mtr>"
            for row in node.children
        )
        return f"<mrow><mo>[</mo><mtable>{rows_xml}</mtable><mo>]</mo></mrow>"
    return ""


def _to_nemeth(node: MathNode, need_num: bool = True) -> str:
    k = node.kind
    if k == "row":
        parts = []
        for idx, c in enumerate(node.children):
            prev = node.children[idx - 1] if idx > 0 else None
            # Nemeth omits redundant numeric indicator directly after a letter/variable? Keep clear on operators/start
            parts.append(_to_nemeth(c, need_num=(prev is None or prev.kind in {"op", "func", "group"})))
        return "".join(parts)
    if k == "num":
        digits = "".join(
            _cells(_NEMETH_DIGITS[ch]) if ch in _NEMETH_DIGITS else _cells("46")
            for ch in node.value
        )
        return (_cells("3456") if need_num else "") + digits
    if k == "var":
        prefix = _cells("6") if node.value.isupper() else ""
        low = node.value.lower()
        return prefix + (_cells(_LETTER_DOTS[low]) if low in _LETTER_DOTS else node.value)
    if k == "func":
        return "".join(_cells(_LETTER_DOTS[ch]) for ch in node.value.lower() if ch in _LETTER_DOTS) + " "
    if k == "text":
        return text_to_grade1_braille(node.value)
    if k == "sym":
        latin = _GREEK_TO_UNICODE.get(node.value, ("", "", "a"))[2]
        cap = _cells("6") if latin.isupper() else ""
        low = latin.lower()
        return _cells("46") + cap + (_cells(_LETTER_DOTS[low]) if low in _LETTER_DOTS else "")
    if k == "op":
        if node.value in _OPERATORS:
            return _OPERATORS[node.value][2]
        return text_to_grade1_braille(node.value)
    if k == "frac":
        return _cells("1456") + _to_nemeth(node.children[0]) + _cells("34") + _to_nemeth(node.children[1]) + _cells("3456")
    if k == "sqrt":
        if node.meta.get("has_index") and len(node.children) == 2:
            return _cells("126") + _to_nemeth(node.children[1]) + _cells("345") + _to_nemeth(node.children[0]) + _cells("12456")
        return _cells("345") + _to_nemeth(node.children[0]) + _cells("12456")
    if k == "sup":
        return _to_nemeth(node.children[0]) + _cells("45") + _to_nemeth(node.children[1], need_num=False) + _cells("5")
    if k == "sub":
        return _to_nemeth(node.children[0]) + _cells("56") + _to_nemeth(node.children[1], need_num=False) + _cells("5")
    if k == "supsub":
        return (
            _to_nemeth(node.children[0])
            + _cells("56") + _to_nemeth(node.children[1], need_num=False)
            + _cells("45") + _to_nemeth(node.children[2], need_num=False)
            + _cells("5")
        )
    if k == "group":
        o, c = (_cells("12356"), _cells("23456")) if node.value == "()" else (_cells("4", "12356"), _cells("4", "23456"))
        return o + _to_nemeth(node.children[0]) + c
    if k == "matrix":
        rows = " ".join(
            _cells("12356") + " , ".join(_to_nemeth(c) for c in row.children) + _cells("23456")
            for row in node.children
        )
        return _cells("4", "12356") + rows + _cells("4", "23456")
    return ""


def _to_ueb(node: MathNode) -> str:
    k = node.kind
    if k == "row":
        return "".join(_to_ueb(c) for c in node.children)
    if k == "num":
        digits = "".join(
            _cells(_UEB_DIGITS[ch]) if ch in _UEB_DIGITS else _cells("256")
            for ch in node.value
        )
        return _cells("3456") + digits
    if k == "var":
        prefix = _cells("6") if node.value.isupper() else ""
        low = node.value.lower()
        return prefix + (_cells(_LETTER_DOTS[low]) if low in _LETTER_DOTS else node.value)
    if k == "func":
        return "".join(_cells(_LETTER_DOTS[ch]) for ch in node.value.lower() if ch in _LETTER_DOTS) + " "
    if k == "text":
        return text_to_grade1_braille(node.value)
    if k == "sym":
        latin = _GREEK_TO_UNICODE.get(node.value, ("", "", "a"))[2]
        cap = _cells("6") if latin.isupper() else ""
        low = latin.lower()
        return _cells("46") + cap + (_cells(_LETTER_DOTS[low]) if low in _LETTER_DOTS else "")
    if k == "op":
        if node.value in _OPERATORS:
            return _OPERATORS[node.value][3]
        return text_to_grade1_braille(node.value)
    if k == "frac":
        return _cells("12356") + _to_ueb(node.children[0]) + _cells("456", "34") + _to_ueb(node.children[1]) + _cells("23456")
    if k == "sqrt":
        if node.meta.get("has_index") and len(node.children) == 2:
            return (
                _cells("5", "146")
                + _cells("12356")
                + _to_ueb(node.children[1])
                + _cells("23456")
                + _to_ueb(node.children[0])
                + _cells("5", "156")
            )
        return _cells("5", "146") + _to_ueb(node.children[0]) + _cells("5", "156")
    if k == "sup":
        return _to_ueb(node.children[0]) + _cells("35") + _cells("12356") + _to_ueb(node.children[1]) + _cells("23456")
    if k == "sub":
        return _to_ueb(node.children[0]) + _cells("26") + _cells("12356") + _to_ueb(node.children[1]) + _cells("23456")
    if k == "supsub":
        return (
            _to_ueb(node.children[0])
            + _cells("26") + _to_ueb(node.children[1])
            + _cells("35") + _to_ueb(node.children[2])
        )
    if k == "group":
        o, c = (_cells("5", "126"), _cells("5", "345")) if node.value == "()" else (_cells("46", "126"), _cells("46", "345"))
        return o + _to_ueb(node.children[0]) + c
    if k == "matrix":
        rows = " ".join(" , ".join(_to_ueb(c) for c in row.children) for row in node.children)
        return _cells("46", "126") + rows + _cells("46", "345")
    return ""


def _to_speech(node: MathNode, lang: str = "en", verbosity: str = "verbose") -> str:
    k = node.kind
    is_hi = lang.lower().startswith("hi")
    terse = verbosity == "terse"
    overview = verbosity == "overview"
    if k == "row":
        parts: list[str] = []
        children = node.children
        for idx, c in enumerate(children):
            s = _to_speech(c, lang=lang, verbosity=verbosity)
            if not s:
                continue
            parts.append(s)
            if (
                c.kind == "frac"
                and idx + 1 < len(children)
                and children[idx + 1].kind in {"var", "num", "func", "sym", "group", "sup", "sub", "supsub", "sqrt"}
            ):
                parts.append(", गुणा" if is_hi else ", times")
        return " ".join(parts).strip()
    if k == "num":
        return node.value
    if k == "var":
        return node.value
    if k == "chem":
        return (f"रासायनिक समीकरण {node.value}" if is_hi else f"chemical equation {node.value}")
    if k == "accent":
        inner = _to_speech(node.children[0], lang=lang, verbosity=verbosity)
        if is_hi:
            return f"{inner} {'सदिश' if node.value == 'vec' else node.value}"
        acc_word = {"vec": "vector", "hat": "unit vector", "bar": "bar", "dot": "dot", "tilde": "tilde"}.get(node.value, node.value)
        return f"{acc_word} {inner}"
    if k == "func":
        if is_hi:
            return {
                "sin": "साइन",
                "cos": "कोसाइन",
                "tan": "टैन्जेंट",
                "cot": "कॉटैन्जेंट",
                "sec": "सीकेंट",
                "csc": "कोसीकेंट",
                "cosec": "कोसीकेंट",
                "arcsin": "आर्क साइन",
                "arccos": "आर्क कोसाइन",
                "arctan": "आर्क टैन्जेंट",
                "exp": "घातांकीय",
                "ln": "प्राकृतिक लॉग",
                "log": "लॉग",
                "lim": "सीमा",
            }.get(node.value, node.value)
        return {
            "sin": "sine",
            "cos": "cosine",
            "tan": "tangent",
            "cot": "cotangent",
            "sec": "secant",
            "csc": "cosecant",
            "cosec": "cosecant",
            "arcsin": "arc sine",
            "arccos": "arc cosine",
            "arctan": "arc tangent",
            "exp": "exponential",
            "ln": "natural log",
            "log": "log",
            "lim": "limit",
        }.get(node.value, node.value)
    if k == "text":
        return node.value
    if k == "sym":
        if is_hi:
            return _GREEK_SPEECH_HI.get(node.value, _GREEK_TO_UNICODE.get(node.value, (node.value, node.value, node.value))[1])
        return _GREEK_TO_UNICODE.get(node.value, (node.value, node.value, node.value))[1]
    if k == "op":
        if is_hi:
            return _OP_SPEECH_HI.get(node.value, _OPERATORS[node.value][1] if node.value in _OPERATORS else node.value)
        return _OPERATORS[node.value][1] if node.value in _OPERATORS else node.value
    if k == "frac":
        if overview:
            return "एक भिन्न" if is_hi else "a fraction"
        num_s = _to_speech(node.children[0], lang=lang, verbosity=verbosity)
        den_s = _to_speech(node.children[1], lang=lang, verbosity=verbosity)
        if is_hi:
            return f"{num_s} बटा {den_s}" if terse else f"अंश {num_s} बटा {den_s}"
        return f"{num_s} over {den_s}" if terse else f"fraction {num_s} over {den_s}"
    if k == "sqrt":
        if overview:
            return "वर्गमूल" if is_hi else "a root"
        rad = _to_speech(node.children[0], lang=lang, verbosity=verbosity)
        if node.meta.get("has_index") and len(node.children) == 2:
            idx_s = _to_speech(node.children[1], lang=lang, verbosity=verbosity)
            return f"{rad} का {idx_s} मूल" if is_hi else f"the {idx_s} root of {rad}"
        return f"{rad} का वर्गमूल" if is_hi else f"square root of {rad}"
    if k == "sup":
        base = _to_speech(node.children[0], lang=lang, verbosity=verbosity)
        exp = _to_speech(node.children[1], lang=lang, verbosity=verbosity)
        if is_hi:
            if exp == "2":
                return f"{base} का वर्ग"
            if exp == "3":
                return f"{base} का घन"
            return f"{base} की घात {exp}"
        if exp == "2":
            return f"{base} squared"
        if exp == "3":
            return f"{base} cubed"
        return f"{base} to the {exp}" if terse else f"{base} to the power of {exp}"
    if k == "sub":
        base = _to_speech(node.children[0], lang=lang, verbosity=verbosity)
        sub = _to_speech(node.children[1], lang=lang, verbosity=verbosity)
        return f"{base} पादांक {sub}" if is_hi else f"{base} sub {sub}"
    if k == "supsub":
        base_node = node.children[0]
        base = _to_speech(base_node, lang=lang, verbosity=verbosity)
        sub = _to_speech(node.children[1], lang=lang, verbosity=verbosity)
        exp = _to_speech(node.children[2], lang=lang, verbosity=verbosity)
        if base_node.kind in {"op", "sym"} and base_node.value in {"int", "iint", "oint", "sum", "prod"}:
            return f"{base} {sub} से {exp} तक" if is_hi else f"{base} from {sub} to {exp}"
        if is_hi:
            return f"{base} पादांक {sub} की घात {exp}"
        return f"{base} sub {sub} to the power of {exp}"
    if k == "group":
        inner = _to_speech(node.children[0], lang=lang, verbosity=verbosity)
        if is_hi:
            return f"कोष्ठक {inner} बंद" if terse else f"खुला कोष्ठक {inner} बंद कोष्ठक"
        return f"{inner}" if terse else f"open group {inner} close group"
    if k == "matrix":
        if node.value == "cases":
            return f"{len(node.children)} स्थितियों वाला फलन" if is_hi else f"piecewise expression with {len(node.children)} cases"
        if node.value in {"aligned", "align", "align*"}:
            return f"{len(node.children)} पंक्तियों का व्युत्पन्न समीकरण" if is_hi else f"aligned derivation with {len(node.children)} steps"
        return f"{len(node.children)} पंक्तियों का आव्यूह" if is_hi else f"matrix with {len(node.children)} rows"
    return ""


_ROLE_LABELS_HI = {
    "expression": "व्यंजक",
    "numerator": "अंश",
    "denominator": "हर",
    "base": "आधार",
    "exponent": "घातांक",
    "subscript": "उपलिपि",
    "radicand": "करणीगत",
    "root index": "मूल घात",
}


def _build_nav_tree(node: MathNode, path: str = "0", role_hint: str = "expression", lang: str = "en", verbosity: str = "verbose") -> dict[str, Any]:
    children_out: list[dict[str, Any]] = []
    if node.kind == "frac" and len(node.children) == 2:
        children_out.append(_build_nav_tree(node.children[0], f"{path}.0", "numerator", lang, verbosity))
        children_out.append(_build_nav_tree(node.children[1], f"{path}.1", "denominator", lang, verbosity))
    elif node.kind == "sup" and len(node.children) == 2:
        children_out.append(_build_nav_tree(node.children[0], f"{path}.0", "base", lang, verbosity))
        children_out.append(_build_nav_tree(node.children[1], f"{path}.1", "exponent", lang, verbosity))
    elif node.kind == "sub" and len(node.children) == 2:
        children_out.append(_build_nav_tree(node.children[0], f"{path}.0", "base", lang, verbosity))
        children_out.append(_build_nav_tree(node.children[1], f"{path}.1", "subscript", lang, verbosity))
    elif node.kind == "supsub" and len(node.children) == 3:
        children_out.append(_build_nav_tree(node.children[0], f"{path}.0", "base", lang, verbosity))
        children_out.append(_build_nav_tree(node.children[1], f"{path}.1", "subscript", lang, verbosity))
        children_out.append(_build_nav_tree(node.children[2], f"{path}.2", "exponent", lang, verbosity))
    elif node.kind == "sqrt":
        children_out.append(_build_nav_tree(node.children[0], f"{path}.0", "radicand", lang, verbosity))
        if len(node.children) == 2:
            children_out.append(_build_nav_tree(node.children[1], f"{path}.1", "root index", lang, verbosity))
    else:
        for i, c in enumerate(node.children):
            children_out.append(_build_nav_tree(c, f"{path}.{i}", c.kind, lang, verbosity))

    spoken = _to_speech(node, lang=lang, verbosity=verbosity)
    display_role = (
        _ROLE_LABELS_HI.get(role_hint, role_hint)
        if (lang or "").lower().startswith("hi")
        else role_hint
    )
    return {
        "id": f"n_{path}",
        "role": display_role,
        "kind": node.kind,
        "speech": f"{display_role}: {spoken}" if role_hint not in {"row", "num", "var", "op", "sym", "func", "text"} else spoken,
        "text": spoken,
        "nemeth": _to_nemeth(node),
        "ueb": _to_ueb(node),
        "children": children_out,
    }


def convert_latex_accessible(latex: str, lang: str = "en", verbosity: str = "verbose") -> dict[str, Any]:
    """Convert LaTeX to MathML, Nemeth Braille, UEB Math Braille, speech, and semantic tree."""
    safe_lang = "hi" if (lang or "").lower().startswith("hi") else "en"
    safe_verb = verbosity if verbosity in {"verbose", "terse", "overview"} else "verbose"
    ast = parse_latex(latex)
    mathml = f'<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">{_to_mathml(ast)}</math>'
    nemeth_uni = _to_nemeth(ast)
    ueb_uni = _to_ueb(ast)
    return {
        "latex": latex,
        "lang": safe_lang,
        "verbosity": safe_verb,
        "speech": _to_speech(ast, lang=safe_lang, verbosity=safe_verb),
        "mathml": mathml,
        "nemeth_unicode": nemeth_uni,
        "nemeth_brf": unicode_braille_to_brf(nemeth_uni),
        "ueb_unicode": ueb_uni,
        "ueb_brf": unicode_braille_to_brf(ueb_uni),
        "tree": _build_nav_tree(ast, "0", "expression", lang=safe_lang, verbosity=safe_verb),
    }
