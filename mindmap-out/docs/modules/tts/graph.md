# 07 · Tts — Symbol Callers & Dependency Graph

## Key symbols & callers

### `api/app/tts/engine.py`
- **`WordTiming`** *(class, L338)* — Called by (7): `api/app/tts/engine.py:819` (_load_cached_result), `api/app/tts/engine.py:878` (_synthesize_and_stitch_chunks), `api/app/tts/engine.py:1030` (_synthesize_paragraph_prosody_pcm), `api/app/tts/engine.py:1186` (_proportional_word_timings), `api/app/tts/engine.py:1307` (_synthesize_kokoro_block_sync), `api/app/tts/engine.py:1522` (_synthesize_orpheus_block_async) *(+1 more)*
- **`SentenceTiming`** *(class, L353)* — Called by (7): `api/app/tts/engine.py:818` (_load_cached_result), `api/app/tts/engine.py:889` (_synthesize_and_stitch_chunks), `api/app/tts/engine.py:1041` (_synthesize_paragraph_prosody_pcm), `api/app/tts/engine.py:1197` (_proportional_word_timings), `api/app/tts/engine.py:1278` (_synthesize_kokoro_block_sync), `api/app/tts/engine.py:1532` (_synthesize_orpheus_block_async) *(+1 more)*
- **`TtsResult`** *(class, L368)* — Called by (3): `api/app/tts/engine.py:820` (_load_cached_result), `api/app/tts/engine.py:1785` (_synthesize_speech_uncached_async), `tests/test_schemas_and_api.py:414` (test_tts_and_samples_endpoints)
- **`_normalize_lang`** *(function, L401)* — Called by (17): `api/app/tts/engine.py:486` (_pick_candidate_voice), `api/app/tts/engine.py:1812` (synthesize_speech_async), `api/app/tts/humanizer.py:462` (humanize_for_speech), `api/app/tts/humanizer.py:513` (split_into_sentences), `api/app/tutor/companion.py:146` (ask_page_async), `api/app/tutor/companion.py:263` (generate_quiz_async) *(+11 more)*
- **`_clamp_rate`** *(function, L409)* — Called by (2): `api/app/tts/engine.py:414` (_format_edge_rate), `api/app/tts/engine.py:1813` (synthesize_speech_async)
- **`_format_edge_rate`** *(function, L413)* — Called by (1): `api/app/tts/engine.py:1746` (_synthesize_speech_uncached_async)
- **`is_kokoro_runtime_ready`** *(function, L418)* — Called by (2): `api/app/main.py:221` (health_check), `api/app/tts/engine.py:448` (get_effective_tts_provider)
- **`get_effective_tts_provider`** *(function, L432)* — Called by (3): `api/app/main.py:220` (health_check), `api/app/tts/engine.py:469` (list_supported_voices), `api/app/tts/engine.py:487` (_pick_candidate_voice)
- **`_default_voice_for_provider`** *(function, L451)* — Called by (2): `api/app/tts/engine.py:476` (list_supported_voices), `api/app/tts/engine.py:492` (_pick_candidate_voice)
- **`list_supported_voices`** *(function, L467)* — Called by (5): `api/app/main.py:434` (list_tts_voices_endpoint), `tests/test_tts.py:196` (test_list_supported_voices_returns_curated_en_and_hi_voices), `tests/test_tts.py:211` (test_list_supported_voices_returns_curated_en_and_hi_voices), `tests/test_tts.py:528` (test_regional_indian_languages_normalize_and_resolve_defaults), `tests/test_tts.py:543` (test_groq_preferred_provider_selects_orpheus_and_edge)
- **`_pick_candidate_voice`** *(function, L481)* — Called by (6): `api/app/tts/engine.py:497` (resolve_voice), `api/app/tts/engine.py:513` (resolve_voice_async), `api/app/tts/engine.py:1814` (synthesize_speech_async), `tests/test_tts.py:540` (test_groq_preferred_provider_selects_orpheus_and_edge), `tests/test_tts.py:541` (test_groq_preferred_provider_selects_orpheus_and_edge), `tests/test_tts.py:542` (test_groq_preferred_provider_selects_orpheus_and_edge)
- **`_compute_cache_key`** *(function, L530)* — Called by (5): `api/app/tts/engine.py:1741` (_synthesize_speech_uncached_async), `api/app/tts/engine.py:1769` (_synthesize_speech_uncached_async), `api/app/tts/engine.py:1818` (synthesize_speech_async), `api/app/tts/engine.py:1824` (synthesize_speech_async), `api/app/tutor/narrator.py:938` (narrate_block_async)

### `api/app/tts/humanizer.py`
- **`_format_ratio_match`** *(function, L218)* — Called by (2): `api/app/tts/humanizer.py:316` (_humanize_units_and_symbols), `api/app/tts/humanizer.py:333` (_humanize_units_and_symbols)
- **`SentenceChunk`** *(class, L257)* — Called by (1): `api/app/tts/humanizer.py:559` (split_into_sentences)
- **`_normalize_lang`** *(function, L267)* — Called by (17): `api/app/tts/engine.py:486` (_pick_candidate_voice), `api/app/tts/engine.py:1812` (synthesize_speech_async), `api/app/tts/humanizer.py:462` (humanize_for_speech), `api/app/tts/humanizer.py:513` (split_into_sentences), `api/app/tutor/companion.py:146` (ask_page_async), `api/app/tutor/companion.py:263` (generate_quiz_async) *(+11 more)*
- **`clean_pdf_artifacts`** *(function, L273)* — Called by (2): `api/app/tts/humanizer.py:458` (humanize_for_speech), `api/app/tts/humanizer.py:509` (split_into_sentences)
- **`_is_singular`** *(function, L293)* — Called by (1): `api/app/tts/humanizer.py:325` (_humanize_units_and_symbols)
- **`_humanize_units_and_symbols`** *(function, L300)* — Called by (1): `api/app/tts/humanizer.py:464` (humanize_for_speech)
- **`_two_digit_words`** *(function, L365)* — Called by (5): `api/app/tts/humanizer.py:377` (_decade_to_words), `api/app/tts/humanizer.py:383` (_decade_to_words), `api/app/tts/humanizer.py:395` (_year_to_words), `api/app/tts/humanizer.py:397` (_year_to_words), `api/app/tts/humanizer.py:398` (_year_to_words)
- **`_decade_to_words`** *(function, L372)* — Called by (2): `api/app/tts/humanizer.py:437` (_expand_years_and_pronunciations_en), `api/app/tts/humanizer.py:440` (_expand_years_and_pronunciations_en)
- **`_year_to_words`** *(function, L388)* — Called by (1): `api/app/tts/humanizer.py:442` (_expand_years_and_pronunciations_en)
- **`_normalize_all_caps_for_speech_en`** *(function, L410)* — Called by (1): `api/app/tts/humanizer.py:435` (_expand_years_and_pronunciations_en)
- **`_expand_years_and_pronunciations_en`** *(function, L434)* — Called by (1): `api/app/tts/humanizer.py:467` (humanize_for_speech)
- **`_expand_abbreviations`** *(function, L448)* — Called by (1): `api/app/tts/humanizer.py:465` (humanize_for_speech)

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `api/app/tts/engine.py` | `WordTiming`, `SentenceTiming`, `TtsResult`, `_normalize_lang`, `_clamp_rate`, `_format_edge_rate` | — |
| `api/app/tts/__init__.py` | — | — |
| `api/app/tts/humanizer.py` | `_format_ratio_match`, `SentenceChunk`, `_normalize_lang`, `clean_pdf_artifacts`, `_is_singular`, `_humanize_units_and_symbols` | — |
