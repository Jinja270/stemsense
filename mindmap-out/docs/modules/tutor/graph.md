# 08 · Tutor — Symbol Callers & Dependency Graph

## Key symbols & callers

### `api/app/tutor/companion.py`
- **`_AskPayload`** *(class, L22)* — Called by (0): —
- **`QuizQuestion`** *(class, L27)* — Called by (0): —
- **`_QuizPayload`** *(class, L36)* — Called by (0): —
- **`AskResult`** *(class, L41)* — Called by (4): `api/app/tutor/companion.py:158` (ask_page_async), `api/app/tutor/companion.py:223` (ask_page_async), `api/app/tutor/companion.py:244` (ask_page_async), `tests/test_tutor.py:324` (test_ask_page_and_generate_quiz_helpers_and_endpoints)
- **`QuizResult`** *(class, L59)* — Called by (4): `api/app/tutor/companion.py:270` (generate_quiz_async), `api/app/tutor/companion.py:338` (generate_quiz_async), `api/app/tutor/companion.py:353` (generate_quiz_async), `tests/test_tutor.py:327` (test_ask_page_and_generate_quiz_helpers_and_endpoints)
- **`_normalize_lang`** *(function, L88)* — Called by (17): `api/app/tts/engine.py:486` (_pick_candidate_voice), `api/app/tts/engine.py:1812` (synthesize_speech_async), `api/app/tts/humanizer.py:462` (humanize_for_speech), `api/app/tts/humanizer.py:513` (split_into_sentences), `api/app/tutor/companion.py:146` (ask_page_async), `api/app/tutor/companion.py:263` (generate_quiz_async) *(+11 more)*
- **`_clean_spoken`** *(function, L94)* — Called by (5): `api/app/tutor/companion.py:220` (ask_page_async), `api/app/tutor/companion.py:225` (ask_page_async), `api/app/tutor/companion.py:324` (generate_quiz_async), `api/app/tutor/companion.py:330` (generate_quiz_async), `api/app/tutor/companion.py:333` (generate_quiz_async)
- **`_extract_json`** *(function, L106)* — Called by (2): `api/app/tutor/companion.py:219` (ask_page_async), `api/app/tutor/companion.py:321` (generate_quiz_async)
- **`ask_page_async`** *(function, L130)* — Called by (1): `tests/test_tutor.py:286` (test_ask_page_and_generate_quiz_helpers_and_endpoints)
- **`generate_quiz_async`** *(function, L247)* — Called by (1): `tests/test_tutor.py:311` (test_ask_page_and_generate_quiz_helpers_and_endpoints)

### `api/app/tutor/narrator.py`
- **`NarrationGlossaryItem`** *(class, L58)* — Called by (0): —
- **`TourStep`** *(class, L65)* — Called by (0): —
- **`_TutorPayload`** *(class, L72)* — Called by (0): —
- **`NarrationResult`** *(class, L80)* — Called by (10): `api/app/tutor/narrator.py:208` (_make_heading_result), `api/app/tutor/narrator.py:549` (_read_cache), `api/app/tutor/narrator.py:627` (_read_page_cache), `api/app/tutor/narrator.py:917` (narrate_block_async), `api/app/tutor/narrator.py:968` (narrate_block_async), `api/app/tutor/narrator.py:1043` (narrate_block_async) *(+4 more)*
- **`_normalize_lang`** *(function, L125)* — Called by (17): `api/app/tts/engine.py:486` (_pick_candidate_voice), `api/app/tts/engine.py:1812` (synthesize_speech_async), `api/app/tts/humanizer.py:462` (humanize_for_speech), `api/app/tts/humanizer.py:513` (split_into_sentences), `api/app/tutor/companion.py:146` (ask_page_async), `api/app/tutor/companion.py:263` (generate_quiz_async) *(+11 more)*
- **`_normalize_style`** *(function, L131)* — Called by (2): `api/app/tutor/narrator.py:915` (narrate_block_async), `api/app/tutor/narrator.py:1109` (narrate_page_async)
- **`is_skippable_block`** *(function, L145)* — Called by (5): `api/app/tutor/narrator.py:916` (narrate_block_async), `api/app/tutor/narrator.py:1124` (narrate_page_async), `tests/test_tutor.py:242` (test_skips_missing_extraction_and_decorative_header_logos), `tests/test_tutor.py:243` (test_skips_missing_extraction_and_decorative_header_logos), `tests/test_tutor.py:244` (test_skips_missing_extraction_and_decorative_header_logos)
- **`_get_heading_text`** *(function, L177)* — Called by (2): `api/app/tutor/narrator.py:191` (_is_short_heading), `api/app/tutor/narrator.py:203` (_make_heading_result)
- **`_is_short_heading`** *(function, L187)* — Called by (2): `api/app/tutor/narrator.py:929` (narrate_block_async), `api/app/tutor/narrator.py:1139` (narrate_page_async)
- **`_make_heading_result`** *(function, L202)* — Called by (2): `api/app/tutor/narrator.py:930` (narrate_block_async), `api/app/tutor/narrator.py:1140` (narrate_page_async)
- **`_clean_spoken_text`** *(function, L222)* — Called by (21): `api/app/tutor/narrator.py:203` (_make_heading_result), `api/app/tutor/narrator.py:286` (_make_fallback_text), `api/app/tutor/narrator.py:288` (_make_fallback_text), `api/app/tutor/narrator.py:315` (_make_fallback_text), `api/app/tutor/narrator.py:320` (_make_fallback_text), `api/app/tutor/narrator.py:326` (_make_fallback_text) *(+15 more)*
- **`_extract_json_object`** *(function, L235)* — Called by (2): `api/app/tutor/narrator.py:1024` (narrate_block_async), `api/app/tutor/narrator.py:1216` (narrate_page_async)

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `api/app/tutor/__init__.py` | — | — |
| `api/app/tutor/companion.py` | `_AskPayload`, `QuizQuestion`, `_QuizPayload`, `AskResult`, `QuizResult`, `_normalize_lang` | — |
| `api/app/tutor/narrator.py` | `NarrationGlossaryItem`, `TourStep`, `_TutorPayload`, `NarrationResult`, `_normalize_lang`, `_normalize_style` | — |
