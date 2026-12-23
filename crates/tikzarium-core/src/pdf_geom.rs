//! Pure byte scanner for PDF page boxes (`/CropBox` with `/MediaBox` fallback)
//! plus optional Poppler `pdfinfo -box` fallback for PDF 1.5+ compressed `/ObjStm` streams
//! (emitted by XeLaTeX / `xdvipdfmx` by default).

use crate::{
    discovery::find_poppler_executable,
    process_util::{configure_headless_process_group, kill_child_process_tree},
    windows_tex_security::require_safe_external_document_child,
};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

const PDFINFO_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_PDFINFO_STDOUT_BYTES: u64 = 128 * 1024;

/// PDF page box rectangle in Big Points (`1 bp = 1/72 in`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PdfPageBoxBp {
    pub llx: f64,
    pub lly: f64,
    pub urx: f64,
    pub ury: f64,
    pub width_bp: f64,
    pub height_bp: f64,
}

fn parse_pdf_box_bp(pdf: &[u8], key: &[u8]) -> Option<PdfPageBoxBp> {
    let mut search_from = 0usize;
    while search_from < pdf.len() {
        let rel = pdf[search_from..]
            .windows(key.len())
            .position(|w| w == key)?;
        let after_key = search_from + rel + key.len();
        search_from = after_key;
        let rest = &pdf[after_key..];
        let mut idx = 0usize;
        while idx < rest.len() && rest[idx].is_ascii_whitespace() {
            idx += 1;
        }
        if idx >= rest.len() || rest[idx] != b'[' {
            continue;
        }
        let content_start = idx + 1;
        let Some(close_rel) = rest[content_start..].iter().position(|&b| b == b']') else {
            continue;
        };
        let slice = &rest[content_start..content_start + close_rel];
        let Ok(text) = std::str::from_utf8(slice) else {
            continue;
        };
        let nums: Vec<f64> = text
            .split_ascii_whitespace()
            .filter_map(|tok| tok.parse::<f64>().ok())
            .collect();
        if nums.len() == 4 && nums.iter().all(|v| v.is_finite()) {
            let llx = nums[0].min(nums[2]);
            let lly = nums[1].min(nums[3]);
            let urx = nums[0].max(nums[2]);
            let ury = nums[1].max(nums[3]);
            let width_bp = urx - llx;
            let height_bp = ury - lly;
            if width_bp.is_finite() && height_bp.is_finite() && width_bp > 0.0 && height_bp > 0.0 {
                return Some(PdfPageBoxBp {
                    llx,
                    lly,
                    urx,
                    ury,
                    width_bp,
                    height_bp,
                });
            }
        }
    }
    None
}

/// Extract the full page rectangle from `/CropBox` (preferred) or `/MediaBox` of a PDF.
#[must_use]
pub fn inspect_pdf_page_box(pdf: &[u8]) -> Option<PdfPageBoxBp> {
    if !pdf.starts_with(b"%PDF-") {
        return None;
    }
    parse_pdf_box_bp(pdf, b"/CropBox").or_else(|| parse_pdf_box_bp(pdf, b"/MediaBox"))
}

/// Extract `(width_bp, height_bp)` from `/CropBox` (preferred) or `/MediaBox` of a PDF.
#[must_use]
pub fn inspect_pdf_page_geometry(pdf: &[u8]) -> Option<(f64, f64)> {
    inspect_pdf_page_box(pdf).map(|b| (b.width_bp, b.height_bp))
}

fn find_sibling_pdfinfo(pdf_renderer: Option<&Path>) -> Option<PathBuf> {
    if let Some(renderer) = pdf_renderer
        && let Some(dir) = renderer.parent()
    {
        #[cfg(windows)]
        let candidate = dir.join("pdfinfo.exe");
        #[cfg(not(windows))]
        let candidate = dir.join("pdfinfo");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    find_poppler_executable("pdfinfo")
}

fn normalize_pdfinfo_key_line(line: &str) -> &str {
    let trimmed = line.trim_start();
    if let Some(after_page) = trimmed.strip_prefix("Page")
        && after_page
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_whitespace())
    {
        let rest = after_page.trim_start();
        let digit_len = rest.bytes().take_while(|b| b.is_ascii_digit()).count();
        if digit_len > 0 {
            let after_num = &rest[digit_len..];
            if after_num
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_whitespace())
            {
                return after_num.trim_start();
            }
        }
    }
    trimmed
}

/// Parse `pdfinfo -box` stdout (`CropBox:` preferred over `MediaBox:`, then `Page size:` / `size:`).
#[must_use]
pub fn parse_pdfinfo_page_box(stdout: &str) -> Option<PdfPageBoxBp> {
    let parse_four = |prefix: &str| -> Option<PdfPageBoxBp> {
        for line in stdout.lines() {
            let norm = normalize_pdfinfo_key_line(line);
            let Some(rest) = norm.strip_prefix(prefix) else {
                continue;
            };
            let nums: Vec<f64> = rest
                .split_ascii_whitespace()
                .filter_map(|tok| tok.parse::<f64>().ok())
                .collect();
            if nums.len() >= 4 && nums[..4].iter().all(|v| v.is_finite()) {
                let llx = nums[0].min(nums[2]);
                let lly = nums[1].min(nums[3]);
                let urx = nums[0].max(nums[2]);
                let ury = nums[1].max(nums[3]);
                let width_bp = urx - llx;
                let height_bp = ury - lly;
                if width_bp.is_finite()
                    && height_bp.is_finite()
                    && width_bp > 0.0
                    && height_bp > 0.0
                {
                    return Some(PdfPageBoxBp {
                        llx,
                        lly,
                        urx,
                        ury,
                        width_bp,
                        height_bp,
                    });
                }
            }
        }
        None
    };

    if let Some(cb) = parse_four("CropBox:") {
        return Some(cb);
    }
    if let Some(mb) = parse_four("MediaBox:") {
        return Some(mb);
    }
    for line in stdout.lines() {
        let norm = normalize_pdfinfo_key_line(line);
        let Some(rest) = norm
            .strip_prefix("Page size:")
            .or_else(|| norm.strip_prefix("size:"))
        else {
            continue;
        };
        let mut iter = rest.split_ascii_whitespace();
        let Some(w_str) = iter.next() else {
            continue;
        };
        let Some(sep) = iter.next() else {
            continue;
        };
        let Some(h_str) = iter.next() else {
            continue;
        };
        if sep != "x" {
            continue;
        }
        if let (Ok(width_bp), Ok(height_bp)) = (w_str.parse::<f64>(), h_str.parse::<f64>())
            && width_bp.is_finite()
            && height_bp.is_finite()
            && width_bp > 0.0
            && height_bp > 0.0
        {
            return Some(PdfPageBoxBp {
                llx: 0.0,
                lly: 0.0,
                urx: width_bp,
                ury: height_bp,
                width_bp,
                height_bp,
            });
        }
    }
    None
}

/// Inspect page 1 `/CropBox` or `/MediaBox` of a PDF file via Poppler `pdfinfo -box`
/// when compressed PDF 1.5+ `/ObjStm` streams hide the raw box from byte scanning.
#[must_use]
pub fn inspect_pdf_page_box_with_pdfinfo(
    pdf_path: &Path,
    pdf_renderer_hint: Option<&Path>,
) -> Option<PdfPageBoxBp> {
    if !pdf_path.is_file() {
        return None;
    }
    let pdfinfo = find_sibling_pdfinfo(pdf_renderer_hint)?;
    require_safe_external_document_child().ok()?;

    let mut cmd = Command::new(pdfinfo);
    configure_headless_process_group(&mut cmd);
    cmd.arg("-f")
        .arg("1")
        .arg("-l")
        .arg("1")
        .arg("-box")
        .arg(pdf_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd.spawn().ok()?;
    let stdout_pipe = child.stdout.take()?;
    let reader = thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout_pipe
            .take(MAX_PDFINFO_STDOUT_BYTES)
            .read_to_end(&mut buf);
        buf
    });

    let deadline = Instant::now() + PDFINFO_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) if Instant::now() >= deadline => {
                kill_child_process_tree(&mut child);
                break None;
            }
            Ok(None) => thread::sleep(Duration::from_millis(15)),
            Err(_) => {
                kill_child_process_tree(&mut child);
                break None;
            }
        }
    };
    let out_bytes = reader.join().ok()?;
    if !status?.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out_bytes);
    parse_pdfinfo_page_box(&stdout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_mediabox_and_prefers_cropbox() {
        let simple = b"%PDF-1.4\n1 0 obj << /MediaBox [0 0 227.63 141.73] >> endobj\n";
        let box_mb = inspect_pdf_page_box(simple).unwrap();
        assert!((box_mb.llx - 0.0).abs() < 1e-6);
        assert!((box_mb.lly - 0.0).abs() < 1e-6);
        assert!((box_mb.urx - 227.63).abs() < 1e-6);
        assert!((box_mb.ury - 141.73).abs() < 1e-6);
        assert!((box_mb.width_bp - 227.63).abs() < 1e-6);
        assert!((box_mb.height_bp - 141.73).abs() < 1e-6);

        let wrapped =
            b"%PDF-1.5\n<< /MediaBox [0 0 612 792]\n /CropBox [\n -10 5.5 104.98 120.5 \n] >>\n";
        let box_cb = inspect_pdf_page_box(wrapped).unwrap();
        assert!((box_cb.llx - (-10.0)).abs() < 1e-6);
        assert!((box_cb.lly - 5.5).abs() < 1e-6);
        assert!((box_cb.width_bp - 114.98).abs() < 1e-6);
        assert!((box_cb.height_bp - 115.0).abs() < 1e-6);
        let (gw, gh) = inspect_pdf_page_geometry(wrapped).unwrap();
        assert!((gw - 114.98).abs() < 1e-6);
        assert!((gh - 115.0).abs() < 1e-6);
    }

    #[test]
    fn normalizes_reversed_coordinates_and_ignores_similar_keys() {
        let pdf = b"%PDF-1.7\n<< /CropBoxAlt [0 0 999 999] /CropBox [120 80 20 10] >>\n";
        let b = inspect_pdf_page_box(pdf).unwrap();
        assert!((b.llx - 20.0).abs() < 1e-6);
        assert!((b.lly - 10.0).abs() < 1e-6);
        assert!((b.urx - 120.0).abs() < 1e-6);
        assert!((b.ury - 80.0).abs() < 1e-6);
        assert!((b.width_bp - 100.0).abs() < 1e-6);
        assert!((b.height_bp - 70.0).abs() < 1e-6);
    }

    #[test]
    fn rejects_invalid_header_degenerate_and_malformed_boxes() {
        assert_eq!(inspect_pdf_page_box(b"not a pdf"), None);
        assert_eq!(
            inspect_pdf_page_box(b"%PDF-1.4\n/MediaBox [0 0 0 100]\n"),
            None
        );
        assert_eq!(
            inspect_pdf_page_box(b"%PDF-1.4\n/MediaBox [1 2 3]\n"),
            None
        );
        assert_eq!(
            inspect_pdf_page_box(b"%PDF-1.4\n/MediaBox [0 0 NaN 100]\n"),
            None
        );
        assert_eq!(
            inspect_pdf_page_box(b"%PDF-1.4\n/MediaBox [0 0 100 inf]\n"),
            None
        );
        assert_eq!(
            inspect_pdf_page_box(b"%PDF-1.4\n/CropBox [0 0 100 100\n"),
            None
        );
        assert_eq!(
            inspect_pdf_page_geometry(b"%PDF-1.4\n/MediaBox [0 0 0 0]\n"),
            None
        );
    }

    #[test]
    fn parses_poppler_page_prefixed_pdfinfo_output() {
        let out = "Pages:           1\n\
Page    1 size:  69.05 x 40.7 pts\n\
Page    1 MediaBox:      0.00     0.00    69.05    40.70\n\
Page    1 CropBox:       1.00     2.00    68.05    39.70\n";
        let b = parse_pdfinfo_page_box(out).unwrap();
        assert!((b.llx - 1.0).abs() < 1e-6);
        assert!((b.lly - 2.0).abs() < 1e-6);
        assert!((b.width_bp - 67.05).abs() < 1e-6);
        assert!((b.height_bp - 37.70).abs() < 1e-6);

        let size_only = "Page    1 size:  69.05 x 40.7 pts\n";
        let bs = parse_pdfinfo_page_box(size_only).unwrap();
        assert!((bs.width_bp - 69.05).abs() < 1e-6);
        assert!((bs.height_bp - 40.7).abs() < 1e-6);
    }
}
