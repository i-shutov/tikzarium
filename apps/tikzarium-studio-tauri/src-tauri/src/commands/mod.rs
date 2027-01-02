//! Модульная реализация нативных IPC-команд `#[tauri::command]` оболочки Tauri v2 + Rust.
//! Делегирует компиляцию XeLaTeX/LuaLaTeX (`-no-shell-escape`, `--disable-installer`),
//! Asymptote, Typst/CeTZ, публикационный экспорт, read-only проверку пакетов,
//! атомарную запись `.tex` и реестр прямых точек PDF-мануалов в `tikzarium-core` и `tikzarium-extensions`.

pub mod doctor_and_deps;
pub mod documents;
pub mod export_and_manuals;
mod pdf_build_receipt;
pub mod scientific_and_samples;
pub mod secondary_engines;
pub mod state;
pub mod tex_underlay;

#[cfg(test)]
mod tests;

pub use doctor_and_deps::*;
pub use documents::*;
pub use export_and_manuals::*;
pub use scientific_and_samples::*;
pub use secondary_engines::*;
pub use state::*;
pub use tex_underlay::*;
