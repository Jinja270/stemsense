# 11 · Scripts — Symbol Callers & Dependency Graph

## Key symbols & callers

### `scripts/hardware_probe.py`
- **`_get_ram_gb`** *(function, L44)* — Called by (1): `scripts/hardware_probe.py:84` (run_stage1)
- **`MEMORYSTATUSEX`** *(class, L47)* — Called by (1): `scripts/hardware_probe.py:60` (_get_ram_gb)
- **`run_stage1`** *(function, L80)* — Called by (2): `scripts/hardware_probe.py:183` (main), `tests/test_tts.py:559` (test_hardware_probe_stage1_and_env_update)
- **`run_stage2_benchmark`** *(function, L112)* — Called by (1): `scripts/hardware_probe.py:186` (main)
- **`update_env_tts_provider`** *(function, L157)* — Called by (3): `scripts/hardware_probe.py:206` (main), `tests/test_tts.py:566` (test_hardware_probe_stage1_and_env_update), `tests/test_tts.py:570` (test_hardware_probe_stage1_and_env_update)
- **`main`** *(function, L175)* — Called by (9): `launch_stemsense.py:214` (<module>), `scripts/benchmark_ocr.py:316` (<module>), `scripts/benchmark_ocr_followup.py:202` (<module>), `scripts/benchmark_stt.py:225` (<module>), `scripts/download_ncert_11_12.py:129` (<module>), `scripts/hardware_probe.py:225` (<module>) *(+3 more)*

### `scripts/benchmark_ncert.py`
- **`_sample_targets`** *(function, L28)* — Called by (1): `scripts/benchmark_ncert.py:60` (run_benchmark)
- **`run_benchmark`** *(function, L59)* — Called by (1): `scripts/benchmark_ncert.py:182` (<module>)

### `scripts/benchmark_ocr.py`
- **`_norm_text`** *(function, L30)* — Called by (4): `scripts/benchmark_ocr.py:46` (_cer_wer), `scripts/benchmark_ocr.py:47` (_cer_wer), `scripts/benchmark_ocr_followup.py:36` (_cer_wer), `scripts/benchmark_ocr_followup.py:37` (_cer_wer)
- **`_norm_latex`** *(function, L36)* — Called by (4): `scripts/benchmark_ocr.py:158` (benchmark_rapid_latex_ocr), `scripts/benchmark_ocr.py:159` (benchmark_rapid_latex_ocr), `scripts/benchmark_ocr.py:265` (benchmark_cloud_groq_vision), `scripts/benchmark_ocr.py:266` (benchmark_cloud_groq_vision)
- **`_cer_wer`** *(function, L45)* — Called by (4): `scripts/benchmark_ocr.py:116` (benchmark_rapidocr), `scripts/benchmark_ocr.py:214` (benchmark_cloud_groq_vision), `scripts/benchmark_ocr_followup.py:55` (_run_rapid), `scripts/benchmark_ocr_followup.py:166` (main)
- **`_get_groq_client`** *(function, L58)* — Called by (2): `scripts/benchmark_ocr.py:185` (benchmark_cloud_groq_vision), `scripts/benchmark_stt.py:132` (benchmark_cloud_stt)
- **`_img_to_data_url`** *(function, L71)* — Called by (2): `scripts/benchmark_ocr.py:192` (benchmark_cloud_groq_vision), `scripts/benchmark_ocr.py:243` (benchmark_cloud_groq_vision)
- **`benchmark_rapidocr`** *(function, L77)* — Called by (2): `scripts/benchmark_ocr.py:295` (main), `scripts/benchmark_ocr.py:297` (main)
- **`benchmark_rapid_latex_ocr`** *(function, L144)* — Called by (1): `scripts/benchmark_ocr.py:303` (main)
- **`benchmark_cloud_groq_vision`** *(function, L184)* — Called by (1): `scripts/benchmark_ocr.py:308` (main)
- **`main`** *(function, L288)* — Called by (9): `launch_stemsense.py:214` (<module>), `scripts/benchmark_ocr.py:316` (<module>), `scripts/benchmark_ocr_followup.py:202` (<module>), `scripts/benchmark_stt.py:225` (<module>), `scripts/download_ncert_11_12.py:129` (<module>), `scripts/hardware_probe.py:225` (<module>) *(+3 more)*

### `scripts/benchmark_ocr_followup.py`
- **`_norm_text`** *(function, L29)* — Called by (4): `scripts/benchmark_ocr.py:46` (_cer_wer), `scripts/benchmark_ocr.py:47` (_cer_wer), `scripts/benchmark_ocr_followup.py:36` (_cer_wer), `scripts/benchmark_ocr_followup.py:37` (_cer_wer)
- **`_cer_wer`** *(function, L35)* — Called by (4): `scripts/benchmark_ocr.py:116` (benchmark_rapidocr), `scripts/benchmark_ocr.py:214` (benchmark_cloud_groq_vision), `scripts/benchmark_ocr_followup.py:55` (_run_rapid), `scripts/benchmark_ocr_followup.py:166` (main)
- **`_run_rapid`** *(function, L45)* — Called by (2): `scripts/benchmark_ocr_followup.py:85` (main), `scripts/benchmark_ocr_followup.py:128` (main)
- **`main`** *(function, L72)* — Called by (9): `launch_stemsense.py:214` (<module>), `scripts/benchmark_ocr.py:316` (<module>), `scripts/benchmark_ocr_followup.py:202` (<module>), `scripts/benchmark_stt.py:225` (<module>), `scripts/download_ncert_11_12.py:129` (<module>), `scripts/hardware_probe.py:225` (<module>) *(+3 more)*

### `scripts/benchmark_stt.py`
- **`_norm`** *(function, L27)* — Called by (2): `scripts/benchmark_stt.py:35` (_metrics), `scripts/benchmark_stt.py:36` (_metrics)
- **`_metrics`** *(function, L34)* — Called by (2): `scripts/benchmark_stt.py:87` (benchmark_local_whisper), `scripts/benchmark_stt.py:151` (benchmark_cloud_stt)
- **`_get_groq_client`** *(function, L47)* — Called by (2): `scripts/benchmark_ocr.py:185` (benchmark_cloud_groq_vision), `scripts/benchmark_stt.py:132` (benchmark_cloud_stt)
- **`_load_wav_f32`** *(function, L59)* — Called by (2): `scripts/benchmark_stt.py:75` (benchmark_local_whisper), `scripts/benchmark_stt.py:81` (benchmark_local_whisper)
- **`benchmark_local_whisper`** *(function, L66)* — Called by (1): `scripts/benchmark_stt.py:210` (main)
- **`benchmark_cloud_stt`** *(function, L131)* — Called by (1): `scripts/benchmark_stt.py:216` (main)
- **`main`** *(function, L188)* — Called by (9): `launch_stemsense.py:214` (<module>), `scripts/benchmark_ocr.py:316` (<module>), `scripts/benchmark_ocr_followup.py:202` (<module>), `scripts/benchmark_stt.py:225` (<module>), `scripts/download_ncert_11_12.py:129` (<module>), `scripts/hardware_probe.py:225` (<module>) *(+3 more)*

### `scripts/download_ncert_11_12.py`
- **`_download_pdf`** *(function, L38)* — Called by (1): `scripts/download_ncert_11_12.py:107` (main)
- **`_index_pdf`** *(function, L73)* — Called by (1): `scripts/download_ncert_11_12.py:114` (main)
- **`main`** *(function, L95)* — Called by (9): `launch_stemsense.py:214` (<module>), `scripts/benchmark_ocr.py:316` (<module>), `scripts/benchmark_ocr_followup.py:202` (<module>), `scripts/benchmark_stt.py:225` (<module>), `scripts/download_ncert_11_12.py:129` (<module>), `scripts/hardware_probe.py:225` (<module>) *(+3 more)*

### `scripts/install_stemsense.py`
- **`_say`** *(function, L30)* — Called by (13): `scripts/install_stemsense.py:53` (_check_prereqs), `scripts/install_stemsense.py:56` (_check_prereqs), `scripts/install_stemsense.py:63` (_ensure_venv), `scripts/install_stemsense.py:65` (_ensure_venv), `scripts/install_stemsense.py:74` (_download_if_missing), `scripts/install_stemsense.py:91` (_ensure_env) *(+7 more)*
- **`_venv_python`** *(function, L45)* — Called by (2): `launch_stemsense.py:138` (main), `scripts/install_stemsense.py:61` (_ensure_venv)
- **`_check_prereqs`** *(function, L51)* — Called by (1): `scripts/install_stemsense.py:120` (main)
- **`_ensure_venv`** *(function, L60)* — Called by (1): `scripts/install_stemsense.py:121` (main)
- **`_download_if_missing`** *(function, L70)* — Called by (2): `scripts/install_stemsense.py:131` (main), `scripts/install_stemsense.py:132` (main)
- **`_ensure_env`** *(function, L78)* — Called by (1): `scripts/install_stemsense.py:122` (main)
- **`_create_windows_shortcut`** *(function, L94)* — Called by (1): `scripts/install_stemsense.py:147` (main)
- **`main`** *(function, L112)* — Called by (9): `launch_stemsense.py:214` (<module>), `scripts/benchmark_ocr.py:316` (<module>), `scripts/benchmark_ocr_followup.py:202` (<module>), `scripts/benchmark_stt.py:225` (<module>), `scripts/download_ncert_11_12.py:129` (<module>), `scripts/hardware_probe.py:225` (<module>) *(+3 more)*

### `scripts/prepare_bench_fixtures.py`
- **`_resample_to_16k`** *(function, L69)* — Called by (1): `scripts/prepare_bench_fixtures.py:88` (generate_audio_fixtures)
- **`generate_audio_fixtures`** *(function, L79)* — Called by (1): `scripts/prepare_bench_fixtures.py:217` (main)
- **`generate_ocr_fixtures`** *(function, L104)* — Called by (1): `scripts/prepare_bench_fixtures.py:218` (main)
- **`generate_math_fixtures`** *(function, L155)* — Called by (1): `scripts/prepare_bench_fixtures.py:219` (main)
- **`main`** *(function, L216)* — Called by (9): `launch_stemsense.py:214` (<module>), `scripts/benchmark_ocr.py:316` (<module>), `scripts/benchmark_ocr_followup.py:202` (<module>), `scripts/benchmark_stt.py:225` (<module>), `scripts/download_ncert_11_12.py:129` (<module>), `scripts/hardware_probe.py:225` (<module>) *(+3 more)*

### `scripts/prepare_demo_page.py`
- **`_slice_pdf_page`** *(function, L58)* — Called by (2): `scripts/prepare_demo_page.py:228` (build_p175), `scripts/prepare_demo_page.py:590` (build_p176)
- **`_find_line_bbox_px`** *(function, L71)* — Called by (5): `scripts/prepare_demo_page.py:253` (build_p175), `scripts/prepare_demo_page.py:254` (build_p175), `scripts/prepare_demo_page.py:255` (build_p175), `scripts/prepare_demo_page.py:259` (build_p175), `scripts/prepare_demo_page.py:263` (build_p175)
- **`_union_bboxes`** *(function, L105)* — Called by (1): `scripts/prepare_demo_page.py:251` (build_p175)
- **`_crop_with_url`** *(function, L117)* — Called by (10): `scripts/prepare_demo_page.py:292` (build_p175), `scripts/prepare_demo_page.py:333` (build_p175), `scripts/prepare_demo_page.py:346` (build_p175), `scripts/prepare_demo_page.py:362` (build_p175), `scripts/prepare_demo_page.py:375` (build_p175), `scripts/prepare_demo_page.py:385` (build_p175) *(+4 more)*
- **`_synthetic_text_crop`** *(function, L142)* — Called by (3): `scripts/prepare_demo_page.py:418` (build_p175), `scripts/prepare_demo_page.py:433` (build_p175), `scripts/prepare_demo_page.py:448` (build_p175)
- **`_load_verified_circuit_diagram`** *(function, L164)* — Called by (1): `scripts/prepare_demo_page.py:398` (build_p175)
- **`build_p175`** *(function, L222)* — Called by (1): `scripts/prepare_demo_page.py:720` (main)
- **`build_p176`** *(function, L584)* — Called by (1): `scripts/prepare_demo_page.py:732` (main)
- **`main`** *(function, L716)* — Called by (9): `launch_stemsense.py:214` (<module>), `scripts/benchmark_ocr.py:316` (<module>), `scripts/benchmark_ocr_followup.py:202` (<module>), `scripts/benchmark_stt.py:225` (<module>), `scripts/download_ncert_11_12.py:129` (<module>), `scripts/hardware_probe.py:225` (<module>) *(+3 more)*

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `scripts/hardware_probe.py` | `_get_ram_gb`, `MEMORYSTATUSEX`, `run_stage1`, `run_stage2_benchmark`, `update_env_tts_provider`, `main` | — |
| `scripts/benchmark_ncert.py` | `_sample_targets`, `run_benchmark` | — |
| `scripts/benchmark_ocr.py` | `_norm_text`, `_norm_latex`, `_cer_wer`, `_get_groq_client`, `_img_to_data_url`, `benchmark_rapidocr` | — |
| `scripts/benchmark_ocr_followup.py` | `_norm_text`, `_cer_wer`, `_run_rapid`, `main` | — |
| `scripts/benchmark_stt.py` | `_norm`, `_metrics`, `_get_groq_client`, `_load_wav_f32`, `benchmark_local_whisper`, `benchmark_cloud_stt` | — |
| `scripts/download_ncert_11_12.py` | `_download_pdf`, `_index_pdf`, `main` | — |
| `scripts/install_stemsense.py` | `_say`, `_venv_python`, `_check_prereqs`, `_ensure_venv`, `_download_if_missing`, `_ensure_env` | — |
| `scripts/prepare_bench_fixtures.py` | `_resample_to_16k`, `generate_audio_fixtures`, `generate_ocr_fixtures`, `generate_math_fixtures`, `main` | — |
| `scripts/prepare_demo_page.py` | `_dedup_lines`, `_slice_pdf_page`, `_find_line_bbox_px`, `_union_bboxes`, `_crop_with_url`, `_synthetic_text_crop` | — |
