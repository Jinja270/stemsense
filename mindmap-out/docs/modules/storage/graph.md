# 06 · Storage — Symbol Callers & Dependency Graph

## Key symbols & callers

### `api/app/storage/db.py`
- **`_connect`** *(function, L18)* — Called by (16): `api/app/storage/db.py:30` (init_db), `api/app/storage/db.py:125` (register_user), `api/app/storage/db.py:143` (login_user), `api/app/storage/db.py:166` (logout_token), `api/app/storage/db.py:175` (get_user_by_token), `api/app/storage/db.py:192` (get_preferences) *(+10 more)*
- **`init_db`** *(function, L28)* — Called by (15): `api/app/storage/db.py:115` (register_user), `api/app/storage/db.py:141` (login_user), `api/app/storage/db.py:165` (logout_token), `api/app/storage/db.py:173` (get_user_by_token), `api/app/storage/db.py:191` (get_preferences), `api/app/storage/db.py:203` (save_preferences) *(+9 more)*
- **`_hash_password`** *(function, L93)* — Called by (2): `api/app/storage/db.py:129` (register_user), `api/app/storage/db.py:462` (confirm_password_reset)
- **`_verify_password`** *(function, L99)* — Called by (1): `api/app/storage/db.py:148` (login_user)
- **`_hash_token`** *(function, L110)* — Called by (6): `api/app/storage/db.py:135` (register_user), `api/app/storage/db.py:154` (login_user), `api/app/storage/db.py:167` (logout_token), `api/app/storage/db.py:183` (get_user_by_token), `api/app/storage/db.py:443` (request_password_reset), `api/app/storage/db.py:454` (confirm_password_reset)
- **`register_user`** *(function, L114)* — Called by (3): `api/app/routes_parity.py:315` (api_auth_register), `tests/test_parity_features.py:144` (test_sqlite_auth_sync_annotations_and_fts5_search), `tests/test_parity_features.py:256` (test_depth_upgrades_hindi_math_grade2_trace_reset_backup)
- **`login_user`** *(function, L140)* — Called by (3): `api/app/routes_parity.py:323` (api_auth_login), `tests/test_parity_features.py:149` (test_sqlite_auth_sync_annotations_and_fts5_search), `tests/test_parity_features.py:260` (test_depth_upgrades_hindi_math_grade2_trace_reset_backup)
- **`logout_token`** *(function, L162)* — Called by (1): `api/app/routes_parity.py:330` (api_auth_logout)
- **`get_user_by_token`** *(function, L170)* — Called by (2): `api/app/routes_parity.py:60` (_require_user), `tests/test_parity_features.py:147` (test_sqlite_auth_sync_annotations_and_fts5_search)
- **`get_preferences`** *(function, L190)* — Called by (2): `api/app/routes_parity.py:363` (api_get_prefs), `tests/test_parity_features.py:153` (test_sqlite_auth_sync_annotations_and_fts5_search)
- **`save_preferences`** *(function, L202)* — Called by (2): `api/app/routes_parity.py:369` (api_put_prefs), `tests/test_parity_features.py:152` (test_sqlite_auth_sync_annotations_and_fts5_search)
- **`list_annotations`** *(function, L218)* — Called by (3): `api/app/routes_parity.py:378` (api_list_annotations), `api/app/storage/db.py:394` (build_study_guide_markdown), `tests/test_parity_features.py:167` (test_sqlite_auth_sync_annotations_and_fts5_search)

## File symbol & table summary

| File | Symbols | Tables |
| :-- | :-- | :-- |
| `api/app/storage/db.py` | `_connect`, `init_db`, `_hash_password`, `_verify_password`, `_hash_token`, `register_user` | — |
| `api/app/storage/__init__.py` | — | — |
