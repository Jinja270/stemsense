# 02 · API — Symbol Callers & Dependency Graph

## Key symbols & callers

### `api/app/schemas.py`
- **`BlockType`** *(class, L10)* — Called by (0): —
- **`DiagramType`** *(class, L19)* — Called by (0): —
- **`EquationDomain`** *(class, L29)* — Called by (0): —
- **`ConfidenceLevel`** *(class, L39)* — Called by (0): —
- **`BBox`** *(class, L47)* — Called by (16): `api/app/ingest/cropper.py:500` (export_page_crops), `scripts/prepare_demo_page.py:100` (_find_line_bbox_px), `scripts/prepare_demo_page.py:109` (_union_bboxes), `scripts/prepare_demo_page.py:257` (build_p175), `scripts/prepare_demo_page.py:261` (build_p175), `scripts/prepare_demo_page.py:265` (build_p175) *(+10 more)*
- **`RegionCrop`** *(class, L74)* — Called by (10): `api/app/ingest/cropper.py:496` (export_page_crops), `scripts/prepare_demo_page.py:127` (_crop_with_url), `scripts/prepare_demo_page.py:150` (_synthetic_text_crop), `tests/test_extract.py:51` (_make_crop), `tests/test_schemas_and_api.py:77` (test_full_schema_roundtrip), `tests/test_schemas_and_api.py:210` (test_health_and_analyze_api_with_mocked_pipeline) *(+4 more)*
- **`DiagramNode`** *(class, L92)* — Called by (4): `tests/test_schemas_and_api.py:90` (test_full_schema_roundtrip), `tests/test_verify.py:261` (test_diagram_topological_and_plot_checks), `tests/test_verify.py:280` (test_diagram_topological_and_plot_checks), `tests/test_verify.py:341` (test_diagram_topological_and_plot_checks)
- **`DiagramEdge`** *(class, L101)* — Called by (6): `tests/test_schemas_and_api.py:91` (test_full_schema_roundtrip), `tests/test_verify.py:262` (test_diagram_topological_and_plot_checks), `tests/test_verify.py:281` (test_diagram_topological_and_plot_checks), `tests/test_verify.py:347` (test_diagram_topological_and_plot_checks), `tests/test_verify.py:348` (test_diagram_topological_and_plot_checks), `tests/test_verify.py:349` (test_diagram_topological_and_plot_checks)
- **`CircuitComponent`** *(class, L120)* — Called by (4): `tests/test_schemas_and_api.py:92` (test_full_schema_roundtrip), `tests/test_verify.py:301` (test_diagram_topological_and_plot_checks), `tests/test_verify.py:343` (test_diagram_topological_and_plot_checks), `tests/test_verify.py:344` (test_diagram_topological_and_plot_checks)
- **`CircuitConnection`** *(class, L129)* — Called by (2): `tests/test_schemas_and_api.py:93` (test_full_schema_roundtrip), `tests/test_verify.py:302` (test_diagram_topological_and_plot_checks)
- **`PlotAxis`** *(class, L147)* — Called by (2): `tests/test_schemas_and_api.py:94` (test_full_schema_roundtrip), `tests/test_verify.py:321` (test_diagram_topological_and_plot_checks)
- **`PlotCurve`** *(class, L158)* — Called by (1): `tests/test_schemas_and_api.py:95` (test_full_schema_roundtrip)

### `api/app/config.py`
- **`_default_temp_dir`** *(function, L14)* — Called by (3): `api/app/config.py:63` (Settings._coerce_empty_temp_dir), `api/app/config.py:67` (Settings._coerce_empty_temp_dir), `api/app/config.py:71` (Settings._coerce_empty_temp_dir)
- **`Settings`** *(class, L18)* — Called by (8): `api/app/config.py:86` (get_settings), `tests/test_groq_pool.py:28` (test_dedup_round_robin_and_per_model_cooldown), `tests/test_schemas_and_api.py:148` (test_settings_defaults), `tests/test_schemas_and_api.py:155` (test_settings_defaults), `tests/test_schemas_and_api.py:176` (test_cleanup_and_crop_path_security), `tests/test_schemas_and_api.py:189` (test_health_and_analyze_api_with_mocked_pipeline) *(+2 more)*
- **`get_settings`** *(function, L84)* — Called by (16): `api/app/config.py:89` (<module>), `api/app/groq_pool.py:95` (get_configured_keys), `api/app/pipeline.py:102` (delete_session), `api/app/pipeline.py:118` (resolve_crop_path), `api/app/pipeline.py:226` (analyze_document), `api/app/pipeline.py:307` (create_book_session) *(+10 more)*

### `api/app/groq_pool.py`
- **`mask_key`** *(function, L26)* — Called by (3): `api/app/groq_pool.py:128` (available_keys), `api/app/groq_pool.py:137` (mark_key_error), `tests/test_groq_pool.py:21` (test_mask_key_never_exposes_secret)
- **`parse_cooldown_seconds`** *(function, L34)* — Called by (4): `api/app/groq_pool.py:134` (mark_key_error), `tests/test_groq_pool.py:45` (test_dedup_round_robin_and_per_model_cooldown), `tests/test_groq_pool.py:59` (test_parse_retry_after_and_tpd_duration), `tests/test_groq_pool.py:63` (test_parse_retry_after_and_tpd_duration)
- **`is_pool_rotation_error`** *(function, L75)* — Called by (11): `api/app/main.py:642` (stt_transcribe_endpoint), `api/app/main.py:809` (dictate_math_endpoint), `api/app/extract/groq_client.py:340` (GroqClient.chat_vision_json), `api/app/extract/groq_client.py:482` (GroqClient.repair_json), `api/app/tts/engine.py:1417` (_synthesize_orpheus_block_async), `api/app/tts/engine.py:1490` (_synthesize_orpheus_block_async) *(+5 more)*
- **`get_configured_keys`** *(function, L93)* — Called by (6): `api/app/groq_pool.py:119` (available_keys), `api/app/main.py:612` (stt_transcribe_endpoint), `api/app/main.py:784` (dictate_math_endpoint), `api/app/tutor/narrator.py:965` (narrate_block_async), `api/app/tutor/narrator.py:1175` (narrate_page_async), `tests/test_groq_pool.py:33` (test_dedup_round_robin_and_per_model_cooldown)
- **`available_keys`** *(function, L117)* — Called by (15): `api/app/main.py:609` (stt_transcribe_endpoint), `api/app/main.py:784` (dictate_math_endpoint), `api/app/extract/groq_client.py:319` (GroqClient.chat_vision_json), `api/app/extract/groq_client.py:449` (GroqClient.repair_json), `api/app/tts/engine.py:1390` (_synthesize_orpheus_block_async), `api/app/tts/engine.py:1399` (_synthesize_orpheus_block_async) *(+9 more)*
- **`mark_key_error`** *(function, L132)* — Called by (11): `api/app/main.py:643` (stt_transcribe_endpoint), `api/app/main.py:810` (dictate_math_endpoint), `api/app/extract/groq_client.py:341` (GroqClient.chat_vision_json), `api/app/extract/groq_client.py:483` (GroqClient.repair_json), `api/app/tts/engine.py:1418` (_synthesize_orpheus_block_async), `api/app/tts/engine.py:1491` (_synthesize_orpheus_block_async) *(+5 more)*
- **`reset_pool_cooldowns`** *(function, L153)* — Called by (2): `tests/test_groq_pool.py:27` (test_dedup_round_robin_and_per_model_cooldown), `tests/test_groq_pool.py:54` (test_dedup_round_robin_and_per_model_cooldown)

### `api/app/main.py`
- **`TtsRequest`** *(class, L66)* — Called by (0): —
- **`TtsExportRequest`** *(class, L83)* — Called by (0): —
- **`DictateMathRequest`** *(class, L94)* — Called by (0): —
- **`_apply_pronunciation_map`** *(function, L101)* — Called by (2): `api/app/main.py:659` (synthesize_tts_endpoint), `api/app/main.py:730` (export_page_audio_endpoint)
- **`_fallback_spoken_to_latex`** *(function, L116)* — Called by (1): `api/app/main.py:781` (dictate_math_endpoint)
- **`TutorNarrateRequest`** *(class, L146)* — Called by (0): —
- **`TutorNarratePageRequest`** *(class, L159)* — Called by (0): —
- **`TutorAskRequest`** *(class, L167)* — Called by (0): —
- **`TutorQuizRequest`** *(class, L176)* — Called by (0): —

### `api/app/pipeline.py`
- **`_get_page_lock`** *(function, L37)* — Called by (2): `api/app/pipeline.py:390` (analyze_session_page), `api/app/pipeline.py:522` (schedule_session_page_prefetch)
- **`UnsupportedMediaTypeError`** *(class, L46)* — Called by (3): `api/app/pipeline.py:63` (validate_upload), `api/app/pipeline.py:67` (validate_upload), `api/app/pipeline.py:71` (validate_upload)
- **`SessionResourceNotFoundError`** *(class, L50)* — Called by (7): `api/app/pipeline.py:120` (resolve_crop_path), `api/app/pipeline.py:122` (resolve_crop_path), `api/app/pipeline.py:124` (resolve_crop_path), `api/app/pipeline.py:129` (resolve_crop_path), `api/app/pipeline.py:359` (get_book_session_meta), `api/app/pipeline.py:363` (get_book_session_meta) *(+1 more)*
- **`_maybe_await`** *(function, L54)* — Called by (7): `api/app/pipeline.py:253` (analyze_document), `api/app/pipeline.py:274` (analyze_document), `api/app/pipeline.py:275` (analyze_document), `api/app/pipeline.py:424` (analyze_session_page), `api/app/pipeline.py:444` (analyze_session_page), `api/app/pipeline.py:445` (analyze_session_page) *(+1 more)*
- **`validate_upload`** *(function, L60)* — Called by (2): `api/app/pipeline.py:227` (analyze_document), `api/app/pipeline.py:308` (create_book_session)
- **`cleanup_expired_sessions`** *(function, L75)* — Called by (3): `api/app/pipeline.py:231` (analyze_document), `api/app/pipeline.py:311` (create_book_session), `tests/test_schemas_and_api.py:168` (test_cleanup_and_crop_path_security)
- **`delete_session`** *(function, L100)* — Called by (1): `api/app/main.py:847` (cleanup_session_endpoint)
- **`resolve_crop_path`** *(function, L112)* — Called by (4): `api/app/main.py:830` (get_crop_image), `tests/test_schemas_and_api.py:177` (test_cleanup_and_crop_path_security), `tests/test_schemas_and_api.py:180` (test_cleanup_and_crop_path_security), `tests/test_schemas_and_api.py:183` (test_cleanup_and_crop_path_security)
- **`_populate_crop_metadata`** *(function, L135)* — Called by (2): `api/app/pipeline.py:277` (analyze_document), `api/app/pipeline.py:447` (analyze_session_page)
- **`_default_ingest_fn`** *(function, L168)* — Called by (2): `api/app/pipeline.py:239` (analyze_document), `api/app/pipeline.py:410` (analyze_session_page)
- **`_default_extract_fn`** *(function, L174)* — Called by (2): `api/app/pipeline.py:260` (analyze_document), `api/app/pipeline.py:428` (analyze_session_page)
- **`_default_groq_client`** *(function, L180)* — Called by (2): `api/app/pipeline.py:263` (analyze_document), `api/app/pipeline.py:431` (analyze_session_page)

### `api/app/routes_parity.py`
- **`_extract_bearer`** *(function, L49)* — Called by (2): `api/app/routes_parity.py:59` (_require_user), `api/app/routes_parity.py:330` (api_auth_logout)
- **`_require_user`** *(function, L58)* — Called by (9): `api/app/routes_parity.py:351` (api_storage_backup), `api/app/routes_parity.py:357` (api_auth_me), `api/app/routes_parity.py:362` (api_get_prefs), `api/app/routes_parity.py:368` (api_put_prefs), `api/app/routes_parity.py:377` (api_list_annotations), `api/app/routes_parity.py:386` (api_create_annotation) *(+3 more)*
- **`MathConvertRequest`** *(class, L69)* — Called by (0): —
- **`BrailleRouteRequest`** *(class, L75)* — Called by (0): —
- **`PasswordResetRequest`** *(class, L81)* — Called by (0): —
- **`PasswordResetConfirmRequest`** *(class, L85)* — Called by (0): —
- **`BrailleSendRequest`** *(class, L90)* — Called by (0): —
- **`BrfExportRequest`** *(class, L97)* — Called by (0): —
- **`TactileSvgRequest`** *(class, L105)* — Called by (0): —
- **`ImportUrlRequest`** *(class, L114)* — Called by (0): —
- **`ImportHtmlRequest`** *(class, L119)* — Called by (0): —
- **`AuthRegisterRequest`** *(class, L126)* — Called by (0): —

### `api/app/samples.py`
- **`NcertSample`** *(class, L12)* — Called by (5): `api/app/samples.py:26` (<module>), `api/app/samples.py:36` (<module>), `api/app/samples.py:46` (<module>), `api/app/samples.py:56` (<module>), `api/app/samples.py:66` (<module>)
- **`list_available_samples`** *(function, L81)* — Called by (1): `api/app/main.py:400` (list_samples_endpoint)
- **`load_sample_pdf_bytes`** *(function, L100)* — Called by (1): `api/app/main.py:412` (analyze_sample_endpoint)

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `api/app/schemas.py` | `BlockType`, `DiagramType`, `EquationDomain`, `ConfidenceLevel`, `BBox`, `RegionCrop` | — |
| `api/app/config.py` | `_default_temp_dir`, `Settings`, `get_settings` | — |
| `api/app/groq_pool.py` | `mask_key`, `parse_cooldown_seconds`, `is_pool_rotation_error`, `get_configured_keys`, `available_keys`, `mark_key_error` | — |
| `api/app/main.py` | `TtsRequest`, `TtsExportRequest`, `DictateMathRequest`, `_apply_pronunciation_map`, `_fallback_spoken_to_latex`, `TutorNarrateRequest` | — |
| `api/app/pipeline.py` | `_get_page_lock`, `UnsupportedMediaTypeError`, `SessionResourceNotFoundError`, `_maybe_await`, `validate_upload`, `cleanup_expired_sessions` | — |
| `api/app/routes_parity.py` | `_extract_bearer`, `_require_user`, `MathConvertRequest`, `BrailleRouteRequest`, `PasswordResetRequest`, `PasswordResetConfirmRequest` | — |
| `api/app/samples.py` | `NcertSample`, `list_available_samples`, `load_sample_pdf_bytes` | — |
| `api/app/__init__.py` | — | — |
