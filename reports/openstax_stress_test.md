# OpenStax Complex-Textbook Stress Test Report

Tested the single hardest figure-dense page from each of the 6 sliced OpenStax chapters
through STEMSense's live pipeline (layout detection -> 300-DPI cropping -> Groq VLM
extraction -> 3-tier verification gate -> Teacher Mode narration & Guided Diagram Tour).

## 1. Per-Chapter Summary Table

| Chapter | Page | Raw PDF Images / Vector Drawings | Diagrams Detected | Equations Detected | Tier 1-3 Pass / Flagged | Latency (s) |
| --- | --- | --- | ---: | ---: | --- | ---: |
| Wave Optics: Interference & Diffraction | Slice p.3 (orig p.121) | 1 img / 36 vec | 1 | 0 | 5 pass / 0 flagged | 18.58 |
| DC Circuits & Kirchhoff's Rules | Slice p.3 (orig p.438) | 2 img / 14 vec | 2 | 0 | 7 pass / 0 flagged | 27.11 |
| Quantum Mechanics & Wave Functions | Slice p.6 (orig p.318) | 0 img / 379 vec | 0 | 5 | 11 pass / 5 flagged | 20.04 |
| Derivatives & Riemann Integrals | Slice p.4 (orig p.454) | 3 img / 253 vec | 4 | 3 | 7 pass / 3 flagged | 14.30 |
| VSEPR Geometry & Phase Diagrams | Slice p.3 (orig p.353) | 2 img / 111 vec | 2 | 0 | 8 pass / 0 flagged | 18.58 |
| DNA Replication & Transcription | Slice p.2 (orig p.414) | 1 img / 7 vec | 2 | 0 | 11 pass / 0 flagged | 8.52 |

## 2. Sample Explanations (Guided Tour + Teacher Mode)

### Wave Optics: Interference & Diffraction (`openstax-wave-optics`, orig p.121)
- **Target block:** `blk_p001_r04` (`diagram`) | **Crops saved:** 6
- **Crop paths:** `tmp/openstax_stress_crops/openstax-wave-optics/page_001_clean.png`, `tmp/openstax_stress_crops/openstax-wave-optics/page_001_r01_text.png`, `tmp/openstax_stress_crops/openstax-wave-optics/page_001_r02_text.png`, `tmp/openstax_stress_crops/openstax-wave-optics/page_001_r03_text.png`

**Guided Diagram Tour (overview + first 3 steps):**
- Overview: Wave amplitude addition
  1. **Base frame:** Start with a wide horizontal rectangle, split down the middle, each half about twice as tall as it is wide. This frames the two scenarios side by side.
  2. **Constructive waves:** In the left half, draw two identical sine waves beginning at the left edge, both in phase; their peaks line up, and then sketch a bold solid curve that follows the sum, reaching double height.
  3. **Destructive waves:** In the right half, draw the same first sine wave, then a second one shifted right by half a wavelength so peaks meet troughs; add a thin dashed curve that stays near zero, showing cancellation.

**Teacher Mode Explanation:**
> Picture a wide rectangle split into two side‑by‑side panels, each about twice as tall as it is wide. In the left panel, draw two identical sine curves starting at the left edge, both in phase, their crests aligning; the resulting curve, drawn in a bold solid line, reaches twice the original height. In the right panel, draw the same two sine curves but shift the second half a wavelength to the right so its crests line up with the first's troughs; the resulting curve, shown as a thin dashed line, stays near the baseline, illustrating near‑complete cancellation. Labels read ‘constructive’ above the left result and ‘destructive’ above the right, with arrows pointing from the original waves to each summed result.

### DC Circuits & Kirchhoff's Rules (`openstax-dc-circuits`, orig p.438)
- **Target block:** `blk_p001_r01` (`diagram`) | **Crops saved:** 8
- **Crop paths:** `tmp/openstax_stress_crops/openstax-dc-circuits/page_001_clean.png`, `tmp/openstax_stress_crops/openstax-dc-circuits/page_001_r01_diagram.png`, `tmp/openstax_stress_crops/openstax-dc-circuits/page_001_r02_text.png`, `tmp/openstax_stress_crops/openstax-dc-circuits/page_001_r03_text.png`

**Guided Diagram Tour (overview + first 3 steps):**
- Overview: Current into a junction equals current out, conserving charge
  1. **Draw junction circle:** Start with a small circle at the page center, like a coin, to mark the junction where wires meet.
  2. **Add incoming arrows:** From the left edge draw a solid arrow toward the circle and label it I₁; repeat from the right edge with arrow I₂.
  3. **Add outgoing arrows:** From the bottom of the circle draw two solid arrows pointing away, label them I₃ and I₄, showing currents leaving the node.

**Teacher Mode Explanation:**
> Picture a small circle representing a junction, about the size of a coin, placed at the center of the page. From the left side, a thick solid arrow labeled I₁ points toward the circle; from the right, a similar arrow I₂ also heads inward. Two arrows, I₃ and I₄, emerge from the bottom of the circle, pointing outward, each drawn as solid lines with arrowheads. The sum of the incoming currents I₁ plus I₂ equals the sum of the outgoing currents I₃ plus I₄, illustrating charge conservation at the node.

### Quantum Mechanics & Wave Functions (`openstax-quantum-mechanics`, orig p.318)
- **Target block:** `blk_p001_r01` (`text`) | **Crops saved:** 17
- **Crop paths:** `tmp/openstax_stress_crops/openstax-quantum-mechanics/page_001_clean.png`, `tmp/openstax_stress_crops/openstax-quantum-mechanics/page_001_r01_text.png`, `tmp/openstax_stress_crops/openstax-quantum-mechanics/page_001_r02_text.png`, `tmp/openstax_stress_crops/openstax-quantum-mechanics/page_001_r03_text.png`

**Guided Diagram Tour (overview + first 3 steps):**
- Overview: No content provided.
  - _(no spatial tour steps produced)_

**Teacher Mode Explanation:**
> I’m sorry, but I don’t have any text to explain from that block.

### Derivatives & Riemann Integrals (`openstax-calculus-integrals`, orig p.454)
- **Target block:** `blk_p001_r01` (`diagram`) | **Crops saved:** 11
- **Crop paths:** `tmp/openstax_stress_crops/openstax-calculus-integrals/page_001_clean.png`, `tmp/openstax_stress_crops/openstax-calculus-integrals/page_001_r01_diagram.png`, `tmp/openstax_stress_crops/openstax-calculus-integrals/page_001_r02_text.png`, `tmp/openstax_stress_crops/openstax-calculus-integrals/page_001_r03_equation.png`

**Guided Diagram Tour (overview + first 3 steps):**
- Overview: Left‑endpoint rectangle approximation with four equal subintervals
  1. **Draw base line:** Start with a straight horizontal line for the x‑axis, marking the leftmost point as a and the rightmost as b.
  2. **Mark intervals:** Divide the line into four equal segments, placing small vertical tick marks at each division.
  3. **Add rectangles:** From each left tick, draw a vertical line up to the curve, then a horizontal line to the next tick, and close the shape back down, forming a rectangle.

**Teacher Mode Explanation:**
> Picture a horizontal rectangle representing the interval from a to b, split into four equal sections. At the left edge of each section draw a vertical bar rising up to the curve, forming four adjacent rectangles. The tops of the bars follow the curve’s height at each left endpoint, and the rectangle bases sit on the horizontal axis. The total shaded area is the sum of these four rectangle areas, approximating the region under the curve.

### VSEPR Geometry & Phase Diagrams (`openstax-chem-vsepr-phase`, orig p.353)
- **Target block:** `blk_p001_r02` (`diagram`) | **Crops saved:** 9
- **Crop paths:** `tmp/openstax_stress_crops/openstax-chem-vsepr-phase/page_001_clean.png`, `tmp/openstax_stress_crops/openstax-chem-vsepr-phase/page_001_r01_diagram.png`, `tmp/openstax_stress_crops/openstax-chem-vsepr-phase/page_001_r02_diagram.png`, `tmp/openstax_stress_crops/openstax-chem-vsepr-phase/page_001_r03_text.png`

**Guided Diagram Tour (overview + first 3 steps):**
- Overview: Ammonia’s shape is trigonal pyramidal due to one lone pair on nitrogen
  1. **Place nitrogen:** Begin with a central dot representing the nitrogen atom.
  2. **Draw three hydrogen bonds:** From that dot, extend three solid lines down to the corners of an imagined equilateral triangle, each ending with a hydrogen label.
  3. **Indicate lone pair region:** Imagine a small shaded region occupying the fourth corner of the tetrahedral electron cloud, pushing the three bonds slightly inward.

**Teacher Mode Explanation:**
> Imagine a pyramid with a triangular base, like a three‑sided tent. At the apex sits a nitrogen atom, and three hydrogen atoms form the base corners. The electron‑pair geometry around nitrogen is a full tetrahedron, but one corner is occupied by a lone pair, so the molecular shape becomes trigonal pyramidal. The H‑N‑H angles are a bit less than the ideal 109.5 degrees because the lone pair pushes the bonds closer together.

### DNA Replication & Transcription (`openstax-bio-central-dogma`, orig p.414)
- **Target block:** `blk_p001_r02` (`diagram`) | **Crops saved:** 12
- **Crop paths:** `tmp/openstax_stress_crops/openstax-bio-central-dogma/page_001_clean.png`, `tmp/openstax_stress_crops/openstax-bio-central-dogma/page_001_r01_text.png`, `tmp/openstax_stress_crops/openstax-bio-central-dogma/page_001_r02_diagram.png`, `tmp/openstax_stress_crops/openstax-bio-central-dogma/page_001_r03_text.png`

**Guided Diagram Tour (overview + first 3 steps):**
- Overview: σ subunit recognition
  - _(no spatial tour steps produced)_

**Teacher Mode Explanation:**
> This block contains a diagram.

## 3. Failures / Edge Cases Found

### Quantum Mechanics & Wave Functions (`openstax-quantum-mechanics`)
- `blk_p001_r04` (equation, T0): Equation LaTeX string is empty.
- `blk_p001_r08` (equation, T0): Equation LaTeX string is empty.
- `blk_p001_r10` (equation, T0): Equation LaTeX string is empty.
- `blk_p001_r12` (equation, T0): Equation LaTeX string is empty.
- `blk_p001_r15` (equation, T0): Equation LaTeX string is empty.
- Missed visual content: raw PDF had 0 images and 379 vector drawings, but 0 diagram blocks were detected.

### Derivatives & Riemann Integrals (`openstax-calculus-integrals`)
- `blk_p001_r03` (equation, T0): Equation LaTeX string is empty.
- `blk_p001_r07` (equation, T0): Equation LaTeX string is empty.
- `blk_p001_r10` (equation, T0): Equation LaTeX string is empty.
