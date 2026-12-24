# 05 · Ingest

## Key entry points

- `api/app/ingest/normalize.py` — Lossless PDF rendering and image normalization for 300-DPI STEMSense ingestion.
- `api/app/ingest/layout.py` — Document layout detection via DocLayout-YOLO ONNX with deterministic offline fallback.
- `api/app/ingest/pipeline.py` — Ingestion pipeline entry points combining normalization, layout detection, and cropping.
- `api/app/ingest/cropper.py` — Region merging, caption association, label expansion, column-aware ordering, and PNG export.
- `api/app/ingest/multi_format.py` — Multi-format document ingestion: EPUB, DOCX, PPTX, HTML, Markdown, TXT, and Web URLs.

## Dependencies

- **Depends on:** API
- **Used by:** Scripts, API

## Details

- [Full file list](files.md)
- [Symbol callers & dependency graph](graph.md)
