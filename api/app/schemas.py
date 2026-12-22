"""Shared Pydantic v2 schemas for the STEMSense backend pipeline."""

from __future__ import annotations

from enum import Enum

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, model_validator


class BlockType(str, Enum):
    """Content type of a detected page region or extracted block."""

    text = "text"
    equation = "equation"
    diagram = "diagram"
    table = "table"


class DiagramType(str, Enum):
    """Visual subtype of a STEM diagram region."""

    flowchart = "flowchart"
    biology_diagram = "biology_diagram"
    circuit = "circuit"
    plot = "plot"
    other = "other"


class EquationDomain(str, Enum):
    """Domain classification guiding deterministic verification."""

    algebraic_calculus = "algebraic_calculus"
    derivation_steps = "derivation_steps"
    physics_units = "physics_units"
    chemical_equation = "chemical_equation"
    other = "other"


class ConfidenceLevel(str, Enum):
    """Overall verification confidence level."""

    high = "high"
    medium = "medium"
    low = "low"


class BBox(BaseModel):
    """Axis-aligned pixel bounding box in 300-DPI normalized page coordinates."""

    x1: int = Field(..., ge=0, description="Left x-coordinate in pixels")
    y1: int = Field(..., ge=0, description="Top y-coordinate in pixels")
    x2: int = Field(..., ge=0, description="Right x-coordinate in pixels")
    y2: int = Field(..., ge=0, description="Bottom y-coordinate in pixels")

    @model_validator(mode="after")
    def _validate_bounds(self) -> BBox:
        if self.x2 < self.x1:
            raise ValueError(f"BBox x2 ({self.x2}) must be >= x1 ({self.x1})")
        if self.y2 < self.y1:
            raise ValueError(f"BBox y2 ({self.y2}) must be >= y1 ({self.y1})")
        return self

    @property
    def width(self) -> int:
        """Width of the bounding box in pixels."""
        return self.x2 - self.x1

    @property
    def height(self) -> int:
        """Height of the bounding box in pixels."""
        return self.y2 - self.y1


class RegionCrop(BaseModel):
    """Normalized, margin-padded crop of a single detected page region."""

    region_id: str
    page_number: int = Field(..., ge=1)
    block_type: BlockType
    bbox: BBox
    image_path: str
    image_width: int = Field(..., gt=0)
    image_height: int = Field(..., gt=0)
    caption_text: str | None = None
    text_hint: str | None = None
    table_hint_rows: list[list[str]] | None = None
    image_base64: str | None = None
    crop_url: str | None = None
    order_index: int = Field(default=0, ge=0)


class DiagramNode(BaseModel):
    """Node or labeled entity inside a flowchart or biology diagram."""

    id: str
    label: str
    role: str | None = None
    description: str | None = None


class DiagramEdge(BaseModel):
    """Directed or undirected link between two DiagramNode IDs."""

    model_config = ConfigDict(populate_by_name=True)

    source: str = Field(
        ...,
        validation_alias=AliasChoices("source", "from", "from_id"),
        description="Origin node id",
    )
    target: str = Field(
        ...,
        validation_alias=AliasChoices("target", "to", "to_id"),
        description="Destination node id",
    )
    label: str | None = None
    directed: bool = True


class CircuitComponent(BaseModel):
    """Component in an electrical or electronic circuit diagram."""

    id: str
    type: str
    label: str | None = None
    value: str | None = None


class CircuitConnection(BaseModel):
    """Electrical connection between two circuit components or terminals."""

    model_config = ConfigDict(populate_by_name=True)

    source: str = Field(
        ...,
        validation_alias=AliasChoices("source", "from", "from_id"),
        description="Origin component id",
    )
    target: str = Field(
        ...,
        validation_alias=AliasChoices("target", "to", "to_id"),
        description="Destination component id",
    )
    label: str | None = None


class PlotAxis(BaseModel):
    """Axis metadata for a scientific plot or graph."""

    name: str
    label: str | None = None
    unit: str | None = None
    range_min: str | float | None = None
    range_max: str | float | None = None
    ticks: list[str] = Field(default_factory=list)


class PlotCurve(BaseModel):
    """Single plotted curve or data series in a scientific graph."""

    label: str | None = None
    description: str | None = None
    trend: str | None = None
    key_points: list[str] = Field(default_factory=list)


class DiagramData(BaseModel):
    """Structured lossless representation of a STEM diagram, circuit, or plot."""

    diagram_type: DiagramType = DiagramType.other
    title: str | None = None
    nodes: list[DiagramNode] = Field(default_factory=list)
    edges: list[DiagramEdge] = Field(default_factory=list)
    components: list[CircuitComponent] = Field(default_factory=list)
    connections: list[CircuitConnection] = Field(default_factory=list)
    axes: list[PlotAxis] = Field(default_factory=list)
    curves: list[PlotCurve] = Field(default_factory=list)
    key_trends: list[str] = Field(default_factory=list)
    labels: list[str] = Field(default_factory=list)
    summary_en: str = ""
    summary_hi: str = ""


class TableData(BaseModel):
    """Structured representation of a tabular region."""

    headers: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)
    summary_en: str = ""
    summary_hi: str = ""


class EquationStep(BaseModel):
    """Single step in a multi-step mathematical or scientific derivation."""

    latex: str
    explanation_en: str = ""
    explanation_hi: str = ""


class EquationData(BaseModel):
    """Structured representation of a mathematical, physics, or chemical equation."""

    latex: str
    domain: EquationDomain = EquationDomain.other
    spoken_en: str = ""
    spoken_hi: str = ""
    steps: list[EquationStep] = Field(default_factory=list)
    is_multi_step: bool = False


class VerificationResult(BaseModel):
    """Deterministic multi-tier verification outcome for a PageBlock."""

    tier_passed: int = Field(default=0, ge=0, le=3)
    valid_syntax: bool = True
    valid_symbolic: bool | None = None
    structural_valid: bool = True
    confidence: ConfidenceLevel = ConfidenceLevel.high
    warnings_en: list[str] = Field(default_factory=list)
    warnings_hi: list[str] = Field(default_factory=list)


class PageBlock(BaseModel):
    """Extracted, bilingual, and verified block on a document page."""

    block_id: str
    page_number: int = Field(..., ge=1)
    order_index: int = Field(..., ge=0)
    block_type: BlockType
    source_crop: RegionCrop | None = None
    text_en: str | None = None
    text_hi: str | None = None
    diagram: DiagramData | None = None
    table: TableData | None = None
    equation: EquationData | None = None
    verification: VerificationResult | None = None


class PageResult(BaseModel):
    """Normalized page metadata, region crops, and verified blocks."""

    page_number: int = Field(..., ge=1)
    width_px: int = Field(..., gt=0)
    height_px: int = Field(..., gt=0)
    clean_page_image_path: str
    clean_page_url: str | None = None
    crops: list[RegionCrop] = Field(default_factory=list)
    blocks: list[PageBlock] = Field(default_factory=list)


class DocumentAnalysisResponse(BaseModel):
    """Top-level response payload returned by POST /api/v1/analyze."""

    session_id: str
    filename: str
    page_count: int = Field(..., ge=0)
    pages: list[PageResult] = Field(default_factory=list)
    processing_ms: float = Field(default=0.0, ge=0.0)
    warnings: list[str] = Field(default_factory=list)
