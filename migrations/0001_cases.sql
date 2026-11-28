-- SHIPPED in test build 0.1.0. The app shell applies this migration from an
-- inline copy in src-tauri/src/lib.rs, which must never change. This file is
-- the equivalent SQL for the preview and test database.
CREATE TABLE cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    client TEXT NOT NULL DEFAULT '',
    jurisdiction TEXT NOT NULL DEFAULT '',
    folder_path TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
