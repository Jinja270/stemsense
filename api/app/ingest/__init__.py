"""Lossless PDF & image ingestion and region cropping engine."""

from api.app.ingest.cropper import export_page_crops
from api.app.ingest.layout import (
    DetectedRegion,
    DocLayoutONNXDetector,
    LayoutClass,
    detect_layout_deterministic,
    detect_page_layout,
)
from api.app.ingest.normalize import (
    NormalizedPage,
    RasterBlock,
    TableHint,
    TextBlockInfo,
    VectorCluster,
    normalize_document,
    normalize_image,
    normalize_pdf,
)
from api.app.ingest.pipeline import ingest_document, ingest_document_sync

__all__ = [
    "DetectedRegion",
    "DocLayoutONNXDetector",
    "LayoutClass",
    "NormalizedPage",
    "RasterBlock",
    "TableHint",
    "TextBlockInfo",
    "VectorCluster",
    "detect_layout_deterministic",
    "detect_page_layout",
    "export_page_crops",
    "ingest_document",
    "ingest_document_sync",
    "normalize_document",
    "normalize_image",
    "normalize_pdf",
]
