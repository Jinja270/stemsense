# Ghci

88 files · 891 symbols · 12 modules

## Project Root
1 file · 8 symbols
- launch_stemsense.py
  launch_stemsense.py · 215 lines
  > Standalone desktop launcher for STEMSense (FastAPI :8000 + Next.js :3000).
  - find_chromium_browser()
    > Discover a Chromium browser executable for borderless --app window mode.
  - main()
    > function · line 133
  - _configure_logging()
    > Redirect stdout/stderr to data/launcher.log when running under pythonw.exe.
  - _venv_python()
    > function · line 35
  - _app_profile_dir()
    > function · line 44
  - _poll_url()
    > function · line 85
  - _kill_tree()
    > function · line 97
  - _chime()
    > function · line 118

## API
8 files · 138 symbols
[Related: Accessibility]
[Related: Verify]
[Related: Tutor]
- api/app/schemas.py #focal
  api/app/schemas.py · 262 lines
  > Shared Pydantic v2 schemas for the STEMSense backend pipeline.
  - BlockType
    > Content type of a detected page region or extracted block.
  - DiagramType
    > Visual subtype of a STEM diagram region.
  - EquationDomain
    > Domain classification guiding deterministic verification.
  - ConfidenceLevel
    > Overall verification confidence level.
  - BBox
    > Axis-aligned pixel bounding box in 300-DPI normalized page coordinates.
    - width()
      > Width of the bounding box in pixels.
    - height()
      > Height of the bounding box in pixels.
    - _validate_bounds()
  - RegionCrop
    > Normalized, margin-padded crop of a single detected page region.
  - DiagramNode
    > Node or labeled entity inside a flowchart or biology diagram.
  - DiagramEdge
    > Directed or undirected link between two DiagramNode IDs.
  - CircuitComponent
    > Component in an electrical or electronic circuit diagram.
  - CircuitConnection
    > Electrical connection between two circuit components or terminals.
  - PlotAxis
    > Axis metadata for a scientific plot or graph.
  - PlotCurve
    > Single plotted curve or data series in a scientific graph.
  - … (+8 more)
- api/app/config.py #focal
  api/app/config.py · 90 lines
  > Application configuration for the STEMSense backend.
  - Settings
    > Runtime settings loaded from environment variables and optional .env file.
    - ensure_temp_dir()
      > Create and return the root temporary session directory.
    - _coerce_empty_temp_dir()
  - get_settings()
    > Return cached Settings instance.
  - _default_temp_dir()
    > function · line 14
- api/app/groq_pool.py
  api/app/groq_pool.py · 158 lines
  > Round-robin Groq API key pool with per-(key, model) cooldown tracking.
  - mask_key()
    > Return a non-secret display fingerprint for logs (last 4 characters only).
  - parse_cooldown_seconds()
    > Extract cooldown duration in seconds from Groq 429/terms errors.
  - is_pool_rotation_error()
    > Return True when rotating to another API key can resolve the error.
  - get_configured_keys()
    > Return deduplicated Groq API keys from GROQ_API_KEYS + GROQ_API_KEY.
  - available_keys()
    > Return non-cooling-down keys for `model` in round-robin order.
  - mark_key_error()
    > Record a cooldown for (key, model) when rate-limited/unauthorized. Returns cooldown seconds.
  - reset_pool_cooldowns()
    > Clear all cooldowns and round-robin cursors (for tests).
- api/app/main.py
  api/app/main.py · 859 lines
  > FastAPI application entrypoint for the STEMSense backend engine.
  - GET /health
  - POST /api/v1/analyze
  - POST /api/v1/sessions/upload
  - POST /api/v1/sessions/demo/leph202
  - GET /api/v1/sessions/{session_id}/pages/{page_number}
  - POST /api/v1/sessions/{session_id}/prefetch/{page_number}
  - TtsRequest
    > Request payload for humanized neural speech synthesis.
  - TtsExportRequest
    > Request payload for exporting a full page or passage as a downloadable MP3 file.
  - DictateMathRequest
    > Request payload to turn spoken/typed math phrasing into clean LaTeX.
  - TutorNarrateRequest
    > Request payload for LLM-generated simplified teachable narration.
  - TutorNarratePageRequest
    > Batch request payload to prepare teacher text for every readable block on a page.
  - TutorAskRequest
    > Question asked about the active textbook page (typed or voice-transcribed).
  - TutorQuizRequest
    > Request to generate 1-3 quick spoken comprehension questions from the active page.
  - get_pipeline_dependencies()
    > Overridable FastAPI dependency hook for pipeline functions/client in tests.
  - get_tts_dependencies()
    > Overridable FastAPI dependency hook for TTS synthesis and cache directory in tests.
  - get_tutor_dependencies()
    > Overridable FastAPI dependency hook for LLM tutor narration and cache directory in tests.
  - health_check()
    > Return service health and non-secret runtime configuration.
  - analyze_endpoint()
    > Analyze a STEM PDF or image (PNG/JPG/WEBP) and return structured verified blocks.
  - … (+20 more)
- api/app/pipeline.py
  api/app/pipeline.py · 579 lines
  > Orchestration pipeline wiring ingest -> extractor -> math_gate -> session cleanup.
  - UnsupportedMediaTypeError
    > Raised when an uploaded file has an unsupported extension or empty payload.
  - SessionResourceNotFoundError
    > Raised when a session or cropped PNG file cannot be found.
  - validate_upload()
    > Validate uploaded filename and non-empty payload, returning normalized extension.
  - cleanup_expired_sessions()
    > Remove session directories older than ttl_seconds. Returns count removed.
  - delete_session()
    > Delete an ephemeral session directory by session_id.
  - resolve_crop_path()
    > Safely resolve a cropped PNG path within TEMP_DIR/{session_id}/{filename}.
  - analyze_document()
    > Execute the full STEMSense pipeline: ingest -> extract -> verify -> package response.
  - create_book_session()
    > Store an uploaded PDF/image once in an ephemeral session and return total page count.
  - get_book_session_meta()
    > Load session metadata for an active lazy-paginated upload session.
  - analyze_session_page()
    > Lazily extract, verify, and cache a single page from an uploaded book session.
  - schedule_session_page_prefetch()
    > Queue a non-blocking background extraction (+ best-effort tutor warm) for a page.
  - _get_page_lock()
    > function · line 37
  - … (+7 more)
- api/app/routes_parity.py
  api/app/routes_parity.py · 574 lines
  > FastAPI router for parity features: Nemeth/UEB/MathML, BRLTTY/BRF, BANA tactile SVG, multi-format import, auth, sync, annotations, and FTS5…
  - POST /api/v1/accessibility/math/convert
  - POST /api/v1/accessibility/braille-display/route
  - GET /api/v1/accessibility/braille-display/status
  - POST /api/v1/accessibility/braille-display/send
  - POST /api/v1/accessibility/export-brf
  - POST /api/v1/accessibility/tactile-svg
  - MathConvertRequest
    > class · line 69
  - BrailleRouteRequest
    > class · line 75
  - PasswordResetRequest
    > class · line 81
  - PasswordResetConfirmRequest
    > class · line 85
  - BrailleSendRequest
    > class · line 90
  - BrfExportRequest
    > class · line 97
  - TactileSvgRequest
    > class · line 105
  - ImportUrlRequest
    > class · line 114
  - ImportHtmlRequest
    > class · line 119
  - AuthRegisterRequest
    > class · line 126
  - AuthLoginRequest
    > class · line 132
  - PrefsUpdateRequest
    > class · line 137
  - … (+37 more)
- api/app/samples.py
  api/app/samples.py · 118 lines
  > Registry of bundled real NCERT sample pages for one-click exploration.
  - NcertSample
    > Metadata for a single real NCERT textbook page sample.
  - list_available_samples()
    > Return available NCERT samples whose PDF files exist on disk.
  - load_sample_pdf_bytes()
    > Slice the single target page from the NCERT PDF into an ephemeral 1-page PDF.
- api/app/__init__.py
  api/app/__init__.py · 2 lines
  > STEMSense backend PDF and image reading engine.

## Accessibility
4 files · 36 symbols
- api/app/accessibility/math_braille.py
  api/app/accessibility/math_braille.py · 807 lines
  > Deterministic LaTeX -> Math AST -> MathML, Nemeth Braille, UEB Math Braille, and semantic nav tree.
  - MathNode
    > Single node in the semantic Math AST.
  - _LatexTokenizer
    > class · line 217
    - peek()
    - next()
  - unicode_braille_to_brf()
    > Convert Unicode Braille cells (U+2800..U+283F) into standard ASCII BRF.
  - brf_to_unicode_braille()
    > Convert standard ASCII BRF characters into Unicode Braille cells.
  - text_to_grade1_braille()
    > Translate plain English text into uncontracted Grade-1 Unicode Braille.
  - parse_latex()
    > Parse LaTeX into a semantic Math AST.
  - convert_latex_accessible()
    > Convert LaTeX to MathML, Nemeth Braille, UEB Math Braille, speech, and semantic tree.
  - _cells()
    > Build Unicode Braille from dot specs like '123456'.
  - _parse_group()
    > function · line 240
  - _parse_matrix()
    > function · line 248
  - _parse_atom()
    > function · line 275
  - _parse_row()
    > function · line 381
  - … (+5 more)
- api/app/accessibility/braille_display.py
  api/app/accessibility/braille_display.py · 307 lines
  > Physical refreshable Braille display bridge (BRLTTY/BrlAPI probe, liblouis auto-detect, 40x25 BRF).
  - probe_brltty()
    > Probe a running BRLTTY/BrlAPI daemon over local TCP.
  - text_to_bharati_braille()
    > Convert Devanagari Hindi text (mixed with Latin/digits) to NIEPVD Bharati Braille Unicode.
  - translate_text_braille()
    > Translate text using liblouis (if installed), Bharati Braille for Devanagari, or UEB Grade-2/1.
  - map_cursor_routing_key()
    > Map a physical refreshable Braille display routing button press back to the source word/char index.
  - format_braille_cells()
    > Slice translated Braille into a refreshable display window of `cell_width` cells.
  - send_to_brltty()
    > Format Braille cells and push to BRLTTY/BrlAPI if connected; otherwise return packet preview.
  - format_brf_document()
    > Format an embosser-ready paginated ASCII .brf document (40 cols x 25 lines, form-feed separated).
  - _detect_liblouis()
    > function · line 16
  - _grade2_contract_ueb()
    > Built-in UEB Grade-2 contracted English Braille (whole-word & strong group signs) when liblouis is absent.
  - _find_brlapi_key()
    > Locate optional local BrlAPI auth key (brlapi.key) for authenticated hardware display writes.
  - _has_devanagari()
    > function · line 154
  - _wrap_brf()
    > function · line 289
- api/app/accessibility/tactile_svg.py
  api/app/accessibility/tactile_svg.py · 335 lines
  > Embosser-ready BANA-compliant tactile SVG generator with Braille labels, collision-free callouts, and multi-texture lines.
  - generate_bana_tactile_svg()
    > Build an embosser-ready BANA tactile SVG with multi-texture standards & collision-free Braille callouts.
  - _to_tactile_braille()
    > function · line 14
  - _resolve_label_collisions()
    > Resolve vertical/horizontal bounding-box overlaps among callout labels.
  - _trace_image_to_tactile_paths()
    > Trace actual diagram strokes from a raster crop using OpenCV Canny contours + Hough lines.
- api/app/accessibility/__init__.py
  api/app/accessibility/__init__.py · 2 lines
  > Accessibility utilities: Nemeth/UEB Math Braille, MathML, BRLTTY/BRF, and BANA tactile SVG.

## Extract
4 files · 31 symbols
[Related: API]
- api/app/extract/groq_client.py
  api/app/extract/groq_client.py · 503 lines
  > Async Groq multimodal client with base64 size guard, retries, and JSON repair.
  - GroqClient
    > Async Groq multimodal and JSON repair client.
    - client()
      > Lazily initialize AsyncGroq when no injected client is provided.
    - chat_vision_json()
      > Send a multimodal JSON extraction request, rotating across GROQ_API_KEYS on 429.
    - repair_json()
      > Repair malformed Pass-1 JSON using gpt-oss-120b strict schema, with fallback.
    - _retry_delay_seconds()
    - _call_with_retry()
    - _attach_images_to_messages()
  - encode_image_data_url()
    > Encode an image as `data:image/png;base64,...`, downscaling only if > max_bytes.
  - _encode_png_bytes()
    > function · line 39
  - _prepare_strict_json_schema()
    > Return a copy of a Pydantic JSON schema hardened for strict json_schema mode.
  - _extract_status_code()
    > function · line 112
  - _is_rate_limit_error()
    > function · line 123
  - _is_retryable_error()
    > function · line 129
  - _strip_json_wrappers()
    > function · line 148
  - _is_valid_for_model()
    > function · line 163
- api/app/extract/parser.py
  api/app/extract/parser.py · 402 lines
  > Concurrent Pass-1 extraction, JSON repair fallback, and Pass-2 completeness audit.
  - TextBlockPayload
    > Internal validation model for bilingual text block extractions.
  - extract_json_text()
    > Strip reasoning tags, markdown fences, and surrounding prose to isolate JSON.
  - parse_and_validate()
    > Parse raw JSON text and validate against a Pydantic v2 model.
  - extract_region_block()
    > Extract, validate/repair, and optionally Pass-2 audit a single RegionCrop.
  - extract_page_blocks()
    > Run bounded-concurrent Pass-1 + Pass-2 extraction and return ordered PageBlocks.
  - _is_devanagari_dominant()
    > Return True when Devanagari letters outnumber Latin ASCII letters.
  - _clean_text_hint()
    > Normalize whitespace and drop immediate duplicate lines (faux-bold PDF text).
  - _text_hint_block()
    > Fast-path a plain PDF text block from PyMuPDF text_hint without calling VLM.
  - _parse_with_repair()
    > function · line 118
  - _pass1_image_paths()
    > function · line 139
  - _build_page_block()
    > function · line 146
  - _build_fallback_block()
    > Return a degraded PageBlock preserving the 300-DPI crop when extraction fails.
  - … (+1 more)
- api/app/extract/prompts.py
  api/app/extract/prompts.py · 160 lines
  > Structured bilingual STEM extraction and Pass-2 audit prompts.
  - build_pass1_messages()
    > Build Pass-1 multimodal extraction messages for the given BlockType.
  - build_pass2_audit_messages()
    > Build Pass-2 completeness audit messages given region_crop_png and Pass-1 JSON.
- api/app/extract/__init__.py
  api/app/extract/__init__.py · 30 lines
  > Groq multimodal STEM extraction package.

## Ingest
6 files · 73 symbols
[Related: API]
- api/app/ingest/normalize.py
  api/app/ingest/normalize.py · 707 lines
  > Lossless PDF rendering and image normalization for 300-DPI STEMSense ingestion.
  - TextBlockInfo
    > Text block or word/label bounding box in normalized pixel coordinates.
  - VectorCluster
    > Clustered vector graphic bounding box from PyMuPDF in normalized pixel coordinates.
  - RasterBlock
    > Embedded raster image bounding box on a PDF page in normalized pixel coordinates.
  - TableHint
    > Table bounding box hint detected by PyMuPDF table finder.
  - NormalizedPage
    > Normalized 300-DPI RGB page plus optional PDF geometric metadata.
  - save_lossless_png()
    > Write an RGB uint8 NumPy array as a lossless PNG file.
  - estimate_skew_angle()
    > Estimate document skew angle in degrees within (-45, 45).
  - deskew_image()
    > Rotate image to remove skew when 0.5 < |angle| < 15 degrees.
  - has_uneven_illumination()
    > Detect shadowed or dimly lit camera scans while leaving clean digital PNGs untouched.
  - clean_shadow_and_clahe()
    > Normalize uneven shadow gradients and enhance local contrast via LAB CLAHE.
  - normalize_pdf()
    > Render PDF pages to 300-DPI RGB PNG and extract scaled vector/text metadata.
  - normalize_image()
    > Normalize a raster image (EXIF fix, deskew, shadow/CLAHE cleanup) to lossless RGB PNG.
  - … (+7 more)
- api/app/ingest/layout.py
  api/app/ingest/layout.py · 914 lines
  > Document layout detection via DocLayout-YOLO ONNX with deterministic offline fallback.
  - LayoutClass
    > Granular layout region classes produced prior to crop association.
  - DetectedRegion
    > Detected page layout region in 300-DPI pixel coordinates.
  - DocLayoutONNXDetector
    > ONNXRuntime inference wrapper for DocLayout-YOLO (DocStructBench).
    - detect()
      > Run DocLayout-YOLO ONNX inference on an RGB page image.
    - _preprocess()
    - _parse_outputs()
  - resolve_onnx_model_path()
    > Locate cached DocLayout-YOLO ONNX weights or optionally download them cleanly.
  - detect_layout_deterministic()
    > Deterministic offline layout detection for PDFs and raster images.
  - detect_page_layout()
    > Detect layout regions using DocLayout-YOLO ONNX if available, else deterministic fallback.
  - _box_area()
    > function · line 83
  - _intersection_area()
    > function · line 87
  - _boxes_close_or_overlap()
    > function · line 95
  - _merge_boxes()
    > Iteratively merge bounding boxes within `gap` pixels of each other.
  - _detect_opencv_tables()
    > Detect ruled tables via horizontal/vertical line morphology and grid intersections.
  - _looks_like_equation()
    > Heuristically classify a PDF text block as a display equation.
  - … (+5 more)
- api/app/ingest/pipeline.py
  api/app/ingest/pipeline.py · 82 lines
  > Ingestion pipeline entry points combining normalization, layout detection, and cropping.
  - ingest_document_sync()
    > Synchronously normalize, detect layout, and export lossless 300-DPI region crops.
  - ingest_document()
    > Async entry point offloading CPU-bound PDF/OpenCV ingestion to a worker thread.
- api/app/ingest/cropper.py
  api/app/ingest/cropper.py · 519 lines
  > Region merging, caption association, label expansion, column-aware ordering, and PNG export.
  - _WorkingRegion
    > class · line 20
  - export_page_crops()
    > Associate captions, expand diagram bounds, pad, sort, and export lossless PNG crops.
  - _box_area()
    > function · line 31
  - _intersection_area()
    > function · line 35
  - _should_merge_same_class()
    > Determine if two regions of the same class overlap or are tight sub-parts.
  - _merge_overlapping_same_class()
    > Merge overlapping regions of the same layout class.
  - _associate_captions()
    > Attach nearby figure/table captions to their closest parent region.
  - _expand_figure_for_labels()
    > Expand figure boxes to absorb adjacent small vector clusters and text labels.
  - _suppress_absorbed_texts()
    > Remove standalone text blocks absorbed into tables or short labels absorbed into figures.
  - _sort_reading_order()
    > Sort regions in column-aware top-to-bottom reading order.
  - _to_block_type()
    > function · line 399
- api/app/ingest/multi_format.py
  api/app/ingest/multi_format.py · 459 lines
  > Multi-format document ingestion: EPUB, DOCX, PPTX, HTML, Markdown, TXT, and Web URLs.
  - _ReadableHtmlParser
    > Extract clean readable headings, paragraphs, and list items from HTML/XHTML.
    - handle_starttag()
    - handle_endtag()
    - handle_data()
    - finalize()
    - _flush()
  - _SafeRedirectHandler
    > class · line 440
    - redirect_request()
  - parse_multi_format_bytes()
    > Parse EPUB/DOCX/PPTX/HTML/MD/TXT bytes into a STEMSense DocumentAnalysisResponse dict.
  - fetch_url_html_safe()
    > Fetch a public http/https URL safely (rejects non-http schemes, private/IPv6/DNS-private hosts, and unsafe redirects).
  - _chunk_blocks_into_pages()
    > function · line 80
  - _read_zip_member_safe()
    > function · line 107
  - _extract_epub()
    > function · line 120
  - _extract_docx()
    > function · line 166
  - _extract_pptx()
    > function · line 187
  - _extract_markdown_or_text()
    > function · line 211
  - _extract_html()
    > function · line 229
  - _extract_archive_images()
    > Extract embedded raster images from EPUB/DOCX/PPTX ZIP archives as data URLs.
  - … (+1 more)
- api/app/ingest/__init__.py
  api/app/ingest/__init__.py · 41 lines
  > Lossless PDF & image ingestion and region cropping engine.

## Storage
2 files · 21 symbols
- api/app/storage/db.py
  api/app/storage/db.py · 479 lines
  > SQLite storage: user auth (scrypt), preference sync, annotations, study guides, and FTS5 multi-chapter search.
  - init_db()
    > Create all tables and FTS5 search index idempotently.
  - register_user()
    > function · line 114
  - login_user()
    > function · line 140
  - logout_token()
    > function · line 162
  - get_user_by_token()
    > function · line 170
  - get_preferences()
    > function · line 190
  - save_preferences()
    > function · line 202
  - list_annotations()
    > function · line 218
  - create_annotation()
    > function · line 234
  - update_annotation()
    > function · line 263
  - delete_annotation()
    > function · line 289
  - index_document_pages()
    > Replace FTS5 search entries for a document across all its chapters/pages.
  - … (+9 more)
- api/app/storage/__init__.py
  api/app/storage/__init__.py · 2 lines
  > SQLite storage package for STEMSense.

## Tts
3 files · 64 symbols
[Related: API]
- api/app/tts/engine.py
  api/app/tts/engine.py · 1884 lines
  > Humanized neural TTS engine backed by edge-tts with exact word timestamps and real pauses.
  - WordTiming
    > Word-level timestamp synchronized with the stitched output MP3.
    - to_dict()
  - SentenceTiming
    > Sentence-level span within the stitched output MP3.
    - to_dict()
  - TtsResult
    > Synthesized neural speech artifact and exact word/sentence timing metadata.
    - to_dict()
  - is_kokoro_runtime_ready()
    > Return True if kokoro_onnx is importable and local INT8 model files exist.
  - get_effective_tts_provider()
    > Resolve effective primary TTS provider ('kokoro', 'groq', or 'edge').
  - list_supported_voices()
    > Return curated neural voice definitions ordered for the active TTS provider.
  - resolve_voice()
    > Synchronously resolve the requested or default voice using known availability.
  - resolve_voice_async()
    > Resolve voice and optionally verify availability via edge_tts.list_voices().
  - get_cached_audio_path()
    > Return the cached MP3 path for a valid cache_key, or None if invalid/missing.
  - synthesize_speech_async()
    > Asynchronously synthesize expressive neural speech (Groq Orpheus EN, Edge TTS HI/fallback).
  - synthesize_speech()
    > Synchronously synthesize humanized neural speech with exact word timestamps and pauses.
  - _normalize_lang()
    > function · line 401
  - … (+32 more)
- api/app/tts/humanizer.py
  api/app/tts/humanizer.py · 569 lines
  > Text normalization and sentence segmentation for natural Indian English & Hindi TTS.
  - SentenceChunk
    > One individually synthesized speech unit with an explicit trailing pause.
  - clean_pdf_artifacts()
    > Remove PDF line-wrap hyphens, markdown noise, bullets, and stray whitespace.
  - humanize_for_speech()
    > Clean PDF artifacts and expand abbreviations, units, and STEM symbols for natural speech.
  - split_into_sentences()
    > Split text into sentence-level chunks with natural trailing pause durations.
  - _format_ratio_match()
    > function · line 218
  - _normalize_lang()
    > function · line 267
  - _is_singular()
    > function · line 293
  - _humanize_units_and_symbols()
    > function · line 300
  - _two_digit_words()
    > function · line 365
  - _decade_to_words()
    > function · line 372
  - _year_to_words()
    > function · line 388
  - _normalize_all_caps_for_speech_en()
    > Lowercase ALL-CAPS headings/words for speech so neural TTS never mis-stresses or spells them.
  - … (+5 more)
- api/app/tts/__init__.py
  api/app/tts/__init__.py · 44 lines
  > Humanized Indian English & Hindi neural TTS package.

## Tutor
3 files · 42 symbols
[Related: API]
- api/app/tutor/__init__.py
  api/app/tutor/__init__.py · 34 lines
  > LLM-powered teachable narration generator for STEMSense.
- api/app/tutor/narrator.py
  api/app/tutor/narrator.py · 1328 lines
  > Generate simplified, teachable spoken explanations grounded in textbook page content.
  - NarrationGlossaryItem
    > Plain-language definition for a difficult STEM term on the block.
  - TourStep
    > One short, connected spoken step in a guided diagram walkthrough.
  - _TutorPayload
    > class · line 72
  - NarrationResult
    > Validated teachable narration output ready for neural TTS playback.
    - to_dict()
  - is_skippable_block()
    > Return True for failed placeholder crops or decorative textbook header/logo graphics.
  - build_page_context()
    > Build a compact plain-text digest of everything on the textbook page.
  - narrate_block_async()
    > Return a cached or freshly LLM-generated teachable narration for a textbook block or node.
  - narrate_block()
    > Synchronous convenience wrapper around narrate_block_async.
  - narrate_page_async()
    > Generate a coordinated whole-page lesson script in one LLM call (cached atomically).
  - _normalize_lang()
    > function · line 125
  - _normalize_style()
    > function · line 131
  - _get_heading_text()
    > function · line 177
  - … (+17 more)
- api/app/tutor/companion.py
  api/app/tutor/companion.py · 354 lines
  > Interactive study companion: grounded Q&A (Ask the Page) and Quick Check quizzes.
  - _AskPayload
    > class · line 22
  - QuizQuestion
    > One grounded multiple-choice comprehension check question.
  - _QuizPayload
    > class · line 36
  - AskResult
    > class · line 41
    - to_dict()
  - QuizResult
    > class · line 59
    - to_dict()
  - ask_page_async()
    > Answer a student's voice/text question grounded in the active textbook page.
  - generate_quiz_async()
    > Generate 1-3 short grounded spoken multiple-choice questions for the active page.
  - _normalize_lang()
    > function · line 88
  - _clean_spoken()
    > function · line 94
  - _extract_json()
    > function · line 106

## Verify
4 files · 33 symbols
[Related: API]
- api/app/verify/syntax.py
  api/app/verify/syntax.py · 390 lines
  > Tier 1 deterministic LaTeX normalization and syntax verification.
  - SyntaxCheckResult
    > Result of Tier 1 LaTeX normalization and deterministic syntax verification.
  - normalize_latex()
    > Strip harmless display wrappers and layout macros while preserving math structure.
  - unwrap_unit_text_macros()
    > Unwrap harmless \text{...} wrappers around unit/label tokens for symbolic inspection.
  - check_brace_and_delimiter_balance()
    > Verify balanced curly braces, `$` delimiters, `\left`/`\right`, and `\begin`/`\end`.
  - check_empty_macros()
    > Detect empty required macro arguments (e.g. \frac{}{2}, \sqrt{}, x^{}).
  - verify_latex_syntax()
    > Run Tier 1 LaTeX syntax checks: normalization, balance, empty macros, and latex2mathml.
  - _is_escaped()
    > Return True if the character at `index` is preceded by an odd number of backslashes.
  - _strip_outer_delimiters()
    > Strip matching outer math wrappers such as $$...$$, \(...\), \(...\), and $...$.
  - _skip_ws()
    > function · line 133
  - _read_brace_group()
    > Read a `{...}` group starting at `pos`. Returns (content, next_pos, closed).
  - _read_latex_arg()
    > Read one LaTeX macro argument at `pos`.
- api/app/verify/gate.py
  api/app/verify/gate.py · 317 lines
  > Tier 3 unified deterministic verification gate for PageBlock payloads.
  - verify_equation_block()
    > Verify an equation PageBlock via Tier 1 syntax and Tier 2 domain-aware symbolic checks.
  - verify_diagram_block()
    > Verify topological and structural integrity of a diagram, circuit, or plot PageBlock.
  - verify_table_block()
    > Verify rectangular column consistency across table headers and rows.
  - verify_text_block()
    > Verify a text PageBlock contains non-empty bilingual or primary text.
  - verify_block()
    > Run Tier 3 verification on a single PageBlock and attach its VerificationResult.
  - verify_page_blocks()
    > Verify all PageBlocks on a page deterministically and return them in order.
  - _min_confidence()
    > function · line 22
- api/app/verify/symbolic.py
  api/app/verify/symbolic.py · 640 lines
  > Tier 2 domain-aware symbolic and structural verification for STEM equations.
  - SymbolicCheckResult
    > Result of Tier 2 domain-aware symbolic verification.
  - infer_equation_domain()
    > Resolve EquationDomain, applying deterministic heuristics when declared_domain is other.
  - verify_chemical_equation()
    > Validate chemical reaction arrow and reactant/product side structure without SymPy algebra.
  - verify_physics_units()
    > Validate physics unit or dimensional expression structure without SymPy equivalence.
  - split_top_level_relations()
    > Split LaTeX at brace-depth-0 relation operators (`=`, `\leq`, `\approx`, `<`, `>`, etc.).
  - verify_algebraic_calculus()
    > Verify algebraic/calculus expression or relation parses to a valid SymPy AST.
  - verify_derivation_steps()
    > Verify each derivation step and check adjacent algebraic equivalence.
  - verify_equation_symbolic()
    > Dispatch Tier 2 verification according to EquationDomain (with heuristic fallback).
  - _split_chemical_arrow()
    > Split a chemical reaction on its primary reaction arrow, stripping arrow annotations.
  - _expand_pm_branches()
    > Expand `\pm` / `\mp` into concrete `+`/`-` branches so latex2sympy2 can build ASTs.
  - _parse_single_sympy_expr()
    > Parse one side (relation-free LaTeX) into a SymPy Basic expression.
  - _parse_latex_relation_or_expr()
    > Parse LaTeX into `(kind, parsed_sides, operators)`.
  - … (+3 more)
- api/app/verify/__init__.py
  api/app/verify/__init__.py · 46 lines
  > Deterministic 3-tier verification gate (syntax, symbolic, and structural).

## Chrome Stemsense
1 file · 0 symbols
- extensions/chrome-stemsense/popup.js
  extensions/chrome-stemsense/popup.js · 33 lines

## Scripts
9 files · 54 symbols
[Related: Ingest]
[Related: Verify]
[Related: Storage]
- scripts/hardware_probe.py
  scripts/hardware_probe.py · 226 lines
  > 2-Stage Hardware Probe for STEMSense TTS provider selection (stdlib only).
  - MEMORYSTATUSEX
    > class · line 47
  - run_stage1()
    > Run static hardware pre-check.
  - run_stage2_benchmark()
    > Measure live Kokoro INT8 Real-Time Factor if installed and model files exist.
  - update_env_tts_provider()
    > Safely update or append ONLY TTS_PREFERRED_PROVIDER in .env without touching other keys.
  - main()
    > function · line 175
  - _get_ram_gb()
    > Return (total_gb, available_gb) using Python stdlib only.
- scripts/prepare_demo_page.py
  scripts/prepare_demo_page.py · 744 lines
  > Prepare real NCERT textbook page demo assets under web/public/demo/.
  - build_p175()
    > function · line 222
  - build_p176()
    > function · line 584
  - main()
    > function · line 716
  - _dedup_lines()
    > function · line 46
  - _slice_pdf_page()
    > function · line 58
  - _find_line_bbox_px()
    > Locate the union pixel bbox of PDF text lines containing `substring`.
  - _union_bboxes()
    > function · line 105
  - _crop_with_url()
    > function · line 117
  - _synthetic_text_crop()
    > function · line 142
  - _load_verified_circuit_diagram()
    > function · line 164
- scripts/benchmark_ocr.py
  scripts/benchmark_ocr.py · 317 lines
  > Benchmark local RapidOCR (FP32 + INT8) & RapidLatexOCR vs cloud Groq Vision (qwen/qwen3.8-27b).
  - benchmark_rapidocr()
    > function · line 77
  - benchmark_rapid_latex_ocr()
    > function · line 144
  - benchmark_cloud_groq_vision()
    > function · line 184
  - main()
    > function · line 288
  - _norm_text()
    > function · line 30
  - _norm_latex()
    > function · line 36
  - _cer_wer()
    > function · line 45
  - _get_groq_client()
    > function · line 58
  - _img_to_data_url()
    > function · line 71
- scripts/prepare_bench_fixtures.py
  scripts/prepare_bench_fixtures.py · 228 lines
  > Generate ground-truth audio (EN/HI) and OCR/Math-OCR fixtures for local vs cloud benchmarks.
  - generate_audio_fixtures()
    > function · line 79
  - generate_ocr_fixtures()
    > function · line 104
  - generate_math_fixtures()
    > Render clean high-DPI synthetic physics equation images with exact LaTeX ground truth.
  - main()
    > function · line 216
  - _resample_to_16k()
    > function · line 69
- scripts/benchmark_stt.py
  scripts/benchmark_stt.py · 226 lines
  > Benchmark faster-whisper across CPU quantizations (int8, int8_float32, int16, float32) vs Groq whisper-large-v3-turbo.
  - benchmark_local_whisper()
    > function · line 66
  - benchmark_cloud_stt()
    > function · line 131
  - main()
    > function · line 188
  - _norm()
    > function · line 27
  - _metrics()
    > function · line 34
  - _get_groq_client()
    > function · line 47
  - _load_wav_f32()
    > function · line 59
- scripts/benchmark_ocr_followup.py
  scripts/benchmark_ocr_followup.py · 203 lines
  > Follow-up OCR benchmark: RapidOCR INT8 (QUInt8) + thread-pinned (8T) + retry Hindi cloud Vision.
  - main()
    > function · line 72
  - _norm_text()
    > function · line 29
  - _cer_wer()
    > function · line 35
  - _run_rapid()
    > function · line 45
- scripts/benchmark_ncert.py
  scripts/benchmark_ncert.py · 189 lines
  > STEMSense Round 2 Benchmark: 25+ Real NCERT Pages (English & Hindi).
  - run_benchmark()
    > function · line 59
  - _sample_targets()
    > Select 28 real NCERT pages spanning Class 10–12 Physics, Biology, English & Hindi.
- scripts/install_stemsense.py
  scripts/install_stemsense.py · 154 lines
  > Smart cross-platform installer for STEMSense.
  - main()
    > function · line 112
  - _say()
    > function · line 30
  - _venv_python()
    > function · line 45
  - _check_prereqs()
    > function · line 51
  - _ensure_venv()
    > function · line 60
  - _download_if_missing()
    > function · line 70
  - _ensure_env()
    > function · line 78
  - _create_windows_shortcut()
    > function · line 94
- scripts/download_ncert_11_12.py
  scripts/download_ncert_11_12.py · 130 lines
  > Download official NCERT Class 11 & 12 English STEM PDFs (Physics, Chem, Bio, Math) and index into SQLite FTS5.
  - main()
    > function · line 95
  - _download_pdf()
    > function · line 38
  - _index_pdf()
    > function · line 73

## Web
33 files · 278 symbols
- web/src/types/stemsense.ts #focal
  web/src/types/stemsense.ts · 236 lines
- web/src/lib/readingOrder.ts
  web/src/lib/readingOrder.ts · 1065 lines
  - normalizeToken()
    > function · line 59
  - getDisplayText()
    > function · line 66
  - detectBlockRole()
    > function · line 96
  - getBlockHeadline()
    > function · line 119
  - humanizeLatexForChip()
    > function · line 187
  - buildDiagramGraphFacts()
    > function · line 237
  - buildEquationDrillDownSteps()
    > function · line 269
  - getShortChipLabel()
    > function · line 357
  - buildDeduplicatedChipLabels()
    > function · line 379
  - isDecorativeBlock()
    > function · line 407
  - isInspectableBlock()
    > function · line 454
  - isAutoPauseBlock()
    > function · line 459
  - … (+7 more)
- web/src/lib/studyTools.ts
  web/src/lib/studyTools.ts · 311 lines
  - readJson()
    > function · line 54
  - writeJson()
    > function · line 65
  - triggerDownload()
    > function · line 74
  - loadPronunciationMap()
    > 1. Pronunciation Dictionary
  - savePronunciationMap()
    > function · line 91
  - loadBookmarks()
    > 2. Bookmarks
  - saveBookmarks()
    > function · line 100
  - loadReadingPosition()
    > 3. Reading Position Memory
  - saveReadingPosition()
    > function · line 112
  - loadBookShelf()
    > 4. Library / Book Shelf
  - upsertBookShelfEntry()
    > function · line 123
  - loadAccessibleFont()
    > 5. Accessible Font Family Picker
  - … (+7 more)
- web/src/components/MathView.tsx
  web/src/components/MathView.tsx · 70 lines
  - MathView()
    > function · line 14
- web/src/lib/parityClient.ts
  web/src/lib/parityClient.ts · 374 lines
  - getSavedAuthToken()
    > function · line 80
  - setSavedAuthToken()
    > function · line 85
  - authHeaders()
    > function · line 91
  - convertMathAccessible()
    > function · line 99
  - fetchBrailleDisplayStatus()
    > function · line 113
  - sendBrailleDisplay()
    > function · line 119
  - downloadBrfFile()
    > function · line 134
  - generateBanaTactileSvg()
    > function · line 150
  - importMultiFormatFile()
    > function · line 174
  - importWebUrl()
    > function · line 186
  - authRegister()
    > function · line 199
  - authLogin()
    > function · line 214
  - … (+14 more)
- web/src/lib/visionProfiles.ts
  web/src/lib/visionProfiles.ts · 214 lines
  - loadVisionSettings()
    > function · line 168
  - saveVisionSettings()
    > function · line 183
  - applyVisionSettingsToDom()
    > function · line 192
- web/src/lib/ttsClient.ts
  web/src/lib/ttsClient.ts · 850 lines
  - UnifiedSpeechController
    > class · line 427
    - setPlaybackRate()
    - destroyAudio()
    - cancelBrowserSpeech()
    - stop()
    - pause()
    - resume()
    - isPaused()
    - play()
    - … (+1 more)
  - normalizeStudyLang()
    > function · line 12
  - getDefaultVoice()
    > function · line 130
  - normalizeVoiceEntry()
    > function · line 139
  - fetchTtsVoices()
    > function · line 158
  - makeCacheKey()
    > function · line 202
  - abortError()
    > function · line 212
  - getCachedTts()
    > function · line 218
  - setCachedTts()
    > function · line 227
  - isTimeoutError()
    > function · line 237
  - clearTtsClientCache()
    > function · line 241
  - synthesizeSpeech()
    > function · line 245
    - finish()
    - onAbort()
  - … (+1 more)
- web/src/lib/audioCues.ts
  web/src/lib/audioCues.ts · 348 lines
  - setEarconsEnabled()
    > function · line 19
  - areEarconsEnabled()
    > function · line 23
  - getAudioContext()
    > function · line 27
  - playTone()
    > function · line 42
  - playEarcon()
    > Play a subtle non-verbal audio earcon so blind learners feel structure and transitions instantly.
  - sonifyBlock()
    > Sonify a plot trend, circuit component loop, or diagram node sequence so blind learners
  - playTourStepSpatialCue()
    > Play a subtle stereo spatial cue paired with a Guided Tour step so blind learners
- web/src/components/VerificationBadge.tsx
  web/src/components/VerificationBadge.tsx · 154 lines
  - VerificationBadge()
    > function · line 13
- web/src/components/WorkspaceShell.tsx
  web/src/components/WorkspaceShell.tsx · 5471 lines
  - setBoundedMap()
    > function · line 127
  - buildPageEndMessage()
    > function · line 139
  - buildTourEndMessage()
    > function · line 154
  - buildFallbackStatusMessage()
    > function · line 160
  - friendlyErrorText()
    > function · line 166
  - getTourStepsForBlock()
    > function · line 187
  - getNumberKeyDigit()
    > function · line 244
  - WorkspaceShell()
    > function · line 251
    - scheduleTimer()
    - captureFocus()
    - restoreFocus()
    - pickDefaultInspected()
    - applyVisionProfile()
    - updateVisionSetting()
    - runWorker()
    - handleKey()
    - … (+50 more)
- web/src/components/StudyDialogs.tsx
  web/src/components/StudyDialogs.tsx · 1273 lines
  - getFocusableElements()
    > function · line 45
  - trapTabKey()
    > function · line 63
  - getQuizOptionIndex()
    > function · line 88
  - toFriendlyDialogError()
    > function · line 112
  - pickSupportedAudioMime()
    > function · line 142
  - AskPageDialog()
    > function · line 160
    - stopActiveMedia()
    - abortInFlight()
    - submitQuestion()
    - toggleRecording()
  - formatQuizQuestionSpeech()
    > function · line 789
  - formatQuizFeedbackCorrect()
    > function · line 802
  - formatQuizFeedbackWrong()
    > function · line 809
  - formatQuizScoreSummary()
    > function · line 816
  - QuizDialog()
    > function · line 823
    - repeatCurrentQuestion()
    - pickOption()
    - advance()
  - JumpPageDialog()
    > function · line 1175
- web/src/components/ParitySuiteModal.tsx
  web/src/components/ParitySuiteModal.tsx · 1129 lines
  - getFocusableElements()
    > function · line 72
  - trapTabKey()
    > function · line 90
  - ParitySuiteModal()
    > function · line 115
    - onKey()
    - handleConvertMath()
    - currentTreeNode()
    - handleTreeKeyDown()
    - refreshBraille()
    - handleWebSerialConnect()
    - handleTabBarKeyDown()
    - runSearch()
- web/src/components/TextbookPageView.tsx
  web/src/components/TextbookPageView.tsx · 943 lines
  - getFallbackLang()
    > function · line 52
  - shouldIgnoreBlockKeyEvent()
    > function · line 62
  - TextbookPageView()
    > function · line 68
    - setBlockRef()
    - getTutorNote()
      > Default: Flowing Textbook Reading View (renders prepared teacher text directly when Teach: AI is ON)
    - renderTutorMeta()
    - norm()
    - esc()
- web/src/components/DiagramInspectorPanel.tsx
  web/src/components/DiagramInspectorPanel.tsx · 870 lines
  - parseClockAnchor()
    > function · line 53
  - buildDeduplicatedChipLabels()
    > function · line 74
  - DiagramInspectorPanel()
    > function · line 99
    - moveRawFocus()
    - toggleGroup()
    - handleTreeKeyDown()
    - handleTabKeyDown()
- web/src/components/StudyToolsModal.tsx
  web/src/components/StudyToolsModal.tsx · 812 lines
  - getFocusableElements()
    > function · line 54
  - trapTabKey()
    > function · line 72
  - StudyToolsModal()
    > function · line 97
    - stopMathMic()
    - onKey()
    - handleTabKeyDown()
    - handleAddPron()
    - handleRemovePron()
    - handleConvertMath()
    - toggleMathMic()
- web/src/components/LibraryHub.tsx
  web/src/components/LibraryHub.tsx · 788 lines
  - extractDocStem()
    > function · line 52
  - formatDisplayDocTitle()
    > function · line 62
  - LibraryHub()
    > function · line 83
    - activateItem()
    - moveFocus()
    - runSearch()
    - toggleVoiceSearch()
    - handleGlobalKey()
    - handleFilePick()
- web/src/components/ReadingMagnifier.tsx
  web/src/components/ReadingMagnifier.tsx · 698 lines
  - getRenderedImageBox()
    > function · line 31
  - escapeCssUrl()
    > function · line 64
  - getVerticalScrollParent()
    > function · line 68
  - ensureWordVisibleForLens()
    > function · line 84
  - getSafeBounds()
    > function · line 144
  - ReadingMagnifier()
    > Floating realistic optical HD magnifying glass.
    - moveGlassTo()
    - parkToSide()
    - positionOverActiveText()
    - onScrollOrResize()
    - flush()
    - onMove()
    - onLeave()
- web/src/components/CommandPalette.tsx
  web/src/components/CommandPalette.tsx · 408 lines
  - getFocusableElements()
    > function · line 24
  - trapTabKey()
    > function · line 42
  - CommandPalette()
    > function · line 67
    - moveSelection()
- web/src/components/ReaderDock.tsx
  web/src/components/ReaderDock.tsx · 361 lines
  - ReaderDock()
    > function · line 70
- web/src/lib/sampleData.ts
  web/src/lib/sampleData.ts · 342 lines
  - fetchDemoDocument()
    > function · line 320
- web/src/lib/studyPackExport.ts
  web/src/lib/studyPackExport.ts · 290 lines
  - escapeHtml()
    > function · line 15
  - triggerDownload()
    > function · line 24
  - buildInlineTactileSvg()
    > function · line 36
  - traceCropToTactileSvg()
    > function · line 93
  - downloadTactileDiagramSvg()
    > function · line 169
  - downloadOfflineStudyPackHtml()
    > function · line 187
- web/src/lib/tutorClient.ts
  web/src/lib/tutorClient.ts · 249 lines
  - getTutorCache()
    > function · line 12
  - setTutorCache()
    > function · line 20
  - makeBaseBlockCacheKey()
    > function · line 30
  - buildPageContext()
    > function · line 38
  - makeCacheKey()
    > function · line 81
  - buildLocalFallback()
    > function · line 95
  - fetchTutorNarration()
    > function · line 110
    - task()
  - fetchPageTutorNarrations()
    > function · line 191
    - onCallerAbort()
- web/src/lib/voiceCommands.ts
  web/src/lib/voiceCommands.ts · 172 lines
  - parseVoiceCommand()
    > function · line 24
    - hasTerm()
  - isVoiceCommandsSupported()
    > function · line 70
  - createVoiceCommandListener()
    > function · line 92
    - start()
    - stop()
- web/src/components/ScreenMaskRuler.tsx
  web/src/components/ScreenMaskRuler.tsx · 91 lines
  - ScreenMaskRuler()
    > Semi-opaque horizontal reading ruler / screen mask (Read&Write style).
    - measure()
- web/src/components/WordHighlightText.tsx
  web/src/components/WordHighlightText.tsx · 85 lines
  - WordHighlightText()
    > function · line 15
- web/src/app/error.tsx
  web/src/app/error.tsx · 69 lines
  - ErrorBoundary()
    > function · line 13
- web/public/sw.js
  web/public/sw.js · 60 lines
- web/src/app/layout.tsx
  web/src/app/layout.tsx · 53 lines
  - RootLayout()
    > function · line 33
- web/eslint.config.mjs
  web/eslint.config.mjs · 30 lines
- web/playwright.config.ts
  web/playwright.config.ts · 27 lines
- … and 3 more files
