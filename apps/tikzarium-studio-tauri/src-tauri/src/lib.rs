//! Библиотечная точка входа десктопного приложения `TikZarium Studio` (Tauri v2 + Rust).

pub mod commands;
pub mod patch_engine;
pub mod scientific_bridge;
pub mod session_store;

use commands::StudioTauriState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(StudioTauriState::default())
        .invoke_handler(tauri::generate_handler![
            commands::tz_runtime_info,
            commands::tz_set_window_title,
            commands::tz_render_pdf_underlay,
            commands::tz_render_asymptote,
            commands::tz_render_typst,
            commands::tz_cancel_active_build,
            commands::tz_doctor_environment,
            commands::tz_open_document,
            commands::tz_open_relative_project_file,
            commands::tz_save_document,
            commands::tz_close_document,
            commands::tz_apply_checked_patch,
            commands::tz_render_manual_page,
            commands::tz_resolve_manual_token,
            commands::tz_export_pdf,
            commands::tz_export_publication_graphic,
            commands::tz_list_course_samples,
            commands::tz_scan_scientific_source,
            commands::tz_plan_scientific_literal_edit,
            commands::tz_inspect_data_dependencies,
            commands::tz_render_plantuml,
            commands::tz_validate_and_export_bpmn,
            commands::tz_parse_tikz_cst,
            commands::tz_plan_tikz_constraint_patch,
        ])
        .run(tauri::generate_context!())
        .expect("ошибка запуска нативного окна TikZarium Studio (Tauri v2)");
}
