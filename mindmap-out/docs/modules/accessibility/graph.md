# 03 · Accessibility — Symbol Callers & Dependency Graph

## Key symbols & callers

### `api/app/accessibility/math_braille.py`
- **`unicode_braille_to_brf`** *(function, L14)* — Called by (7): `api/app/accessibility/braille_display.py:191` (translate_text_braille), `api/app/accessibility/braille_display.py:194` (translate_text_braille), `api/app/accessibility/braille_display.py:196` (translate_text_braille), `api/app/accessibility/math_braille.py:802` (convert_latex_accessible), `api/app/accessibility/math_braille.py:804` (convert_latex_accessible), `api/app/accessibility/tactile_svg.py:155` (generate_bana_tactile_svg) *(+1 more)*
- **`_cells`** *(function, L32)* — Called by (20): `api/app/accessibility/math_braille.py:125` (<module>), `api/app/accessibility/math_braille.py:126` (<module>), `api/app/accessibility/math_braille.py:127` (<module>), `api/app/accessibility/math_braille.py:128` (<module>), `api/app/accessibility/math_braille.py:129` (<module>), `api/app/accessibility/math_braille.py:130` (<module>) *(+14 more)*
- **`text_to_grade1_braille`** *(function, L154)* — Called by (14): `api/app/accessibility/braille_display.py:84` (_grade2_contract_ueb), `api/app/accessibility/braille_display.py:90` (_grade2_contract_ueb), `api/app/accessibility/braille_display.py:109` (_grade2_contract_ueb), `api/app/accessibility/braille_display.py:111` (_grade2_contract_ueb), `api/app/accessibility/braille_display.py:167` (text_to_bharati_braille), `api/app/accessibility/braille_display.py:185` (translate_text_braille) *(+8 more)*
- **`MathNode`** *(class, L208)* — Called by (32): `api/app/accessibility/math_braille.py:259` (_parse_matrix), `api/app/accessibility/math_braille.py:263` (_parse_matrix), `api/app/accessibility/math_braille.py:264` (_parse_matrix), `api/app/accessibility/math_braille.py:270` (_parse_matrix), `api/app/accessibility/math_braille.py:271` (_parse_matrix), `api/app/accessibility/math_braille.py:272` (_parse_matrix) *(+26 more)*
- **`_LatexTokenizer`** *(class, L217)* — Called by (1): `api/app/accessibility/math_braille.py:416` (parse_latex)
- **`_parse_group`** *(function, L240)* — Called by (5): `api/app/accessibility/math_braille.py:292` (_parse_atom), `api/app/accessibility/math_braille.py:293` (_parse_atom), `api/app/accessibility/math_braille.py:301` (_parse_atom), `api/app/accessibility/math_braille.py:307` (_parse_atom), `api/app/accessibility/math_braille.py:396` (_parse_row)
- **`_parse_matrix`** *(function, L248)* — Called by (1): `api/app/accessibility/math_braille.py:282` (_parse_atom)
- **`_parse_atom`** *(function, L275)* — Called by (3): `api/app/accessibility/math_braille.py:245` (_parse_group), `api/app/accessibility/math_braille.py:268` (_parse_matrix), `api/app/accessibility/math_braille.py:389` (_parse_row)
- **`_parse_row`** *(function, L381)* — Called by (6): `api/app/accessibility/math_braille.py:244` (_parse_group), `api/app/accessibility/math_braille.py:300` (_parse_atom), `api/app/accessibility/math_braille.py:350` (_parse_atom), `api/app/accessibility/math_braille.py:353` (_parse_atom), `api/app/accessibility/math_braille.py:357` (_parse_atom), `api/app/accessibility/math_braille.py:417` (parse_latex)
- **`parse_latex`** *(function, L414)* — Called by (1): `api/app/accessibility/math_braille.py:791` (convert_latex_accessible)
- **`_to_mathml`** *(function, L420)* — Called by (13): `api/app/accessibility/math_braille.py:423` (_to_mathml), `api/app/accessibility/math_braille.py:440` (_to_mathml), `api/app/accessibility/math_braille.py:443` (_to_mathml), `api/app/accessibility/math_braille.py:444` (_to_mathml), `api/app/accessibility/math_braille.py:446` (_to_mathml), `api/app/accessibility/math_braille.py:448` (_to_mathml) *(+7 more)*
- **`_to_nemeth`** *(function, L480)* — Called by (13): `api/app/accessibility/math_braille.py:487` (_to_nemeth), `api/app/accessibility/math_braille.py:513` (_to_nemeth), `api/app/accessibility/math_braille.py:516` (_to_nemeth), `api/app/accessibility/math_braille.py:517` (_to_nemeth), `api/app/accessibility/math_braille.py:519` (_to_nemeth), `api/app/accessibility/math_braille.py:521` (_to_nemeth) *(+7 more)*

### `api/app/accessibility/braille_display.py`
- **`_detect_liblouis`** *(function, L16)* — Called by (1): `api/app/accessibility/braille_display.py:27` (probe_brltty)
- **`probe_brltty`** *(function, L25)* — Called by (2): `api/app/routes_parity.py:188` (api_braille_display_status), `api/app/accessibility/braille_display.py:249` (send_to_brltty)
- **`_grade2_contract_ueb`** *(function, L59)* — Called by (2): `api/app/accessibility/braille_display.py:185` (translate_text_braille), `api/app/accessibility/braille_display.py:193` (translate_text_braille)
- **`_has_devanagari`** *(function, L154)* — Called by (1): `api/app/accessibility/braille_display.py:173` (translate_text_braille)
- **`text_to_bharati_braille`** *(function, L158)* — Called by (3): `api/app/accessibility/braille_display.py:181` (translate_text_braille), `api/app/accessibility/braille_display.py:190` (translate_text_braille), `api/app/accessibility/tactile_svg.py:16` (_to_tactile_braille)
- **`translate_text_braille`** *(function, L171)* — Called by (5): `api/app/accessibility/braille_display.py:225` (format_braille_cells), `api/app/accessibility/braille_display.py:271` (format_brf_document), `api/app/accessibility/braille_display.py:278` (format_brf_document), `tests/test_parity_features.py:234` (test_depth_upgrades_hindi_math_grade2_trace_reset_backup), `tests/test_parity_features.py:235` (test_depth_upgrades_hindi_math_grade2_trace_reset_backup)
- **`map_cursor_routing_key`** *(function, L199)* — Called by (2): `api/app/routes_parity.py:180` (api_braille_route), `tests/test_parity_features.py:237` (test_depth_upgrades_hindi_math_grade2_trace_reset_backup)
- **`format_braille_cells`** *(function, L223)* — Called by (3): `api/app/routes_parity.py:197` (api_braille_display_send), `api/app/accessibility/braille_display.py:248` (send_to_brltty), `tests/test_parity_features.py:116` (test_braille_display_and_brf_pagination)
- **`send_to_brltty`** *(function, L246)* — Called by (1): `api/app/routes_parity.py:194` (api_braille_display_send)
- **`format_brf_document`** *(function, L268)* — Called by (2): `api/app/routes_parity.py:203` (api_export_brf), `tests/test_parity_features.py:121` (test_braille_display_and_brf_pagination)
- **`_wrap_brf`** *(function, L289)* — Called by (2): `api/app/accessibility/braille_display.py:272` (format_brf_document), `api/app/accessibility/braille_display.py:279` (format_brf_document)

### `api/app/accessibility/tactile_svg.py`
- **`_to_tactile_braille`** *(function, L14)* — Called by (2): `api/app/accessibility/tactile_svg.py:132` (generate_bana_tactile_svg), `api/app/accessibility/tactile_svg.py:147` (generate_bana_tactile_svg)
- **`_resolve_label_collisions`** *(function, L32)* — Called by (1): `api/app/accessibility/tactile_svg.py:169` (generate_bana_tactile_svg)
- **`_trace_image_to_tactile_paths`** *(function, L53)* — Called by (1): `api/app/accessibility/tactile_svg.py:215` (generate_bana_tactile_svg)
- **`generate_bana_tactile_svg`** *(function, L112)* — Called by (3): `api/app/routes_parity.py:226` (api_tactile_svg), `tests/test_parity_features.py:127` (test_bana_tactile_svg_generator), `tests/test_parity_features.py:246` (test_depth_upgrades_hindi_math_grade2_trace_reset_backup)

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `api/app/accessibility/math_braille.py` | `unicode_braille_to_brf`, `brf_to_unicode_braille`, `_cells`, `text_to_grade1_braille`, `MathNode`, `_LatexTokenizer` | — |
| `api/app/accessibility/braille_display.py` | `_detect_liblouis`, `probe_brltty`, `_grade2_contract_ueb`, `_find_brlapi_key`, `_has_devanagari`, `text_to_bharati_braille` | — |
| `api/app/accessibility/tactile_svg.py` | `_to_tactile_braille`, `_resolve_label_collisions`, `_trace_image_to_tactile_paths`, `generate_bana_tactile_svg` | — |
| `api/app/accessibility/__init__.py` | — | — |
