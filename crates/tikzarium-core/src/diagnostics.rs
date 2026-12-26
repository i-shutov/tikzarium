//! Conservative TeX log diagnostics; never edits the TeX source.
use std::path::{Path, PathBuf};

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

const TEX_MAX_PRINT_LINE: usize = 79;

fn starts_new_tex_diagnostic_record(trimmed_start: &str) -> bool {
    if trimmed_start.starts_with("! ")
        || trimmed_start.starts_with("LaTeX Warning:")
        || trimmed_start.starts_with("LaTeX Font Warning:")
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

fn starts_with_fresh_file_path(trimmed_start: &str) -> bool {
    let bytes = trimmed_start.as_bytes();
    if trimmed_start.starts_with("./") || trimmed_start.starts_with(r"\\?\") {
        return true;
    }
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'/' || bytes[2] == b'\\')
}

fn is_warning_or_line_marker(trimmed_start: &str) -> bool {
    if trimmed_start.starts_with("LaTeX Warning:")
        || trimmed_start.starts_with("LaTeX Font Warning:")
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

/// Rejoins physical TeX log lines hard-wrapped at `max_print_line = 79` bytes/chars
/// so long Windows/Unix `-file-line-error` paths (e.g. `.../surface-scratch.tex:7:`)
/// are not truncated into fake external filenames like `ce-scratch.tex`.
fn unwrap_tex_log_lines(log: &str) -> Vec<String> {
    let mut logical: Vec<String> = Vec::new();
    let mut prev_was_full_width = false;

    for raw_chunk in log.split('\n') {
        let raw = raw_chunk.strip_suffix('\r').unwrap_or(raw_chunk);
        let next_trimmed = raw.trim_start();
        let prev_is_warn_or_marker = logical
            .last()
            .is_some_and(|prev| is_warning_or_line_marker(prev.trim_start()));
        let should_join = prev_was_full_width
            && !raw.is_empty()
            && !starts_new_tex_diagnostic_record(next_trimmed)
            && !(prev_is_warn_or_marker && file_line_error(next_trimmed).is_some())
            && !(starts_with_fresh_file_path(next_trimmed)
                && file_line_error(next_trimmed).is_some());

        if should_join {
            if let Some(last) = logical.last_mut() {
                last.push_str(raw);
            }
            prev_was_full_width =
                raw.len() == TEX_MAX_PRINT_LINE || raw.chars().count() == TEX_MAX_PRINT_LINE;
            continue;
        }
        prev_was_full_width =
            raw.len() == TEX_MAX_PRINT_LINE || raw.chars().count() == TEX_MAX_PRINT_LINE;
        logical.push(raw.to_owned());
    }

    logical
}

#[must_use]
pub fn extract_diagnostics(log: &str) -> Vec<BuildDiagnostic> {
    let mut items: Vec<BuildDiagnostic> = Vec::new();
    for line in unwrap_tex_log_lines(log) {
        let trimmed = line.trim();
        if let Some((source, number, message)) = file_line_error(trimmed) {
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
            || trimmed.starts_with("Missing character:")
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

fn file_line_error(text: &str) -> Option<(PathBuf, usize, String)> {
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
}
