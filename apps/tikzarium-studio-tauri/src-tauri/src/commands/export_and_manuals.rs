//! Экспорт PDF/SVG/PNG (`tz_export_pdf`, `tz_export_publication_graphic`) и чтение локальных PDF-мануалов.

use super::pdf_build_receipt::PdfBuildReceipt;
use super::{
    ExportPdfResultDto, ExportPublicationGraphicResultDto, ManualPageRasterDto, StudioTauriState,
    apply_no_window,
    doctor_and_deps::{
        InspectDataDependenciesRequest, inspect_data_dependencies_sync, join_project_data_path,
    },
    rasterize_pdf_page_at_dpi,
};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
};
use tikzarium_core::{
    MAX_PUBLICATION_EXPORT_BYTES, TexEnvironment, discover_pdftocairo,
    export_pdf_first_page_png_dpi, export_pdf_first_page_svg,
};
use tikzarium_extensions::manual_anchors::ManualAnchorCatalog;

#[tauri::command]
pub async fn tz_render_manual_page(
    filename: String,
    page: u32,
) -> Result<ManualPageRasterDto, String> {
    if page == 0 || !filename.ends_with(".pdf") || filename.contains('/') || filename.contains('\\')
    {
        return Err("Недопустимое имя файла PDF-мануала или номер страницы".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let env = TexEnvironment::discover();
        let resolved_pdf = if let Some(kpse) = &env.kpsewhich
            && tikzarium_core::require_safe_external_document_child().is_ok()
        {
            let mut command = Command::new(kpse);
            apply_no_window(&mut command);
            command
                .arg("--format=TeX system documentation")
                .arg(&filename)
                .output()
                .ok()
                .and_then(|out| {
                    let line = String::from_utf8_lossy(&out.stdout)
                        .lines()
                        .next()?
                        .trim()
                        .to_owned();
                    let p = PathBuf::from(line);
                    p.is_file().then_some(p)
                })
        } else {
            None
        };

        let Some(pdf_path) = resolved_pdf else {
            return ManualPageRasterDto {
                ok: false,
                filename,
                page,
                resolved_pdf_path: None,
                png_data_url: None,
                error_ru: Some(
                    "Локальный PDF не найден через kpsewhich (согласно AGENTS.md п.5 полные PDF не вшиваются в репозиторий)."
                        .to_owned(),
                ),
            };
        };

        match rasterize_pdf_page_at_dpi(env.pdf_renderer.as_deref(), &pdf_path, page, 150) {
            Ok(bytes) => ManualPageRasterDto {
                ok: true,
                filename,
                page,
                resolved_pdf_path: Some(pdf_path.display().to_string()),
                png_data_url: Some(format!("data:image/png;base64,{}", BASE64.encode(bytes))),
                error_ru: None,
            },
            Err(err) => ManualPageRasterDto {
                ok: false,
                filename,
                page,
                resolved_pdf_path: Some(pdf_path.display().to_string()),
                png_data_url: None,
                error_ru: Some(err),
            },
        }
    })
    .await
    .map_err(|e| format!("manual render task failed: {e}"))
}

#[tauri::command]
pub fn tz_resolve_manual_token(token: String) -> Result<serde_json::Value, String> {
    let catalog = ManualAnchorCatalog::bundled().map_err(|e| e.to_string())?;
    match catalog.resolve_token(&token) {
        Some(anchor) => Ok(serde_json::json!({
            "matched": true,
            "anchor": anchor,
            "document": catalog.document(&anchor.doc_id),
        })),
        None => Ok(serde_json::json!({
            "matched": false,
            "anchor": serde_json::Value::Null,
        })),
    }
}

pub(super) fn is_valid_sha256_hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

pub(super) fn sha256_bytes_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// Fail-closed PDF export: requires matching 64-hex SHA-256 revisions,
/// valid `%PDF-` magic bytes, and an ordinary writable target path.
pub fn export_pdf_bytes(
    pdf_base64: &str,
    destination: &Path,
    expected_source_sha256: &str,
    built_source_sha256: &str,
) -> Result<ExportPdfResultDto, String> {
    export_pdf_bytes_checked(
        pdf_base64,
        destination,
        expected_source_sha256,
        built_source_sha256,
        None,
    )
}

fn export_pdf_bytes_checked(
    pdf_base64: &str,
    destination: &Path,
    expected_source_sha256: &str,
    built_source_sha256: &str,
    receipt: Option<&PdfBuildReceipt>,
) -> Result<ExportPdfResultDto, String> {
    if !is_valid_sha256_hex(expected_source_sha256) || !is_valid_sha256_hex(built_source_sha256) {
        return Err("Экспорт отклонён: некорректный формат SHA-256 ревизии исходника.".to_owned());
    }
    if expected_source_sha256 != built_source_sha256 {
        return Err(
            "Экспорт отклонён: PDF устарел относительно текущей ревизии исходника.".to_owned(),
        );
    }
    if destination.as_os_str().is_empty() || destination.file_name().is_none() {
        return Err("Экспорт отклонён: не указан корректный путь назначения PDF.".to_owned());
    }

    let trimmed_b64 = pdf_base64.trim();
    let max_b64_len = (MAX_PUBLICATION_EXPORT_BYTES as usize).div_ceil(3) * 4 + 4;
    if trimmed_b64.len() > max_b64_len {
        return Err(format!(
            "Экспорт отклонён: размер входного PDF превышает лимит {} байт.",
            MAX_PUBLICATION_EXPORT_BYTES
        ));
    }
    let pdf_bytes = BASE64
        .decode(trimmed_b64)
        .map_err(|err| format!("Экспорт отклонён: некорректный base64 PDF ({err})."))?;
    if pdf_bytes.len() as u64 > MAX_PUBLICATION_EXPORT_BYTES {
        return Err(format!(
            "Экспорт отклонён: размер входного PDF превышает лимит {} байт.",
            MAX_PUBLICATION_EXPORT_BYTES
        ));
    }
    if !pdf_bytes.starts_with(b"%PDF-") {
        return Err("Экспорт отклонён: декодированные данные не имеют заголовка %PDF-.".to_owned());
    }

    match fs::symlink_metadata(destination) {
        Ok(info) => {
            if info.file_type().is_symlink() {
                return Err(
                    "Экспорт отклонён: путь назначения является символической ссылкой.".to_owned(),
                );
            }
            if !info.is_file() {
                return Err(
                    "Экспорт отклонён: путь назначения не является обычным файлом.".to_owned(),
                );
            }
            if info.permissions().readonly() {
                return Err(
                    "Экспорт отклонён: файл назначения доступен только для чтения.".to_owned(),
                );
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => {
            return Err(format!(
                "Экспорт отклонён: не удалось проверить путь {}: {err}",
                destination.display()
            ));
        }
    }

    let dir = destination
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(dir).map_err(|err| format!("Не удалось создать каталог экспорта: {err}"))?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)
        .map_err(|err| format!("Не удалось создать временный файл экспорта: {err}"))?;
    temp.write_all(&pdf_bytes)
        .map_err(|err| format!("Ошибка записи PDF во временный файл: {err}"))?;
    temp.flush()
        .map_err(|err| format!("Ошибка сброса буфера PDF: {err}"))?;
    temp.as_file()
        .sync_all()
        .map_err(|err| format!("Ошибка синхронизации PDF на диск: {err}"))?;
    let pdf_sha256 = sha256_bytes_hex(&pdf_bytes);
    if let Some(receipt) = receipt {
        receipt.verify_export(expected_source_sha256, &pdf_sha256, destination)?;
    }
    temp.persist(destination).map_err(|err| {
        format!(
            "Не удалось сохранить PDF в {}: {}",
            destination.display(),
            err.error
        )
    })?;

    Ok(ExportPdfResultDto {
        ok: true,
        path: destination.display().to_string(),
        bytes: pdf_bytes.len(),
        pdf_sha256,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfDataEvidence {
    base_dir: Option<String>,
    built_hashes: std::collections::HashMap<String, String>,
}

#[tauri::command]
pub async fn tz_export_pdf(
    pdf_base64: String,
    destination_path: String,
    expected_source_sha256: String,
    built_source_sha256: String,
    data_evidence: Option<PdfDataEvidence>,
    build_receipt_id: Option<String>,
    state: tauri::State<'_, StudioTauriState>,
) -> Result<ExportPdfResultDto, String> {
    let receipt = find_pdf_build_receipt(&state, build_receipt_id.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        let destination = Path::new(&destination_path);
        if let Some(evidence) = data_evidence {
            verify_pdf_data_evidence(evidence, destination)?;
        }
        export_pdf_bytes_checked(
            &pdf_base64,
            destination,
            &expected_source_sha256,
            &built_source_sha256,
            receipt.as_ref(),
        )
    })
    .await
    .map_err(|error| format!("Ошибка выполнения экспорта PDF: {error}"))?
}

fn find_pdf_build_receipt(
    state: &StudioTauriState,
    id: Option<&str>,
) -> Result<Option<PdfBuildReceipt>, String> {
    let Some(id) = id else {
        return Ok(None);
    };
    let guard = state
        .inner
        .lock()
        .map_err(|_| "Блокировка состояния сессии повреждена".to_owned())?;
    guard.pdf_build_receipts.get(id).map(Some).ok_or_else(|| {
        "Экспорт PDF отклонён: квитанция сборки отсутствует. Пересоберите рисунок.".to_owned()
    })
}

fn verify_pdf_data_evidence(evidence: PdfDataEvidence, destination: &Path) -> Result<(), String> {
    let request = InspectDataDependenciesRequest {
        paths: evidence.built_hashes.keys().cloned().collect(),
        base_dir: evidence.base_dir,
        built_hashes: evidence.built_hashes,
    };
    let audit = inspect_data_dependencies_sync(&request);
    if audit.items.len() != request.paths.len() {
        return Err(
            "Экспорт PDF отклонён: не удалось проверить все использованные файлы данных."
                .to_owned(),
        );
    }
    if let Some(item) = audit.items.iter().find(|item| item.status != "FRESH") {
        return Err(format!(
            "Экспорт PDF отклонён: данные `{}` изменились или недоступны. Пересоберите рисунок.",
            item.path
        ));
    }
    if let (Ok(target), Some(base)) = (destination.canonicalize(), request.base_dir.as_deref())
        && request.paths.iter().any(|path| {
            join_project_data_path(Path::new(base.trim()), path)
                .canonicalize()
                .is_ok_and(|input| input == target)
        })
    {
        return Err(
            "Экспорт PDF отклонён: файл назначения используется как источник данных рисунка."
                .to_owned(),
        );
    }
    Ok(())
}

#[cfg(test)]
#[test]
fn pdf_export_refuses_changed_or_missing_recorded_data() {
    let project = tempfile::tempdir().unwrap();
    let directory = project.path().join("data");
    fs::create_dir(&directory).unwrap();
    let data = directory.join("curve.dat");
    let original = b"0 1\n";
    fs::write(&data, original).unwrap();
    let evidence = || PdfDataEvidence {
        base_dir: Some(project.path().to_string_lossy().into_owned()),
        built_hashes: [("data\\curve.dat".to_owned(), sha256_bytes_hex(original))].into(),
    };
    let destination = project.path().join("export.pdf");
    assert!(verify_pdf_data_evidence(evidence(), &destination).is_ok());
    assert!(verify_pdf_data_evidence(evidence(), &data).is_err());
    fs::write(&data, b"0 2\n").unwrap();
    assert!(
        verify_pdf_data_evidence(evidence(), &destination)
            .unwrap_err()
            .contains("curve.dat")
    );
    fs::remove_file(data).unwrap();
    assert!(
        verify_pdf_data_evidence(evidence(), &destination)
            .unwrap_err()
            .contains("curve.dat")
    );
}

#[cfg(test)]
#[test]
fn pdf_export_receipt_binds_pdf_and_revalidates_each_recorded_input() {
    use super::pdf_build_receipt::{PdfBuildReceipts, PdfReceiptInput};

    let project = tempfile::tempdir().unwrap();
    let root = project.path().canonicalize().unwrap();
    let original = b"source";
    let pdf = b"%PDF-1.7\nfixture";
    let source_sha = sha256_bytes_hex(original);
    let inputs = [
        "figure.tex",
        "label.tex",
        "curve.dat",
        "chip.png",
        "included.pdf",
    ]
    .map(|name| project.path().join(name));
    for path in &inputs {
        fs::write(path, original).unwrap();
    }
    let mut receipt = PdfBuildReceipt {
        id: String::new(),
        source_sha256: source_sha.clone(),
        pdf_sha256: sha256_bytes_hex(pdf),
        revision: 1,
        engine: "xelatex".into(),
        engine_executable: "xelatex".into(),
        engine_version: Some("fixture".into()),
        source_path: Some(inputs[0].to_string_lossy().into_owned()),
        project_root: Some(root.to_string_lossy().into_owned()),
        project_root_spelling: Some(project.path().to_path_buf()),
        texinputs_dir: None,
        telemetry_driver: true,
        shell_escape: false,
        dpi: 144,
        inputs: Some(
            inputs
                .iter()
                .map(|path| {
                    PdfReceiptInput::from_verified(
                        &root,
                        path.clone(),
                        path.canonicalize().unwrap(),
                        source_sha.clone(),
                    )
                    .unwrap()
                })
                .collect(),
        ),
    };
    let mut receipts = PdfBuildReceipts::default();
    receipts.register(&mut receipt);
    assert!(receipts.get("missing").is_none());
    let receipt = receipts.get(&receipt.id).unwrap();
    let target = project.path().join("output.pdf");
    let export = |payload: &[u8], destination: &Path| {
        export_pdf_bytes_checked(
            &BASE64.encode(payload),
            destination,
            &source_sha,
            &source_sha,
            Some(&receipt),
        )
    };
    fs::write(&target, b"sentinel").unwrap();
    assert!(
        export(b"%PDF-1.7\ndifferent", &target)
            .unwrap_err()
            .contains("квитанции")
    );
    for path in &inputs {
        fs::write(path, b"edited").unwrap();
        let error = export(pdf, &target).unwrap_err();
        assert!(
            error.contains(path.file_name().unwrap().to_str().unwrap()),
            "{error}"
        );
        assert_eq!(fs::read(&target).unwrap(), b"sentinel");
        fs::write(path, original).unwrap();
    }
    assert!(
        export(pdf, &inputs[4])
            .unwrap_err()
            .contains("входом сборки")
    );
    fs::write(&inputs[1], b"edited").unwrap();
    for (format, dpi) in [("svg", None), ("png", Some(300)), ("png", Some(600))] {
        let destination = project.path().join(format!("output.{format}"));
        fs::write(&destination, b"sentinel").unwrap();
        let failed = export_publication_graphic_bytes_checked(
            &BASE64.encode(pdf),
            &destination,
            format,
            dpi,
            &source_sha,
            &source_sha,
            Some(&receipt),
        )
        .unwrap_err();
        assert!(failed.contains("label.tex"), "{failed}");
        assert_eq!(fs::read(destination).unwrap(), b"sentinel");
    }
    fs::write(&inputs[1], original).unwrap();
    fs::write(project.path().join("unread.dat"), b"new unrelated data").unwrap();
    assert!(export(pdf, &target).unwrap().ok);
    assert_eq!(fs::read(target).unwrap(), pdf);
}

pub(super) fn check_safe_export_target(
    destination: &Path,
    expected_ext: &str,
) -> Result<(), String> {
    if destination.as_os_str().is_empty() || destination.file_name().is_none() {
        return Err("Экспорт отклонён: не указан корректный путь назначения.".to_owned());
    }
    let ext_ok = destination
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(expected_ext));
    if !ext_ok {
        return Err(format!(
            "Экспорт отклонён: ожидается расширение .{expected_ext}."
        ));
    }
    match fs::symlink_metadata(destination) {
        Ok(info) => {
            if info.file_type().is_symlink() {
                return Err(
                    "Экспорт отклонён: путь назначения является символической ссылкой.".to_owned(),
                );
            }
            if !info.is_file() {
                return Err(
                    "Экспорт отклонён: путь назначения не является обычным файлом.".to_owned(),
                );
            }
            if info.permissions().readonly() {
                return Err(
                    "Экспорт отклонён: файл назначения доступен только для чтения.".to_owned(),
                );
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => {
            return Err(format!(
                "Экспорт отклонён: не удалось проверить путь {}: {err}",
                destination.display()
            ));
        }
    }
    Ok(())
}

/// Fail-closed authoritative publication export (`PDF -> vector SVG` via `pdftocairo`
/// or `PDF -> high-DPI PNG` via `pdftoppm`) with atomic persistence and SHA-256 verification.
pub fn export_publication_graphic_bytes(
    pdf_base64: &str,
    destination: &Path,
    format: &str,
    dpi: Option<u32>,
    expected_source_sha256: &str,
    built_source_sha256: &str,
) -> Result<ExportPublicationGraphicResultDto, String> {
    export_publication_graphic_bytes_checked(
        pdf_base64,
        destination,
        format,
        dpi,
        expected_source_sha256,
        built_source_sha256,
        None,
    )
}

fn export_publication_graphic_bytes_checked(
    pdf_base64: &str,
    destination: &Path,
    format: &str,
    dpi: Option<u32>,
    expected_source_sha256: &str,
    built_source_sha256: &str,
    receipt: Option<&PdfBuildReceipt>,
) -> Result<ExportPublicationGraphicResultDto, String> {
    if !is_valid_sha256_hex(expected_source_sha256) || !is_valid_sha256_hex(built_source_sha256) {
        return Err("Экспорт отклонён: некорректный формат SHA-256 ревизии исходника.".to_owned());
    }
    if expected_source_sha256 != built_source_sha256 {
        return Err(
            "Экспорт отклонён: артефакт устарел относительно текущей ревизии исходника.".to_owned(),
        );
    }
    let norm_fmt = format.trim().to_ascii_lowercase();
    let effective_dpi = match norm_fmt.as_str() {
        "svg" => None,
        "png" => {
            let value = dpi.unwrap_or(300);
            if !(72..=600).contains(&value) {
                return Err(format!(
                    "Экспорт отклонён: DPI {value} вне допустимого диапазона 72..=600."
                ));
            }
            Some(value)
        }
        other => {
            return Err(format!(
                "Экспорт отклонён: неподдерживаемый формат публикации '{other}' (ожидается svg или png)."
            ));
        }
    };

    check_safe_export_target(destination, &norm_fmt)?;

    let trimmed_b64 = pdf_base64.trim();
    let max_b64_len = (MAX_PUBLICATION_EXPORT_BYTES as usize).div_ceil(3) * 4 + 4;
    if trimmed_b64.len() > max_b64_len {
        return Err(format!(
            "Экспорт отклонён: размер входного PDF превышает лимит {} байт.",
            MAX_PUBLICATION_EXPORT_BYTES
        ));
    }
    let pdf_bytes = BASE64
        .decode(trimmed_b64)
        .map_err(|err| format!("Экспорт отклонён: некорректный base64 PDF ({err})."))?;
    if pdf_bytes.len() as u64 > MAX_PUBLICATION_EXPORT_BYTES {
        return Err(format!(
            "Экспорт отклонён: размер входного PDF превышает лимит {} байт.",
            MAX_PUBLICATION_EXPORT_BYTES
        ));
    }
    if !pdf_bytes.starts_with(b"%PDF-") {
        return Err("Экспорт отклонён: декодированные данные не имеют заголовка %PDF-.".to_owned());
    }
    let receipt_proof = receipt.map(|receipt| (receipt, sha256_bytes_hex(&pdf_bytes)));
    let verify_pdf = || {
        if let Some((receipt, pdf_sha)) = receipt_proof.as_ref() {
            receipt.verify_export(expected_source_sha256, pdf_sha, destination)?;
        }
        Ok::<(), String>(())
    };
    verify_pdf()?;

    let pdf_temp_dir =
        tempfile::tempdir().map_err(|err| format!("Ошибка создания временного каталога: {err}"))?;
    let pdf_path = pdf_temp_dir.path().join("source.pdf");
    fs::write(&pdf_path, &pdf_bytes)
        .map_err(|err| format!("Ошибка записи временного source.pdf: {err}"))?;

    let env = TexEnvironment::discover();
    let output_bytes = match norm_fmt.as_str() {
        "svg" => {
            let pdftocairo = discover_pdftocairo(env.pdf_renderer.as_deref()).ok_or_else(|| {
                "Экспорт SVG недоступен: внешний инструмент Poppler pdftocairo не найден."
                    .to_owned()
            })?;
            export_pdf_first_page_svg(&pdftocairo, &pdf_path)
                .map_err(|err| format!("Ошибка экспорта векторного SVG: {err}"))?
        }
        "png" => {
            let pdftoppm = env.pdf_renderer.ok_or_else(|| {
                "Экспорт PNG недоступен: внешний инструмент Poppler pdftoppm не найден.".to_owned()
            })?;
            export_pdf_first_page_png_dpi(&pdftoppm, &pdf_path, effective_dpi.unwrap_or(300))
                .map_err(|err| format!("Ошибка экспорта эталонного PNG: {err}"))?
        }
        _ => unreachable!(),
    };

    let dir = destination
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(dir)
        .map_err(|err| format!("Экспорт отклонён: не удалось создать каталог: {err}"))?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)
        .map_err(|err| format!("Экспорт отклонён: не удалось создать временный файл: {err}"))?;
    temp.write_all(&output_bytes)
        .map_err(|err| format!("Экспорт отклонён: ошибка записи: {err}"))?;
    temp.flush()
        .map_err(|err| format!("Экспорт отклонён: ошибка flush: {err}"))?;
    temp.as_file()
        .sync_all()
        .map_err(|err| format!("Экспорт отклонён: ошибка sync_all: {err}"))?;
    verify_pdf()?;
    temp.persist(destination)
        .map_err(|err| format!("Экспорт отклонён: ошибка атомарной замены: {}", err.error))?;

    Ok(ExportPublicationGraphicResultDto {
        ok: true,
        path: destination.display().to_string(),
        bytes: output_bytes.len(),
        artifact_sha256: sha256_bytes_hex(&output_bytes),
        format: norm_fmt,
        dpi: effective_dpi,
    })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPublicationGraphicRequest {
    pub pdf_base64: String,
    pub destination_path: String,
    pub format: String,
    pub dpi: Option<u32>,
    pub expected_source_sha256: String,
    pub built_source_sha256: String,
    pub build_receipt_id: Option<String>,
}

#[tauri::command]
pub async fn tz_export_publication_graphic(
    req: ExportPublicationGraphicRequest,
    state: tauri::State<'_, StudioTauriState>,
) -> Result<ExportPublicationGraphicResultDto, String> {
    let receipt = find_pdf_build_receipt(&state, req.build_receipt_id.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        export_publication_graphic_bytes_checked(
            &req.pdf_base64,
            Path::new(&req.destination_path),
            &req.format,
            req.dpi,
            &req.expected_source_sha256,
            &req.built_source_sha256,
            receipt.as_ref(),
        )
    })
    .await
    .map_err(|e| format!("spawn_blocking error: {e}"))?
}
