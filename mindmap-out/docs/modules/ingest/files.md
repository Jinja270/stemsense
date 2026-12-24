# 05 · Ingest — Files

| File | Lines | Dependents | Summary |
| :-- | --: | --: | :-- |
| `api/app/ingest/normalize.py` | 707 | 6 | Lossless PDF rendering and image normalization for 300-DPI STEMSense ingestion. |
| `api/app/ingest/layout.py` | 914 | 5 | Document layout detection via DocLayout-YOLO ONNX with deterministic offline fallback. |
| `api/app/ingest/pipeline.py` | 82 | 4 | Ingestion pipeline entry points combining normalization, layout detection, and cropping. |
| `api/app/ingest/cropper.py` | 519 | 3 | Region merging, caption association, label expansion, column-aware ordering, and PNG export. |
| `api/app/ingest/multi_format.py` | 459 | 2 | Multi-format document ingestion: EPUB, DOCX, PPTX, HTML, Markdown, TXT, and Web URLs. |
| `api/app/ingest/__init__.py` | 41 | 1 | Lossless PDF & image ingestion and region cropping engine. |
