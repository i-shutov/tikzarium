//! Platform independent XeLaTeX build, project and preview services.
//! No GUI dependency, no implicit remote services and no implicit compiler fallback.
pub mod asymptote;
pub mod build;
pub mod dependencies;
pub mod diagnostics;
pub mod discovery;
pub mod document;
pub mod font_audit;
pub mod fonts;
pub mod one_figure_session;
pub mod preview;
mod probe_process;
mod process_util;
pub mod publication_export;
pub mod typst;
pub mod typst_discovery;
mod windows_tex_security;

pub use asymptote::{
    ASYMPTOTE_LICENSE_SUMMARY, ASYMPTOTE_TRUST_NOTICE, AsymptoteBuildArtifact, AsymptoteBuildError,
    AsymptoteBuildRequest, AsymptoteBuildService, AsymptoteDiagnostic, AsymptoteEnvironment,
    AsymptoteTexBackend, extract_asymptote_diagnostics, inspect_asymptote_version,
    inspect_pdf_page_geometry,
};
pub use build::{
    BuildArtifact, BuildError, BuildOptions, BuildRequest, BuildService, parse_fls,
    parse_fls_with_cwd,
};
pub use dependencies::{
    BaselineAbort, BaselineCaptureError, BuildInputVerification, MAX_BUILD_INVENTORY_BYTES,
    MAX_BUILD_INVENTORY_FILES, MAX_TRACKED_FILE_BYTES, ProjectBuildBaseline,
    ProjectDependencySnapshot, ProjectInputOrigin, ProjectInputRecord,
};
pub use diagnostics::{BuildDiagnostic, Severity, extract_diagnostics};
pub use discovery::{
    PackageProbe, TexDistribution, TexEngineIdentity, TexEngineKind, TexEnvironment,
    discover_tex_engine, find_executable, inspect_tex_engine, inspect_xelatex,
};
pub use document::Document;
pub use font_audit::{FontIssue, FontIssueKind, FontLogAudit, audit_font_log};
pub use fonts::{
    FigureFonts, FontInputError, missing_glyph_messages, tex_escape_plain_text, validate_font_name,
};
pub use one_figure_session::{
    FigureBuildEpoch, FigurePreviewState, FigureSessionError, OneFigureSession,
};
pub use preview::{Preview, PreviewError, render_first_page};
pub use publication_export::{
    MAX_PUBLICATION_EXPORT_BYTES, PublicationExportError, audit_safe_publication_svg,
    discover_pdftocairo, export_pdf_first_page_png_dpi, export_pdf_first_page_svg,
};
pub use typst::{
    TypstBuildArtifact, TypstBuildError, TypstBuildRequest, TypstBuildService, TypstDiagnostic,
    extract_typst_diagnostics,
};
pub use typst_discovery::{
    TYPST_LICENSE_SUMMARY, TYPST_READINESS_NOTICE, TypstCetzPackageInfo, TypstEnvironment,
    discover_local_cetz_package, discover_local_cetz_package_in_roots, inspect_typst_version,
};
pub use windows_tex_security::external_document_privilege_notice;
pub use windows_tex_security::require_safe_external_document_child;
