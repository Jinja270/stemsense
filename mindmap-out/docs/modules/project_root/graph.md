# 01 · Project Root — Symbol Callers & Dependency Graph

## Key symbols & callers

### `launch_stemsense.py`
- **`_configure_logging`** *(function, L24)* — Called by (1): `launch_stemsense.py:134` (main)
- **`_venv_python`** *(function, L35)* — Called by (2): `launch_stemsense.py:138` (main), `scripts/install_stemsense.py:61` (_ensure_venv)
- **`_app_profile_dir`** *(function, L44)* — Called by (1): `launch_stemsense.py:184` (main)
- **`find_chromium_browser`** *(function, L51)* — Called by (1): `launch_stemsense.py:182` (main)
- **`_poll_url`** *(function, L85)* — Called by (2): `launch_stemsense.py:163` (main), `launch_stemsense.py:164` (main)
- **`_kill_tree`** *(function, L97)* — Called by (2): `launch_stemsense.py:208` (main), `launch_stemsense.py:209` (main)
- **`_chime`** *(function, L118)* — Called by (1): `launch_stemsense.py:180` (main)
- **`main`** *(function, L133)* — Called by (9): `launch_stemsense.py:214` (<module>), `scripts/benchmark_ocr.py:316` (<module>), `scripts/benchmark_ocr_followup.py:202` (<module>), `scripts/benchmark_stt.py:225` (<module>), `scripts/download_ncert_11_12.py:129` (<module>), `scripts/hardware_probe.py:225` (<module>) *(+3 more)*

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `launch_stemsense.py` | `_configure_logging`, `_venv_python`, `_app_profile_dir`, `find_chromium_browser`, `_poll_url`, `_kill_tree` | — |
