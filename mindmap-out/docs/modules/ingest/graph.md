# 05 · Ingest — Symbol Callers & Dependency Graph

## Key symbols & callers

### `api/app/ingest/normalize.py`
- **`TextBlockInfo`** *(class, L18)* — Called by (2): `api/app/ingest/normalize.py:472` (normalize_pdf), `api/app/ingest/normalize.py:573` (normalize_pdf)
- **`VectorCluster`** *(class, L31)* — Called by (3): `api/app/ingest/normalize.py:407` (_cluster_drawings_fast_mask), `api/app/ingest/normalize.py:536` (normalize_pdf), `api/app/ingest/normalize.py:555` (normalize_pdf)
- **`RasterBlock`** *(class, L41)* — Called by (1): `api/app/ingest/normalize.py:480` (normalize_pdf)
- **`TableHint`** *(class, L51)* — Called by (1): `api/app/ingest/normalize.py:610` (normalize_pdf)
- **`NormalizedPage`** *(class, L64)* — Called by (2): `api/app/ingest/normalize.py:621` (normalize_pdf), `api/app/ingest/normalize.py:670` (normalize_image)
- **`_clamp_box`** *(function, L81)* — Called by (8): `api/app/ingest/normalize.py:367` (_cluster_drawings_fast_mask), `api/app/ingest/normalize.py:395` (_cluster_drawings_fast_mask), `api/app/ingest/normalize.py:458` (normalize_pdf), `api/app/ingest/normalize.py:492` (normalize_pdf), `api/app/ingest/normalize.py:525` (normalize_pdf), `api/app/ingest/normalize.py:544` (normalize_pdf) *(+2 more)*
- **`save_lossless_png`** *(function, L99)* — Called by (4): `api/app/ingest/cropper.py:419` (export_page_crops), `api/app/ingest/cropper.py:477` (export_page_crops), `api/app/ingest/normalize.py:452` (normalize_pdf), `api/app/ingest/normalize.py:667` (normalize_image)
- **`_binarize_foreground`** *(function, L106)* — Called by (1): `api/app/ingest/normalize.py:135` (estimate_skew_angle)
- **`estimate_skew_angle`** *(function, L121)* — Called by (2): `api/app/ingest/normalize.py:204` (deskew_image), `tests/test_ingest.py:323` (test_skewed_shadowed_image_normalization_and_crops)
- **`deskew_image`** *(function, L201)* — Called by (1): `api/app/ingest/normalize.py:661` (normalize_image)
- **`has_uneven_illumination`** *(function, L231)* — Called by (1): `api/app/ingest/normalize.py:269` (clean_shadow_and_clahe)
- **`clean_shadow_and_clahe`** *(function, L265)* — Called by (1): `api/app/ingest/normalize.py:662` (normalize_image)

### `api/app/ingest/layout.py`
- **`LayoutClass`** *(class, L43)* — Called by (0): —
- **`DetectedRegion`** *(class, L55)* — Called by (24): `api/app/ingest/layout.py:307` (DocLayoutONNXDetector._parse_outputs), `api/app/ingest/layout.py:512` (_detect_pdf_layout), `api/app/ingest/layout.py:565` (_detect_pdf_layout), `api/app/ingest/layout.py:589` (_detect_pdf_layout), `api/app/ingest/layout.py:604` (_detect_pdf_layout), `api/app/ingest/layout.py:627` (_detect_pdf_layout) *(+18 more)*
- **`_box_area`** *(function, L83)* — Called by (11): `api/app/ingest/cropper.py:55` (_should_merge_same_class), `api/app/ingest/cropper.py:56` (_should_merge_same_class), `api/app/ingest/cropper.py:240` (_expand_figure_for_labels), `api/app/ingest/cropper.py:338` (_suppress_absorbed_texts), `api/app/ingest/cropper.py:490` (export_page_crops), `api/app/ingest/layout.py:390` (_detect_opencv_tables) *(+5 more)*
- **`_intersection_area`** *(function, L87)* — Called by (14): `api/app/ingest/cropper.py:53` (_should_merge_same_class), `api/app/ingest/cropper.py:241` (_expand_figure_for_labels), `api/app/ingest/cropper.py:249` (_expand_figure_for_labels), `api/app/ingest/cropper.py:339` (_suppress_absorbed_texts), `api/app/ingest/cropper.py:343` (_suppress_absorbed_texts), `api/app/ingest/cropper.py:487` (export_page_crops) *(+8 more)*
- **`_boxes_close_or_overlap`** *(function, L95)* — Called by (2): `api/app/ingest/layout.py:126` (_merge_boxes), `api/app/ingest/layout.py:620` (_detect_pdf_layout)
- **`_merge_boxes`** *(function, L108)* — Called by (4): `api/app/ingest/layout.py:398` (_detect_opencv_tables), `api/app/ingest/layout.py:509` (_detect_pdf_layout), `api/app/ingest/layout.py:550` (_detect_pdf_layout), `api/app/ingest/layout.py:749` (_detect_image_layout)
- **`resolve_onnx_model_path`** *(function, L140)* — Called by (1): `api/app/ingest/layout.py:847` (detect_page_layout)
- **`DocLayoutONNXDetector`** *(class, L186)* — Called by (2): `api/app/ingest/layout.py:854` (detect_page_layout), `tests/test_ingest.py:419` (test_onnx_detector_pipeline_with_mocked_session)
- **`_detect_opencv_tables`** *(function, L329)* — Called by (2): `api/app/ingest/layout.py:508` (_detect_pdf_layout), `api/app/ingest/layout.py:693` (_detect_image_layout)
- **`_looks_like_equation`** *(function, L401)* — Called by (1): `api/app/ingest/layout.py:625` (_detect_pdf_layout)
- **`_dedup_consecutive_lines`** *(function, L439)* — Called by (7): `api/app/ingest/cropper.py:179` (_associate_captions), `api/app/ingest/cropper.py:182` (_associate_captions), `api/app/ingest/cropper.py:504` (export_page_crops), `api/app/ingest/cropper.py:505` (export_page_crops), `api/app/ingest/layout.py:487` (_populate_onnx_text_hints), `api/app/ingest/layout.py:494` (_populate_onnx_text_hints) *(+1 more)*
- **`_populate_onnx_text_hints`** *(function, L454)* — Called by (1): `api/app/ingest/layout.py:880` (detect_page_layout)

### `api/app/ingest/pipeline.py`
- **`ingest_document_sync`** *(function, L14)* — Called by (7): `scripts/prepare_demo_page.py:229` (build_p175), `scripts/prepare_demo_page.py:591` (build_p176), `tests/test_ingest.py:212` (test_ingest_synthetic_ncert_pdf_300dpi_and_no_clipping), `tests/test_ingest.py:281` (test_two_column_reading_order), `tests/test_ingest.py:309` (test_skewed_shadowed_image_normalization_and_crops), `tests/test_ingest.py:500` (test_shaded_callout_box_does_not_swallow_prose_and_table) *(+1 more)*
- **`ingest_document`** *(function, L57)* — Called by (1): `tests/test_ingest.py:381` (test_async_ingest_document_and_max_pages)

### `api/app/ingest/cropper.py`
- **`_WorkingRegion`** *(class, L20)* — Called by (4): `api/app/ingest/cropper.py:107` (_merge_overlapping_same_class), `api/app/ingest/cropper.py:135` (_associate_captions), `api/app/ingest/cropper.py:197` (_associate_captions), `api/app/ingest/cropper.py:422` (export_page_crops)
- **`_box_area`** *(function, L31)* — Called by (11): `api/app/ingest/cropper.py:55` (_should_merge_same_class), `api/app/ingest/cropper.py:56` (_should_merge_same_class), `api/app/ingest/cropper.py:240` (_expand_figure_for_labels), `api/app/ingest/cropper.py:338` (_suppress_absorbed_texts), `api/app/ingest/cropper.py:490` (export_page_crops), `api/app/ingest/layout.py:390` (_detect_opencv_tables) *(+5 more)*
- **`_intersection_area`** *(function, L35)* — Called by (14): `api/app/ingest/cropper.py:53` (_should_merge_same_class), `api/app/ingest/cropper.py:241` (_expand_figure_for_labels), `api/app/ingest/cropper.py:249` (_expand_figure_for_labels), `api/app/ingest/cropper.py:339` (_suppress_absorbed_texts), `api/app/ingest/cropper.py:343` (_suppress_absorbed_texts), `api/app/ingest/cropper.py:487` (export_page_crops) *(+8 more)*
- **`_should_merge_same_class`** *(function, L43)* — Called by (1): `api/app/ingest/cropper.py:104` (_merge_overlapping_same_class)
- **`_merge_overlapping_same_class`** *(function, L77)* — Called by (2): `api/app/ingest/cropper.py:433` (export_page_crops), `api/app/ingest/cropper.py:459` (export_page_crops)
- **`_associate_captions`** *(function, L125)* — Called by (2): `api/app/ingest/cropper.py:452` (export_page_crops), `api/app/ingest/cropper.py:453` (export_page_crops)
- **`_expand_figure_for_labels`** *(function, L209)* — Called by (1): `api/app/ingest/cropper.py:456` (export_page_crops)
- **`_suppress_absorbed_texts`** *(function, L315)* — Called by (1): `api/app/ingest/cropper.py:460` (export_page_crops)
- **`_sort_reading_order`** *(function, L350)* — Called by (1): `api/app/ingest/cropper.py:461` (export_page_crops)
- **`_to_block_type`** *(function, L399)* — Called by (1): `api/app/ingest/cropper.py:472` (export_page_crops)
- **`export_page_crops`** *(function, L409)* — Called by (5): `api/app/ingest/pipeline.py:47` (ingest_document_sync), `tests/test_ingest.py:433` (test_onnx_detector_pipeline_with_mocked_session), `tests/test_ingest.py:632` (test_onnx_pdf_text_hint_population_and_duplicate_caption_dedup), `tests/test_ingest.py:729` (test_stacked_figures_not_merged_and_footer_badge_filtered), `tests/test_ingest.py:782` (test_prose_beside_figure_not_swallowed_during_label_expansion)

### `api/app/ingest/multi_format.py`
- **`_ReadableHtmlParser`** *(class, L21)* — Called by (2): `api/app/ingest/multi_format.py:156` (_extract_epub), `api/app/ingest/multi_format.py:231` (_extract_html)
- **`_chunk_blocks_into_pages`** *(function, L80)* — Called by (4): `api/app/ingest/multi_format.py:162` (_extract_epub), `api/app/ingest/multi_format.py:184` (_extract_docx), `api/app/ingest/multi_format.py:226` (_extract_markdown_or_text), `api/app/ingest/multi_format.py:234` (_extract_html)
- **`_read_zip_member_safe`** *(function, L107)* — Called by (5): `api/app/ingest/multi_format.py:128` (_extract_epub), `api/app/ingest/multi_format.py:137` (_extract_epub), `api/app/ingest/multi_format.py:155` (_extract_epub), `api/app/ingest/multi_format.py:172` (_extract_docx), `api/app/ingest/multi_format.py:197` (_extract_pptx)
- **`_extract_epub`** *(function, L120)* — Called by (1): `api/app/ingest/multi_format.py:273` (parse_multi_format_bytes)
- **`_extract_docx`** *(function, L166)* — Called by (1): `api/app/ingest/multi_format.py:276` (parse_multi_format_bytes)
- **`_extract_pptx`** *(function, L187)* — Called by (1): `api/app/ingest/multi_format.py:279` (parse_multi_format_bytes)
- **`_extract_markdown_or_text`** *(function, L211)* — Called by (1): `api/app/ingest/multi_format.py:284` (parse_multi_format_bytes)
- **`_extract_html`** *(function, L229)* — Called by (1): `api/app/ingest/multi_format.py:282` (parse_multi_format_bytes)
- **`_extract_archive_images`** *(function, L237)* — Called by (3): `api/app/ingest/multi_format.py:274` (parse_multi_format_bytes), `api/app/ingest/multi_format.py:277` (parse_multi_format_bytes), `api/app/ingest/multi_format.py:280` (parse_multi_format_bytes)
- **`parse_multi_format_bytes`** *(function, L268)* — Called by (6): `api/app/routes_parity.py:254` (api_import_multi_format), `api/app/routes_parity.py:280` (api_import_url), `api/app/routes_parity.py:295` (api_import_html), `tests/test_parity_features.py:101` (test_multi_format_docx_pptx_epub_html), `tests/test_parity_features.py:106` (test_multi_format_docx_pptx_epub_html), `tests/test_parity_features.py:110` (test_multi_format_docx_pptx_epub_html)
- **`_validate_public_url`** *(function, L404)* — Called by (2): `api/app/ingest/multi_format.py:442` (_SafeRedirectHandler.redirect_request), `api/app/ingest/multi_format.py:448` (fetch_url_html_safe)
- **`_SafeRedirectHandler`** *(class, L440)* — Called by (1): `api/app/ingest/multi_format.py:450` (fetch_url_html_safe)

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `api/app/ingest/normalize.py` | `TextBlockInfo`, `VectorCluster`, `RasterBlock`, `TableHint`, `NormalizedPage`, `_clamp_box` | — |
| `api/app/ingest/layout.py` | `LayoutClass`, `DetectedRegion`, `_box_area`, `_intersection_area`, `_boxes_close_or_overlap`, `_merge_boxes` | — |
| `api/app/ingest/pipeline.py` | `ingest_document_sync`, `ingest_document` | — |
| `api/app/ingest/cropper.py` | `_WorkingRegion`, `_box_area`, `_intersection_area`, `_should_merge_same_class`, `_merge_overlapping_same_class`, `_associate_captions` | — |
| `api/app/ingest/multi_format.py` | `_ReadableHtmlParser`, `_chunk_blocks_into_pages`, `_read_zip_member_safe`, `_extract_epub`, `_extract_docx`, `_extract_pptx` | — |
| `api/app/ingest/__init__.py` | — | — |
