//! Многодокументные IPC-операции (`open`/`save`/`close`/`patch`) и `notify`-наблюдатели файлов.

use super::{
    ExternalFileChangePayload, OpenedDocumentDto, SavedDocumentDto, StudioSessionInner,
    StudioTauriState,
};
use crate::patch_engine::{CheckedSourcePatchResult, SourcePatchSpan, apply_checked_source_patch};
use notify::{RecursiveMode, Watcher};
use serde::Deserialize;
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Emitter, State};

pub(super) fn attach_fs_watcher(
    app: &AppHandle,
    guard: &mut StudioSessionInner,
    doc_id: &str,
    target: &Path,
    filename: &str,
) {
    let watched_doc_id = doc_id.to_owned();
    let watched_path = target.to_path_buf();
    let watched_filename = filename.to_owned();
    let app_for_watch = app.clone();

    if let Some(watcher) = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(event) = res
            && event.kind.is_modify()
            && let Ok(disk_source) = fs::read_to_string(&watched_path)
        {
            let _ = app_for_watch.emit(
                "tz://external-file-change",
                ExternalFileChangePayload {
                    doc_id: watched_doc_id.clone(),
                    filename: watched_filename.clone(),
                    path: watched_path.display().to_string(),
                    disk_source,
                    external_editor: "Внешний редактор ОС (notify::RecommendedWatcher)",
                },
            );
        }
    })
    .ok()
    .and_then(|mut w| {
        w.watch(target, RecursiveMode::NonRecursive).ok()?;
        Some(w)
    }) {
        guard.fs_watchers.insert(doc_id.to_owned(), watcher);
    } else {
        guard.fs_watchers.remove(doc_id);
    }
}

#[tauri::command]
pub fn tz_open_document(
    path: String,
    doc_id: Option<String>,
    app: AppHandle,
    state: State<'_, StudioTauriState>,
) -> Result<OpenedDocumentDto, String> {
    let target = PathBuf::from(&path);
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Блокировка сессии повреждена".to_owned())?;

    let opened = guard.sessions.open_document(doc_id, &target)?;
    attach_fs_watcher(&app, &mut guard, &opened.doc_id, &target, &opened.filename);

    Ok(OpenedDocumentDto {
        doc_id: opened.doc_id,
        path: opened.path,
        filename: opened.filename,
        source: opened.source,
        source_sha256: opened.source_sha256,
        class_declared: opened.class_declared,
        line_ending: opened.line_ending,
    })
}

pub(super) const MAX_COPIED_RESOURCE_BYTES: u64 = 10 * 1024 * 1024;
const MAX_COPIED_RESOURCE_COUNT: usize = 64;
const MAX_TOTAL_COPIED_RESOURCE_BYTES: u64 = 32 * 1024 * 1024;

pub(super) fn copy_safe_relative_resources(
    src_dir: &Path,
    dst_parent: &Path,
    relative_resources: &[String],
) -> Vec<String> {
    use std::collections::HashSet;
    use std::io::{Read as _, Write as _};

    let Ok(canon_src_dir) = src_dir.canonicalize() else {
        return Vec::new();
    };
    if !canon_src_dir.is_dir() {
        return Vec::new();
    }
    let Ok(canon_dst_parent) = dst_parent.canonicalize() else {
        return Vec::new();
    };
    if canon_src_dir == canon_dst_parent {
        return Vec::new();
    }

    let mut seen = HashSet::new();
    let mut copied = Vec::new();
    let mut total_copied_bytes = 0u64;

    for raw_rel in relative_resources {
        if copied.len() >= MAX_COPIED_RESOURCE_COUNT {
            break;
        }
        let trimmed = raw_rel.trim();
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        let normalized_key = trimmed.replace('\\', "/");
        if !seen.insert(normalized_key.clone()) {
            continue;
        }
        let rel = Path::new(trimmed);
        if rel.is_absolute()
            || !rel
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
        {
            continue;
        }
        let Some(file_name) = rel.file_name() else {
            continue;
        };

        // Reject symlinks on every existing source intermediate component and the leaf file.
        let mut src_walk = canon_src_dir.clone();
        let mut unsafe_src = false;
        for comp in rel.components() {
            src_walk.push(comp);
            match fs::symlink_metadata(&src_walk) {
                Ok(meta) if meta.file_type().is_symlink() => {
                    unsafe_src = true;
                    break;
                }
                Ok(_) => {}
                Err(_) => {
                    unsafe_src = true;
                    break;
                }
            }
        }
        if unsafe_src {
            continue;
        }
        let Ok(canon_src_file) = src_walk.canonicalize() else {
            continue;
        };
        if !canon_src_file.starts_with(&canon_src_dir) {
            continue;
        }
        let Ok(src_file) = fs::File::open(&canon_src_file) else {
            continue;
        };
        let Ok(src_meta) = src_file.metadata() else {
            continue;
        };
        if !src_meta.is_file() || src_meta.len() > MAX_COPIED_RESOURCE_BYTES {
            continue;
        }

        // Reject existing symlinks on every intermediate destination directory before create_dir_all.
        let mut dst_dir_walk = canon_dst_parent.clone();
        let mut unsafe_dst = false;
        if let Some(parent_rel) = rel.parent() {
            for comp in parent_rel.components() {
                dst_dir_walk.push(comp);
                if let Ok(meta) = fs::symlink_metadata(&dst_dir_walk)
                    && (meta.file_type().is_symlink() || !meta.is_dir())
                {
                    unsafe_dst = true;
                    break;
                }
            }
        }
        if unsafe_dst {
            continue;
        }
        if fs::create_dir_all(&dst_dir_walk).is_err() {
            continue;
        }
        let Ok(canon_dst_dir) = dst_dir_walk.canonicalize() else {
            continue;
        };
        if !canon_dst_dir.starts_with(&canon_dst_parent) {
            continue;
        }
        let dst_path = canon_dst_dir.join(file_name);
        if dst_path.exists() || fs::symlink_metadata(&dst_path).is_ok() {
            continue;
        }

        // Bounded read from the already-opened file handle prevents TOCTOU unbounded allocation.
        let mut data = Vec::new();
        if src_file
            .take(MAX_COPIED_RESOURCE_BYTES + 1)
            .read_to_end(&mut data)
            .is_err()
        {
            continue;
        }
        let file_len = data.len() as u64;
        if file_len > MAX_COPIED_RESOURCE_BYTES
            || total_copied_bytes.saturating_add(file_len) > MAX_TOTAL_COPIED_RESOURCE_BYTES
        {
            continue;
        }
        let Ok(mut tmp) = tempfile::NamedTempFile::new_in(&canon_dst_dir) else {
            continue;
        };
        if tmp.write_all(&data).is_err() || tmp.flush().is_err() {
            continue;
        }
        if tmp.persist_noclobber(&dst_path).is_ok() {
            total_copied_bytes = total_copied_bytes.saturating_add(file_len);
            copied.push(normalized_key);
        }
    }
    copied
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDocumentRequest {
    pub path: String,
    pub source: String,
    pub doc_id: Option<String>,
    pub expected_baseline_sha256: Option<String>,
    pub copy_resources_from_dir: Option<String>,
    pub relative_resources: Option<Vec<String>>,
}

#[tauri::command]
pub fn tz_save_document(
    req: SaveDocumentRequest,
    app: AppHandle,
    state: State<'_, StudioTauriState>,
) -> Result<SavedDocumentDto, String> {
    let SaveDocumentRequest {
        path,
        source,
        doc_id,
        expected_baseline_sha256,
        copy_resources_from_dir,
        relative_resources,
    } = req;
    let target = PathBuf::from(&path);
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Блокировка сессии повреждена".to_owned())?;

    let saved = guard.sessions.save_document(
        doc_id,
        &target,
        source,
        expected_baseline_sha256.as_deref(),
    )?;

    let copied_resources = match (
        copy_resources_from_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
        relative_resources.as_deref(),
        target.parent().filter(|p| !p.as_os_str().is_empty()),
    ) {
        (Some(src_dir), Some(rels), Some(dst_parent)) if !rels.is_empty() => {
            copy_safe_relative_resources(Path::new(src_dir), dst_parent, rels)
        }
        _ => Vec::new(),
    };

    let saved_filename = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("figure.tex");
    attach_fs_watcher(&app, &mut guard, &saved.doc_id, &target, saved_filename);

    Ok(SavedDocumentDto {
        ok: saved.ok,
        doc_id: saved.doc_id,
        path: saved.path,
        dirty: saved.dirty,
        sha256: saved.sha256,
        sha256_short: saved.sha256_short,
        copied_resources,
    })
}

#[tauri::command]
pub fn tz_close_document(
    doc_id: String,
    state: State<'_, StudioTauriState>,
) -> Result<bool, String> {
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Блокировка сессии повреждена".to_owned())?;

    let key = doc_id.trim();
    let removed = guard.sessions.close_document(key);
    guard.fs_watchers.remove(key);
    Ok(removed)
}

#[tauri::command]
pub fn tz_apply_checked_patch(
    source: String,
    patch: SourcePatchSpan,
    expected_digest: Option<String>,
) -> CheckedSourcePatchResult {
    apply_checked_source_patch(&source, &patch, expected_digest.as_deref())
}

pub(super) fn resolve_contained_relative_project_file(
    base_doc_path: &Path,
    relative_path: &str,
    max_bytes: u64,
) -> Result<PathBuf, String> {
    let trimmed = relative_path.trim();
    if trimmed.is_empty() {
        return Err("Путь к дочернему файлу пуст.".to_owned());
    }
    if trimmed.starts_with('-') {
        return Err("Путь к дочернему файлу не может начинаться с '-'.".to_owned());
    }
    let rel = Path::new(trimmed);
    if rel.is_absolute()
        || rel.components().any(|c| {
            matches!(
                c,
                std::path::Component::ParentDir
                    | std::path::Component::RootDir
                    | std::path::Component::Prefix(_)
            )
        })
    {
        return Err(format!(
            "Запрещённый путь к дочернему файлу '{trimmed}' (обход каталога или абсолютный путь)."
        ));
    }

    let base_dir = base_doc_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "У активного документа не определён базовый каталог проекта.".to_owned())?;
    let canon_base = base_dir
        .canonicalize()
        .map_err(|e| format!("Базовый каталог недоступен: {e}"))?;
    let candidate = canon_base.join(rel);
    let meta = fs::symlink_metadata(&candidate)
        .map_err(|e| format!("Дочерний файл '{trimmed}' не найден: {e}"))?;
    if meta.file_type().is_symlink() {
        return Err(format!(
            "Дочерний файл '{trimmed}' является символической ссылкой (отклонено)."
        ));
    }
    let canon_target = candidate
        .canonicalize()
        .map_err(|e| format!("Не удалось разрешить путь '{trimmed}': {e}"))?;
    if !canon_target.starts_with(&canon_base) {
        return Err(format!(
            "Дочерний файл '{trimmed}' выходит за пределы каталога проекта."
        ));
    }
    if !canon_target.is_file() {
        return Err(format!("Путь '{trimmed}' не является обычным файлом."));
    }
    let len = fs::metadata(&canon_target)
        .map_err(|e| format!("Ошибка чтения метаданных '{trimmed}': {e}"))?
        .len();
    if len > max_bytes {
        return Err(format!(
            "Дочерний файл '{trimmed}' превышает лимит {max_bytes} байт ({len} байт)."
        ));
    }
    Ok(canon_target)
}

#[tauri::command]
pub fn tz_open_relative_project_file(
    base_doc_path: String,
    relative_path: String,
    doc_id: Option<String>,
    app: AppHandle,
    state: State<'_, StudioTauriState>,
) -> Result<OpenedDocumentDto, String> {
    let target = resolve_contained_relative_project_file(
        Path::new(&base_doc_path),
        &relative_path,
        tikzarium_core::MAX_TRACKED_FILE_BYTES,
    )?;
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Блокировка сессии повреждена".to_owned())?;
    let opened = guard.sessions.open_document(doc_id, &target)?;
    attach_fs_watcher(&app, &mut guard, &opened.doc_id, &target, &opened.filename);
    Ok(OpenedDocumentDto {
        doc_id: opened.doc_id,
        path: opened.path,
        filename: opened.filename,
        source: opened.source,
        source_sha256: opened.source_sha256,
        class_declared: opened.class_declared,
        line_ending: opened.line_ending,
    })
}
