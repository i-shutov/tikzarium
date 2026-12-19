//! Fail-closed publication export helpers for authoritative PDF -> vector SVG
//! (via external Poppler `pdftocairo`) and PDF -> high-DPI PNG (via `pdftoppm`).
//!
//! No silent fallback, no bundled Poppler binaries, strict output byte bounds,
//! and static SVG safety auditing (`AGENTS.md #8, #10, #13`).

use crate::{discovery::find_executable, windows_tex_security::require_safe_tex_child};
use std::{
    env,
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use thiserror::Error;

pub const MAX_PUBLICATION_EXPORT_BYTES: u64 = 32 * 1024 * 1024;
const EXPORT_TIMEOUT: Duration = Duration::from_secs(45);
const STDERR_CAP_BYTES: u64 = 64 * 1024;
const PNG_MAGIC: &[u8] = b"\x89PNG\r\n\x1a\n";

#[derive(Debug, Error)]
pub enum PublicationExportError {
    #[error("Missing external tool {tool}: {detail}")]
    MissingTool { tool: &'static str, detail: String },
    #[error("Input file is not a valid PDF (missing %PDF- header)")]
    InvalidPdfHeader,
    #[error("Export DPI {0} is out of allowed range (72..=600)")]
    InvalidDpi(u32),
    #[error("External tool {tool} failed ({code:?}): {stderr}")]
    ToolExit {
        tool: &'static str,
        code: Option<i32>,
        stderr: String,
    },
    #[error("External tool {tool} timed out after {timeout:?}")]
    Timeout {
        tool: &'static str,
        timeout: Duration,
    },
    #[error("Exported output exceeds budget: {bytes} bytes (limit {limit})")]
    OversizedOutput { bytes: u64, limit: u64 },
    #[error("Exported output does not match expected {0} signature")]
    InvalidOutputMagic(&'static str),
    #[error("SVG safety audit rejected output: {0}")]
    UnsafeSvgContent(String),
    #[error("publication export I/O: {0}")]
    Io(#[from] io::Error),
}

fn candidate_exe(path: &Path) -> Option<PathBuf> {
    if !path.is_file() {
        return None;
    }
    if path.is_absolute() {
        Some(path.to_path_buf())
    } else {
        env::current_dir().ok().map(|cwd| cwd.join(path))
    }
}

fn discover_pdftocairo_with_override(
    configured: Option<&std::ffi::OsStr>,
    pdf_renderer_hint: Option<&Path>,
) -> Option<PathBuf> {
    if let Some(val) = configured {
        return candidate_exe(Path::new(val));
    }
    if let Some(dir) = pdf_renderer_hint.and_then(Path::parent) {
        if let Some(found) = candidate_exe(&dir.join("pdftocairo")) {
            return Some(found);
        }
        #[cfg(windows)]
        if let Some(found) = candidate_exe(&dir.join("pdftocairo.exe")) {
            return Some(found);
        }
    }
    find_executable("pdftocairo")
}

/// Discover `pdftocairo`, honoring `TIKZARIUM_PDFTOCAIRO` exclusively (zero
/// fallback when explicitly configured). Otherwise prefers a sibling inside
/// `pdf_renderer_hint`'s directory (matching `pdftoppm`'s Poppler install)
/// before searching `PATH`.
#[must_use]
pub fn discover_pdftocairo(pdf_renderer_hint: Option<&Path>) -> Option<PathBuf> {
    discover_pdftocairo_with_override(env::var_os("TIKZARIUM_PDFTOCAIRO").as_deref(), pdf_renderer_hint)
}

fn is_ascii_ident_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

fn has_inline_event_handler(lower: &[u8]) -> bool {
    let mut i = 0usize;
    while i + 4 < lower.len() {
        if lower[i].is_ascii_whitespace()
            && lower[i + 1] == b'o'
            && lower[i + 2] == b'n'
            && lower[i + 3].is_ascii_alphabetic()
        {
            let mut j = i + 4;
            while j < lower.len() && lower[j].is_ascii_alphabetic() {
                j += 1;
            }
            while j < lower.len() && lower[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < lower.len() && lower[j] == b'=' {
                // Avoid matching word suffixes such as ` data-onfoo=` (checked above by whitespace).
                let prev = lower[i];
                if prev.is_ascii_whitespace() && !is_ascii_ident_char(prev) {
                    return true;
                }
            }
            i = j;
            continue;
        }
        i += 1;
    }
    false
}

/// Static safety check on exported SVG bytes: enforces UTF-8, byte budget,
/// `<svg` root presence, and rejects active script/HTML elements, inline event
/// handlers, dangerous URI schemes, and external network URLs (allowing only
/// standard W3C SVG/XLink/XML namespace identifiers).
pub fn audit_safe_publication_svg(svg_bytes: &[u8]) -> Result<(), PublicationExportError> {
    if svg_bytes.len() as u64 > MAX_PUBLICATION_EXPORT_BYTES {
        return Err(PublicationExportError::OversizedOutput {
            bytes: svg_bytes.len() as u64,
            limit: MAX_PUBLICATION_EXPORT_BYTES,
        });
    }
    let text = std::str::from_utf8(svg_bytes)
        .map_err(|_| PublicationExportError::InvalidOutputMagic("UTF-8 SVG"))?;
    let lower = text.to_ascii_lowercase();
    if !lower.contains("<svg") {
        return Err(PublicationExportError::InvalidOutputMagic("SVG (<svg)"));
    }

    for forbidden in [
        "<script",
        "<foreignobject",
        "javascript:",
        "vbscript:",
        "data:text/html",
    ] {
        if lower.contains(forbidden) {
            return Err(PublicationExportError::UnsafeSvgContent(format!(
                "forbidden token '{forbidden}'"
            )));
        }
    }

    if has_inline_event_handler(lower.as_bytes()) {
        return Err(PublicationExportError::UnsafeSvgContent(
            "inline event handler attribute (on*=)".to_owned(),
        ));
    }

    let mut sanitized = lower;
    for ns in [
        "\"http://www.w3.org/2000/svg\"",
        "'http://www.w3.org/2000/svg'",
        "\"http://www.w3.org/1999/xlink\"",
        "'http://www.w3.org/1999/xlink'",
        "\"http://www.w3.org/xml/1998/namespace\"",
        "'http://www.w3.org/xml/1998/namespace'",
    ] {
        sanitized = sanitized.replace(ns, "\"\"");
    }

    for net in ["http://", "https://", "xlink:href=\"//", "xlink:href='//", "href=\"//", "href='//"]
    {
        if sanitized.contains(net) {
            return Err(PublicationExportError::UnsafeSvgContent(format!(
                "external network reference '{net}'"
            )));
        }
    }

    Ok(())
}

fn ensure_pdf_header(pdf: &Path) -> Result<(), PublicationExportError> {
    let mut header = [0u8; 5];
    let n = File::open(pdf)?.read(&mut header)?;
    if n < 5 || &header != b"%PDF-" {
        return Err(PublicationExportError::InvalidPdfHeader);
    }
    Ok(())
}

fn read_bounded(path: &Path, limit: u64) -> Result<Vec<u8>, PublicationExportError> {
    let before = fs::metadata(path)?.len();
    if before > limit {
        return Err(PublicationExportError::OversizedOutput {
            bytes: before,
            limit,
        });
    }
    let mut buf = Vec::new();
    File::open(path)?
        .take(limit.saturating_add(1))
        .read_to_end(&mut buf)?;
    if buf.len() as u64 > limit {
        return Err(PublicationExportError::OversizedOutput {
            bytes: buf.len() as u64,
            limit,
        });
    }
    Ok(buf)
}

fn read_stderr_excerpt(path: &Path) -> String {
    let Ok(mut file) = File::open(path) else {
        return String::new();
    };
    let mut bytes = Vec::new();
    let _ = file.take(STDERR_CAP_BYTES).read_to_end(&mut bytes);
    String::from_utf8_lossy(&bytes).trim().to_owned()
}

fn run_poppler_export(
    tool_name: &'static str,
    executable: &Path,
    args: &[std::ffi::OsString],
    timeout: Duration,
    stderr_file: &Path,
) -> Result<(), PublicationExportError> {
    if !executable.is_file() {
        return Err(PublicationExportError::MissingTool {
            tool: tool_name,
            detail: executable.display().to_string(),
        });
    }
    require_safe_tex_child()?;
    let mut command = Command::new(executable);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW prevents flashing console windows over Tauri GUI.
        command.creation_flags(0x0800_0000);
    }
    let mut child = command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(File::create(stderr_file)?))
        .spawn()?;

    let started = Instant::now();
    let exit = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(PublicationExportError::Timeout {
                    tool: tool_name,
                    timeout,
                });
            }
            Ok(None) => thread::sleep(Duration::from_millis(25)),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(PublicationExportError::Io(error));
            }
        }
    };
    if !exit.success() {
        return Err(PublicationExportError::ToolExit {
            tool: tool_name,
            code: exit.code(),
            stderr: read_stderr_excerpt(stderr_file),
        });
    }
    Ok(())
}

/// Export page 1 of an authoritative PDF as vector SVG via Poppler `pdftocairo`.
pub fn export_pdf_first_page_svg(
    pdftocairo: &Path,
    pdf: &Path,
) -> Result<Vec<u8>, PublicationExportError> {
    ensure_pdf_header(pdf)?;
    let temp = tempfile::tempdir()?;
    let svg_out = temp.path().join("page1.svg");
    let stderr_file = temp.path().join("pdftocairo.stderr.log");
    let args = vec![
        "-svg".into(),
        "-f".into(),
        "1".into(),
        "-l".into(),
        "1".into(),
        pdf.as_os_str().to_owned(),
        svg_out.as_os_str().to_owned(),
    ];
    run_poppler_export("pdftocairo", pdftocairo, &args, EXPORT_TIMEOUT, &stderr_file)?;
    let svg = read_bounded(&svg_out, MAX_PUBLICATION_EXPORT_BYTES)?;
    audit_safe_publication_svg(&svg)?;
    Ok(svg)
}

/// Export page 1 of an authoritative PDF as a high-DPI PNG via Poppler `pdftoppm`.
pub fn export_pdf_first_page_png_dpi(
    pdftoppm: &Path,
    pdf: &Path,
    dpi: u32,
) -> Result<Vec<u8>, PublicationExportError> {
    if !(72..=600).contains(&dpi) {
        return Err(PublicationExportError::InvalidDpi(dpi));
    }
    ensure_pdf_header(pdf)?;
    let temp = tempfile::tempdir()?;
    let prefix = temp.path().join("page1");
    let png_out = prefix.with_extension("png");
    let stderr_file = temp.path().join("pdftoppm.stderr.log");
    let args = vec![
        "-png".into(),
        "-r".into(),
        dpi.to_string().into(),
        "-f".into(),
        "1".into(),
        "-l".into(),
        "1".into(),
        "-singlefile".into(),
        pdf.as_os_str().to_owned(),
        prefix.as_os_str().to_owned(),
    ];
    run_poppler_export("pdftoppm", pdftoppm, &args, EXPORT_TIMEOUT, &stderr_file)?;
    let png = read_bounded(&png_out, MAX_PUBLICATION_EXPORT_BYTES)?;
    if !png.starts_with(PNG_MAGIC) {
        return Err(PublicationExportError::InvalidOutputMagic("PNG"));
    }
    Ok(png)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::asymptote::{
        AsymptoteBuildRequest, AsymptoteBuildService, AsymptoteEnvironment, AsymptoteTexBackend,
    };

    #[test]
    fn audit_safe_publication_svg_accepts_cairo_and_blocks_active_or_remote_content() {
        let valid = br#"<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="50">
  <defs><g id="g1"><path d="M 0 0 L 10 10"/></g></defs>
  <use xlink:href="#g1" x="1" y="2"/>
</svg>"#;
        assert!(audit_safe_publication_svg(valid).is_ok());

        for bad in [
            b"not svg at all".as_slice(),
            br#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#,
            br#"<svg xmlns="http://www.w3.org/2000/svg"><foreignObject>x</foreignObject></svg>"#,
            br#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>"#,
            br#"<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)">x</a></svg>"#,
            br#"<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/a.png"/></svg>"#,
            br#"<svg xmlns="http://www.w3.org/2000/svg"><image xlink:href="//evil.example/a.png"/></svg>"#,
        ] {
            assert!(
                audit_safe_publication_svg(bad).is_err(),
                "expected rejection for SVG: {}",
                String::from_utf8_lossy(bad)
            );
        }
    }

    #[test]
    fn export_png_rejects_out_of_range_dpi() {
        let dir = tempfile::tempdir().unwrap();
        let fake_pdf = dir.path().join("fig.pdf");
        let fake_bin = dir.path().join("pdftoppm");
        fs::write(&fake_pdf, b"%PDF-1.4\n").unwrap();
        fs::write(&fake_bin, b"").unwrap();
        assert!(matches!(
            export_pdf_first_page_png_dpi(&fake_bin, &fake_pdf, 10),
            Err(PublicationExportError::InvalidDpi(10))
        ));
        assert!(matches!(
            export_pdf_first_page_png_dpi(&fake_bin, &fake_pdf, 1200),
            Err(PublicationExportError::InvalidDpi(1200))
        ));
    }

    #[test]
    fn discover_pdftocairo_honors_explicit_invalid_override_without_fallback() {
        let dir = tempfile::tempdir().unwrap();
        let sibling = dir.path().join("pdftocairo");
        fs::write(&sibling, b"").unwrap();
        let hint = dir.path().join("pdftoppm");
        fs::write(&hint, b"").unwrap();

        let missing = std::ffi::OsStr::new("/nonexistent/path/pdftocairo-missing");
        assert_eq!(
            discover_pdftocairo_with_override(Some(missing), Some(&hint)),
            None
        );
        assert_eq!(
            discover_pdftocairo_with_override(None, Some(&hint)),
            Some(sibling)
        );
    }

    #[test]
    fn live_publication_svg_and_png_export_when_tools_present() {
        let asy = AsymptoteEnvironment::discover();
        let (Some(asy_bin), Some(_)) = (asy.executable, asy.version) else {
            return;
        };
        let Some(pdftoppm) = find_executable("pdftoppm") else {
            return;
        };
        let Some(pdftocairo) = discover_pdftocairo(Some(&pdftoppm)) else {
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("pub.asy");
        fs::write(&src, "size(4cm);\ndraw((0,0)--(2,1), blue + 1pt, Arrow);\n").unwrap();
        let art = AsymptoteBuildService::new()
            .run(&AsymptoteBuildRequest {
                source: src,
                executable: asy_bin,
                tex_backend: AsymptoteTexBackend::None,
                project_root: None,
                timeout: Duration::from_secs(20),
                rasterize_first_page: false,
                pdf_renderer: None,
            })
            .expect("Asymptote build for publication export test should succeed");
        let pdf_path = dir.path().join("pub.pdf");
        fs::write(&pdf_path, &art.pdf).unwrap();

        let svg = export_pdf_first_page_svg(&pdftocairo, &pdf_path)
            .expect("pdftocairo vector SVG export should succeed");
        assert!(String::from_utf8_lossy(&svg).contains("<svg"));

        let png = export_pdf_first_page_png_dpi(&pdftoppm, &pdf_path, 300)
            .expect("pdftoppm 300 DPI PNG export should succeed");
        assert!(png.starts_with(PNG_MAGIC));
    }
}
