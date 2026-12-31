//! Conservative TeX log diagnostics; never edits the TeX source.
use std::path::{Path, PathBuf};

use crate::font_audit::read_missing_glyph_message;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Severity {
    Error,
    Warning,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BuildDiagnostic {
    pub severity: Severity,
    pub message: String,
    pub source: Option<PathBuf>,
    pub line: Option<usize>,
}

const TEX_WRAP_MIN_WIDTH: usize = 79;
const TEX_WRAP_MAX_WIDTH: usize = 80;

fn detect_tex_wrap_width(log: &str) -> Option<usize> {
    for line in log.lines().take(5) {
        if line.contains("This is LuaHBTeX") || line.contains("This is LuaTeX") {
            return Some(TEX_WRAP_MAX_WIDTH);
        }
        if line.contains("This is XeTeX") || line.contains("This is pdfTeX") {
            return Some(TEX_WRAP_MIN_WIDTH);
        }
    }
    None
}

fn is_tex_wrap_width(raw: &str, engine_width: Option<usize>) -> bool {
    let matches_width = |w: usize| match engine_width {
        Some(target) => w == target,
        None => (TEX_WRAP_MIN_WIDTH..=TEX_WRAP_MAX_WIDTH).contains(&w),
    };
    if matches_width(raw.len()) {
        return true;
    }
    if !raw.is_ascii() && raw.len() <= TEX_WRAP_MAX_WIDTH * 4 {
        return matches_width(raw.chars().count());
    }
    false
}

fn is_non_path_log_record(trimmed_start: &str) -> bool {
    if trimmed_start.starts_with("LaTeX Warning:")
        || trimmed_start.starts_with("LaTeX Font Warning:")
        || trimmed_start.starts_with("LaTeX Font Info:")
        || trimmed_start.starts_with("File:")
        || trimmed_start.starts_with("Document Class:")
        || trimmed_start.starts_with("Class ")
        || trimmed_start.starts_with("Package ")
        || trimmed_start.starts_with("Overfull \\")
        || trimmed_start.starts_with("Underfull \\")
        || trimmed_start.starts_with("Missing character:")
    {
        return true;
    }
    if let Some(rest) = trimmed_start.strip_prefix("l.") {
        return rest.bytes().next().is_some_and(|b| b.is_ascii_digit());
    }
    false
}

pub(crate) fn starts_new_tex_diagnostic_record(trimmed_start: &str) -> bool {
    trimmed_start.starts_with("! ")
        || trimmed_start.starts_with("Output written on ")
        || trimmed_start.starts_with("Transcript written on ")
        || is_non_path_log_record(trimmed_start)
}

fn strip_single_open_paren(s: &str) -> &str {
    s.strip_prefix('(').unwrap_or(s)
}

fn starts_with_windows_root(trimmed_start: &str) -> bool {
    let candidate = strip_single_open_paren(trimmed_start);
    if candidate.starts_with(r"\\?\") {
        return true;
    }
    if let Some(rest) = candidate.strip_prefix(r"\\")
        && let Some(backslash_pos) = rest.find('\\')
    {
        let server = &rest[..backslash_pos];
        if !server.is_empty() && !server.contains(' ') && backslash_pos + 1 < rest.len() {
            return true;
        }
    }
    let bytes = candidate.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'/' || bytes[2] == b'\\')
}

fn starts_with_fresh_file_path(trimmed_start: &str) -> bool {
    let candidate = strip_single_open_paren(trimmed_start);
    candidate.starts_with("./") || candidate.starts_with('/') || starts_with_windows_root(candidate)
}

/// Checks whether `lines[idx]` starts a wrapped file-line-error path (bounded 2-line lookahead).
fn starts_wrapped_file_line_error(lines: &[&str], idx: usize, engine_width: Option<usize>) -> bool {
    let first = lines[idx].trim_start();
    if file_line_error(first).is_some() {
        return true;
    }
    if !is_tex_wrap_width(lines[idx], engine_width) {
        return false;
    }
    let mut combined = lines[idx].to_owned();
    let max_idx = (idx + 3).min(lines.len());
    for (offset, &next_raw) in lines[idx + 1..max_idx].iter().enumerate() {
        if next_raw.is_empty() || starts_new_tex_diagnostic_record(next_raw.trim_start()) {
            break;
        }
        combined.push_str(next_raw);
        if file_line_error(combined.trim_start()).is_some() {
            return true;
        }
        let next_idx = idx + 1 + offset;
        if next_idx >= max_idx || !is_tex_wrap_width(next_raw, engine_width) {
            break;
        }
    }
    false
}

/// Rejoins physical TeX log lines hard-wrapped at 79–80 columns
/// (`XeTeX`/`pdfTeX` wrap at 79; `LuaHBTeX` `.log` wraps at 80)
/// so long Windows/Unix `-file-line-error` paths (e.g. `.../surface-scratch.tex:7:`)
/// are not truncated into fake external filenames like `ce-scratch.tex` or `/surface-scratch.tex`.
fn unwrap_tex_log_lines(log: &str) -> Vec<String> {
    let engine_width = detect_tex_wrap_width(log);
    let physical: Vec<&str> = log
        .split('\n')
        .map(|chunk| chunk.strip_suffix('\r').unwrap_or(chunk))
        .collect();
    let mut logical: Vec<String> = Vec::new();
    let mut prev_was_full_width = false;

    for (idx, &raw) in physical.iter().enumerate() {
        let next_trimmed = raw.trim_start();
        let previous = logical.last().map(|line| line.trim_start());
        let prev_is_non_path = previous.is_some_and(is_non_path_log_record);
        let prev_is_complete_glyph = previous.is_some_and(|line| {
            line.starts_with("Missing character:") && line.trim_end().ends_with('!')
        });
        let looks_like_fresh_path = starts_with_windows_root(next_trimmed)
            || ((next_trimmed.starts_with('(') || prev_is_non_path)
                && starts_with_fresh_file_path(next_trimmed));
        let is_fresh_file_err_start =
            looks_like_fresh_path && starts_wrapped_file_line_error(&physical, idx, engine_width);
        let should_join = prev_was_full_width
            && !prev_is_complete_glyph
            && !raw.is_empty()
            && !starts_new_tex_diagnostic_record(next_trimmed)
            && !is_fresh_file_err_start;

        if should_join {
            if let Some(last) = logical.last_mut() {
                last.push_str(raw);
            }
            prev_was_full_width = is_tex_wrap_width(raw, engine_width);
            continue;
        }
        prev_was_full_width = is_tex_wrap_width(raw, engine_width);
        logical.push(raw.to_owned());
    }

    logical
}

#[must_use]
pub fn extract_diagnostics(log: &str) -> Vec<BuildDiagnostic> {
    let mut items: Vec<BuildDiagnostic> = Vec::new();
    let logical = unwrap_tex_log_lines(log);
    let mut lines = logical.iter().map(String::as_str).peekable();
    while let Some(line) = lines.next() {
        let trimmed = line.trim();
        if let Some(message) = read_missing_glyph_message(trimmed, &mut lines) {
            items.push(BuildDiagnostic {
                severity: Severity::Warning,
                message,
                source: None,
                line: None,
            });
        } else if let Some((source, number, message)) = file_line_error(trimmed) {
            // The TeX log may repeat the preceding "! ..." message in
            // -file-line-error format. Keep one diagnostic with a location.
            if let Some(previous) = items.last_mut()
                && previous.severity == Severity::Error
                && previous.line.is_none()
                && (message.contains(&previous.message) || previous.message.contains(&message))
            {
                previous.source = Some(source);
                previous.line = Some(number);
                continue;
            }
            items.push(BuildDiagnostic {
                severity: Severity::Error,
                message,
                source: Some(source),
                line: Some(number),
            });
        } else if let Some(message) = trimmed.strip_prefix("! ") {
            items.push(BuildDiagnostic {
                severity: Severity::Error,
                message: message.to_owned(),
                source: None,
                line: None,
            });
        } else if let Some(number) = tex_line_marker(trimmed) {
            if let Some(previous) = items
                .iter_mut()
                .rev()
                .find(|item| item.severity == Severity::Error && item.line.is_none())
            {
                previous.line = Some(number);
            }
        } else if trimmed.starts_with("LaTeX Warning:")
            || (trimmed.starts_with("Package ") && trimmed.contains(" Warning:"))
            || trimmed.starts_with("Overfull \\")
            || trimmed.starts_with("Underfull \\")
            || trimmed.starts_with("LaTeX Font Warning:")
        {
            items.push(BuildDiagnostic {
                severity: Severity::Warning,
                message: trimmed.to_owned(),
                source: None,
                line: None,
            });
        }
    }
    items
}

fn tex_line_marker(text: &str) -> Option<usize> {
    let digits = text.strip_prefix("l.")?;
    let digits = digits
        .chars()
        .take_while(char::is_ascii_digit)
        .collect::<String>();
    digits.parse::<usize>().ok()
}

pub(crate) fn file_line_error(text: &str) -> Option<(PathBuf, usize, String)> {
    // Scan for :<digits>: rather than splitting on the first colon: Windows
    // drive paths contain colons, and TeX diagnostics can contain more colons.
    for (index, character) in text.char_indices() {
        if character != ':' {
            continue;
        }
        let rest = &text[index + 1..];
        let digit_count = rest.bytes().take_while(u8::is_ascii_digit).count();
        if digit_count == 0 || !rest[digit_count..].starts_with(':') {
            continue;
        }
        let raw_filename = text[..index].trim();
        let filename = if raw_filename.starts_with('(') && !raw_filename.contains(')') {
            raw_filename.trim_start_matches('(').trim()
        } else {
            raw_filename
        };
        let extension = Path::new(filename).extension()?.to_str()?;
        if !["tex", "tikz", "ltx", "sty", "cls", "def"]
            .iter()
            .any(|candidate| extension.eq_ignore_ascii_case(candidate))
        {
            continue;
        }
        let number = rest[..digit_count].parse::<usize>().ok()?;
        let message = rest[digit_count + 1..].trim();
        if message.is_empty() {
            continue;
        }
        return Some((PathBuf::from(filename), number, message.to_owned()));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deduplicates_error_with_file_line_location() {
        let log = "! Undefined control sequence.\n./main.tex:18: Undefined control sequence.\nLaTeX Warning: Label changed.\n";
        let diagnostics = extract_diagnostics(log);
        assert_eq!(diagnostics.len(), 2);
        assert_eq!(diagnostics[0].line, Some(18));
        assert_eq!(diagnostics[0].source, Some(PathBuf::from("./main.tex")));
        assert_eq!(diagnostics[1].severity, Severity::Warning);
    }

    #[test]
    fn recognizes_windows_paths_and_bare_tex_line_numbers() {
        let log = "C:\\research project\\fig.v2.tex:73: Undefined control sequence.\n! Missing $ inserted.\nl.41 \\foo\n";
        let diagnostics = extract_diagnostics(log);
        assert_eq!(diagnostics.len(), 2);
        assert_eq!(
            diagnostics[0].source,
            Some(PathBuf::from("C:\\research project\\fig.v2.tex"))
        );
        assert_eq!(diagnostics[0].line, Some(73));
        assert_eq!(diagnostics[1].line, Some(41));
    }

    #[test]
    fn font_warnings_remain_visible_after_source_path_merge() {
        let log = "Missing character: There is no Ж in font LM Roman 10!\nLaTeX Font Warning: substituted\nPackage fontspec Warning: family shape\n";
        let out = extract_diagnostics(log);
        assert_eq!(out.len(), 3);
        assert!(out.iter().all(|item| item.severity == Severity::Warning));
        assert!(out.iter().all(|item| item.source.is_none()));
    }

    #[test]
    fn successful_pdf_log_retains_complete_missing_glyph_warnings_without_a_location() {
        let log = concat!(
            "This is XeTeX\r\n",
            "Missing character: There is no Ж (U+0416) in font nullfont!\r\n",
            "Missing character: There is no α (U+03B1) in font Some Family Extended/OT:la\r\n",
            "nguage=dflt;mapping=tex-text;!\r\n",
            "Output written on figure.pdf (1 page).\r\n",
        );
        let expected = [
            "Missing character: There is no Ж (U+0416) in font nullfont!",
            "Missing character: There is no α (U+03B1) in font Some Family Extended/OT:language=dflt;mapping=tex-text;!",
        ];
        let out = extract_diagnostics(log);
        assert_eq!(out.len(), expected.len());
        for (warning, message) in out.iter().zip(expected) {
            assert_eq!(warning.severity, Severity::Warning);
            assert_eq!(warning.message, message);
            assert_eq!((warning.source.as_deref(), warning.line), (None, None));
        }
        let audit = crate::font_audit::audit_font_log(log);
        assert!(audit.has_missing_glyphs());
        assert!(!audit.has_font_errors());
        assert!(
            audit
                .issues
                .iter()
                .map(|issue| issue.message.as_str())
                .eq(expected)
        );
    }

    #[test]
    fn incomplete_missing_glyph_record_does_not_consume_the_next_diagnostic() {
        let log = concat!(
            "Missing character: There is no α (U+03B1) in font\n",
            "./figure.tex:7: Undefined control sequence!\n",
            "Output written on figure.pdf (1 page).\n",
        );
        let out = extract_diagnostics(log);
        assert_eq!(out.len(), 2);
        assert_eq!(
            out[0].message,
            "Missing character: There is no α (U+03B1) in font"
        );
        assert_eq!(out[0].line, None);
        assert_eq!(out[1].severity, Severity::Error);
        assert_eq!(out[1].line, Some(7));
        assert_eq!(out[1].source, Some(PathBuf::from("./figure.tex")));
    }

    #[test]
    fn a_full_width_missing_glyph_warning_does_not_absorb_pdf_output() {
        let prefix = "Missing character: There is no x in font ";
        let warning = format!("{prefix}{}!", "F".repeat(78 - prefix.len()));
        assert_eq!(warning.len(), 79);
        let log =
            format!("This is XeTeX\n{warning}\n[1]\nOutput written on figure.pdf (1 page).\n");
        let out = extract_diagnostics(&log);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].message, warning);
    }

    #[test]
    fn package_and_box_warnings_are_not_silent() {
        let log = "Package pgfplots Warning: empty axis\nOverfull \\hbox (10.0pt too wide)\nMissing character: There is no x\n";
        assert_eq!(extract_diagnostics(log).len(), 3);
    }

    #[test]
    fn malformed_log_never_produces_a_phantom_line() {
        let log = "foo.tex:: error\nfoo.tex:abc: error\n\\SomeMacro{100}\n";
        assert!(extract_diagnostics(log).is_empty());
    }

    #[test]
    fn unwraps_79_column_windows_file_line_error_paths() {
        let line1 =
            "C:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-d45a782/w3-rdp/evidence/surfa";
        assert_eq!(line1.len(), 79);
        let log = format!(
            "! Undefined control sequence.\r\n{line1}\r\nce-scratch.tex:7: Undefined control sequence.\r\nl.7 \\nonexistentTikzCommandTest{{}}\r\n"
        );
        let out = extract_diagnostics(&log);
        assert_eq!(out.len(), 1);
        assert_eq!(
            out[0].source,
            Some(PathBuf::from(
                "C:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-d45a782/w3-rdp/evidence/surface-scratch.tex"
            ))
        );
        assert_eq!(out[0].line, Some(7));
    }

    #[test]
    fn unwraps_double_wrapped_and_child_paths_preserving_full_source() {
        let full_path = "C:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-d45a782/very-deep-project-dir/sub-chapters/section-alpha/figure-assets/includes/nested-very-long-child-file-name.tex";
        let full_line = format!("({full_path}:12: Undefined control sequence.");
        let (seg1, rest) = full_line.split_at(79);
        let (seg2, seg3) = rest.split_at(79);
        assert_eq!(seg1.len(), 79);
        assert_eq!(seg2.len(), 79);
        let log = format!("{seg1}\n{seg2}\n{seg3}\n");
        let out = extract_diagnostics(&log);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].source, Some(PathBuf::from(full_path)));
        assert_eq!(out[0].line, Some(12));
    }

    #[test]
    fn does_not_merge_fresh_file_line_error_into_preceding_79_col_warning() {
        let warn_raw =
            "LaTeX Warning: Something very long happened while typesetting this figure on th";
        let warn_line = &warn_raw[..79];
        assert_eq!(warn_line.len(), 79);
        let log = format!("{warn_line}\nC:/Users/Admin/fig.tex:7: Undefined control sequence.\n");
        let out = extract_diagnostics(&log);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].severity, Severity::Warning);
        assert_eq!(out[1].severity, Severity::Error);
        assert_eq!(out[1].source, Some(PathBuf::from("C:/Users/Admin/fig.tex")));
        assert_eq!(out[1].line, Some(7));
    }

    #[test]
    fn unwraps_80_column_lualatex_windows_file_line_error_paths() {
        let line1 =
            "C:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-ff39e2d/w3-rdp/evidence-retest";
        assert_eq!(line1.len(), 80);
        let log = format!(
            "{line1}\r\n/surface-scratch.tex:7: Undefined control sequence.\r\nl.7 \\nonexistentTikzCommandTest{{}}\r\n"
        );
        let out = extract_diagnostics(&log);
        assert_eq!(out.len(), 1);
        assert_eq!(
            out[0].source,
            Some(PathBuf::from(
                "C:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-ff39e2d/w3-rdp/evidence-retest/surface-scratch.tex"
            ))
        );
        assert_eq!(out[0].line, Some(7));
        assert_eq!(out[0].message, "Undefined control sequence.");
    }

    #[test]
    fn unwraps_80_column_lualatex_double_wrapped_error_message() {
        let seg1 =
            "C:/Users/Admin/AppData/Local/Temp/tz-wrap-probe-9e6f438b/Win11-Tauri-ff39e2d/w3-";
        let seg2 =
            "rdp/evidence-retest-exact-test/surface-scratch.tex:5: Undefined control sequence";
        let seg3 = ".";
        assert_eq!(seg1.len(), 80);
        assert_eq!(seg2.len(), 80);
        let log = format!("{seg1}\n{seg2}\n{seg3}\nl.5 \\nonexistentTikzCommandTest\n");
        let out = extract_diagnostics(&log);
        assert_eq!(out.len(), 1);
        assert_eq!(
            out[0].source,
            Some(PathBuf::from(
                "C:/Users/Admin/AppData/Local/Temp/tz-wrap-probe-9e6f438b/Win11-Tauri-ff39e2d/w3-rdp/evidence-retest-exact-test/surface-scratch.tex"
            ))
        );
        assert_eq!(out[0].line, Some(5));
        assert_eq!(out[0].message, "Undefined control sequence.");
    }

    #[test]
    fn does_not_merge_wrapped_windows_path_into_preceding_80_col_file_info_line() {
        let file_info =
            "File: epstopdf-sys.cfg 2021/03/18 v2.0 Configuration of epstopdf for MiKTeX 26.5";
        let path_seg1 =
            "C:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-ff39e2d/w3-rdp/evidence-retest";
        assert_eq!(file_info.len(), 80);
        assert_eq!(path_seg1.len(), 80);
        let log = format!(
            "{file_info}\n{path_seg1}\n/surface-scratch.tex:7: Undefined control sequence.\n"
        );
        let out = extract_diagnostics(&log);
        assert_eq!(out.len(), 1);
        assert_eq!(
            out[0].source,
            Some(PathBuf::from(
                "C:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-ff39e2d/w3-rdp/evidence-retest/surface-scratch.tex"
            ))
        );
        assert_eq!(out[0].line, Some(7));
    }

    #[test]
    fn preserves_paren_unix_and_unc_wrapped_paths_and_engine_width() {
        // 1. Paren-prefixed wrapped Windows path after an 80-col File: line
        let file_info =
            "File: epstopdf-sys.cfg 2021/03/18 v2.0 Configuration of epstopdf for MiKTeX 26.5";
        let paren_win =
            "(C:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-ff39e2d/w3-rdp/evidence-retes";
        assert_eq!(file_info.len(), 80);
        assert_eq!(paren_win.len(), 80);
        let log_win = format!(
            "This is LuaHBTeX, Version 1.25.7 (MiKTeX 26.5)\n{file_info}\n{paren_win}\nt/surface-scratch.tex:7: Undefined control sequence.\n"
        );
        let out_win = extract_diagnostics(&log_win);
        assert_eq!(out_win.len(), 1);
        assert_eq!(
            out_win[0].source,
            Some(PathBuf::from(
                "C:/Users/Admin/Documents/TikZarium-QA/Win11-Tauri-ff39e2d/w3-rdp/evidence-retest/surface-scratch.tex"
            ))
        );

        // 2. Wrapped Unix path after an 80-col File: line
        let unix_seg =
            "/home/ruser/projects/tikzarium-qa/win11-tauri-ff39e2d/w3-rdp/evidence-retest-dir";
        assert_eq!(unix_seg.len(), 80);
        let log_unix = format!(
            "This is LuaHBTeX, Version 1.25.7\n{file_info}\n{unix_seg}\n/surface-scratch.tex:7: Undefined control sequence.\n"
        );
        let out_unix = extract_diagnostics(&log_unix);
        assert_eq!(out_unix.len(), 1);
        assert_eq!(
            out_unix[0].source,
            Some(PathBuf::from(format!("{unix_seg}/surface-scratch.tex")))
        );

        // 3. Complete 79-col line inside LuaHBTeX log must NOT swallow next non-Windows path error
        let lua_79 =
            "luaotfload | db : Reload initiated (formats: otf,ttf,ttc); reason: Font missing";
        assert_eq!(lua_79.len(), 79);
        let log_79_in_lua = format!(
            "This is LuaHBTeX, Version 1.25.7\n{lua_79}\n/tmp/figure.tex:9: Undefined control sequence.\n"
        );
        let out_79 = extract_diagnostics(&log_79_in_lua);
        assert_eq!(out_79.len(), 1);
        assert_eq!(out_79[0].source, Some(PathBuf::from("/tmp/figure.tex")));
        assert_eq!(out_79[0].line, Some(9));

        // 4. Wrapped warning continuation starting with a drive path (no :line:) is preserved
        let warn_seg =
            "LaTeX Warning: File `example.pdf' not found; searched directory including path  ";
        assert_eq!(warn_seg.len(), 80);
        let log_warn = format!(
            "This is LuaHBTeX, Version 1.25.7\n{warn_seg}\nC:/Users/Admin/assets/ on input line 12.\n"
        );
        let out_warn = extract_diagnostics(&log_warn);
        assert_eq!(out_warn.len(), 1);
        assert!(out_warn[0].message.contains("C:/Users/Admin/assets/"));
    }
}
