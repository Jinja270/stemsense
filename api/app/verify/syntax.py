"""Tier 1 deterministic LaTeX normalization and syntax verification."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from latex2mathml.converter import convert as latex_to_mathml

_MULTI_SPACE_RE = re.compile(r"[ \t]+")
_UNIT_TEXT_MACRO_RE = re.compile(r"\\text\s*\{([^{}]+)\}")

_TWO_ARG_MACROS = {"frac", "dfrac", "tfrac", "cfrac", "binom", "dbinom", "tbinom"}
_ONE_ARG_MACROS = {
    "sqrt",
    "text",
    "textrm",
    "textit",
    "textbf",
    "mathrm",
    "mathbf",
    "mathit",
    "mathcal",
    "mathbb",
    "operatorname",
    "hat",
    "vec",
    "bar",
    "overline",
    "underline",
    "tilde",
    "dot",
    "ddot",
    "ce",
}


@dataclass(slots=True)
class SyntaxCheckResult:
    """Result of Tier 1 LaTeX normalization and deterministic syntax verification."""

    valid: bool
    normalized_latex: str
    mathml: str | None = None
    errors_en: list[str] = field(default_factory=list)
    errors_hi: list[str] = field(default_factory=list)


def _is_escaped(text: str, index: int) -> bool:
    """Return True if the character at `index` is preceded by an odd number of backslashes."""
    backslashes = 0
    pos = index - 1
    while pos >= 0 and text[pos] == "\\":
        backslashes += 1
        pos -= 1
    return (backslashes % 2) == 1


def _strip_outer_delimiters(text: str) -> str:
    """Strip matching outer math wrappers such as $$...$$, \\[...\\], \\(...\\), and $...$."""
    s = text.strip()
    changed = True
    while changed and s:
        changed = False
        if len(s) >= 4 and s.startswith("$$") and s.endswith("$$") and not _is_escaped(s, len(s) - 2):
            inner = s[2:-2]
            if "$$" not in inner:
                s = inner.strip()
                changed = True
                continue
        if len(s) >= 4 and s.startswith(r"\[") and s.endswith(r"\]"):
            inner = s[2:-2]
            if r"\]" not in inner and r"\[" not in inner:
                s = inner.strip()
                changed = True
                continue
        if len(s) >= 4 and s.startswith(r"\(") and s.endswith(r"\)"):
            inner = s[2:-2]
            if r"\)" not in inner and r"\(" not in inner:
                s = inner.strip()
                changed = True
                continue
        if (
            len(s) >= 2
            and s.startswith("$")
            and s.endswith("$")
            and not s.startswith("$$")
            and not _is_escaped(s, len(s) - 1)
        ):
            inner = s[1:-1]
            # Only unwrap if there are no unescaped '$' inside.
            has_inner_dollar = any(
                ch == "$" and not _is_escaped(inner, idx) for idx, ch in enumerate(inner)
            )
            if not has_inner_dollar:
                s = inner.strip()
                changed = True
    return s


def normalize_latex(latex: str) -> str:
    """Strip harmless display wrappers and layout macros while preserving math structure."""
    if not latex:
        return ""
    s = _strip_outer_delimiters(latex)
    # Remove display style commands safely (only when not preceded by an escape backslash).
    out: list[str] = []
    i = 0
    n = len(s)
    while i < n:
        matched_style = False
        if s[i] == "\\" and not _is_escaped(s, i):
            for cmd in ("displaystyle", "textstyle", "scriptstyle", "scriptscriptstyle"):
                end = i + 1 + len(cmd)
                if s.startswith(cmd, i + 1) and (end == n or not s[end].isalpha()):
                    i = end
                    matched_style = True
                    break
        if matched_style:
            continue
        out.append(s[i])
        i += 1
    cleaned = "".join(out)
    cleaned = _MULTI_SPACE_RE.sub(" ", cleaned).strip()
    return cleaned


def unwrap_unit_text_macros(latex: str) -> str:
    """Unwrap harmless \\text{...} wrappers around unit/label tokens for symbolic inspection."""
    return _UNIT_TEXT_MACRO_RE.sub(lambda m: m.group(1).strip(), latex)


def _skip_ws(text: str, pos: int) -> int:
    while pos < len(text) and text[pos].isspace():
        pos += 1
    return pos


def _read_brace_group(text: str, pos: int) -> tuple[str | None, int, bool]:
    """Read a `{...}` group starting at `pos`. Returns (content, next_pos, closed)."""
    if pos >= len(text) or text[pos] != "{":
        return None, pos, False
    depth = 0
    start = pos + 1
    i = pos
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == "\\" and i + 1 < n:
            i += 2
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[start:i], i + 1, True
        i += 1
    return text[start:], n, False


def _read_latex_arg(text: str, pos: int) -> tuple[bool, bool, int]:
    """Read one LaTeX macro argument at `pos`.

    Returns `(present, is_empty, next_pos)`.
    """
    pos = _skip_ws(text, pos)
    if pos >= len(text):
        return False, True, pos
    ch = text[pos]
    if ch == "{":
        content, next_pos, closed = _read_brace_group(text, pos)
        if not closed:
            return True, False, next_pos
        return True, (content is None or content.strip() == ""), next_pos
    if ch in {"}", ")", "]"}:
        return False, True, pos
    if ch == "\\":
        j = pos + 1
        while j < len(text) and text[j].isalpha():
            j += 1
        if j == pos + 1 and j < len(text):
            j += 1
        return True, False, j
    return True, False, pos + 1


def check_brace_and_delimiter_balance(latex: str) -> tuple[list[str], list[str]]:
    """Verify balanced curly braces, `$` delimiters, `\\left`/`\\right`, and `\\begin`/`\\end`."""
    errors_en: list[str] = []
    errors_hi: list[str] = []

    # Check trailing dangling backslash.
    trailing_bs = 0
    pos = len(latex) - 1
    while pos >= 0 and latex[pos] == "\\":
        trailing_bs += 1
        pos -= 1
    if trailing_bs % 2 == 1:
        errors_en.append("Trailing unescaped backslash '\\' at end of LaTeX expression.")
        errors_hi.append("LaTeX अभिव्यक्ति के अंत में अधूरा बैकस्लैश '\\' है।")

    # Brace and unescaped '$' balance.
    brace_depth = 0
    unescaped_dollars = 0
    left_depth = 0
    env_stack: list[str] = []

    i = 0
    n = len(latex)
    while i < n:
        ch = latex[i]
        if ch == "\\":
            if i + 1 < n and not latex[i + 1].isalpha():
                # Escaped single non-alpha symbol (\{, \}, \$, \\, \[, etc.)
                i += 2
                continue
            j = i + 1
            while j < n and latex[j].isalpha():
                j += 1
            cmd = latex[i + 1 : j]
            if cmd == "left":
                left_depth += 1
            elif cmd == "right":
                left_depth -= 1
                if left_depth < 0:
                    errors_en.append("Unmatched '\\right' delimiter without preceding '\\left'.")
                    errors_hi.append("बिना '\\left' के असंगत '\\right' सीमांकक है।")
                    left_depth = 0
            elif cmd in {"begin", "end"}:
                arg_pos = _skip_ws(latex, j)
                env_name, next_pos, closed = _read_brace_group(latex, arg_pos)
                if closed and env_name is not None:
                    env_clean = env_name.strip()
                    if cmd == "begin":
                        env_stack.append(env_clean)
                    else:
                        if not env_stack or env_stack[-1] != env_clean:
                            errors_en.append(
                                f"Mismatched '\\end{{{env_clean}}}' environment delimiter."
                            )
                            errors_hi.append(
                                f"असंगत '\\end{{{env_clean}}}' वातावरण सीमांकक है।"
                            )
                        else:
                            env_stack.pop()
                    i = next_pos
                    continue
            i = j
            continue

        if ch == "{":
            brace_depth += 1
        elif ch == "}":
            brace_depth -= 1
            if brace_depth < 0:
                errors_en.append("Unmatched closing brace '}' in LaTeX expression.")
                errors_hi.append("LaTeX अभिव्यक्ति में असंगत बंद कोष्ठक '}' है।")
                brace_depth = 0
        elif ch == "$":
            unescaped_dollars += 1
        i += 1

    if brace_depth > 0:
        errors_en.append(f"Unclosed opening brace '{{' ({brace_depth} unclosed) in LaTeX.")
        errors_hi.append(f"LaTeX में {brace_depth} खुला कोष्ठक '{{' बंद नहीं किया गया है।")

    if left_depth > 0:
        errors_en.append("Unclosed '\\left' delimiter missing matching '\\right'.")
        errors_hi.append("अधूरा '\\left' सीमांकक जिसके लिए '\\right' अनुपस्थित है।")

    if unescaped_dollars % 2 == 1:
        errors_en.append("Unbalanced '$' math delimiter in LaTeX expression.")
        errors_hi.append("LaTeX अभिव्यक्ति में असंतुलित '$' गणित सीमांकक है।")

    if env_stack:
        unclosed = ", ".join(env_stack)
        errors_en.append(f"Unclosed LaTeX environment(s): {unclosed}.")
        errors_hi.append(f"बंद न किए गए LaTeX वातावरण: {unclosed}।")

    return errors_en, errors_hi


def check_empty_macros(latex: str) -> tuple[list[str], list[str]]:
    """Detect empty required macro arguments (e.g. \\frac{}{2}, \\sqrt{}, x^{})."""
    errors_en: list[str] = []
    errors_hi: list[str] = []

    i = 0
    n = len(latex)
    while i < n:
        ch = latex[i]
        if ch == "\\":
            if i + 1 < n and not latex[i + 1].isalpha():
                i += 2
                continue
            j = i + 1
            while j < n and latex[j].isalpha():
                j += 1
            cmd = latex[i + 1 : j]

            if cmd in _TWO_ARG_MACROS:
                p1_present, p1_empty, next_p = _read_latex_arg(latex, j)
                if not p1_present or p1_empty:
                    errors_en.append(f"Empty or missing first argument for '\\{cmd}'.")
                    errors_hi.append(f"'\\{cmd}' के लिए पहला तर्क खाली या अनुपस्थित है।")
                else:
                    p2_present, p2_empty, _ = _read_latex_arg(latex, next_p)
                    if not p2_present or p2_empty:
                        errors_en.append(f"Empty or missing second argument for '\\{cmd}'.")
                        errors_hi.append(f"'\\{cmd}' के लिए दूसरा तर्क खाली या अनुपस्थित है।")
            elif cmd in _ONE_ARG_MACROS:
                scan_pos = _skip_ws(latex, j)
                if cmd == "sqrt" and scan_pos < n and latex[scan_pos] == "[":
                    close_bracket = latex.find("]", scan_pos + 1)
                    if close_bracket != -1:
                        scan_pos = _skip_ws(latex, close_bracket + 1)
                present, empty, _ = _read_latex_arg(latex, scan_pos)
                if not present or empty:
                    errors_en.append(f"Empty or missing argument for '\\{cmd}'.")
                    errors_hi.append(f"'\\{cmd}' के लिए तर्क खाली या अनुपस्थित है।")
            i = j
            continue

        if ch in {"^", "_"}:
            present, empty, _ = _read_latex_arg(latex, i + 1)
            kind_en = "superscript" if ch == "^" else "subscript"
            kind_hi = "सुपरस्क्रिप्ट" if ch == "^" else "सबस्क्रिप्ट"
            if not present or empty:
                errors_en.append(f"Empty or dangling {kind_en} '{ch}' in LaTeX.")
                errors_hi.append(f"LaTeX में खाली या अधूरा {kind_hi} '{ch}' है।")
        i += 1

    return errors_en, errors_hi


def verify_latex_syntax(latex: str) -> SyntaxCheckResult:
    """Run Tier 1 LaTeX syntax checks: normalization, balance, empty macros, and latex2mathml."""
    if not isinstance(latex, str) or not latex.strip():
        return SyntaxCheckResult(
            valid=False,
            normalized_latex="",
            mathml=None,
            errors_en=["Equation LaTeX string is empty."],
            errors_hi=["समीकरण की LaTeX स्ट्रिंग खाली है।"],
        )

    normalized = normalize_latex(latex)
    if not normalized:
        return SyntaxCheckResult(
            valid=False,
            normalized_latex="",
            mathml=None,
            errors_en=["Equation contains only empty math delimiters or layout directives."],
            errors_hi=["समीकरण में केवल खाली गणित सीमांकक या लेआउट निर्देश हैं।"],
        )

    errors_en, errors_hi = check_brace_and_delimiter_balance(normalized)
    macro_en, macro_hi = check_empty_macros(normalized)
    errors_en.extend(macro_en)
    errors_hi.extend(macro_hi)

    if errors_en:
        return SyntaxCheckResult(
            valid=False,
            normalized_latex=normalized,
            mathml=None,
            errors_en=errors_en,
            errors_hi=errors_hi,
        )

    try:
        mathml_out = latex_to_mathml(normalized)
    except Exception as exc:
        return SyntaxCheckResult(
            valid=False,
            normalized_latex=normalized,
            mathml=None,
            errors_en=[f"Malformed LaTeX syntax ({type(exc).__name__}): {exc}"],
            errors_hi=[f"अमान्य LaTeX वाक्यविन्यास ({type(exc).__name__}): {exc}"],
        )

    return SyntaxCheckResult(
        valid=True,
        normalized_latex=normalized,
        mathml=mathml_out,
        errors_en=[],
        errors_hi=[],
    )
