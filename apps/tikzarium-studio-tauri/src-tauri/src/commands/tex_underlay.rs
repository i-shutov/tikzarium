//! Автообвязка фрагментов TikZ/PGFPlots, маппинг строк диагностики и `tz_render_pdf_underlay`.

use super::pdf_build_receipt::{MAX_RECEIPT_INPUTS, PdfBuildReceipt, PdfReceiptInput, digest_hex};
use super::{
    BuildDiagnosticDto, PdfUnderlayHitboxDto, PdfUnderlayRenderRequest, PdfUnderlayRenderResponse,
    PgfAnchorCmDto, PgfAxisTelemetryDto, PgfNodeTelemetryDto, StudioTauriState,
    TEX_BUILD_CANCELLED_RU, rasterize_pdf_page_at_dpi_until_cancelled,
};
use crate::patch_engine::sha256_hex;
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeSet, HashMap},
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::State;
use tikzarium_core::{
    BuildDiagnostic, BuildError, BuildOptions, BuildRequest, BuildService,
    PGF_TELEMETRY_PRELUDE_TEX, PgfNodeTelemetry, PgfTelemetrySnapshot, Severity, TexEngineKind,
    TexEnvironment, build_driver_tex, inspect_pdf_page_box, inspect_pdf_page_box_with_pdfinfo,
    parse_pgf_telemetry_from_log,
};

const TELEMETRY_PRELUDE_NAME: &str = "_tz_pgf_telemetry.tex";
const TELEMETRY_DRIVER_NAME: &str = "_tz_driver.tex";
const TELEMETRY_LOG_NAME: &str = "telemetry.log";
const MAX_TELEMETRY_LOG_BYTES: u64 = 16 * 1024 * 1024;
const MAX_SNAPSHOT_FILES: usize = 512;
const MAX_SNAPSHOT_DEPTH: usize = 6;
const MAX_SNAPSHOT_ENTRIES: usize = 16_384;
const MAX_SNAPSHOT_BYTES: u64 = 256 * 1024 * 1024;
pub(super) const MAX_SNAPSHOT_FILE_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Debug, Clone)]
pub(super) struct SnapshotProjectBaseline {
    project_root_spelling: PathBuf,
    canonical_root: Option<PathBuf>,
    canonical_source: Option<PathBuf>,
    pre_hashes: HashMap<PathBuf, [u8; 32]>,
    complete: bool,
}

pub(super) fn sha256_regular_file_bounded(path: &Path, max_bytes: u64) -> Option<[u8; 32]> {
    let mut file = File::open(path).ok()?;
    let before = file.metadata().ok()?;
    if !before.is_file() || before.len() > max_bytes {
        return None;
    }
    let mut hasher = Sha256::new();
    let mut buf = [0_u8; 64 * 1024];
    let mut total = 0_u64;
    loop {
        let count = file.read(&mut buf).ok()?;
        if count == 0 {
            break;
        }
        total = total.saturating_add(count as u64);
        if total > max_bytes {
            return None;
        }
        hasher.update(&buf[..count]);
    }
    let after = fs::metadata(path).ok()?;
    if total != before.len()
        || after.len() != before.len()
        || after.modified().ok() != before.modified().ok()
    {
        return None;
    }
    Some(hasher.finalize().into())
}

fn should_skip_snapshot_dir(name: &str) -> bool {
    name == ".git" || name == "target" || name == "node_modules" || name.starts_with('.')
}

pub(super) fn has_symlink_under_root(path: &Path, root: &Path) -> bool {
    let Ok(rel) = path.strip_prefix(root) else {
        return false;
    };
    let mut current = root.to_path_buf();
    for component in rel.components() {
        match component {
            std::path::Component::CurDir => continue,
            std::path::Component::Normal(seg) => {
                current.push(seg);
            }
            std::path::Component::ParentDir => {
                if current == root || !current.pop() {
                    return true;
                }
            }
            std::path::Component::RootDir | std::path::Component::Prefix(_) => {
                return true;
            }
        }
        if current != root
            && fs::symlink_metadata(&current).is_ok_and(|meta| meta.file_type().is_symlink())
        {
            return true;
        }
    }
    false
}

impl SnapshotProjectBaseline {
    #[cfg(test)]
    pub(super) fn capture(project_root: &Path, compile_source: &Path) -> Self {
        Self::capture_for_build(project_root, compile_source, false, || false)
    }

    fn capture_for_build(
        project_root: &Path,
        compile_source: &Path,
        in_memory_source: bool,
        is_cancelled: impl Fn() -> bool,
    ) -> Self {
        let project_root_spelling = if project_root.is_absolute() {
            project_root.to_path_buf()
        } else {
            std::env::current_dir()
                .map(|dir| dir.join(project_root))
                .unwrap_or_else(|_| project_root.to_path_buf())
        };
        let mut baseline = Self {
            project_root_spelling,
            canonical_root: None,
            canonical_source: None,
            pre_hashes: HashMap::new(),
            complete: false,
        };

        let Ok(canonical_root) = project_root.canonicalize() else {
            return baseline;
        };
        let Ok(source_meta) = fs::symlink_metadata(compile_source) else {
            return baseline;
        };
        if source_meta.file_type().is_symlink()
            || !source_meta.is_file()
            || has_symlink_under_root(compile_source, &canonical_root)
            || has_symlink_under_root(compile_source, &baseline.project_root_spelling)
        {
            return baseline;
        }
        let Ok(canonical_source) = compile_source.canonicalize() else {
            return baseline;
        };
        if !in_memory_source && !canonical_source.starts_with(&canonical_root) {
            return baseline;
        }

        baseline.canonical_root = Some(canonical_root.clone());
        baseline.canonical_source = Some(canonical_source.clone());
        baseline.complete = true;

        let mut budget = MAX_SNAPSHOT_BYTES;
        let mut visited = 0;
        let mut pending = vec![(canonical_root, 0_usize)];
        while let Some((dir, depth)) = pending.pop() {
            let Ok(entries) = fs::read_dir(&dir) else {
                baseline.complete = false;
                return baseline;
            };
            for entry in entries {
                visited += 1;
                if visited > MAX_SNAPSHOT_ENTRIES || is_cancelled() {
                    baseline.complete = false;
                    return baseline;
                }
                let Ok(entry) = entry else {
                    baseline.complete = false;
                    return baseline;
                };
                let path = entry.path();
                let Ok(meta) = fs::symlink_metadata(&path) else {
                    baseline.complete = false;
                    return baseline;
                };
                if meta.file_type().is_symlink() {
                    continue;
                }
                if meta.is_dir() {
                    let name = entry.file_name();
                    if should_skip_snapshot_dir(&name.to_string_lossy()) {
                        continue;
                    }
                    if depth + 1 > MAX_SNAPSHOT_DEPTH {
                        baseline.complete = false;
                        return baseline;
                    }
                    pending.push((path, depth + 1));
                    continue;
                }
                if !meta.is_file() {
                    continue;
                }
                if baseline.pre_hashes.len() >= MAX_SNAPSHOT_FILES
                    || meta.len() > MAX_SNAPSHOT_FILE_BYTES.min(budget)
                {
                    baseline.complete = false;
                    return baseline;
                }
                let Some(digest) = sha256_regular_file_bounded(&path, meta.len()) else {
                    baseline.complete = false;
                    return baseline;
                };
                budget -= meta.len();
                baseline.pre_hashes.insert(path, digest);
            }
        }

        if !baseline.pre_hashes.contains_key(&canonical_source) {
            if baseline.pre_hashes.len() >= MAX_SNAPSHOT_FILES {
                baseline.complete = false;
                return baseline;
            }
            let Some(digest) =
                sha256_regular_file_bounded(&canonical_source, MAX_SNAPSHOT_FILE_BYTES.min(budget))
            else {
                baseline.complete = false;
                return baseline;
            };
            baseline.pre_hashes.insert(canonical_source, digest);
        }

        baseline
    }

    #[cfg(test)]
    pub(super) fn verify(
        &self,
        recorded_deps: &[PathBuf],
        recorder_complete: bool,
        temp_work_dir: &Path,
    ) -> bool {
        self.verified_inputs(
            recorded_deps,
            recorder_complete,
            temp_work_dir,
            None,
            || false,
        )
        .is_some()
    }

    fn verified_inputs(
        &self,
        recorded_deps: &[PathBuf],
        recorder_complete: bool,
        temp_work_dir: &Path,
        author_sha: Option<&str>,
        is_cancelled: impl Fn() -> bool,
    ) -> Option<Vec<PdfReceiptInput>> {
        if !self.complete || !recorder_complete {
            return None;
        }
        let (Some(canonical_root), Some(canonical_source)) = (
            self.canonical_root.as_deref(),
            self.canonical_source.as_deref(),
        ) else {
            return None;
        };
        let Some(expected_source_hash) = self.pre_hashes.get(canonical_source) else {
            return None;
        };
        if author_sha.is_some_and(|sha| sha != digest_hex(expected_source_hash)) {
            return None;
        }
        if fs::symlink_metadata(canonical_source)
            .map(|meta| meta.file_type().is_symlink() || !meta.is_file())
            .unwrap_or(true)
        {
            return None;
        }
        if sha256_regular_file_bounded(canonical_source, MAX_SNAPSHOT_FILE_BYTES).as_ref()
            != Some(expected_source_hash)
        {
            return None;
        }

        let canonical_temp_dir = temp_work_dir.canonicalize().ok();
        let mut saw_compile_source = false;
        let mut verified = std::collections::BTreeMap::new();
        let mut current_hashes = HashMap::new();

        for dep in recorded_deps {
            if is_cancelled() {
                return None;
            }
            let dep_abs = if dep.is_absolute() {
                dep.to_path_buf()
            } else {
                self.project_root_spelling.join(dep)
            };
            let dep_lexically_local = dep_abs.starts_with(canonical_root)
                || dep_abs.starts_with(&self.project_root_spelling);
            let canon_dep = match dep_abs.canonicalize() {
                Ok(path) => path,
                Err(_) => {
                    if dep_lexically_local {
                        return None;
                    }
                    continue;
                }
            };
            let generated_input = canonical_temp_dir
                .as_deref()
                .is_some_and(|td| canon_dep.starts_with(td));
            if canon_dep == canonical_source {
                saw_compile_source = true;
            }
            if dep_lexically_local
                && (!canon_dep.starts_with(canonical_root)
                    || has_symlink_under_root(&dep_abs, canonical_root)
                    || has_symlink_under_root(&dep_abs, &self.project_root_spelling))
            {
                return None;
            }
            if generated_input && (canon_dep != canonical_source || author_sha.is_none()) {
                continue;
            }
            if canon_dep.starts_with(canonical_root) {
                if verified.contains_key(&dep_abs) {
                    continue;
                }
                if verified.len() >= MAX_RECEIPT_INPUTS {
                    return None;
                }
                let Some(expected_hash) = self.pre_hashes.get(&canon_dep) else {
                    return None;
                };
                if fs::symlink_metadata(&canon_dep)
                    .map(|meta| meta.file_type().is_symlink() || !meta.is_file())
                    .unwrap_or(true)
                {
                    return None;
                }
                let observed = current_hashes.entry(canon_dep.clone()).or_insert_with(|| {
                    sha256_regular_file_bounded(&canon_dep, MAX_SNAPSHOT_FILE_BYTES)
                });
                if observed.as_ref() != Some(expected_hash) {
                    return None;
                }
                let input = PdfReceiptInput::from_verified(
                    canonical_root,
                    dep_abs.clone(),
                    canon_dep,
                    digest_hex(expected_hash),
                )?;
                verified.insert(dep_abs, input);
            }
        }

        saw_compile_source.then(|| verified.into_values().collect())
    }
}

fn relative_recorded_project_inputs(
    root: &Path,
    source: &Path,
    work_dir: &Path,
    canonical_inputs: &[PathBuf],
    recorded_inputs: &[PathBuf],
) -> Option<Vec<String>> {
    let canonical_root = root.canonicalize().ok()?;
    let canonical_source = source.canonicalize().ok()?;
    let canonical_work_dir = work_dir.canonicalize().ok()?;
    let mut inputs = BTreeSet::new();
    for path in canonical_inputs.iter().chain(recorded_inputs) {
        if path.as_path() == source
            || path == &canonical_source
            || path.starts_with(work_dir)
            || path.starts_with(&canonical_work_dir)
        {
            continue;
        }
        let Ok(relative) = path
            .strip_prefix(&canonical_root)
            .or_else(|_| path.strip_prefix(root))
        else {
            continue;
        };
        let segments: Option<Vec<_>> = relative
            .components()
            .map(|component| match component {
                std::path::Component::Normal(value) => value.to_str().filter(|value| {
                    !value
                        .chars()
                        .any(|ch| ch.is_control() || matches!(ch, '/' | '\\' | ':'))
                }),
                _ => None,
            })
            .collect();
        if let Some(segments) = segments {
            if !segments.is_empty() {
                inputs.insert(segments.join("/"));
            }
        }
    }
    Some(inputs.into_iter().collect())
}

pub(super) fn texinputs_dir_encodable(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let canon = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
    let raw = canon.to_string_lossy();
    #[cfg(windows)]
    let dir_str = raw
        .strip_prefix(r"\\?\UNC\")
        .map(|unc| format!(r"\\{unc}"))
        .or_else(|| raw.strip_prefix(r"\\?\").map(str::to_owned))
        .unwrap_or_else(|| raw.into_owned());
    #[cfg(not(windows))]
    let dir_str = raw.into_owned();
    #[cfg(windows)]
    let sep = ';';
    #[cfg(not(windows))]
    let sep = ':';
    !dir_str.is_empty()
        && !dir_str.contains(sep)
        && !dir_str.contains('\0')
        && !dir_str.contains("//")
}

pub(super) fn prepare_telemetry_driver(
    work_dir: &Path,
    compile_source: &Path,
    compile_from_saved: bool,
    existing_extra_texinputs_dir: Option<&Path>,
) -> Option<(PathBuf, Option<PathBuf>)> {
    let target_filename = compile_source.file_name()?.to_str()?;
    if target_filename == TELEMETRY_PRELUDE_NAME || target_filename == TELEMETRY_DRIVER_NAME {
        return None;
    }
    let driver_extra_dir = if compile_from_saved {
        let saved_dir = compile_source.parent()?.canonicalize().ok()?;
        if !texinputs_dir_encodable(&saved_dir) {
            return None;
        }
        Some(saved_dir)
    } else {
        existing_extra_texinputs_dir.map(Path::to_path_buf)
    };
    let driver_src = build_driver_tex(TELEMETRY_PRELUDE_NAME, target_filename)?;
    let prelude_path = work_dir.join(TELEMETRY_PRELUDE_NAME);
    let driver_path = work_dir.join(TELEMETRY_DRIVER_NAME);
    fs::write(&prelude_path, PGF_TELEMETRY_PRELUDE_TEX.as_bytes()).ok()?;
    fs::write(&driver_path, driver_src.as_bytes()).ok()?;
    Some((driver_path, driver_extra_dir))
}

pub(super) fn read_telemetry_log_bounded(path: &Path) -> Option<String> {
    let file = File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take(MAX_TELEMETRY_LOG_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > MAX_TELEMETRY_LOG_BYTES {
        return None;
    }
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

pub(super) fn error_references_telemetry_prelude(err: &BuildError) -> bool {
    err.diagnostics().iter().any(|d| {
        d.severity == Severity::Error
            && d.source
                .as_deref()
                .and_then(Path::file_name)
                .and_then(|n| n.to_str())
                .is_some_and(|n| n == TELEMETRY_PRELUDE_NAME)
    })
}

pub(super) fn error_references_dot_slash_missing(err: &BuildError) -> bool {
    matches!(
        err,
        BuildError::TeXFailure { details, .. }
            if details.contains("File `./") && details.contains("not found")
    )
}

pub(super) fn remap_telemetry_node_lines(
    nodes: &mut [PgfNodeTelemetry],
    line_offset: usize,
    injected_begin_line: Option<usize>,
) {
    if line_offset == 0 && injected_begin_line.is_none() {
        return;
    }
    let sentinel = Path::new("_tz_telemetry_wrapped.tex");
    for node in nodes.iter_mut() {
        if node.line == 0 {
            continue;
        }
        let (mapped, _) = map_diagnostic_line_and_note(
            Some(sentinel),
            Some(node.line),
            line_offset,
            injected_begin_line,
            Some(sentinel),
        );
        node.line = mapped.unwrap_or(0);
    }
}

pub(super) fn telemetry_nodes_to_hitboxes(nodes: &[PgfNodeTelemetry]) -> Vec<PdfUnderlayHitboxDto> {
    nodes
        .iter()
        .filter(|n| (n.max_x_cm - n.min_x_cm) > 1e-4 && (n.max_y_cm - n.min_y_cm) > 1e-4)
        .map(|n| PdfUnderlayHitboxDto {
            object_id: format!("pgf:{}:{}", n.pic_idx, n.name),
            line_number: n.line,
            package_owner: "tikz-pgf".to_owned(),
            label_ru: if n.shape.is_empty() {
                format!("Узел {}", n.name)
            } else {
                format!("Узел {} ({})", n.name, n.shape)
            },
            min_x_cm: n.min_x_cm,
            min_y_cm: n.min_y_cm,
            max_x_cm: n.max_x_cm,
            max_y_cm: n.max_y_cm,
        })
        .collect()
}

pub(super) fn parse_tex_engine_kind(raw: Option<&str>) -> Result<TexEngineKind, String> {
    match raw {
        None | Some("xelatex") => Ok(TexEngineKind::XeLaTeX),
        Some("lualatex") => Ok(TexEngineKind::LuaLaTeX),
        Some(other) => Err(other.to_owned()),
    }
}

pub(super) fn is_redundant_fatal_error_summary(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("==> fatal error occurred")
        || lower.contains("fatal error occurred, no output pdf")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PreparedCompileSource {
    pub source: String,
    pub line_offset: usize,
    /// Set when `\begin{document}` was injected after a preamble (1-based line number of that injected line).
    pub injected_begin_line: Option<usize>,
    pub wrapped: bool,
}

/// Strip unescaped TeX `%` comments (respecting backslash parity) while keeping newline structure.
pub(crate) fn strip_tex_comments(source: &str) -> String {
    let mut out = String::with_capacity(source.len());
    for chunk in source.split_inclusive('\n') {
        let (line_body, newline) = match chunk.strip_suffix('\n') {
            Some(body) => (body, "\n"),
            None => (chunk, ""),
        };
        let mut backslashes = 0usize;
        let mut cut = line_body.len();
        for (idx, ch) in line_body.char_indices() {
            if ch == '\\' {
                backslashes += 1;
            } else if ch == '%' && backslashes.is_multiple_of(2) {
                cut = idx;
                break;
            } else {
                backslashes = 0;
            }
        }
        out.push_str(&line_body[..cut]);
        if !newline.is_empty() {
            if line_body.ends_with('\r') && cut == line_body.len() {
                // Already included in line_body.
            } else if line_body.ends_with('\r') && cut < line_body.len() {
                out.push('\r');
            }
            out.push('\n');
        }
    }
    out
}

pub(super) fn contains_tex_command(clean: &str, cmd: &str) -> bool {
    let mut search = clean;
    while let Some(pos) = search.find(cmd) {
        let after = &search[pos + cmd.len()..];
        let next_is_letter = after
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic());
        if !next_is_letter {
            return true;
        }
        search = after;
    }
    false
}

pub(super) fn has_usepackage(clean: &str, package: &str) -> bool {
    let mut search = clean;
    while let Some(pos) = search.find("\\usepackage") {
        let mut rest = &search[pos + "\\usepackage".len()..];
        let next_is_letter = rest.chars().next().is_some_and(|c| c.is_ascii_alphabetic());
        if next_is_letter {
            search = rest;
            continue;
        }
        rest = rest.trim_start();
        if let Some(opt_rest) = rest.strip_prefix('[') {
            let Some(end_opt) = opt_rest.find(']') else {
                break;
            };
            rest = opt_rest[end_opt + 1..].trim_start();
        }
        if let Some(brace_rest) = rest.strip_prefix('{')
            && let Some(end_brace) = brace_rest.find('}')
        {
            let list = &brace_rest[..end_brace];
            if list.split(',').any(|item| item.trim() == package) {
                return true;
            }
            search = &brace_rest[end_brace + 1..];
            continue;
        }
        search = rest;
    }
    false
}

pub(super) fn is_preamble_line(clean_trimmed: &str) -> bool {
    if clean_trimmed.is_empty() {
        return true;
    }
    [
        "\\documentclass",
        "\\usepackage",
        "\\RequirePackage",
        "\\usetikzlibrary",
        "\\usepgfplotslibrary",
        "\\pgfplotsset",
        "\\tikzset",
        "\\tikzstyle",
        "\\definecolor",
        "\\colorlet",
        "\\setmainfont",
        "\\setsansfont",
        "\\setmonofont",
        "\\newcommand",
        "\\renewcommand",
        "\\providecommand",
        "\\def",
        "\\newlength",
        "\\setlength",
        "\\graphicspath",
        "\\pgfdeclarelayer",
        "\\Declare",
        "\\title",
        "\\author",
        "\\date",
        "\\pagestyle",
    ]
    .iter()
    .any(|prefix| clean_trimmed.starts_with(prefix))
}

pub(super) fn find_preamble_insert_index(clean_lines: &[&str]) -> usize {
    let mut insert_idx = 0usize;
    let mut brace_depth = 0i32;
    let mut bracket_depth = 0i32;
    for (idx, clean_line) in clean_lines.iter().enumerate() {
        let trimmed = clean_line.trim();
        if brace_depth > 0 || bracket_depth > 0 || is_preamble_line(trimmed) {
            insert_idx = idx + 1;
            let mut backslashes = 0usize;
            for ch in clean_line.chars() {
                if ch == '\\' {
                    backslashes += 1;
                    continue;
                }
                let escaped = backslashes % 2 == 1;
                backslashes = 0;
                if escaped {
                    continue;
                }
                match ch {
                    '{' => brace_depth += 1,
                    '}' => brace_depth = (brace_depth - 1).max(0),
                    '[' => bracket_depth += 1,
                    ']' => bracket_depth = (bracket_depth - 1).max(0),
                    _ => {}
                }
            }
        } else {
            break;
        }
    }
    insert_idx
}

/// Auto-wraps bare TikZ/PGFPlots fragments (or documents missing `\begin{document}`)
/// with a temporary `standalone` preamble at compile time without mutating user `.tex` / `.tikz` files.
pub(crate) fn prepare_compile_source(source: &str) -> PreparedCompileSource {
    let clean = strip_tex_comments(source);
    let has_docclass = contains_tex_command(&clean, "\\documentclass");
    let has_begin_doc = clean.contains("\\begin{document}");
    let has_end_doc = clean.contains("\\end{document}");
    if has_docclass && has_begin_doc {
        return PreparedCompileSource {
            source: source.to_owned(),
            line_offset: 0,
            injected_begin_line: None,
            wrapped: false,
        };
    }

    // Never prepend `\begin{document}` before `\documentclass`: inject it right after the preamble.
    if has_docclass && !has_begin_doc {
        let raw_lines: Vec<&str> = source.split_inclusive('\n').collect();
        let clean_lines: Vec<&str> = clean.split_inclusive('\n').collect();
        let insert_idx = find_preamble_insert_index(&clean_lines);
        let mut wrapped_source = String::with_capacity(source.len() + 36);
        for line in &raw_lines[..insert_idx] {
            wrapped_source.push_str(line);
        }
        if !wrapped_source.is_empty() && !wrapped_source.ends_with('\n') {
            wrapped_source.push('\n');
        }
        let injected_begin_line = wrapped_source.bytes().filter(|&b| b == b'\n').count() + 1;
        wrapped_source.push_str("\\begin{document}\n");
        for line in &raw_lines[insert_idx..] {
            wrapped_source.push_str(line);
        }
        if !has_end_doc {
            if !wrapped_source.ends_with('\n') {
                wrapped_source.push('\n');
            }
            wrapped_source.push_str("\\end{document}\n");
        }
        return PreparedCompileSource {
            source: wrapped_source,
            line_offset: 0,
            injected_begin_line: Some(injected_begin_line),
            wrapped: true,
        };
    }

    let mut header = String::new();
    header.push_str("\\documentclass[tikz,border=6pt]{standalone}\n");
    if !has_usepackage(&clean, "amsmath") && !has_usepackage(&clean, "amssymb") {
        header.push_str("\\usepackage{amsmath,amssymb}\n");
    } else {
        if !has_usepackage(&clean, "amsmath") {
            header.push_str("\\usepackage{amsmath}\n");
        }
        if !has_usepackage(&clean, "amssymb") {
            header.push_str("\\usepackage{amssymb}\n");
        }
    }
    if !has_usepackage(&clean, "xcolor") {
        header.push_str("\\usepackage{xcolor}\n");
    }
    if !has_usepackage(&clean, "tikz") {
        header.push_str("\\usepackage{tikz}\n");
    }

    if !clean.is_ascii() && !has_usepackage(&clean, "fontspec") {
        header.push_str("\\usepackage{fontspec}\n");
        #[cfg(target_os = "windows")]
        header.push_str("\\setmainfont{Arial}\n");
        #[cfg(target_os = "macos")]
        header.push_str("\\setmainfont{Helvetica}\n");
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        header.push_str("\\setmainfont{DejaVu Sans}\n");
    }

    let mut libs: Vec<&'static str> = Vec::new();
    if clean.contains("Stealth") || clean.contains("Latex") || clean.contains("Barb") {
        libs.push("arrows.meta");
    }
    if clean.contains("=of ") || clean.contains("= of ") {
        libs.push("positioning");
    }
    if clean.contains("$(") {
        libs.push("calc");
    }
    if clean.contains("pattern=") {
        libs.push("patterns");
    }
    if clean.contains("decoration={brace") {
        libs.push("decorations.pathreplacing");
    }
    if clean.contains("snake") || clean.contains("zigzag") || clean.contains("coil") {
        libs.push("decorations.pathmorphing");
    }
    if clean.contains("fit=(") || clean.contains("fit = (") {
        libs.push("fit");
    }
    if clean.contains("on background layer") {
        libs.push("backgrounds");
    }
    if clean.contains("name path=") || clean.contains("name intersections=") {
        libs.push("intersections");
    }
    if clean.contains("regular polygon")
        || clean.contains("trapezium")
        || clean.contains("isosceles triangle")
        || clean.contains("diamond")
    {
        libs.push("shapes.geometric");
    }
    if clean.contains("angle=") || clean.contains("right angle") {
        libs.push("angles");
    }
    if clean.contains("pic[\"") || clean.contains("quotes") {
        libs.push("quotes");
    }
    if !libs.is_empty() {
        header.push_str("\\usetikzlibrary{");
        header.push_str(&libs.join(","));
        header.push_str("}\n");
    }

    let needs_pgfplots = clean.contains("\\begin{axis}")
        || clean.contains("\\begin{semilogxaxis}")
        || clean.contains("\\begin{loglogaxis}")
        || clean.contains("\\begin{polaraxis}")
        || clean.contains("\\begin{groupplot}")
        || clean.contains("\\addplot");
    if needs_pgfplots && !has_usepackage(&clean, "pgfplots") {
        header.push_str("\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n");
    }
    if clean.contains("\\begin{groupplot}") {
        header.push_str("\\usepgfplotslibrary{groupplots}\n");
    }

    let line_offset = header.bytes().filter(|&b| b == b'\n').count();
    let mut wrapped_source = String::with_capacity(header.len() + source.len() + 40);
    wrapped_source.push_str(&header);
    let injected_begin_line = if has_begin_doc {
        wrapped_source.push_str(source);
        None
    } else {
        // Keep bare-snippet preamble lines (e.g. \usepackage[dvipsnames]{xcolor}, \definecolor)
        // before \begin{document} so LaTeX never rejects them as body-only errors.
        let raw_lines: Vec<&str> = source.split_inclusive('\n').collect();
        let clean_lines: Vec<&str> = clean.split_inclusive('\n').collect();
        let insert_idx = find_preamble_insert_index(&clean_lines);
        for line in &raw_lines[..insert_idx] {
            wrapped_source.push_str(line);
        }
        if insert_idx > 0 && !wrapped_source.ends_with('\n') {
            wrapped_source.push('\n');
        }
        let begin_line = wrapped_source.bytes().filter(|&b| b == b'\n').count() + 1;
        wrapped_source.push_str("\\begin{document}\n");
        for line in &raw_lines[insert_idx..] {
            wrapped_source.push_str(line);
        }
        Some(begin_line)
    };
    if !has_end_doc {
        if !wrapped_source.ends_with('\n') {
            wrapped_source.push('\n');
        }
        wrapped_source.push_str("\\end{document}\n");
    }

    PreparedCompileSource {
        source: wrapped_source,
        line_offset,
        injected_begin_line,
        wrapped: true,
    }
}

pub(super) fn diag_targets_wrapper(
    source_path: Option<&Path>,
    wrapper_path: Option<&Path>,
) -> bool {
    let (Some(diag_path), Some(wrapper)) = (source_path, wrapper_path) else {
        return false;
    };
    if diag_path == wrapper {
        return true;
    }
    // TeX `-file-line-error` emits relative paths (e.g. `./figure.tex`) against the build cwd (`wrapper.parent()`).
    let resolved_diag = if diag_path.is_relative() {
        let Some(base) = wrapper.parent() else {
            return false;
        };
        base.join(diag_path)
    } else {
        diag_path.to_path_buf()
    };
    if resolved_diag == wrapper {
        return true;
    }
    match (resolved_diag.canonicalize(), wrapper.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

pub(super) fn map_diagnostic_line_and_note(
    source_path: Option<&Path>,
    line: Option<usize>,
    line_offset: usize,
    injected_begin_line: Option<usize>,
    wrapper_path: Option<&Path>,
) -> (Option<usize>, bool) {
    if !diag_targets_wrapper(source_path, wrapper_path) {
        return (line, false);
    }
    let Some(ln) = line else {
        return (None, false);
    };
    if ln <= line_offset {
        return (None, true);
    }
    let after_header = ln - line_offset;
    if let Some(injected) = injected_begin_line {
        let local_injected = injected.saturating_sub(line_offset);
        return match after_header.cmp(&local_injected) {
            std::cmp::Ordering::Less => (Some(after_header), false),
            std::cmp::Ordering::Equal => (None, true),
            std::cmp::Ordering::Greater => (Some(after_header - 1), false),
        };
    }
    (Some(after_header), false)
}

pub(super) fn map_diagnostics_with_offset(
    items: &[BuildDiagnostic],
    line_offset: usize,
    injected_begin_line: Option<usize>,
    wrapper_path: Option<&Path>,
) -> Vec<BuildDiagnosticDto> {
    let has_specific_error = items
        .iter()
        .any(|d| d.severity == Severity::Error && !is_redundant_fatal_error_summary(&d.message));
    items
        .iter()
        .filter(|diag| {
            !(has_specific_error
                && diag.severity == Severity::Error
                && is_redundant_fatal_error_summary(&diag.message))
        })
        .map(|diag| {
            let targets_wrapper = diag_targets_wrapper(diag.source.as_deref(), wrapper_path);
            let (mapped_line, in_wrapper) = map_diagnostic_line_and_note(
                diag.source.as_deref(),
                diag.line,
                line_offset,
                injected_begin_line,
                wrapper_path,
            );
            let message = if in_wrapper {
                format!("[временная обвязка] {}", diag.message)
            } else {
                diag.message.clone()
            };
            BuildDiagnosticDto {
                file: if targets_wrapper {
                    None
                } else {
                    diag.source.as_ref().map(|p| p.display().to_string())
                },
                line: mapped_line,
                severity: match diag.severity {
                    Severity::Error => "error",
                    Severity::Warning => "warning",
                },
                message,
            }
        })
        .collect()
}

pub(super) struct RenderFailureMeta {
    pub(super) revision: u64,
    pub(super) source_digest: String,
    pub(super) engine: String,
    pub(super) engine_label_ru: String,
    pub(super) page_width_pt: f64,
    pub(super) page_height_pt: f64,
    pub(super) render_ms: u64,
}

pub(super) fn render_failure_response(
    meta: RenderFailureMeta,
    diagnostics: Vec<BuildDiagnosticDto>,
    error_ru: String,
) -> PdfUnderlayRenderResponse {
    PdfUnderlayRenderResponse {
        ok: false,
        revision: meta.revision,
        source_digest: meta.source_digest,
        engine: meta.engine,
        engine_label_ru: meta.engine_label_ru,
        png_data_url: None,
        pdf_base64: None,
        page_width_pt: meta.page_width_pt,
        page_height_pt: meta.page_height_pt,
        underlay_bounds_cm: None,
        render_ms: meta.render_ms,
        objects_rendered: 0,
        hitboxes: Vec::new(),
        telemetry_nodes: Vec::new(),
        telemetry_axes: Vec::new(),
        diagnostics,
        dependencies_count: 0,
        dependency_hashes_verified: false,
        recorded_project_inputs: None,
        build_receipt: None,
        error_ru: Some(error_ru),
    }
}

#[tauri::command]
pub async fn tz_render_pdf_underlay(
    req: PdfUnderlayRenderRequest,
    state: State<'_, StudioTauriState>,
) -> Result<PdfUnderlayRenderResponse, String> {
    let started = Instant::now();
    let dpi = req.dpi.unwrap_or(144).clamp(96, 240);
    let source_digest = sha256_hex(&req.source);
    let width_pt = ((req.max_x_cm - req.min_x_cm).abs().max(1.0)) * 28.346_456_7;
    let height_pt = ((req.max_y_cm - req.min_y_cm).abs().max(1.0)) * 28.346_456_7;
    let revision = req.revision;

    let engine_kind = match parse_tex_engine_kind(req.engine.as_deref()) {
        Ok(kind) => kind,
        Err(other) => {
            return Ok(render_failure_response(
                RenderFailureMeta {
                    revision,
                    source_digest,
                    engine: other.clone(),
                    engine_label_ru: format!("Неизвестный профиль компилятора: {other}"),
                    page_width_pt: width_pt,
                    page_height_pt: height_pt,
                    render_ms: started.elapsed().as_millis() as u64,
                },
                Vec::new(),
                format!(
                    "Неподдерживаемый движок '{other}'. Допустимы только 'xelatex' и 'lualatex' (без скрытого отката)."
                ),
            ));
        }
    };

    let build_service = {
        let mut guard = state
            .inner
            .lock()
            .map_err(|_| "Блокировка состояния сессии повреждена".to_owned())?;
        // Superseding a request must cancel the previous worker, not lose its handle.
        guard.active_build.cancel();
        let fresh = Arc::new(BuildService::new());
        guard.active_build = Arc::clone(&fresh);
        fresh
    };

    let source_clone = req.source.clone();
    let source_path_clone = req.source_path.clone();
    let source_dir_clone = req.source_dir.clone();
    let digest_clone = source_digest.clone();

    let mut blocking_out = tauri::async_runtime::spawn_blocking(move || {
        let cancelled = || {
            render_failure_response(
                RenderFailureMeta {
                    revision,
                    source_digest: digest_clone.clone(),
                    engine: engine_kind.as_str().to_owned(),
                    engine_label_ru: engine_kind.display_name().to_owned(),
                    page_width_pt: width_pt,
                    page_height_pt: height_pt,
                    render_ms: started.elapsed().as_millis() as u64,
                },
                Vec::new(),
                TEX_BUILD_CANCELLED_RU.to_owned(),
            )
        };
        let env = TexEnvironment::discover();
        let Some(engine_bin) = env.engine_executable(engine_kind) else {
            let name = engine_kind.display_name();
            return render_failure_response(
                RenderFailureMeta {
                    revision,
                    source_digest: digest_clone,
                    engine: engine_kind.as_str().to_owned(),
                    engine_label_ru: format!("Внешний {name} не найден"),
                    page_width_pt: width_pt,
                    page_height_pt: height_pt,
                    render_ms: started.elapsed().as_millis() as u64,
                },
                Vec::new(),
                format!(
                    "{name} не установлен локально (TikZarium соблюдает строгую офлайн-политику и не подменяет движок)."
                ),
            );
        };

        let Ok(work_dir) = tempfile::tempdir() else {
            return render_failure_response(
                RenderFailureMeta {
                    revision,
                    source_digest: digest_clone,
                    engine: engine_kind.as_str().to_owned(),
                    engine_label_ru: "Ошибка создания временного каталога сборки".to_owned(),
                    page_width_pt: width_pt,
                    page_height_pt: height_pt,
                    render_ms: started.elapsed().as_millis() as u64,
                },
                Vec::new(),
                "Не удалось выделить временную директорию ОС.".to_owned(),
            );
        };

        let prepared = prepare_compile_source(&source_clone);
        let saved_source = (!prepared.wrapped)
            .then(|| {
                source_path_clone
                    .as_deref()
                    .map(Path::new)
                    .filter(|path| {
                        path.extension()
                            .and_then(|ext| ext.to_str())
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("tex"))
                            && path.is_file()
                            && fs::read(path)
                                .map(|disk| disk == source_clone.as_bytes())
                                .unwrap_or(false)
                    })
                    .map(Path::to_path_buf)
            })
            .flatten();

        let compile_from_saved = saved_source.is_some();
        let line_offset = prepared.line_offset;
        let injected_begin_line = prepared.injected_begin_line;
        let (compile_source, project_root, wrapper_path, extra_texinputs_dir) = match saved_source {
            Some(saved_path) => {
                let root = saved_path.parent().map(Path::to_path_buf);
                (saved_path, root, None, None)
            }
            None => {
                let tex_path = work_dir.path().join("figure.tex");
                if let Err(err) = fs::write(&tex_path, prepared.source.as_bytes()) {
                    return render_failure_response(
                        RenderFailureMeta {
                            revision,
                            source_digest: digest_clone,
                            engine: engine_kind.as_str().to_owned(),
                            engine_label_ru: "Ошибка записи figure.tex".to_owned(),
                            page_width_pt: width_pt,
                            page_height_pt: height_pt,
                            render_ms: started.elapsed().as_millis() as u64,
                        },
                        Vec::new(),
                        err.to_string(),
                    );
                }
                // Keep project_root: None for temp work_dir/figure.tex so BuildService's
                // containment check (source.starts_with(project_root)) never rejects dirty/wrapped saves,
                // while forwarding the saved .tex regular file's parent via TEXINPUTS so relative CSV/data files resolve.
                let canonical_wrapper = tex_path.canonicalize().ok().or_else(|| Some(tex_path.clone()));
                let extra_dir = source_path_clone
                    .as_deref()
                    .map(Path::new)
                    .filter(|path| {
                        path.extension()
                            .and_then(|ext| ext.to_str())
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("tex"))
                            && path.is_file()
                    })
                    .and_then(|path| path.canonicalize().ok())
                    .and_then(|canon| canon.parent().map(Path::to_path_buf))
                    .filter(|dir| dir.is_dir())
                    .or_else(|| {
                        source_dir_clone
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(Path::new)
                            .filter(|dir| dir.is_dir())
                            .and_then(|dir| dir.canonicalize().ok())
                            .filter(|dir| dir.is_dir())
                    });
                (tex_path, None, canonical_wrapper, extra_dir)
            }
        };

        let telemetry_log_path = work_dir.path().join(TELEMETRY_LOG_NAME);
        let driver_plan = prepare_telemetry_driver(
            work_dir.path(),
            &compile_source,
            compile_from_saved,
            extra_texinputs_dir.as_deref(),
        );
        let mut used_driver = driver_plan.is_some();
        let audit_root = project_root.as_deref().or(extra_texinputs_dir.as_deref());
        let unresolved_project = audit_root.is_none()
            && [source_path_clone.as_deref(), source_dir_clone.as_deref()]
                .into_iter().flatten().any(|path| !path.trim().is_empty());
        let snapshot_baseline = (!unresolved_project && (used_driver || !compile_from_saved)).then(|| {
            SnapshotProjectBaseline::capture_for_build(
                audit_root.unwrap_or(work_dir.path()),
                &compile_source,
                !compile_from_saved,
                || build_service.is_cancelled(),
            )
        });
        if build_service.is_cancelled() {
            return cancelled();
        }
        let build_req = match driver_plan {
            Some((driver_path, driver_extra_dir)) => BuildRequest {
                source: driver_path,
                xelatex: engine_bin.clone(),
                pdf_renderer: env.pdf_renderer.clone(),
                options: BuildOptions {
                    timeout: Duration::from_secs(45),
                    rasterize_first_page: false,
                    log_path: Some(telemetry_log_path.clone()),
                    project_root: None,
                    engine: engine_kind,
                    extra_texinputs_dir: driver_extra_dir,
                },
            },
            None => BuildRequest {
                source: compile_source.clone(),
                xelatex: engine_bin.clone(),
                pdf_renderer: env.pdf_renderer.clone(),
                options: BuildOptions {
                    timeout: Duration::from_secs(45),
                    rasterize_first_page: false,
                    log_path: None,
                    project_root: project_root.clone(),
                    engine: engine_kind,
                    extra_texinputs_dir: extra_texinputs_dir.clone(),
                },
            },
        };

        let build_result = match build_service.run(&build_req) {
            Err(ref err)
                if used_driver
                    && (error_references_telemetry_prelude(err)
                        || error_references_dot_slash_missing(err)) =>
            {
                used_driver = false;
                let fallback_req = BuildRequest {
                    source: compile_source.clone(),
                    xelatex: engine_bin,
                    pdf_renderer: env.pdf_renderer.clone(),
                    options: BuildOptions {
                        timeout: Duration::from_secs(45),
                        rasterize_first_page: false,
                        log_path: None,
                        project_root: project_root.clone(),
                        engine: engine_kind,
                        extra_texinputs_dir: extra_texinputs_dir.clone(),
                    },
                };
                build_service.run(&fallback_req)
            }
            other => other,
        };

        match build_result {
            Ok(artifact) => {
                let pdf_path = work_dir.path().join("figure.pdf");
                let _ = fs::write(&pdf_path, &artifact.pdf);
                let raster = rasterize_pdf_page_at_dpi_until_cancelled(
                    env.pdf_renderer.as_deref(),
                    &pdf_path,
                    1,
                    dpi,
                    || build_service.is_cancelled(),
                );
                if build_service.is_cancelled() {
                    return cancelled();
                }
                let (png_data_url, raster_error_ru) = match raster {
                    Ok(bytes) => (
                        Some(format!("data:image/png;base64,{}", BASE64.encode(bytes))),
                        None,
                    ),
                    Err(err_msg) => (
                        None,
                        Some(format!(
                            "PDF собран, но растеризация pdftoppm/pdftocairo не удалась: {err_msg}"
                        )),
                    ),
                };
                let diagnostics = map_diagnostics_with_offset(
                    &artifact.diagnostics,
                    line_offset,
                    injected_begin_line,
                    wrapper_path.as_deref(),
                );
                let page_box = inspect_pdf_page_box(&artifact.pdf).or_else(|| {
                    inspect_pdf_page_box_with_pdfinfo(&pdf_path, env.pdf_renderer.as_deref())
                });
                let (out_width_pt, out_height_pt) =
                    page_box.map_or((width_pt, height_pt), |b| (b.width_bp, b.height_bp));
                let mut telemetry = if used_driver {
                    read_telemetry_log_bounded(&telemetry_log_path)
                        .map(|log| parse_pgf_telemetry_from_log(&log, page_box))
                        .unwrap_or_default()
                } else {
                    PgfTelemetrySnapshot::default()
                };
                if !compile_from_saved && (line_offset > 0 || injected_begin_line.is_some()) {
                    remap_telemetry_node_lines(&mut telemetry.nodes, line_offset, injected_begin_line);
                }
                let hitboxes = telemetry_nodes_to_hitboxes(&telemetry.nodes);
                let objects_rendered = telemetry.nodes.len().max(1);
                let telemetry_nodes: Vec<PgfNodeTelemetryDto> = telemetry
                    .nodes
                    .into_iter()
                    .map(|n| PgfNodeTelemetryDto {
                        pic_idx: n.pic_idx,
                        name: n.name,
                        shape: n.shape,
                        line: n.line,
                        cx_cm: n.cx_cm,
                        cy_cm: n.cy_cm,
                        min_x_cm: n.min_x_cm,
                        min_y_cm: n.min_y_cm,
                        max_x_cm: n.max_x_cm,
                        max_y_cm: n.max_y_cm,
                        anchors: n
                            .anchors
                            .into_iter()
                            .map(|a| PgfAnchorCmDto {
                                name: a.name,
                                x_cm: a.x_cm,
                                y_cm: a.y_cm,
                            })
                            .collect(),
                    })
                    .collect();
                let telemetry_axes: Vec<PgfAxisTelemetryDto> = telemetry
                    .axes
                    .into_iter()
                    .map(|ax| PgfAxisTelemetryDto {
                        pic_idx: ax.pic_idx,
                        axis_idx: ax.axis_idx,
                        sw_x_cm: ax.sw_x_cm,
                        sw_y_cm: ax.sw_y_cm,
                        ne_x_cm: ax.ne_x_cm,
                        ne_y_cm: ax.ne_y_cm,
                        xmin: ax.xmin,
                        xmax: ax.xmax,
                        ymin: ax.ymin,
                        ymax: ax.ymax,
                        xmode: ax.xmode,
                        ymode: ax.ymode,
                    })
                    .collect();
                let dependencies_count = artifact.dependencies.len();
                let snapshot = &artifact.project_dependencies;
                let receipt_inputs: Option<Vec<PdfReceiptInput>> = if used_driver || !compile_from_saved {
                    snapshot_baseline.as_ref().and_then(|baseline| {
                        baseline.verified_inputs(
                            &artifact.recorded_inputs,
                            snapshot.recorder_complete(),
                            work_dir.path(),
                            compile_from_saved.then_some(digest_clone.as_str()),
                            || build_service.is_cancelled(),
                        )
                    })
                } else if snapshot.build_inputs_verified()
                    && snapshot.tracked_project_paths().len() <= MAX_RECEIPT_INPUTS
                    && snapshot.matches_author_source_bytes(&compile_source, source_clone.as_bytes())
                {
                    snapshot.project_input_records().into_iter().map(|record| {
                        if !record.bytes_current {
                            return None;
                        }
                        PdfReceiptInput::from_verified(
                            snapshot.root(), record.recorded_path, record.resolved_path, record.sha256?,
                        )
                    }).collect()
                } else {
                    None
                };
                let receipt_inputs = receipt_inputs.filter(|inputs| inputs.len() <= MAX_RECEIPT_INPUTS);
                let dependency_hashes_verified = receipt_inputs.is_some() && audit_root.is_some();
                let recorded_project_inputs = if dependency_hashes_verified {
                    audit_root.and_then(|root| relative_recorded_project_inputs(
                        root,
                        &compile_source,
                        work_dir.path(),
                        &artifact.dependencies,
                        &artifact.recorded_inputs,
                    ))
                } else {
                    None
                };
                let engine_ver = artifact.engine_version;
                let pdf_base64 = BASE64.encode(&artifact.pdf);
                let build_receipt = png_data_url.as_ref().map(|_| PdfBuildReceipt {
                    id: String::new(),
                    source_sha256: digest_clone.clone(),
                    pdf_sha256: digest_hex(&Sha256::digest(&artifact.pdf).into()),
                    revision,
                    engine: engine_kind.as_str().to_owned(),
                    engine_executable: build_req.xelatex.to_string_lossy().into_owned(),
                    engine_version: Some(engine_ver.clone()),
                    source_path: source_path_clone,
                    project_root: audit_root.and_then(|_| {
                        if used_driver || !compile_from_saved {
                            snapshot_baseline.as_ref()?.canonical_root.clone()
                        } else {
                            Some(artifact.project_dependencies.root().to_path_buf())
                        }
                    })
                        .map(|root| root.to_string_lossy().into_owned()),
                    project_root_spelling: audit_root.map(Path::to_path_buf),
                    texinputs_dir: (if used_driver {
                        build_req.options.extra_texinputs_dir.as_deref()
                    } else {
                        extra_texinputs_dir.as_deref()
                    })
                        .map(|dir| dir.to_string_lossy().into_owned()),
                    telemetry_driver: used_driver,
                    shell_escape: false,
                    dpi,
                    inputs: receipt_inputs,
                });

                if build_service.is_cancelled() {
                    return cancelled();
                }
                PdfUnderlayRenderResponse {
                    ok: png_data_url.is_some(),
                    revision,
                    source_digest: digest_clone,
                    engine: engine_kind.as_str().to_owned(),
                    engine_label_ru: format!(
                        "Точный нативный {} ({engine_ver})",
                        engine_kind.display_name()
                    ),
                    png_data_url,
                    pdf_base64: Some(pdf_base64),
                    page_width_pt: out_width_pt,
                    page_height_pt: out_height_pt,
                    underlay_bounds_cm: telemetry.underlay_bounds_cm,
                    render_ms: artifact.elapsed.as_millis() as u64,
                    objects_rendered,
                    hitboxes,
                    telemetry_nodes,
                    telemetry_axes,
                    diagnostics,
                    dependencies_count,
                    dependency_hashes_verified,
                    recorded_project_inputs,
                    build_receipt,
                    error_ru: raster_error_ru,
                }
            }
            Err(build_err) => {
                let diagnostics = map_diagnostics_with_offset(
                    build_err.diagnostics(),
                    line_offset,
                    injected_begin_line,
                    wrapper_path.as_deref(),
                );
                let first_diag = build_err
                    .diagnostics()
                    .iter()
                    .find(|d| d.severity == Severity::Error)
                    .map(|d| {
                        let (mapped_ln, in_wrapper) = map_diagnostic_line_and_note(
                            d.source.as_deref(),
                            d.line,
                            line_offset,
                            injected_begin_line,
                            wrapper_path.as_deref(),
                        );
                        let msg = if in_wrapper {
                            format!("[временная обвязка] {}", d.message)
                        } else {
                            d.message.clone()
                        };
                        match mapped_ln {
                            Some(ln) => format!("Строка {ln}: {msg}"),
                            None => msg,
                        }
                    });
                let detail = match &build_err {
                    BuildError::Cancelled => TEX_BUILD_CANCELLED_RU.to_owned(),
                    _ => first_diag.unwrap_or_else(|| build_err.to_string()),
                };
                render_failure_response(
                    RenderFailureMeta {
                        revision,
                        source_digest: digest_clone,
                        engine: engine_kind.as_str().to_owned(),
                        engine_label_ru: format!("Ошибка компиляции {}", engine_kind.display_name()),
                        page_width_pt: width_pt,
                        page_height_pt: height_pt,
                        render_ms: started.elapsed().as_millis() as u64,
                    },
                    diagnostics,
                    detail,
                )
            }
        }
    })
    .await
    .map_err(|e| format!("spawn_blocking error: {e}"))?;

    if let Some(receipt) = blocking_out.build_receipt.as_mut() {
        state
            .inner
            .lock()
            .map_err(|_| "Блокировка состояния сессии повреждена".to_owned())?
            .pdf_build_receipts
            .register(receipt);
    }
    Ok(blocking_out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prepare_telemetry_driver_handles_saved_unicode_spaces_and_fallbacks() {
        let work_dir = tempfile::tempdir().unwrap();
        let saved_parent = tempfile::tempdir().unwrap();
        let unicode_dir = saved_parent.path().join("Тест Пробел");
        fs::create_dir_all(&unicode_dir).unwrap();
        let saved_file = unicode_dir.join("Фигура 1.tex");
        fs::write(&saved_file, "% ok\n").unwrap();

        let (driver_path, extra_dir) =
            prepare_telemetry_driver(work_dir.path(), &saved_file, true, None)
                .expect("unicode+space saved file should produce telemetry driver");
        assert!(driver_path.is_file());
        assert!(work_dir.path().join(TELEMETRY_PRELUDE_NAME).is_file());
        assert_eq!(extra_dir, Some(unicode_dir.canonicalize().unwrap()));
        let driver_txt = fs::read_to_string(&driver_path).unwrap();
        assert_eq!(
            driver_txt,
            format!("\\input{{{TELEMETRY_PRELUDE_NAME}}}%\n\\input{{Фигура 1.tex}}%\n")
        );

        let reserved = work_dir.path().join(TELEMETRY_DRIVER_NAME);
        fs::write(&reserved, "% reserved\n").unwrap();
        assert!(prepare_telemetry_driver(work_dir.path(), &reserved, false, None).is_none());

        let unsafe_name = saved_parent.path().join("bad%name.tex");
        fs::write(&unsafe_name, "% bad\n").unwrap();
        assert!(prepare_telemetry_driver(work_dir.path(), &unsafe_name, true, None).is_none());
    }

    #[test]
    fn telemetry_nodes_to_hitboxes_filters_zero_area_and_formats_ids() {
        let nodes = vec![
            PgfNodeTelemetry {
                pic_idx: 0,
                name: "rectA".to_owned(),
                shape: "rectangle".to_owned(),
                line: 14,
                cx_cm: 1.0,
                cy_cm: 2.0,
                min_x_cm: 0.0,
                min_y_cm: 1.5,
                max_x_cm: 2.0,
                max_y_cm: 2.5,
                anchors: Vec::new(),
            },
            PgfNodeTelemetry {
                pic_idx: 0,
                name: "ptOnly".to_owned(),
                shape: "coordinate".to_owned(),
                line: 15,
                cx_cm: 3.0,
                cy_cm: 3.0,
                min_x_cm: 3.0,
                min_y_cm: 3.0,
                max_x_cm: 3.0,
                max_y_cm: 3.0,
                anchors: Vec::new(),
            },
        ];
        let hitboxes = telemetry_nodes_to_hitboxes(&nodes);
        assert_eq!(hitboxes.len(), 1);
        assert_eq!(hitboxes[0].object_id, "pgf:0:rectA");
        assert_eq!(hitboxes[0].line_number, 14);
        assert_eq!(hitboxes[0].package_owner, "tikz-pgf");
        assert!(hitboxes[0].label_ru.contains("rectA"));
        assert!(hitboxes[0].label_ru.contains("rectangle"));
    }

    #[test]
    fn error_references_telemetry_prelude_only_matches_prelude_diagnostics() {
        let prelude_err = BuildError::TeXFailure {
            engine: "XeLaTeX",
            code: Some(1),
            details: "boom".to_owned(),
            log_excerpt: String::new(),
            diagnostics: vec![BuildDiagnostic {
                source: Some(PathBuf::from(format!("./{TELEMETRY_PRELUDE_NAME}"))),
                line: Some(12),
                severity: Severity::Error,
                message: "Undefined control sequence.".to_owned(),
            }],
        };
        assert!(error_references_telemetry_prelude(&prelude_err));

        let user_err = BuildError::TeXFailure {
            engine: "XeLaTeX",
            code: Some(1),
            details: "user err".to_owned(),
            log_excerpt: format!("(./{TELEMETRY_PRELUDE_NAME})\n(./figure.tex:5: Undefined)"),
            diagnostics: vec![BuildDiagnostic {
                source: Some(PathBuf::from("./figure.tex")),
                line: Some(5),
                severity: Severity::Error,
                message: "Undefined control sequence.".to_owned(),
            }],
        };
        assert!(!error_references_telemetry_prelude(&user_err));
    }

    #[test]
    fn real_xelatex_telemetry_driver_extracts_nodes_bounds_and_axes_when_present() {
        let env = TexEnvironment::discover();
        let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
            return;
        };

        let src = [
            "\\documentclass[tikz,border=6pt]{standalone}",
            "\\begin{document}",
            "\\begin{tikzpicture}",
            "\\node[draw,minimum width=2cm,minimum height=1cm] (nodeA) at (0,0) {A};",
            "\\begin{scope}[shift={(1cm,2cm)}]",
            "\\node[draw,circle,minimum size=1cm] (nodeB) at (3,-1) {B};",
            "\\end{scope}",
            "\\draw[->] (nodeA) -- (nodeB);",
            "\\end{tikzpicture}",
            "\\end{document}",
            "",
        ]
        .join("\n");

        let work_dir = tempfile::tempdir().unwrap();
        let fig_path = work_dir.path().join("figure.tex");
        fs::write(&fig_path, src.as_bytes()).unwrap();
        let svc = BuildService::new();

        let pure_art = svc
            .run(&BuildRequest {
                source: fig_path.clone(),
                xelatex: xelatex.clone(),
                pdf_renderer: None,
                options: BuildOptions {
                    timeout: Duration::from_secs(30),
                    rasterize_first_page: false,
                    log_path: None,
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                    extra_texinputs_dir: None,
                },
            })
            .expect("pure xelatex build should succeed");
        let pure_pdf = work_dir.path().join("pure.pdf");
        fs::write(&pure_pdf, &pure_art.pdf).unwrap();
        let pure_box = inspect_pdf_page_box(&pure_art.pdf)
            .or_else(|| inspect_pdf_page_box_with_pdfinfo(&pure_pdf, env.pdf_renderer.as_deref()))
            .expect("pure PDF box");

        let (driver_path, _) = prepare_telemetry_driver(work_dir.path(), &fig_path, false, None)
            .expect("driver should be prepared");
        let log_path = work_dir.path().join(TELEMETRY_LOG_NAME);
        let tel_art = svc
            .run(&BuildRequest {
                source: driver_path,
                xelatex: xelatex.clone(),
                pdf_renderer: None,
                options: BuildOptions {
                    timeout: Duration::from_secs(30),
                    rasterize_first_page: false,
                    log_path: Some(log_path.clone()),
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                    extra_texinputs_dir: None,
                },
            })
            .expect("telemetry driver build should succeed");
        let tel_pdf = work_dir.path().join("tel.pdf");
        fs::write(&tel_pdf, &tel_art.pdf).unwrap();
        let tel_box = inspect_pdf_page_box(&tel_art.pdf)
            .or_else(|| inspect_pdf_page_box_with_pdfinfo(&tel_pdf, env.pdf_renderer.as_deref()))
            .expect("telemetry PDF box");
        assert!(
            (tel_box.width_bp - pure_box.width_bp).abs() < 1e-3,
            "telemetry must not alter PDF width: pure={} vs tel={}",
            pure_box.width_bp,
            tel_box.width_bp
        );
        assert!(
            (tel_box.height_bp - pure_box.height_bp).abs() < 1e-3,
            "telemetry must not alter PDF height: pure={} vs tel={}",
            pure_box.height_bp,
            tel_box.height_bp
        );

        let log = read_telemetry_log_bounded(&log_path).expect("telemetry log readable");
        let snap = parse_pgf_telemetry_from_log(&log, Some(tel_box));
        assert!(
            snap.underlay_bounds_cm.is_some(),
            "expected underlay_bounds_cm from page 1 ORIGIN + page box"
        );
        assert!(snap.nodes.iter().any(|n| n.name == "nodeA"));
        let nb = snap
            .nodes
            .iter()
            .find(|n| n.name == "nodeB")
            .expect("nodeB telemetry");
        assert!(
            (nb.cx_cm - 4.0).abs() < 0.02 && (nb.cy_cm - 1.0).abs() < 0.02,
            "nodeB in shifted scope must report global (4,1) cm, got ({}, {})",
            nb.cx_cm,
            nb.cy_cm
        );
        let bounds = snap.underlay_bounds_cm.unwrap();
        let pic = &snap.pictures[0];
        let border_cm = 6.0 / tikzarium_core::TEX_PT_PER_CM;
        assert!(
            ((pic.min_x_cm - bounds[0]) - border_cm).abs() < 0.005
                && ((pic.min_y_cm - bounds[1]) - border_cm).abs() < 0.005,
            "underlay_bounds_cm must match 6pt standalone border within 0.05 mm: pic=({}, {}) bounds={:?} border_cm={}",
            pic.min_x_cm,
            pic.min_y_cm,
            bounds,
            border_cm
        );
        let hitboxes = telemetry_nodes_to_hitboxes(&snap.nodes);
        assert!(hitboxes.iter().any(|h| h.object_id == "pgf:0:nodeA"));
        assert!(hitboxes.iter().any(|h| h.object_id == "pgf:0:nodeB"));

        let mut wrapped_nodes = vec![PgfNodeTelemetry {
            pic_idx: 0,
            name: "n1".to_owned(),
            shape: "rectangle".to_owned(),
            line: 10,
            cx_cm: 1.0,
            cy_cm: 1.0,
            min_x_cm: 0.5,
            min_y_cm: 0.5,
            max_x_cm: 1.5,
            max_y_cm: 1.5,
            anchors: Vec::new(),
        }];
        remap_telemetry_node_lines(&mut wrapped_nodes, 4, Some(6));
        // Line 10 - 4 (header) = 6, minus 1 for injected \begin{document} at line 6 (local 2) => 5.
        assert_eq!(wrapped_nodes[0].line, 5);

        let has_pgfplots = std::process::Command::new("kpsewhich")
            .arg("pgfplots.sty")
            .output()
            .map(|o| o.status.success() && !o.stdout.is_empty())
            .unwrap_or(false);
        if has_pgfplots {
            let ax_src = [
                "\\documentclass[tikz,border=6pt]{standalone}",
                "\\usepackage{pgfplots}",
                "\\pgfplotsset{compat=1.18}",
                "\\begin{document}",
                "\\begin{tikzpicture}",
                "\\begin{axis}[xmin=0,xmax=4,ymin=-1,ymax=2]",
                "\\addplot[domain=0:4]{sin(deg(x))};",
                "\\end{axis}",
                "\\end{tikzpicture}",
                "\\end{document}",
                "",
            ]
            .join("\n");
            let ax_dir = tempfile::tempdir().unwrap();
            let ax_fig = ax_dir.path().join("figure.tex");
            fs::write(&ax_fig, ax_src.as_bytes()).unwrap();
            let (ax_driver, _) = prepare_telemetry_driver(ax_dir.path(), &ax_fig, false, None)
                .expect("axis driver should be prepared");
            let ax_log_path = ax_dir.path().join(TELEMETRY_LOG_NAME);
            let ax_art = svc
                .run(&BuildRequest {
                    source: ax_driver,
                    xelatex,
                    pdf_renderer: None,
                    options: BuildOptions {
                        timeout: Duration::from_secs(30),
                        rasterize_first_page: false,
                        log_path: Some(ax_log_path.clone()),
                        project_root: None,
                        engine: TexEngineKind::XeLaTeX,
                        extra_texinputs_dir: None,
                    },
                })
                .expect("pgfplots telemetry build should succeed");
            let ax_box = inspect_pdf_page_box(&ax_art.pdf);
            let ax_log = read_telemetry_log_bounded(&ax_log_path).expect("axis log readable");
            let ax_snap = parse_pgf_telemetry_from_log(&ax_log, ax_box);
            assert_eq!(ax_snap.axes.len(), 1);
            assert_eq!(ax_snap.axes[0].xmin, Some(0.0));
            assert_eq!(ax_snap.axes[0].xmax, Some(4.0));
        }
    }

    #[test]
    fn recorded_inputs_only_list_project_files_used_by_the_build() {
        let project = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir_in(project.path()).unwrap();
        let source = project.path().join("figure.tex");
        let read = project.path().join("data/shared.dat");
        let unread = project.path().join("data/branch.dat");
        let external_input = external.path().join("engine.tex");
        let driver = work.path().join("driver.tex");
        fs::create_dir(project.path().join("data")).unwrap();
        for file in [&source, &read, &unread, &external_input, &driver] {
            fs::write(file, b"input").unwrap();
        }
        let recorded = [source.clone(), read, external_input, driver];
        let canonical = recorded
            .iter()
            .map(|path| path.canonicalize().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(
            relative_recorded_project_inputs(
                project.path(),
                &source,
                work.path(),
                &canonical,
                &recorded
            ),
            Some(vec![String::from("data/shared.dat")]),
        );
        assert_eq!(
            relative_recorded_project_inputs(
                project.path(),
                &source,
                work.path(),
                &canonical[..1],
                &recorded[..1]
            ),
            Some(Vec::new()),
        );
    }

    #[test]
    fn snapshot_baseline_verifies_unchanged_source_and_dat_dep() {
        let project = tempfile::tempdir().unwrap();
        let work_dir = tempfile::tempdir().unwrap();
        let source = project.path().join("fig.tex");
        let data = project.path().join("data.dat");
        let driver = work_dir.path().join(TELEMETRY_DRIVER_NAME);
        fs::write(&source, "\\documentclass{standalone}\n").unwrap();
        fs::write(&data, "0 1\n1 2\n").unwrap();
        fs::write(&driver, "\\input{fig.tex}\n").unwrap();

        let baseline = SnapshotProjectBaseline::capture(project.path(), &source);
        assert!(baseline.complete);
        let inputs = [driver, source, data];
        let exact_sha = sha256_hex("\\documentclass{standalone}\n");
        let verified = baseline
            .verified_inputs(&inputs, true, work_dir.path(), Some(&exact_sha), || false)
            .unwrap();
        assert_eq!(verified.len(), 2);
        assert!(
            verified
                .iter()
                .any(|input| input.path == "fig.tex" && input.sha256 == exact_sha)
        );
        assert!(
            baseline
                .verified_inputs(
                    &inputs,
                    true,
                    work_dir.path(),
                    Some(&sha256_hex("old buffer")),
                    || false
                )
                .is_none()
        );
    }

    #[test]
    fn snapshot_baseline_rejects_mutated_dat_and_missing_source_dep() {
        let project = tempfile::tempdir().unwrap();
        let work_dir = tempfile::tempdir().unwrap();
        let source = project.path().join("fig.tex");
        let data = project.path().join("data.dat");
        fs::write(&source, "\\documentclass{standalone}\n").unwrap();
        fs::write(&data, "0 1\n1 2\n").unwrap();

        let baseline = SnapshotProjectBaseline::capture(project.path(), &source);
        assert!(baseline.complete);
        assert!(!baseline.verify(std::slice::from_ref(&data), true, work_dir.path()));
        assert!(!baseline.verify(&[source.clone(), data.clone()], false, work_dir.path()));

        fs::write(&data, "0 1\n1 9\n").unwrap();
        assert!(!baseline.verify(&[source, data], true, work_dir.path()));
    }

    #[cfg(unix)]
    #[test]
    fn snapshot_baseline_rejects_project_input_pointing_into_the_build_directory() {
        let project = tempfile::tempdir().unwrap();
        let work_dir = tempfile::tempdir().unwrap();
        let source = project.path().join("fig.tex");
        let generated = work_dir.path().join("generated.tex");
        let link = project.path().join("linked.tex");
        fs::write(&source, "author source").unwrap();
        fs::write(&generated, "generated resource").unwrap();
        std::os::unix::fs::symlink(&generated, &link).unwrap();
        let baseline = SnapshotProjectBaseline::capture(project.path(), &source);
        assert!(baseline.verify(&[source.clone(), generated], true, work_dir.path()));
        assert!(!baseline.verify(&[source, link], true, work_dir.path()));
    }

    #[test]
    fn snapshot_baseline_rejects_symlink_escape_from_project_root() {
        let project = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let work_dir = tempfile::tempdir().unwrap();
        let source = project.path().join("fig.tex");
        let target = outside.path().join("secret.dat");
        let link = project.path().join("escape.dat");
        fs::write(&source, "\\documentclass{standalone}\n").unwrap();
        fs::write(&target, "outside secret\n").unwrap();

        #[cfg(unix)]
        std::os::unix::fs::symlink(&target, &link).unwrap();
        #[cfg(windows)]
        if let Err(err) = std::os::windows::fs::symlink_file(&target, &link) {
            // Unprivileged Windows environments without Developer Mode cannot create symlinks.
            if err.kind() == std::io::ErrorKind::PermissionDenied
                || err.raw_os_error() == Some(1314)
            {
                return;
            }
            panic!("failed to create symlink: {err}");
        }

        let baseline = SnapshotProjectBaseline::capture(project.path(), &source);
        assert!(baseline.complete);
        assert!(!baseline.verify(&[source, link], true, work_dir.path()));
    }

    #[test]
    fn snapshot_baseline_allows_curdir_and_internal_parentdir_without_symlinks() {
        let project = tempfile::tempdir().unwrap();
        let work_dir = tempfile::tempdir().unwrap();
        let source = project.path().join("fig.tex");
        let data = project.path().join("curve.dat");
        let sub = project.path().join("sub");
        fs::create_dir_all(&sub).unwrap();
        fs::write(&source, "\\documentclass{standalone}\n").unwrap();
        fs::write(&data, "0 1\n1 2\n").unwrap();

        let baseline = SnapshotProjectBaseline::capture(project.path(), &source);
        assert!(baseline.complete);

        let curdir_abs = project.path().join("./curve.dat");
        let curdir_rel = PathBuf::from("./curve.dat");
        let internal_parent = project.path().join("sub").join("..").join("curve.dat");
        assert!(baseline.verify(&[source.clone(), curdir_abs], true, work_dir.path()));
        assert!(baseline.verify(&[source.clone(), curdir_rel], true, work_dir.path()));
        assert!(baseline.verify(&[source.clone(), internal_parent], true, work_dir.path()));

        let root_name = project.path().file_name().unwrap();
        let escape_and_reenter = project.path().join("..").join(root_name).join("curve.dat");
        assert!(!baseline.verify(&[source, escape_and_reenter], true, work_dir.path()));
    }

    #[test]
    fn snapshot_baseline_rejects_intraproject_symlink() {
        let project = tempfile::tempdir().unwrap();
        let work_dir = tempfile::tempdir().unwrap();
        let source = project.path().join("fig.tex");
        let real_data = project.path().join("real.dat");
        let link = project.path().join("alias.dat");
        fs::write(&source, "\\documentclass{standalone}\n").unwrap();
        fs::write(&real_data, "0 1\n1 2\n").unwrap();

        #[cfg(unix)]
        std::os::unix::fs::symlink(&real_data, &link).unwrap();
        #[cfg(windows)]
        if let Err(err) = std::os::windows::fs::symlink_file(&real_data, &link) {
            if err.kind() == std::io::ErrorKind::PermissionDenied
                || err.raw_os_error() == Some(1314)
            {
                eprintln!("skipping test: unprivileged Windows cannot create symlink: {err}");
                return;
            }
            panic!("failed to create symlink: {err}");
        }

        let baseline = SnapshotProjectBaseline::capture(project.path(), &source);
        assert!(baseline.complete);
        assert!(!baseline.verify(&[source, link], true, work_dir.path()));
    }

    #[test]
    fn snapshot_baseline_rejects_mutated_dependency_after_capture() {
        let project = tempfile::tempdir().unwrap();
        let work_dir = tempfile::tempdir().unwrap();
        let source = project.path().join("fig.tex");
        let data = project.path().join("curve.dat");
        fs::write(&source, "\\documentclass{standalone}\n").unwrap();
        fs::write(&data, "0 1\n1 2\n").unwrap();

        let baseline = SnapshotProjectBaseline::capture(project.path(), &source);
        assert!(baseline.complete);
        assert!(baseline.verify(&[source.clone(), data.clone()], true, work_dir.path()));

        fs::write(&data, "0 1\n1 99\n").unwrap();
        assert!(!baseline.verify(&[source, data], true, work_dir.path()));
    }

    #[test]
    fn real_xelatex_driver_verifies_clean_project_and_rejects_symlink_escape() {
        let env = TexEnvironment::discover();
        let Some(xelatex) = env.engine_executable(TexEngineKind::XeLaTeX) else {
            eprintln!("skipping test: xelatex not available on host");
            return;
        };

        let svc = BuildService::new();

        let project = tempfile::tempdir().unwrap();
        let work_dir = tempfile::tempdir().unwrap();
        let source = project.path().join("fig.tex");
        let sub_dir = project.path().join("sub");
        fs::create_dir_all(&sub_dir).unwrap();
        let curve = sub_dir.join("curve.dat");
        fs::write(&curve, "\\draw (0,0) -- (1,1);\n").unwrap();
        fs::write(
            &source,
            [
                "\\documentclass[tikz,border=6pt]{standalone}",
                "\\begin{document}",
                "\\begin{tikzpicture}",
                "\\input{sub/curve.dat}",
                "\\end{tikzpicture}",
                "\\end{document}",
                "",
            ]
            .join("\n"),
        )
        .unwrap();

        let baseline = SnapshotProjectBaseline::capture(project.path(), &source);
        assert!(baseline.complete);
        let (driver_path, driver_extra_dir) =
            prepare_telemetry_driver(work_dir.path(), &source, true, None)
                .expect("driver should be prepared for saved source");
        let clean_art = svc
            .run(&BuildRequest {
                source: driver_path,
                xelatex: xelatex.clone(),
                pdf_renderer: None,
                options: BuildOptions {
                    timeout: Duration::from_secs(30),
                    rasterize_first_page: false,
                    log_path: Some(work_dir.path().join(TELEMETRY_LOG_NAME)),
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                    extra_texinputs_dir: driver_extra_dir,
                },
            })
            .expect("clean driver build should succeed");
        assert!(clean_art.project_dependencies.recorder_complete());
        assert!(!clean_art.recorded_inputs.is_empty());
        assert!(baseline.verify(
            &clean_art.recorded_inputs,
            clean_art.project_dependencies.recorder_complete(),
            work_dir.path(),
        ));

        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("secret.tex");
        let escape_link = project.path().join("escape.tex");
        let esc_source = project.path().join("esc.tex");
        let esc_work_dir = tempfile::tempdir().unwrap();
        fs::write(&secret, "\\draw (0,0) -- (1,0);\n").unwrap();
        fs::write(
            &esc_source,
            [
                "\\documentclass[tikz,border=6pt]{standalone}",
                "\\begin{document}",
                "\\begin{tikzpicture}",
                "\\input{escape.tex}",
                "\\end{tikzpicture}",
                "\\end{document}",
                "",
            ]
            .join("\n"),
        )
        .unwrap();

        #[cfg(unix)]
        std::os::unix::fs::symlink(&secret, &escape_link).unwrap();
        #[cfg(windows)]
        if let Err(err) = std::os::windows::fs::symlink_file(&secret, &escape_link) {
            if err.kind() == std::io::ErrorKind::PermissionDenied
                || err.raw_os_error() == Some(1314)
            {
                eprintln!("skipping symlink-escape subcheck: unprivileged Windows: {err}");
                return;
            }
            panic!("failed to create symlink: {err}");
        }

        let esc_baseline = SnapshotProjectBaseline::capture(project.path(), &esc_source);
        assert!(esc_baseline.complete);
        let (esc_driver_path, esc_driver_extra_dir) =
            prepare_telemetry_driver(esc_work_dir.path(), &esc_source, true, None)
                .expect("driver should be prepared for escape source");
        let esc_art = svc
            .run(&BuildRequest {
                source: esc_driver_path,
                xelatex,
                pdf_renderer: None,
                options: BuildOptions {
                    timeout: Duration::from_secs(30),
                    rasterize_first_page: false,
                    log_path: Some(esc_work_dir.path().join(TELEMETRY_LOG_NAME)),
                    project_root: None,
                    engine: TexEngineKind::XeLaTeX,
                    extra_texinputs_dir: esc_driver_extra_dir,
                },
            })
            .expect("escape driver build should succeed");
        assert!(!esc_baseline.verify(
            &esc_art.recorded_inputs,
            esc_art.project_dependencies.recorder_complete(),
            esc_work_dir.path(),
        ));
    }

    #[test]
    fn map_diagnostics_clears_wrapper_file_and_keeps_external_child_file() {
        let dir = tempfile::tempdir().unwrap();
        let wrapper = dir.path().join("figure.tex");
        fs::write(&wrapper, "\\documentclass{standalone}\n").unwrap();
        let child = dir.path().join("child.tex");
        fs::write(&child, "\\badcmd\n").unwrap();

        let diags = vec![
            BuildDiagnostic {
                severity: Severity::Error,
                message: "Undefined control sequence.".to_owned(),
                source: Some(wrapper.clone()),
                line: Some(15),
            },
            BuildDiagnostic {
                severity: Severity::Error,
                message: "Undefined control sequence.".to_owned(),
                source: Some(child.clone()),
                line: Some(4),
            },
        ];

        let mapped = map_diagnostics_with_offset(&diags, 8, Some(9), Some(&wrapper));
        assert_eq!(mapped.len(), 2);
        assert_eq!(mapped[0].file, None);
        assert_eq!(mapped[0].line, Some(6));
        assert_eq!(mapped[1].file, Some(child.display().to_string()));
        assert_eq!(mapped[1].line, Some(4));
    }
}
