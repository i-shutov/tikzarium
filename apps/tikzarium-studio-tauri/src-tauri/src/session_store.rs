//! Многодокументное хранилище сессий `DocumentSessionStore` (T3-B1) для Tauri-хоста.
//! Хранит изолированные ревизии `tikzarium_core::Document` и базовые SHA-256 по `doc_id`,
//! отклоняет запись поверх устаревшей ревизии или внешнего изменения и откатывает буфер при ошибке записи.

use crate::patch_engine::{sha256_hex, sha256_short_hex};
use std::{collections::HashMap, path::Path};
use tikzarium_core::Document;
use tikzarium_extensions::project_imports;

#[derive(Debug)]
pub struct DocumentSessionEntry {
    pub doc_id: String,
    pub document: Document,
    pub baseline_sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OpenedDocumentRecord {
    pub doc_id: String,
    pub path: String,
    pub filename: String,
    pub source: String,
    pub source_sha256: String,
    pub class_declared: bool,
    pub line_ending: &'static str,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SavedDocumentRecord {
    pub ok: bool,
    pub doc_id: String,
    pub path: String,
    pub dirty: bool,
    pub sha256: String,
    pub sha256_short: String,
}

#[derive(Debug, Default)]
pub struct DocumentSessionStore {
    sessions: HashMap<String, DocumentSessionEntry>,
}

fn is_valid_sha256_hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn paths_match(lhs: &Path, rhs: &Path) -> bool {
    lhs == rhs
        || matches!(
            (lhs.canonicalize(), rhs.canonicalize()),
            (Ok(old), Ok(new)) if old == new
        )
}

impl DocumentSessionStore {
    pub fn open_document(
        &mut self,
        doc_id: Option<String>,
        path: &Path,
    ) -> Result<OpenedDocumentRecord, String> {
        let doc = Document::load(path)
            .map_err(|e| format!("Не удалось открыть {}: {e}", path.display()))?;
        let source_sha256 = sha256_hex(&doc.source);
        let source = doc.source.clone();
        let imports = project_imports::inspect(&source);
        let line_ending = if source.contains("\r\n") {
            "CRLF"
        } else {
            "LF"
        };
        let filename = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("figure.tex")
            .to_owned();
        let path_str = path.display().to_string();
        let key = doc_id
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| path_str.clone());

        self.sessions.insert(
            key.clone(),
            DocumentSessionEntry {
                doc_id: key.clone(),
                document: doc,
                baseline_sha256: source_sha256.clone(),
            },
        );

        Ok(OpenedDocumentRecord {
            doc_id: key,
            path: path_str,
            filename,
            source,
            source_sha256,
            class_declared: imports.class_declared,
            line_ending,
        })
    }

    pub fn save_document(
        &mut self,
        doc_id: Option<String>,
        path: &Path,
        source: String,
        expected_baseline_sha256: Option<&str>,
    ) -> Result<SavedDocumentRecord, String> {
        let path_str = path.display().to_string();
        let explicit_key = doc_id
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let key = match explicit_key {
            Some(k) => k,
            None => self
                .sessions
                .iter()
                .find(|(_, entry)| {
                    entry
                        .document
                        .path
                        .as_deref()
                        .is_some_and(|existing| paths_match(existing, path))
                })
                .map(|(k, _)| k.clone())
                .unwrap_or_else(|| path_str.clone()),
        };

        if let Some(exp) = expected_baseline_sha256 {
            if !is_valid_sha256_hex(exp) {
                return Err("Некорректный формат базового SHA-256 ревизии документа.".to_owned());
            }
            let Some(entry) = self.sessions.get(&key) else {
                return Err(
                    "Сессия документа не найдена или закрыта; сохранение отклонено для защиты от перезаписи."
                        .to_owned(),
                );
            };
            if entry.baseline_sha256 != exp {
                return Err(
                    "Базовая ревизия документа устарела (конфликт сессии); сохранение отклонено."
                        .to_owned(),
                );
            }
        }

        let new_sha = sha256_hex(&source);
        let sha256_short = sha256_short_hex(&source);

        let dirty = if let Some(entry) = self.sessions.get_mut(&key) {
            let prev_source = entry.document.source.clone();
            entry.document.source = source;
            if let Err(err) = entry.document.save_to(path) {
                entry.document.source = prev_source;
                return Err(format!(
                    "Сохранение отклонено защитой целостности tikzarium_core::Document::save_to ({path_str}): {err}"
                ));
            }
            entry.baseline_sha256.clone_from(&new_sha);
            entry.document.dirty()
        } else {
            let mut doc = Document::scratch(source);
            doc.save_to(path).map_err(|err| {
                format!(
                    "Сохранение отклонено защитой целостности tikzarium_core::Document::save_to ({path_str}): {err}"
                )
            })?;
            let dirty = doc.dirty();
            self.sessions.insert(
                key.clone(),
                DocumentSessionEntry {
                    doc_id: key.clone(),
                    document: doc,
                    baseline_sha256: new_sha.clone(),
                },
            );
            dirty
        };

        Ok(SavedDocumentRecord {
            ok: true,
            doc_id: key,
            path: path_str,
            dirty,
            sha256: new_sha,
            sha256_short,
        })
    }

    pub fn close_document(&mut self, doc_id: &str) -> bool {
        self.sessions.remove(doc_id.trim()).is_some()
    }

    #[must_use]
    pub fn session_count(&self) -> usize {
        self.sessions.len()
    }

    #[must_use]
    pub fn baseline_sha256(&self, doc_id: &str) -> Option<&str> {
        self.sessions
            .get(doc_id.trim())
            .map(|entry| entry.baseline_sha256.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn open_edit_save_reopen_roundtrip_preserves_cyrillic_emoji_crlf_and_unknown_macro() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("схема_🔬.tex");
        let initial = concat!(
            "% Заголовок кириллицей 🔬\r\n",
            "\\documentclass[tikz]{standalone}\r\n",
            "\\begin{document}\r\n",
            "\\begin{tikzpicture}\r\n",
            "\\unknownCustomMacro{данные}\r\n",
            "\\end{tikzpicture}\r\n",
            "\\end{document}\r\n",
        );
        fs::write(&file, initial.as_bytes()).unwrap();

        let mut store = DocumentSessionStore::default();
        let opened = store
            .open_document(Some("doc-cyr".to_owned()), &file)
            .unwrap();
        assert_eq!(opened.doc_id, "doc-cyr");
        assert_eq!(opened.line_ending, "CRLF");
        assert!(opened.class_declared);
        assert_eq!(opened.source, initial);
        assert_eq!(opened.source_sha256, sha256_hex(initial));

        let edited = initial.replace(
            "\\end{tikzpicture}",
            "  \\draw (0,0) -- (1,1); % тест 🧪\r\n\\end{tikzpicture}",
        );
        let saved = store
            .save_document(
                Some("doc-cyr".to_owned()),
                &file,
                edited.clone(),
                Some(&opened.source_sha256),
            )
            .unwrap();
        assert!(saved.ok);
        assert!(!saved.dirty);
        assert_eq!(saved.doc_id, "doc-cyr");
        assert_eq!(saved.sha256, sha256_hex(&edited));
        assert_eq!(
            store.baseline_sha256("doc-cyr"),
            Some(saved.sha256.as_str())
        );

        let mut reopened_store = DocumentSessionStore::default();
        let reopened = reopened_store.open_document(None, &file).unwrap();
        assert_eq!(reopened.source, edited);
        assert_eq!(reopened.line_ending, "CRLF");
        assert_eq!(fs::read(&file).unwrap(), edited.as_bytes());
        assert!(reopened.source.contains("\\unknownCustomMacro{данные}"));
        assert!(reopened.source.contains("🧪"));
    }

    #[test]
    fn clean_noop_save_preserves_exact_bytes_and_inode() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("clean_noop.tex");
        let raw_bytes = concat!(
            "% Кириллица CRLF\r\n",
            "\\begin{tikzpicture}\r\n",
            "\\end{tikzpicture}\r\n",
        )
        .as_bytes();
        fs::write(&file, raw_bytes).unwrap();
        let before_meta = fs::metadata(&file).unwrap();

        let mut store = DocumentSessionStore::default();
        let opened = store.open_document(None, &file).unwrap();
        let saved = store
            .save_document(
                None,
                &file,
                opened.source.clone(),
                Some(&opened.source_sha256),
            )
            .unwrap();
        assert!(saved.ok);
        assert!(!saved.dirty);
        assert_eq!(fs::read(&file).unwrap(), raw_bytes);

        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let after_meta = fs::metadata(&file).unwrap();
            assert_eq!(before_meta.dev(), after_meta.dev());
            assert_eq!(before_meta.ino(), after_meta.ino());
        }
        #[cfg(not(unix))]
        let _ = before_meta;
    }

    #[test]
    fn external_disk_edit_is_rejected_and_preserves_disk_and_session_baseline() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("external_guard.tex");
        let initial = "\\begin{tikzpicture}\n\\draw (0,0) -- (1,0);\n\\end{tikzpicture}\n";
        fs::write(&file, initial).unwrap();

        let mut store = DocumentSessionStore::default();
        let opened = store
            .open_document(Some("doc-ext".to_owned()), &file)
            .unwrap();

        let external = "% edited by external editor\n";
        fs::write(&file, external).unwrap();

        let err = store
            .save_document(
                Some("doc-ext".to_owned()),
                &file,
                "% studio buffer edit\n".to_owned(),
                Some(&opened.source_sha256),
            )
            .unwrap_err();
        assert!(!err.is_empty());
        assert_eq!(fs::read_to_string(&file).unwrap(), external);
        assert_eq!(
            store.baseline_sha256("doc-ext"),
            Some(opened.source_sha256.as_str())
        );

        let entry = store.sessions.get("doc-ext").unwrap();
        assert_eq!(entry.document.source, initial);
        assert!(!entry.document.dirty());
    }

    #[test]
    fn multi_document_isolation_opening_doc_b_never_bypasses_doc_a_external_edit_guard() {
        let dir = tempfile::tempdir().unwrap();
        let file_a = dir.path().join("doc_a.tex");
        let file_b = dir.path().join("doc_b.tex");
        fs::write(&file_a, "% Doc A\n").unwrap();
        fs::write(&file_b, "% Doc B\n").unwrap();

        let mut store = DocumentSessionStore::default();
        let open_a = store
            .open_document(Some("doc-a".to_owned()), &file_a)
            .unwrap();
        let open_b = store
            .open_document(Some("doc-b".to_owned()), &file_b)
            .unwrap();
        assert_eq!(store.session_count(), 2);

        fs::write(&file_a, "% External edit on A\n").unwrap();

        let saved_b = store
            .save_document(
                Some("doc-b".to_owned()),
                &file_b,
                "% Doc B updated\n".to_owned(),
                Some(&open_b.source_sha256),
            )
            .unwrap();
        assert!(saved_b.ok);
        assert_eq!(fs::read_to_string(&file_b).unwrap(), "% Doc B updated\n");

        assert!(
            store
                .save_document(
                    Some("doc-a".to_owned()),
                    &file_a,
                    "% Doc A overwrite attempt\n".to_owned(),
                    Some(&open_a.source_sha256),
                )
                .is_err()
        );
        assert!(
            store
                .save_document(
                    None,
                    &file_a,
                    "% Doc A overwrite via path fallback\n".to_owned(),
                    Some(&open_a.source_sha256),
                )
                .is_err()
        );
        assert_eq!(
            fs::read_to_string(&file_a).unwrap(),
            "% External edit on A\n"
        );
        assert_eq!(
            store.baseline_sha256("doc-a"),
            Some(open_a.source_sha256.as_str())
        );
        assert_eq!(
            store.baseline_sha256("doc-b"),
            Some(saved_b.sha256.as_str())
        );
    }

    #[test]
    fn stale_expected_baseline_sha256_is_rejected_fail_closed() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("stale_baseline.tex");
        fs::write(&file, "% v1\n").unwrap();

        let mut store = DocumentSessionStore::default();
        let opened = store
            .open_document(Some("doc-stale".to_owned()), &file)
            .unwrap();

        let saved_v2 = store
            .save_document(
                Some("doc-stale".to_owned()),
                &file,
                "% v2\n".to_owned(),
                Some(&opened.source_sha256),
            )
            .unwrap();

        let stale_err = store
            .save_document(
                Some("doc-stale".to_owned()),
                &file,
                "% v3\n".to_owned(),
                Some(&opened.source_sha256),
            )
            .unwrap_err();
        assert_eq!(
            stale_err,
            "Базовая ревизия документа устарела (конфликт сессии); сохранение отклонено."
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), "% v2\n");
        assert_eq!(
            store.baseline_sha256("doc-stale"),
            Some(saved_v2.sha256.as_str())
        );

        let uppercase_sha = "A".repeat(64);
        assert!(
            store
                .save_document(
                    Some("doc-stale".to_owned()),
                    &file,
                    "% v3\n".to_owned(),
                    Some(&uppercase_sha),
                )
                .is_err()
        );
        assert!(
            store
                .save_document(
                    Some("doc-stale".to_owned()),
                    &file,
                    "% v3\n".to_owned(),
                    Some("short"),
                )
                .is_err()
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), "% v2\n");
    }

    #[test]
    fn save_as_to_new_path_preserves_original_and_updates_only_target_session() {
        let dir = tempfile::tempdir().unwrap();
        let file_a = dir.path().join("orig_a.tex");
        let file_a_copy = dir.path().join("copy_a.tex");
        let file_b = dir.path().join("other_b.tex");
        fs::write(&file_a, "% original A\n").unwrap();
        fs::write(&file_b, "% original B\n").unwrap();

        let mut store = DocumentSessionStore::default();
        let open_a = store
            .open_document(Some("doc-a".to_owned()), &file_a)
            .unwrap();
        let open_b = store
            .open_document(Some("doc-b".to_owned()), &file_b)
            .unwrap();

        let saved_copy = store
            .save_document(
                Some("doc-a".to_owned()),
                &file_a_copy,
                "% saved as copy A\n".to_owned(),
                Some(&open_a.source_sha256),
            )
            .unwrap();
        assert!(saved_copy.ok);
        assert!(!saved_copy.dirty);
        assert_eq!(fs::read_to_string(&file_a).unwrap(), "% original A\n");
        assert_eq!(
            fs::read_to_string(&file_a_copy).unwrap(),
            "% saved as copy A\n"
        );
        assert_eq!(
            store.baseline_sha256("doc-a"),
            Some(saved_copy.sha256.as_str())
        );
        assert_eq!(
            store.baseline_sha256("doc-b"),
            Some(open_b.source_sha256.as_str())
        );
        assert_eq!(fs::read_to_string(&file_b).unwrap(), "% original B\n");
    }

    #[test]
    fn deleted_open_file_cannot_be_silently_recreated_and_close_drops_session() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("deleted.tex");
        fs::write(&file, "% initial\n").unwrap();

        let mut store = DocumentSessionStore::default();
        let opened = store
            .open_document(Some("doc-del".to_owned()), &file)
            .unwrap();
        fs::remove_file(&file).unwrap();

        let err = store
            .save_document(
                Some("doc-del".to_owned()),
                &file,
                "% should not recreate\n".to_owned(),
                Some(&opened.source_sha256),
            )
            .unwrap_err();
        assert!(!err.is_empty());
        assert!(!file.exists());
        assert_eq!(store.session_count(), 1);
        assert_eq!(
            store.baseline_sha256("doc-del"),
            Some(opened.source_sha256.as_str())
        );

        assert!(store.close_document("doc-del"));
        assert!(!store.close_document("doc-del"));
        assert_eq!(store.session_count(), 0);
        assert!(store.baseline_sha256("doc-del").is_none());

        // Closed session with stale baseline must fail closed and never overwrite an existing file.
        let untouched = dir.path().join("untouched.tex");
        fs::write(&untouched, "% must stay untouched\n").unwrap();
        let closed_err = store
            .save_document(
                Some("doc-del".to_owned()),
                &untouched,
                "% overwrite attempt\n".to_owned(),
                Some(&opened.source_sha256),
            )
            .unwrap_err();
        assert!(!closed_err.is_empty());
        assert_eq!(
            fs::read_to_string(&untouched).unwrap(),
            "% must stay untouched\n"
        );
    }

    #[test]
    fn external_disk_edit_is_rejected_even_when_session_baseline_matches() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("external_race.tex");
        fs::write(&file, "% v1 original\n").unwrap();

        let mut store = DocumentSessionStore::default();
        let opened = store
            .open_document(Some("doc-ext".to_owned()), &file)
            .unwrap();

        // Simulate an external editor modifying the file on disk while our in-memory
        // session baseline still matches `opened.source_sha256`.
        fs::write(&file, "% external writer v2\n").unwrap();

        let err = store
            .save_document(
                Some("doc-ext".to_owned()),
                &file,
                "% local unsaved v3\n".to_owned(),
                Some(&opened.source_sha256),
            )
            .unwrap_err();
        assert!(err.contains("Сохранение отклонено защитой целостности"));
        assert_eq!(fs::read_to_string(&file).unwrap(), "% external writer v2\n");
        assert_eq!(
            store.baseline_sha256("doc-ext"),
            Some(opened.source_sha256.as_str())
        );
    }
}
