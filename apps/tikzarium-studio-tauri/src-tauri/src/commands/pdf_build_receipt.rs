use super::tex_underlay::{has_symlink_under_root, sha256_regular_file_bounded};
use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    fs,
    path::{Path, PathBuf},
};

const MAX_ACTIVE_RECEIPTS: usize = 32;
pub(super) const MAX_RECEIPT_INPUTS: usize = 512;
const MAX_EXPORT_INPUT_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PdfReceiptInput {
    pub path: String,
    pub sha256: String,
    #[serde(skip)]
    recorded: PathBuf,
    #[serde(skip)]
    resolved: PathBuf,
}

impl PdfReceiptInput {
    pub fn from_verified(
        root: &Path,
        recorded: PathBuf,
        resolved: PathBuf,
        sha256: String,
    ) -> Option<Self> {
        let relative = resolved.strip_prefix(root).ok()?;
        let path = relative
            .iter()
            .map(|name| name.to_str())
            .collect::<Option<Vec<_>>>()?
            .join("/");
        Some(Self {
            path,
            sha256,
            recorded,
            resolved,
        })
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PdfBuildReceipt {
    pub id: String,
    pub source_sha256: String,
    pub pdf_sha256: String,
    pub revision: u64,
    pub engine: String,
    pub engine_executable: String,
    pub engine_version: Option<String>,
    pub source_path: Option<String>,
    pub project_root: Option<String>,
    #[serde(skip)]
    pub project_root_spelling: Option<PathBuf>,
    pub texinputs_dir: Option<String>,
    pub telemetry_driver: bool,
    pub shell_escape: bool,
    pub dpi: u32,
    pub inputs: Option<Vec<PdfReceiptInput>>,
}

#[derive(Default)]
pub(super) struct PdfBuildReceipts {
    sequence: u64,
    recent: VecDeque<PdfBuildReceipt>,
}

impl PdfBuildReceipts {
    pub fn register(&mut self, receipt: &mut PdfBuildReceipt) {
        self.sequence += 1;
        receipt.id = format!("tex-{}", self.sequence);
        if self.recent.len() == MAX_ACTIVE_RECEIPTS {
            self.recent.pop_front();
        }
        self.recent.push_back(receipt.clone());
    }

    pub fn get(&self, id: &str) -> Option<PdfBuildReceipt> {
        self.recent.iter().find(|receipt| receipt.id == id).cloned()
    }
}

impl PdfBuildReceipt {
    pub fn verify_export(
        &self,
        source_sha256: &str,
        pdf_sha256: &str,
        destination: &Path,
    ) -> Result<(), String> {
        if self.source_sha256 != source_sha256 || self.pdf_sha256 != pdf_sha256 {
            return Err(
                "Экспорт PDF отклонён: PDF или исходник не соответствует квитанции сборки."
                    .to_owned(),
            );
        }
        let inputs = self.inputs.as_deref().ok_or_else(|| {
            "Экспорт PDF отклонён: входы сборки не подтверждены. Пересоберите рисунок.".to_owned()
        })?;
        let root = self.project_root.as_deref().map(Path::new);
        let destination_real = destination.canonicalize().ok();
        let source_real = self
            .source_path
            .as_deref()
            .and_then(|path| Path::new(path).canonicalize().ok());
        if destination_real.is_some() && destination_real == source_real {
            return Err(
                "Экспорт PDF отклонён: файл назначения является исходником рисунка.".to_owned(),
            );
        }
        let mut current_hashes = HashMap::new();
        for input in inputs {
            let invalid_input = || {
                format!(
                    "Экспорт PDF отклонён: вход сборки `{}` изменился или недоступен. Пересоберите рисунок.",
                    input.path
                )
            };
            let current = input.recorded.canonicalize().ok();
            if destination_real.as_ref() == Some(&input.resolved) {
                return Err(format!(
                    "Экспорт PDF отклонён: файл назначения является входом сборки `{}`.",
                    input.path
                ));
            }
            if current.as_ref() != Some(&input.resolved)
                || root.is_none_or(|root| {
                    !input.resolved.starts_with(root)
                        || has_symlink_under_root(&input.resolved, root)
                        || has_symlink_under_root(&input.recorded, root)
                })
                || self
                    .project_root_spelling
                    .as_deref()
                    .is_some_and(|root| has_symlink_under_root(&input.recorded, root))
                || fs::symlink_metadata(&input.recorded).map_or(true, |meta| !meta.is_file())
            {
                return Err(invalid_input());
            }
            let digest = current_hashes.entry(&input.resolved).or_insert_with(|| {
                sha256_regular_file_bounded(&input.recorded, MAX_EXPORT_INPUT_BYTES)
                    .map(|hash| digest_hex(&hash))
            });
            if digest.as_deref() != Some(input.sha256.as_str())
                || input.recorded.canonicalize().ok().as_ref() != Some(&input.resolved)
            {
                return Err(invalid_input());
            }
        }
        Ok(())
    }
}

pub(super) fn digest_hex(digest: &[u8; 32]) -> String {
    use std::fmt::Write as _;
    let mut hex = String::with_capacity(64);
    for byte in digest {
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}
