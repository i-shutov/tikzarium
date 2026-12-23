//! Автообвязка фрагментов TikZ/PGFPlots, маппинг строк диагностики и `tz_render_pdf_underlay`.

use super::{
    BuildDiagnosticDto, PdfUnderlayRenderRequest, PdfUnderlayRenderResponse, StudioTauriState,
    rasterize_pdf_page_at_dpi,
};
use crate::patch_engine::sha256_hex;
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use std::{
    fs,
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::State;
use tikzarium_core::{
    BuildDiagnostic, BuildError, BuildOptions, BuildRequest, BuildService, Severity, TexEngineKind,
    TexEnvironment,
};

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
                file: diag.source.as_ref().map(|p| p.display().to_string()),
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
        render_ms: meta.render_ms,
        objects_rendered: 0,
        hitboxes: Vec::new(),
        diagnostics,
        dependencies_count: 0,
        dependency_hashes_verified: false,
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

    let blocking_out = tauri::async_runtime::spawn_blocking(move || {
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

        let build_req = BuildRequest {
            source: compile_source,
            xelatex: engine_bin,
            pdf_renderer: env.pdf_renderer.clone(),
            options: BuildOptions {
                timeout: Duration::from_secs(45),
                rasterize_first_page: false,
                log_path: None,
                project_root,
                engine: engine_kind,
                extra_texinputs_dir,
            },
        };

        match build_service.run(&build_req) {
            Ok(artifact) => {
                let pdf_path = work_dir.path().join("figure.pdf");
                let _ = fs::write(&pdf_path, &artifact.pdf);
                let png_data_url =
                    rasterize_pdf_page_at_dpi(env.pdf_renderer.as_deref(), &pdf_path, 1, dpi)
                        .ok()
                        .map(|bytes| format!("data:image/png;base64,{}", BASE64.encode(bytes)));
                let diagnostics = map_diagnostics_with_offset(
                    &artifact.diagnostics,
                    line_offset,
                    injected_begin_line,
                    wrapper_path.as_deref(),
                );
                let dependencies_count = artifact.dependencies.len();
                let dependency_hashes_verified = compile_from_saved
                    && artifact.project_dependencies.recorder_complete()
                    && artifact.project_dependencies.build_inputs_verified();
                let engine_ver = env
                    .engine_version(engine_kind)
                    .unwrap_or_else(|| "-no-shell-escape".to_owned());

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
                    pdf_base64: Some(BASE64.encode(&artifact.pdf)),
                    page_width_pt: width_pt,
                    page_height_pt: height_pt,
                    render_ms: artifact.elapsed.as_millis() as u64,
                    objects_rendered: 1,
                    hitboxes: Vec::new(),
                    diagnostics,
                    dependencies_count,
                    dependency_hashes_verified,
                    error_ru: None,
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
                    BuildError::Cancelled => "Сборка отменена пользователем.".to_owned(),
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

    Ok(blocking_out)
}
