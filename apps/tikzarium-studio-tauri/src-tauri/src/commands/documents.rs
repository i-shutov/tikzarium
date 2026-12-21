//! Многодокументные IPC-операции (`open`/`save`/`close`/`patch`) и `notify`-наблюдатели файлов.

use super::{
    ExternalFileChangePayload, OpenedDocumentDto, SavedDocumentDto, StudioSessionInner,
    StudioTauriState,
};
use crate::patch_engine::{CheckedSourcePatchResult, SourcePatchSpan, apply_checked_source_patch};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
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

#[tauri::command]
pub fn tz_save_document(
    path: String,
    source: String,
    doc_id: Option<String>,
    expected_baseline_sha256: Option<String>,
    app: AppHandle,
    state: State<'_, StudioTauriState>,
) -> Result<SavedDocumentDto, String> {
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
