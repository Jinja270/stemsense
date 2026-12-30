"""Text normalization and sentence segmentation for natural Indian English & Hindi TTS."""

from __future__ import annotations

from dataclasses import dataclass
import re

__all__ = [
    "SentenceChunk",
    "clean_pdf_artifacts",
    "humanize_for_speech",
    "split_into_sentences",
]

PAUSE_SENTENCE_MS = 520
PAUSE_PARAGRAPH_MS = 650
PAUSE_CLAUSE_MS = 300

_DOT_SENTINEL = "\uE000"

# Ordered longest-first so multi-word abbreviations match before single tokens.
_ABBREVIATIONS_EN: tuple[tuple[str, str], ...] = (
    (r"\bS\.\s*No\.", "serial number"),
    (r"\bSr\.\s*No\.", "serial number"),
    (r"\bFigs\.", "Figures"),
    (r"\bFig\.", "Figure"),
    (r"\bEqs\.", "Equations"),
    (r"\bEq\.", "Equation"),
    (r"\be\.g\.", "for example,"),
    (r"\bi\.e\.", "that is,"),
    (r"\bapprox\.", "approximately"),
    (r"\betc\.", "and so on"),
    (r"\bvs\.", "versus"),
    (r"\bProf\.", "Professor"),
    (r"\bMrs\.", "Misses"),
    (r"\bDr\.", "Doctor"),
    (r"\bMr\.", "Mister"),
    (r"\bMs\.", "Miss"),
    (r"\bNo\.(?=\s*(?:\d|$|[,:;]))", "number"),
)

_ABBREVIATIONS_HI: tuple[tuple[str, str], ...] = (
    (r"\bS\.\s*No\.", "क्रम संख्या"),
    (r"\bSr\.\s*No\.", "क्रम संख्या"),
    (r"\bFigs\.", "चित्र"),
    (r"\bFig\.", "चित्र"),
    (r"\bEqs\.", "समीकरण"),
    (r"\bEq\.", "समीकरण"),
    (r"\be\.g\.", "उदाहरण के लिए,"),
    (r"\bi\.e\.", "अर्थात,"),
    (r"\bapprox\.", "लगभग"),
    (r"\betc\.", "आदि"),
    (r"\bvs\.", "बनाम"),
    (r"\bProf\.", "प्रोफेसर"),
    (r"\bMrs\.", "श्रीमती"),
    (r"\bDr\.", "डॉक्टर"),
    (r"\bMr\.", "श्री"),
    (r"\bMs\.", "सुश्री"),
    (r"\bNo\.(?=\s*(?:\d|$|[,:;]))", "संख्या"),
)

# Abbreviations whose periods must never trigger a sentence break.
_PROTECT_DOT_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\bS\.\s*No\.", re.IGNORECASE),
    re.compile(r"\bSr\.\s*No\.", re.IGNORECASE),
    re.compile(r"\be\.g\.", re.IGNORECASE),
    re.compile(r"\bi\.e\.", re.IGNORECASE),
    re.compile(
        r"\b(?:Figs|Fig|Eqs|Eq|Dr|Mr|Mrs|Ms|Prof|vs|No|approx|etc|St|cf|vol|pp|ch|sec)\.",
        re.IGNORECASE,
    ),
    # Single-letter initials like "G. S. Ohm" or "J. C. Bose"
    re.compile(r"\b([A-Z])\.(?=\s+[A-Z]\b)"),
    # Decimals like 11.2, 1.5, 3.14
    re.compile(r"(?<=\d)\.(?=\d)"),
)

_SUPPORTED_LANGS = ("en", "hi", "ta", "te", "ml", "bn", "mr", "kn")
_REGIONAL_INDIC_LANGS = frozenset({"ta", "te", "ml", "bn", "mr", "kn"})

# Compound STEM units mapped before single-letter units.
_UNIT_PATTERNS_EN: tuple[tuple[str, str, str], ...] = (
    ("kΩ", "kilo ohms", "kilo ohms"),
    ("MΩ", "mega ohms", "mega ohms"),
    ("mΩ", "milli ohms", "milli ohms"),
    ("Ω", "ohms", "ohm"),
    ("mV", "millivolts", "millivolt"),
    ("kV", "kilovolts", "kilovolt"),
    ("V", "volts", "volt"),
    ("mA", "milliamperes", "milliampere"),
    ("μA", "microamperes", "microampere"),
    ("µA", "microamperes", "microampere"),
    ("A", "amperes", "ampere"),
    ("kW", "kilowatts", "kilowatt"),
    ("mW", "milliwatts", "milliwatt"),
    ("W", "watts", "watt"),
    ("MeV", "megaelectronvolts", "megaelectronvolt"),
    ("keV", "kiloelectronvolts", "kiloelectronvolt"),
    ("eV", "electronvolts", "electronvolt"),
    ("kJ", "kilojoules", "kilojoule"),
    ("J", "joules", "joule"),
    ("mC", "millicoulombs", "millicoulomb"),
    ("μC", "microcoulombs", "microcoulomb"),
    ("µC", "microcoulombs", "microcoulomb"),
    ("C", "coulombs", "coulomb"),
    ("kHz", "kilohertz", "kilohertz"),
    ("MHz", "megahertz", "megahertz"),
    ("Hz", "hertz", "hertz"),
    ("mol", "moles", "mole"),
    ("mL", "milliliters", "milliliter"),
    ("L", "liters", "liter"),
    ("kg", "kilograms", "kilogram"),
    ("mg", "milligrams", "milligram"),
    ("g", "grams", "gram"),
    ("nm", "nanometers", "nanometer"),
    ("μm", "micrometers", "micrometer"),
    ("µm", "micrometers", "micrometer"),
    ("pm", "picometers", "picometer"),
    ("Å", "angstroms", "angstrom"),
    ("cm", "centimeters", "centimeter"),
    ("mm", "millimeters", "millimeter"),
    ("km", "kilometers", "kilometer"),
    ("m", "meters", "meter"),
    ("N", "newtons", "newton"),
    ("Pa", "pascals", "pascal"),
    ("dB", "decibels", "decibel"),
    ("rad", "radians", "radian"),
    ("min", "minutes", "minute"),
    ("hr", "hours", "hour"),
    ("ms", "milliseconds", "millisecond"),
    ("ns", "nanoseconds", "nanosecond"),
    ("s", "seconds", "second"),
)

_UNIT_PATTERNS_HI: tuple[tuple[str, str], ...] = (
    ("kΩ", "किलो ओम"),
    ("MΩ", "मेगा ओम"),
    ("mΩ", "मिली ओम"),
    ("Ω", "ओम"),
    ("mV", "मिलीवोल्ट"),
    ("kV", "किलोवोल्ट"),
    ("V", "वोल्ट"),
    ("mA", "मिलीएम्पियर"),
    ("μA", "माइक्रोएम्पियर"),
    ("µA", "माइक्रोएम्पियर"),
    ("A", "एम्पियर"),
    ("kW", "किलोवाट"),
    ("mW", "मिलीवाट"),
    ("W", "वाट"),
    ("MeV", "मेगा इलेक्ट्रॉन वोल्ट"),
    ("keV", "किलो इलेक्ट्रॉन वोल्ट"),
    ("eV", "इलेक्ट्रॉन वोल्ट"),
    ("kJ", "किलोजूल"),
    ("J", "जूल"),
    ("mC", "मिलीकूलॉम"),
    ("μC", "माइक्रोकूलॉम"),
    ("µC", "माइक्रोकूलॉम"),
    ("C", "कूलॉम"),
    ("kHz", "किलोहर्ट्ज़"),
    ("MHz", "मेगाहर्ट्ज़"),
    ("Hz", "हर्ट्ज़"),
    ("mol", "मोल"),
    ("mL", "मिलीलीटर"),
    ("L", "लीटर"),
    ("kg", "किलोग्राम"),
    ("mg", "मिलीग्राम"),
    ("g", "ग्राम"),
    ("nm", "नैनोमीटर"),
    ("μm", "माइक्रोमीटर"),
    ("µm", "माइक्रोमीटर"),
    ("pm", "पिकोमीटर"),
    ("Å", "एंगस्ट्रॉम"),
    ("cm", "सेंटीमीटर"),
    ("mm", "मिलीमीटर"),
    ("km", "किलोमीटर"),
    ("m", "मीटर"),
    ("N", "न्यूटन"),
    ("Pa", "पास्कल"),
    ("dB", "डेसिबल"),
    ("rad", "रेडियन"),
    ("min", "मिनट"),
    ("hr", "घंटे"),
    ("ms", "मिलीसेकंड"),
    ("ns", "नैनोसेकंड"),
    ("s", "सेकंड"),
)

_RATE_UNITS_EN: tuple[tuple[str, str], ...] = (
    (r"m/s[²2]\b", "meters per second squared"),
    (r"m/s\^2\b", "meters per second squared"),
    (r"\bm/s\b", "meters per second"),
    (r"\bkm/h\b", "kilometers per hour"),
    (r"\bJ/s\b", "joules per second"),
    (r"\bJ/C\b", "joules per coulomb"),
    (r"\bC/s\b", "coulombs per second"),
    (r"\bV/A\b", "volts per ampere"),
)

_RATE_UNITS_HI: tuple[tuple[str, str], ...] = (
    (r"m/s[²2]\b", "मीटर प्रति सेकंड वर्ग"),
    (r"m/s\^2\b", "मीटर प्रति सेकंड वर्ग"),
    (r"\bm/s\b", "मीटर प्रति सेकंड"),
    (r"\bkm/h\b", "किलोमीटर प्रति घंटा"),
    (r"\bJ/s\b", "जूल प्रति सेकंड"),
    (r"\bJ/C\b", "जूल प्रति कूलॉम"),
    (r"\bC/s\b", "कूलॉम प्रति सेकंड"),
    (r"\bV/A\b", "वोल्ट प्रति एम्पियर"),
)

_SYMBOLS_EN: tuple[tuple[str, str], ...] = (
    ("°C", " degrees Celsius "),
    ("°F", " degrees Fahrenheit "),
    ("H₂O", " H 2 O "),
    ("CO₂", " C O 2 "),
    ("²", " squared "),
    ("³", " cubed "),
    ("^2", " squared "),
    ("^3", " cubed "),
    ("±", " plus or minus "),
    ("≈", " approximately equal to "),
    ("≠", " is not equal to "),
    ("≤", " less than or equal to "),
    ("≥", " greater than or equal to "),
    ("∝", " is proportional to "),
    ("⇒", " implies "),
    ("→", " leads to "),
    ("×", " times "),
    ("÷", " divided by "),
    ("∞", " infinity "),
    ("π", " pi "),
    ("Δ", " delta "),
    ("λ", " lambda "),
    ("θ", " theta "),
    ("φ", " phi "),
    ("α", " alpha "),
    ("β", " beta "),
    ("γ", " gamma "),
    ("σ", " sigma "),
    ("ρ", " rho "),
    ("ω", " omega "),
    ("ε", " epsilon "),
    ("∑", " sum of "),
    ("∫", " integral of "),
    ("√", " square root of "),
    ("∂", " partial derivative "),
    ("∈", " in "),
    ("∉", " not in "),
    ("∪", " union "),
    ("∩", " intersection "),
    ("∠", " angle "),
    ("⊥", " perpendicular to "),
    ("∥", " parallel to "),
    ("△", " triangle "),
    ("=", " equals "),
)

_SYMBOLS_HI: tuple[tuple[str, str], ...] = (
    ("°C", " डिग्री सेल्सियस "),
    ("°F", " डिग्री फ़ारेनहाइट "),
    ("H₂O", " H 2 O "),
    ("CO₂", " C O 2 "),
    ("²", " वर्ग "),
    ("³", " घन "),
    ("^2", " वर्ग "),
    ("^3", " घन "),
    ("±", " धन या ऋण "),
    ("≈", " लगभग बराबर "),
    ("≠", " बराबर नहीं है "),
    ("≤", " से कम या बराबर "),
    ("≥", " से अधिक या बराबर "),
    ("∝", " के समानुपाती है "),
    ("⇒", " दर्शाता है "),
    ("→", " दर्शाता है "),
    ("×", " गुणा "),
    ("÷", " भाग "),
    ("∞", " अनंत "),
    ("π", " पाई "),
    ("Δ", " डेल्टा "),
    ("λ", " लैम्ब्डा "),
    ("θ", " थीटा "),
    ("φ", " फाई "),
    ("α", " अल्फा "),
    ("β", " बीटा "),
    ("γ", " गामा "),
    ("σ", " सिग्मा "),
    ("ρ", " रो "),
    ("ω", " ओमेगा "),
    ("ε", " एप्सिलॉन "),
    ("∑", " योग "),
    ("∫", " समाकलन "),
    ("√", " वर्गमूल "),
    ("∂", " आंशिक अवकलज "),
    ("∈", " सदस्य है "),
    ("∉", " सदस्य नहीं है "),
    ("∪", " संघ "),
    ("∩", " सर्वनिष्ठ "),
    ("∠", " कोण "),
    ("⊥", " लंब "),
    ("∥", " समांतर "),
    ("△", " त्रिभुज "),
    ("=", " बराबर "),
)

_SHORTCUT_RE = re.compile(
    r"\b((?:Ctrl|Control|Alt|Shift|Cmd|Meta)(?:\s*\+\s*(?:Ctrl|Control|Alt|Shift|Cmd|Meta))*\s*\+\s*[A-Za-z0-9]+)\b"
)


def _expand_keyboard_shortcuts(text: str, lang: str) -> str:
    def _repl(match: re.Match[str]) -> str:
        parts = [p.strip() for p in match.group(1).split("+") if p.strip()]
        spoken_parts: list[str] = []
        for p in parts:
            pl = p.lower()
            if pl == "ctrl":
                spoken_parts.append("कंट्रोल" if lang == "hi" else "Control")
            elif pl == "cmd":
                spoken_parts.append("कमांड" if lang == "hi" else "Command")
            else:
                spoken_parts.append(p)
        return " ".join(spoken_parts)

    return _SHORTCUT_RE.sub(_repl, text)

_RATIO_RE = re.compile(r"\b([A-Za-z][A-Za-z0-9]{0,2})\s*/\s*([A-Za-z][A-Za-z0-9]{0,2})\b")
_NON_MATH_SLASH_PAIRS = frozenset(
    {
        ("and", "or"),
        ("yes", "no"),
        ("on", "off"),
        ("ac", "dc"),
        ("in", "out"),
        ("up", "to"),
        ("if", "no"),
        ("he", "she"),
        ("i", "o"),
        ("a", "an"),
        ("a", "b"),
        ("x", "y"),
    }
)


def _format_ratio_match(match: re.Match[str], is_hi: bool) -> str:
    left, right = match.group(1), match.group(2)
    if (left.lower(), right.lower()) in _NON_MATH_SLASH_PAIRS:
        return match.group(0)
    # Only expand single-letter variables or short physics variable symbols (e.g., V/I, d/t, E/q, F/m).
    if len(left) > 2 or len(right) > 2:
        return match.group(0)
    if left.islower() and right.islower() and (len(left) > 1 or len(right) > 1):
        return match.group(0)
    sep = " बटा " if is_hi else " divided by "
    return f"{left}{sep}{right}"
_DEHYPHEN_RE = re.compile(r"([A-Za-z]{2,})-\s*\n\s*([a-z]{2,})")
_MD_HEADING_RE = re.compile(r"^\s*#{1,6}\s+", re.MULTILINE)
_BULLET_LINE_RE = re.compile(r"^\s*(?:[•▪▸◦‣■□–—]+|\*(?!\*)|-(?=\s+))\s+", re.MULTILINE)
_MARKDOWN_EMPH_RE = re.compile(r"(\*\*|__|`+|~~)")
_MULTI_SPACE_RE = re.compile(r"[ \t\f\v]+")
_MULTI_NL_RE = re.compile(r"\n{3,}")
_SPACE_BEFORE_PUNCT_RE = re.compile(r"\s+([,.;:!?।॥])")
_DUP_PUNCT_RE = re.compile(r"([,;:!?])\1+")
_SENT_SPLIT_RE = re.compile(r"(?<=[.!?।॥])\s+")
_TERMINAL_RE = re.compile(r"([.!?।॥:;]+)\s*$")
_NUM_UNIT_EN_RE = {
    sym: re.compile(rf"(?<![A-Za-z])(\d+(?:\.\d+)?)\s*{re.escape(sym)}(?![A-Za-zΩ])")
    for sym, _, _ in _UNIT_PATTERNS_EN
}
# Require whitespace before bare 's' so decades like "1990s" never become "1990 seconds".
_NUM_UNIT_EN_RE["s"] = re.compile(r"(?<![A-Za-z])(\d+(?:\.\d+)?)\s+s(?![A-Za-zΩ])")
_NUM_UNIT_HI_RE = {
    sym: re.compile(rf"(?<![A-Za-z])(\d+(?:\.\d+)?)\s*{re.escape(sym)}(?![A-Za-zΩ])")
    for sym, _ in _UNIT_PATTERNS_HI
}
_NUM_UNIT_HI_RE["s"] = re.compile(r"(?<![A-Za-z])(\d+(?:\.\d+)?)\s+s(?![A-Za-zΩ])")
_STANDALONE_OHM_RE = re.compile(r"Ω")
_STANDALONE_K_OHM_RE = re.compile(r"\bkΩ\b")
_STANDALONE_M_OHM_RE = re.compile(r"\bMΩ\b")
_STANDALONE_MILLI_OHM_RE = re.compile(r"\bmΩ\b")


@dataclass(frozen=True)
class SentenceChunk:
    """One individually synthesized speech unit with an explicit trailing pause."""

    index: int
    text: str
    display_text: str
    pause_after_ms: int
    terminator: str = ""


def _normalize_lang(lang: str | None) -> str:
    if not lang:
        return "en"
    prefix = lang.strip().lower().split("-")[0].split("_")[0]
    return prefix if prefix in _SUPPORTED_LANGS else "en"


def clean_pdf_artifacts(text: str) -> str:
    """Remove PDF line-wrap hyphens, markdown noise, bullets, and stray whitespace."""
    if not text:
        return ""

    out = text.replace("\r\n", "\n").replace("\r", "\n")
    out = out.replace("\u00a0", " ").replace("\u200b", "").replace("\ufeff", "")
    # De-hyphenate words split across PDF lines (e.g. "resis-\ntance" -> "resistance").
    out = _DEHYPHEN_RE.sub(r"\1\2", out)
    # Strip markdown heading markers and repeated emphasis tokens.
    out = _MD_HEADING_RE.sub("", out)
    out = _BULLET_LINE_RE.sub("", out)
    out = _MARKDOWN_EMPH_RE.sub("", out)
    # Remove trailing/leading spaces per line while preserving paragraph breaks.
    lines = [_MULTI_SPACE_RE.sub(" ", line).strip() for line in out.split("\n")]
    out = "\n".join(lines)
    out = _MULTI_NL_RE.sub("\n\n", out)
    return out.strip()


def _is_singular(num_str: str) -> bool:
    try:
        return float(num_str) == 1.0
    except ValueError:
        return False


def _humanize_units_and_symbols(text: str, lang: str) -> str:
    out = _expand_keyboard_shortcuts(text, lang)
    rate_table = _RATE_UNITS_HI if lang == "hi" else _RATE_UNITS_EN
    for pattern, replacement in rate_table:
        out = re.sub(pattern, replacement, out)

    if lang == "hi":
        for sym, spoken in _UNIT_PATTERNS_HI:
            regex = _NUM_UNIT_HI_RE[sym]
            out = regex.sub(lambda m, word=spoken: f"{m.group(1)} {word}", out)
        # Standalone ohm symbols not preceded by a digit.
        out = _STANDALONE_K_OHM_RE.sub("किलो ओम", out)
        out = _STANDALONE_M_OHM_RE.sub("मेगा ओम", out)
        out = _STANDALONE_MILLI_OHM_RE.sub("मिली ओम", out)
        out = _STANDALONE_OHM_RE.sub(" ओम ", out)
        # Symbolic ratios like V/I -> V बटा I (skip English slash phrases like and/or, series/parallel).
        out = _RATIO_RE.sub(lambda m: _format_ratio_match(m, is_hi=True), out)
        for sym, spoken in _SYMBOLS_HI:
            if sym in out:
                out = out.replace(sym, spoken)
    else:
        for sym, plural, singular in _UNIT_PATTERNS_EN:
            regex = _NUM_UNIT_EN_RE[sym]
            out = regex.sub(
                lambda m, pl=plural, sg=singular: (
                    f"{m.group(1)} {sg if _is_singular(m.group(1)) else pl}"
                ),
                out,
            )
        out = _STANDALONE_K_OHM_RE.sub("kilo ohms", out)
        out = _STANDALONE_M_OHM_RE.sub("mega ohms", out)
        out = _STANDALONE_MILLI_OHM_RE.sub("milli ohms", out)
        out = _STANDALONE_OHM_RE.sub(" ohms ", out)
        out = _RATIO_RE.sub(lambda m: _format_ratio_match(m, is_hi=False), out)
        for sym, spoken in _SYMBOLS_EN:
            if sym in out:
                out = out.replace(sym, spoken)

    return out


# Historical decade & year normalization (spoken text only; screen text stays exact).
_ONES = (
    "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
    "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
    "seventeen", "eighteen", "nineteen",
)
_TENS = (
    "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
)

# Decade / range patterns: "mid-1800s", "early 1900s", "1800s", "1990s", "2000s"
_DECADE_PREFIX_RE = re.compile(
    r"\b(early|mid|late)[-\s]+(1[0-9]{3}|20[0-9]{2})s\b",
    re.IGNORECASE,
)
_DECADE_RE = re.compile(r"(?<![A-Za-z0-9.,])(1[0-9]{3}|20[0-9]{2})s\b")
# Standalone 4-digit years in typical historical/modern textbook contexts (avoid "1500 W", "2000 m", "1,800")
_CONTEXT_YEAR_RE = re.compile(
    r"\b(in|by|from|since|around|circa|until|till|before|after|year|of|during|between|and|to)\s+"
    r"(1[0-9]{3}|20[0-9]{2})(?![A-Za-z0-9.,])",
    re.IGNORECASE,
)


def _two_digit_words(n: int) -> str:
    if n < 20:
        return _ONES[n]
    t, o = divmod(n, 10)
    return f"{_TENS[t]} {_ONES[o]}".strip()


def _decade_to_words(year: int) -> str:
    century, rem = divmod(year, 100)
    if rem == 0:
        if year == 2000:
            return "two thousands"
        return f"{_two_digit_words(century)} hundreds"
    plural_map = {
        10: "tens", 20: "twenties", 30: "thirties", 40: "forties",
        50: "fifties", 60: "sixties", 70: "seventies", 80: "eighties", 90: "nineties",
    }
    if rem in plural_map:
        prefix = "twenty" if century == 20 else _two_digit_words(century)
        return f"{prefix} {plural_map[rem]}"
    return f"{year}s"


def _year_to_words(year: int) -> str:
    century, rem = divmod(year, 100)
    if year == 2000:
        return "two thousand"
    if 2001 <= year <= 2009:
        return f"two thousand {_ONES[rem]}"
    if rem == 0:
        return f"{_two_digit_words(century)} hundred"
    if rem < 10:
        return f"{_two_digit_words(century)} oh {_ONES[rem]}"
    return f"{_two_digit_words(century)} {_two_digit_words(rem)}"


_KEEP_ACRONYMS = frozenset({
    "AC", "DC", "LED", "LCD", "EMF", "RMS", "LHS", "RHS",
    "DNA", "RNA", "ATP", "ADP", "NADP", "NCERT", "CBSE",
    "SI", "UV", "IR", "LASER", "RADAR", "SONAR", "SCERT",
})
_ALL_CAPS_WORD_RE = re.compile(r"\b[A-Z]{2,}(?:'[A-Z]+)?\b")
_ALL_CAPS_HEADING_RE = re.compile(r"^[^a-z]*[A-Z]{3,}[^a-z]*$")


def _normalize_all_caps_for_speech_en(text: str) -> str:
    """Lowercase ALL-CAPS headings/words for speech so neural TTS never mis-stresses or spells them."""
    out_lines: list[str] = []
    for line in text.split("\n"):
        if _ALL_CAPS_HEADING_RE.match(line):
            def _fix_word(m: re.Match[str]) -> str:
                word = m.group(0)
                base = word.split("'")[0]
                if base in _KEEP_ACRONYMS or len(base) <= 2 and base in {"OH", "SI", "DC", "AC", "UV", "IR"}:
                    return word
                return word.lower()
            line = _ALL_CAPS_WORD_RE.sub(_fix_word, line)
        else:
            def _fix_inline(m: re.Match[str]) -> str:
                word = m.group(0)
                base = word.split("'")[0]
                if base in _KEEP_ACRONYMS or len(base) < 4:
                    return word
                return word.lower()
            line = _ALL_CAPS_WORD_RE.sub(_fix_inline, line)
        out_lines.append(line)
    return "\n".join(out_lines)


def _expand_years_and_pronunciations_en(text: str) -> str:
    out = _normalize_all_caps_for_speech_en(text)
    out = _DECADE_PREFIX_RE.sub(
        lambda m: f"{m.group(1)} {_decade_to_words(int(m.group(2)))}",
        out,
    )
    out = _DECADE_RE.sub(lambda m: _decade_to_words(int(m.group(1))), out)
    out = _CONTEXT_YEAR_RE.sub(
        lambda m: f"{m.group(1)} {_year_to_words(int(m.group(2)))}",
        out,
    )
    return out


def _expand_abbreviations(text: str, lang: str) -> str:
    out = text
    table = _ABBREVIATIONS_HI if lang == "hi" else _ABBREVIATIONS_EN
    for pattern, replacement in table:
        out = re.sub(pattern, replacement, out, flags=re.IGNORECASE)
    return out


def humanize_for_speech(text: str, lang: str = "en") -> str:
    """Clean PDF artifacts and expand abbreviations, units, and STEM symbols for natural speech."""
    cleaned = clean_pdf_artifacts(text)
    if not cleaned:
        return ""

    norm_lang = _normalize_lang(lang)
    if norm_lang in _REGIONAL_INDIC_LANGS:
        # Preserve native regional Indic text without forcing English unit/abbreviation expansions.
        out = cleaned
    else:
        # Process units/symbols first (so "1.5 V" and "Ω" expand cleanly before trailing punctuation polish).
        out = _humanize_units_and_symbols(cleaned, norm_lang)
        out = _expand_abbreviations(out, norm_lang)
        if norm_lang == "en":
            out = _expand_years_and_pronunciations_en(out)
    # Collapse horizontal spaces per line and tidy punctuation spacing.
    lines = []
    for line in out.split("\n"):
        line = _MULTI_SPACE_RE.sub(" ", line).strip()
        line = _SPACE_BEFORE_PUNCT_RE.sub(r"\1", line)
        line = _DUP_PUNCT_RE.sub(r"\1", line)
        # Avoid double comma like "for example,,"
        line = re.sub(r",\s*,+", ",", line)
        lines.append(line)
    out = "\n".join(lines)
    out = _MULTI_NL_RE.sub("\n\n", out)
    return out.strip()


def _protect_dots(text: str) -> str:
    out = text
    for pat in _PROTECT_DOT_PATTERNS:
        out = pat.sub(lambda m: m.group(0).replace(".", _DOT_SENTINEL), out)
    return out


def _restore_dots(text: str) -> str:
    return text.replace(_DOT_SENTINEL, ".")


def _looks_like_heading(line: str) -> bool:
    """Heuristic for short standalone textbook headings (e.g., '11.4 OHM'S LAW', 'Activity 11.1')."""
    if not line or len(line) > 72:
        return False
    if _TERMINAL_RE.search(line):
        return False
    words = line.split()
    return 1 <= len(words) <= 10


def split_into_sentences(text: str, lang: str = "en") -> list[SentenceChunk]:
    """Split text into sentence-level chunks with natural trailing pause durations.

    Protects abbreviations (Fig., Dr., Mr., e.g., i.e., S. No.) and decimals (11.2, 1.5, 3.14).
    Splits on '.', '!', '?', Hindi danda '।' / '॥', and line/paragraph breaks.
    """
    cleaned = clean_pdf_artifacts(text)
    if not cleaned:
        return []

    norm_lang = _normalize_lang(lang)
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n+", cleaned) if p.strip()]
    chunks: list[SentenceChunk] = []

    for p_idx, paragraph in enumerate(paragraphs):
        is_last_para = p_idx == len(paragraphs) - 1
        lines = [ln.strip() for ln in paragraph.split("\n") if ln.strip()]

        for l_idx, line in enumerate(lines):
            is_last_line_in_para = l_idx == len(lines) - 1
            protected = _protect_dots(line)
            parts = [part.strip() for part in _SENT_SPLIT_RE.split(protected) if part.strip()]

            for s_idx, raw_part in enumerate(parts):
                display_sentence = _restore_dots(raw_part).strip()
                spoken_sentence = humanize_for_speech(display_sentence, lang=norm_lang)
                # Skip empty or punctuation-only fragments.
                if not spoken_sentence or not any(ch.isalnum() for ch in spoken_sentence):
                    continue

                match = _TERMINAL_RE.search(display_sentence)
                terminator = match.group(1) if match else ""
                is_last_in_line = s_idx == len(parts) - 1

                if is_last_in_line and is_last_line_in_para and not is_last_para:
                    pause_ms = PAUSE_PARAGRAPH_MS
                    if not terminator:
                        terminator = "\n\n"
                elif is_last_in_line and _looks_like_heading(display_sentence) and (
                    not is_last_line_in_para or not is_last_para
                ):
                    pause_ms = PAUSE_PARAGRAPH_MS
                    if not terminator:
                        terminator = "\n"
                elif terminator.endswith((":", ";")):
                    pause_ms = PAUSE_CLAUSE_MS
                elif terminator and any(c in terminator for c in ".!?।॥"):
                    pause_ms = PAUSE_SENTENCE_MS
                elif is_last_in_line and not is_last_line_in_para:
                    pause_ms = PAUSE_PARAGRAPH_MS if _looks_like_heading(display_sentence) else PAUSE_SENTENCE_MS
                    if not terminator:
                        terminator = "\n"
                else:
                    pause_ms = PAUSE_SENTENCE_MS

                chunks.append(
                    SentenceChunk(
                        index=len(chunks),
                        text=spoken_sentence,
                        display_text=display_sentence,
                        pause_after_ms=pause_ms,
                        terminator=terminator,
                    )
                )

    return chunks
