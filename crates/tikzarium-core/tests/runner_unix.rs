#![cfg(unix)]
//! Fake executable integration tests. The production runner never invokes a shell.
use std::{
    ffi::OsString,
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tikzarium_core::{
    BuildError, BuildOptions, BuildRequest, BuildService, Severity, TexEngineKind, TexEnvironment,
};

fn fake_engine_named(directory: &Path, executable_name: &str, version: &str) -> PathBuf {
    let executable = directory.join(executable_name);
    let script = r#"#!/bin/sh
set -eu
if [ "$#" -eq 1 ] && [ "$1" = "--version" ]; then
    printf 'XeTeX 0.999996 (TeX Live 2025)\n'
    exit 0
fi
out=""
last=""
for arg in "$@"; do
    case "$arg" in
        -output-directory=*) out=$(printf '%s' "$arg" | sed 's/^-output-directory=//') ;;
        *) last="$arg" ;;
    esac
done
name=$(basename "$last")
stem=$(printf '%s' "$name" | sed 's/\.tex$//')
case "$name" in
    mutate-data.tex)
        cat ../data/curve.dat >/dev/null
        printf '1 2\n' > ../data/curve.dat
        printf 'PWD %s\nINPUT ./%s\nINPUT ../data/curve.dat\n' "$PWD" "$name" > "$out/$stem.fls"
        printf '%%PDF-1.4\n' > "$out/$stem.pdf"
        exit 0
        ;;
    read-parent-data.tex)
        cat ../data/curve.dat >/dev/null
        printf 'PWD %s\nINPUT ./%s\nINPUT ../data/curve.dat\n' "$PWD" "$name" > "$out/$stem.fls"
        printf '%%PDF-1.4\n' > "$out/$stem.pdf"
        exit 0
        ;;
    broken.tex)
        printf '! Undefined control sequence.\nl.9 \\badmacro\n' > "$out/$stem.log"
        printf 'simulated engine failure\n' >&2
        exit 1
        ;;
    external-only.tex)
        printf 'Foreign-only INPUT recorder\n' > "$out/$stem.log"
        printf 'PWD %s\nINPUT ./assets/shape.tex\n' "$PWD" > "$out/$stem.fls"
        printf '%%PDF-1.4\n' > "$out/$stem.pdf"
        exit 0
        ;;
    no-recorder.tex)
        printf 'Engine intentionally omitted fls\n' > "$out/$stem.log"
        printf '%%PDF-1.4\n' > "$out/$stem.pdf"
        exit 0
        ;;
    symlink-parent.tex)
        printf 'Recorded filesystem-traversed INPUT\n' > "$out/$stem.log"
        printf 'PWD %s\nINPUT ./%s\nINPUT ./link/../data.tex\nINPUT link/../data.tex\n' "$PWD" "$name" > "$out/$stem.fls"
        printf '%%PDF-1.4\n' > "$out/$stem.pdf"
        exit 0
        ;;
    slow.tex)
        printf 'Starting slow compilation\n' > "$out/$stem.log"
        printf 'ready\n' > "$PWD/fake-engine-ready"
        while :; do :; done
        ;;
    slow-grandchild.tex)
        printf 'Starting slow grandchild compilation\n' > "$out/$stem.log"
        sleep 30 &
        grandchild_pid=$!
        printf '%s\n' "$grandchild_pid" > "$PWD/grandchild.pid"
        printf 'ready\n' > "$PWD/fake-engine-ready"
        wait "$grandchild_pid"
        ;;
    oversized-log.tex)
        dd if=/dev/null of="$out/$stem.log" bs=1 count=0 seek=16777217 2>/dev/null
        sleep 10
        ;;
    oversized-pdf.tex)
        dd if=/dev/null of="$out/$stem.pdf" bs=1 count=0 seek=33554433 2>/dev/null
        exit 0
        ;;
esac
printf 'LaTeX Warning: Integration fixture.\nCommand: %s\n' "$*" > "$out/$stem.log"
printf 'PWD %s\nINPUT ./%s\nINPUT ./assets/shape.tex\nINPUT %s/%s.aux\n' "$PWD" "$name" "$out" "$stem" > "$out/$stem.fls"
printf '%%PDF-1.4\n' > "$out/$stem.pdf"
"#;
    // Publish only after the writer is closed: Linux rejects execve() with
    // ETXTBSY when the script inode is still open for writing. Installing an
    // immutable, permissioned script by rename keeps version probes away from
    // a partially written executable, even on heavily loaded CI hosts.
    let script = script.replace("XeTeX 0.999996 (TeX Live 2025)", version);
    let staging = directory.join(format!("{executable_name}.pending"));
    fs::write(&staging, script).unwrap();
    let mut permissions = fs::metadata(&staging).unwrap().permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(&staging, permissions).unwrap();
    fs::rename(&staging, &executable).unwrap();
    executable
}

fn fake_xelatex_with_version(directory: &Path, version: &str) -> PathBuf {
    fake_engine_named(directory, "fake xelatex", version)
}

fn fake_xelatex(directory: &Path) -> PathBuf {
    fake_xelatex_with_version(directory, "XeTeX 0.999996 (TeX Live 2025)")
}

fn request(source: &Path, engine: &Path) -> BuildRequest {
    BuildRequest {
        source: source.to_path_buf(),
        xelatex: engine.to_path_buf(),
        pdf_renderer: None,
        options: BuildOptions {
            rasterize_first_page: false,
            ..BuildOptions::default()
        },
    }
}

fn request_with_project_root(source: &Path, engine: &Path, root: &Path) -> BuildRequest {
    let mut request = request(source, engine);
    request.options.project_root = Some(root.to_path_buf());
    request
}

fn wait_for_engine_start(directory: &Path) {
    let marker = directory.join("fake-engine-ready");
    let started = Instant::now();
    while !marker.exists() && started.elapsed() < Duration::from_secs(5) {
        thread::sleep(Duration::from_millis(25));
    }
    assert!(marker.exists(), "fake engine did not start");
}

#[test]
fn dotted_job_name_dependencies_and_direct_argv_are_preserved() {
    let directory = tempfile::tempdir().unwrap();
    let assets = directory.path().join("assets");
    fs::create_dir_all(&assets).unwrap();
    fs::write(assets.join("shape.tex"), "% shape").unwrap();
    let source = directory.path().join("figure.v2.tex");
    fs::write(&source, "% source remains unchanged\n").unwrap();
    let original = fs::read(&source).unwrap();
    let engine = fake_xelatex(directory.path());

    let artifact = BuildService::new().run(&request(&source, &engine)).unwrap();
    assert_eq!(artifact.pdf, b"%PDF-1.4\n");
    assert_eq!(fs::read(&source).unwrap(), original);
    assert!(artifact.log.contains("-no-shell-escape"));
    assert!(
        artifact
            .diagnostics
            .iter()
            .any(|item| item.severity == Severity::Warning)
    );
    assert!(
        artifact
            .dependencies
            .contains(&source.canonicalize().unwrap())
    );
    assert!(
        artifact
            .dependencies
            .contains(&assets.join("shape.tex").canonicalize().unwrap())
    );
    assert_eq!(artifact.dependencies.len(), 2);
}

#[test]
fn build_rejects_same_length_data_changed_after_engine_read() {
    let project = tempfile::tempdir().unwrap();
    let source_dir = project.path().join("figures");
    let data_dir = project.path().join("data");
    fs::create_dir_all(&source_dir).unwrap();
    fs::create_dir_all(&data_dir).unwrap();
    let source = source_dir.join("mutate-data.tex");
    let data = data_dir.join("curve.dat");
    fs::write(
        &source,
        b"\\pgfplotstableread{../data/curve.dat}\\table\r\n",
    )
    .unwrap();
    fs::write(&data, b"1 1\n").unwrap();
    let engine = fake_xelatex(project.path());

    let artifact = BuildService::new()
        .run(&request_with_project_root(&source, &engine, project.path()))
        .unwrap();
    assert_eq!(artifact.pdf, b"%PDF-1.4\n");
    assert!(artifact.project_dependencies.is_project_fresh());
    assert!(!artifact.project_dependencies.build_inputs_verified());
    assert_eq!(fs::read(&data).unwrap(), b"1 2\n");
}

#[test]
fn explicit_project_root_verifies_source_parent_resource() {
    let project = tempfile::tempdir().unwrap();
    let source_dir = project.path().join("figures");
    let data_dir = project.path().join("data");
    fs::create_dir_all(&source_dir).unwrap();
    fs::create_dir_all(&data_dir).unwrap();
    let source = source_dir.join("read-parent-data.tex");
    let data = data_dir.join("curve.dat");
    fs::write(
        &source,
        b"\\pgfplotstableread{../data/curve.dat}\\table\r\n",
    )
    .unwrap();
    fs::write(&data, b"1 1\n").unwrap();
    let engine = fake_xelatex(project.path());

    let artifact = BuildService::new()
        .run(&request_with_project_root(&source, &engine, project.path()))
        .unwrap();
    assert!(artifact.project_dependencies.is_project_fresh());
    assert!(artifact.project_dependencies.build_inputs_verified());
    assert!(
        artifact
            .dependencies
            .contains(&data.canonicalize().unwrap())
    );
}

#[test]
fn project_root_that_does_not_contain_source_is_rejected_before_compilation() {
    let directory = tempfile::tempdir().unwrap();
    let source_dir = directory.path().join("source");
    let other_root = directory.path().join("other-project");
    fs::create_dir_all(&source_dir).unwrap();
    fs::create_dir_all(&other_root).unwrap();
    let source = source_dir.join("figure.tex");
    fs::write(&source, "% source").unwrap();
    let engine = fake_xelatex(directory.path());

    let error = BuildService::new()
        .run(&request_with_project_root(&source, &engine, &other_root))
        .unwrap_err();
    assert!(matches!(error, BuildError::InvalidProjectRoot { .. }));
    assert!(!other_root.join("fake-engine-ready").exists());
}

#[test]
fn leading_dash_source_is_a_file_argument_not_a_tex_option() {
    let directory = tempfile::tempdir().unwrap();
    fs::create_dir_all(directory.path().join("assets")).unwrap();
    fs::write(directory.path().join("assets/shape.tex"), "").unwrap();
    let source = directory.path().join("-shell-escape.tex");
    fs::write(&source, "% sensitive filename").unwrap();
    let engine = fake_xelatex(directory.path());

    let artifact = BuildService::new().run(&request(&source, &engine)).unwrap();
    assert!(artifact.log.contains("./-shell-escape.tex"));
    assert_eq!(fs::read_to_string(&source).unwrap(), "% sensitive filename");
}

#[test]
fn failure_reports_source_line_and_retains_full_log_on_request() {
    let directory = tempfile::tempdir().unwrap();
    let source = directory.path().join("broken.tex");
    fs::write(&source, "\\badmacro\n").unwrap();
    let engine = fake_xelatex(directory.path());
    let log_path = directory.path().join("diagnostics.log");
    let mut build = request(&source, &engine);
    build.options.log_path = Some(log_path.clone());

    let failure = BuildService::new().run(&build).unwrap_err();
    assert!(matches!(failure, BuildError::TeXFailure { .. }));
    assert!(failure.to_string().contains("line 9"));
    assert!(failure.to_string().contains("simulated engine failure"));
    assert!(
        failure
            .log_excerpt()
            .unwrap()
            .contains("Undefined control sequence")
    );
    assert!(
        failure
            .diagnostics()
            .iter()
            .any(|diagnostic| diagnostic.severity == Severity::Error && diagnostic.line == Some(9))
    );
    assert!(
        fs::read_to_string(&log_path)
            .unwrap()
            .contains("Undefined control sequence")
    );
    assert_eq!(fs::read_to_string(&source).unwrap(), "\\badmacro\n");
}

#[test]
fn timeout_retains_partial_log() {
    let directory = tempfile::tempdir().unwrap();
    let source = directory.path().join("slow.tex");
    fs::write(&source, "% wait").unwrap();
    let engine = fake_xelatex(directory.path());
    let log_path = directory.path().join("slow-run.log");
    let mut build = request(&source, &engine);
    build.options.timeout = Duration::from_secs(2);
    build.options.log_path = Some(log_path.clone());

    assert!(matches!(
        BuildService::new().run(&build),
        Err(BuildError::Timeout(_))
    ));
    assert!(directory.path().join("fake-engine-ready").exists());
    assert!(
        fs::read_to_string(log_path)
            .unwrap()
            .contains("Starting slow compilation")
    );
}

#[test]
fn excessive_tex_output_keeps_the_author_source_and_existing_log() {
    let workspace = tempfile::tempdir().unwrap();
    let engine = fake_xelatex(workspace.path());
    let saved_log = workspace.path().join("previous.log");
    fs::write(&saved_log, b"previous build").unwrap();
    for (name, extension, expected_limit) in [
        ("oversized-log.tex", "log", 16 * 1024 * 1024),
        ("oversized-pdf.tex", "pdf", 32 * 1024 * 1024),
    ] {
        let source = workspace.path().join(name);
        fs::write(&source, b"% source on disk\r\n").unwrap();
        let mut request = request(&source, &engine);
        request.options.log_path = Some(saved_log.clone());
        request.options.timeout = Duration::from_secs(3);

        match BuildService::new().run(&request).unwrap_err() {
            BuildError::OutputLimit { path, limit_bytes } => {
                assert_eq!(path.extension().unwrap(), extension);
                assert_eq!(limit_bytes, expected_limit);
            }
            other => panic!("expected output size diagnostic, got {other}"),
        }
        assert_eq!(fs::read(&source).unwrap(), b"% source on disk\r\n");
        assert_eq!(fs::read(&saved_log).unwrap(), b"previous build");
    }
}

#[test]
fn cancelling_active_compilation_stops_the_child() {
    let directory = tempfile::tempdir().unwrap();
    let source = directory.path().join("slow.tex");
    fs::write(&source, "% wait").unwrap();
    let engine = fake_xelatex(directory.path());
    let mut build = request(&source, &engine);
    build.options.timeout = Duration::from_secs(10);
    let service = BuildService::new();
    let worker = service.clone();
    let thread = thread::spawn(move || worker.run(&build));
    wait_for_engine_start(directory.path());
    service.cancel();
    assert!(matches!(thread.join().unwrap(), Err(BuildError::Cancelled)));
}

#[test]
fn fake_miktex_compiler_receives_no_auto_installer_override() {
    let directory = tempfile::tempdir().unwrap();
    let assets = directory.path().join("assets");
    fs::create_dir_all(&assets).unwrap();
    fs::write(assets.join("shape.tex"), "% shape").unwrap();
    let source = directory.path().join("примитив с пробелом.tex");
    let original = b"% Do not modify source bytes\r\n\x5C\x5Copaque{content}\r\n";
    fs::write(&source, original).unwrap();
    let engine = fake_xelatex_with_version(directory.path(), "MiKTeX-XeTeX 4.20 (MiKTeX 25.12)");

    let artifact = BuildService::new().run(&request(&source, &engine)).unwrap();
    assert!(artifact.log.contains("--disable-installer"));
    assert!(artifact.log.contains("-no-shell-escape"));
    assert!(artifact.log.contains("./примитив с пробелом.tex"));
    assert_eq!(fs::read(&source).unwrap(), original);
}

#[test]
fn unrecognized_engine_refuses_compilation_without_modifying_source() {
    let directory = tempfile::tempdir().unwrap();
    let source = directory.path().join("drawing.tex");
    let original = b"% opaque source\r\n";
    fs::write(&source, original).unwrap();
    let engine = fake_xelatex_with_version(directory.path(), "Custom Engine Unidentified");
    let failure = BuildService::new()
        .run(&request(&source, &engine))
        .unwrap_err();
    assert!(matches!(failure, BuildError::UnverifiedEngine { .. }));
    assert_eq!(fs::read(&source).unwrap(), original);
}

#[test]
fn real_runner_snapshot_invalidates_after_included_asset_change() {
    let directory = tempfile::tempdir().unwrap();
    fs::create_dir_all(directory.path().join("assets")).unwrap();
    let asset = directory.path().join("assets/shape.tex");
    fs::write(&asset, "abcdef").unwrap();
    let source = directory.path().join("figure.v2.tex");
    let source_bytes = b"% include untouched\r\n";
    fs::write(&source, source_bytes).unwrap();
    let engine = fake_xelatex(directory.path());

    let artifact = BuildService::new().run(&request(&source, &engine)).unwrap();
    assert!(artifact.project_dependencies.is_project_fresh());
    assert_eq!(
        artifact.project_dependencies.tracked_project_paths().len(),
        2
    );

    // Same-length edit: metadata size cannot be used as a freshness guarantee.
    fs::write(&asset, "abcXef").unwrap();
    assert_eq!(
        artifact.project_dependencies.invalidated_project_paths(),
        vec![asset.canonicalize().unwrap()]
    );
    assert_eq!(fs::read(&source).unwrap(), source_bytes);
}

#[test]
fn missing_fls_does_not_claim_project_freshness() {
    let directory = tempfile::tempdir().unwrap();
    let source = directory.path().join("no-recorder.tex");
    let original = b"% no recorder input\r\n";
    fs::write(&source, original).unwrap();
    let engine = fake_xelatex(directory.path());

    let artifact = BuildService::new().run(&request(&source, &engine)).unwrap();
    assert_eq!(artifact.pdf, b"%PDF-1.4\n");
    assert!(!artifact.project_dependencies.recorder_complete());
    assert!(!artifact.project_dependencies.is_project_fresh());
    assert_eq!(fs::read(source).unwrap(), original);
}

#[test]
fn external_only_recorder_cannot_certify_source_freshness() {
    let directory = tempfile::tempdir().unwrap();
    fs::create_dir_all(directory.path().join("assets")).unwrap();
    fs::write(directory.path().join("assets/shape.tex"), "shape").unwrap();
    let source = directory.path().join("external-only.tex");
    let original = b"% original source\r\n\\opaque{contents}\r\n";
    fs::write(&source, original).unwrap();
    let engine = fake_xelatex(directory.path());

    let artifact = BuildService::new().run(&request(&source, &engine)).unwrap();
    assert_eq!(artifact.pdf, b"%PDF-1.4\n");
    assert!(!artifact.project_dependencies.recorder_complete());
    assert!(!artifact.project_dependencies.is_project_fresh());
    assert_eq!(fs::read(source).unwrap(), original);
}

#[test]
fn runner_symlink_parent_dotdot_is_not_falsely_fresh() {
    use std::os::unix::fs::symlink;
    let project = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    fs::create_dir_all(outside.path().join("subdir")).unwrap();
    fs::write(project.path().join("data.tex"), b"LOCAL").unwrap();
    let external = outside.path().join("data.tex");
    fs::write(&external, b"EXTERNAL").unwrap();
    symlink(outside.path().join("subdir"), project.path().join("link")).unwrap();
    let source = project.path().join("symlink-parent.tex");
    let original = b"% source CRLF\r\n\\unknownmacro{opaque}\r\n";
    fs::write(&source, original).unwrap();
    let engine = fake_xelatex(project.path());

    let artifact = BuildService::new().run(&request(&source, &engine)).unwrap();
    assert_eq!(artifact.pdf, b"%PDF-1.4\n");
    assert!(artifact.project_dependencies.recorder_complete());
    assert!(!artifact.project_dependencies.is_project_fresh());
    assert_eq!(
        artifact.project_dependencies.tracked_project_paths().len(),
        1
    );
    assert!(
        artifact
            .dependencies
            .contains(&external.canonicalize().unwrap())
    );
    assert_eq!(
        artifact.project_dependencies.ignored_external_paths(),
        &[external.canonicalize().unwrap()]
    );
    fs::write(&external, b"CHANGED!").unwrap();
    assert!(!artifact.project_dependencies.is_project_fresh());
    assert_eq!(fs::read(project.path().join("data.tex")).unwrap(), b"LOCAL");
    assert_eq!(fs::read(source).unwrap(), original);
}

#[test]
fn recorded_symlink_retarget_invalidates_real_runner_snapshot_and_preserves_source() {
    use std::os::unix::fs::symlink;
    let directory = tempfile::tempdir().unwrap();
    let assets = directory.path().join("assets");
    fs::create_dir_all(&assets).unwrap();
    let first = assets.join("alpha.tex");
    let second = assets.join("beta.tex");
    let link = assets.join("shape.tex");
    fs::write(&first, "AAA").unwrap();
    fs::write(&second, "BBB").unwrap();
    symlink(&first, &link).unwrap();
    let source = directory.path().join("рисунок с пробелом.tex");
    let original = b"% user source\r\n\\opaque{value}\r\n";
    fs::write(&source, original).unwrap();
    let engine = fake_xelatex(directory.path());

    let artifact = BuildService::new().run(&request(&source, &engine)).unwrap();
    assert_eq!(artifact.pdf, b"%PDF-1.4\n");
    assert!(artifact.project_dependencies.is_project_fresh());
    assert!(
        artifact
            .dependencies
            .contains(&first.canonicalize().unwrap())
    );

    fs::remove_file(&link).unwrap();
    symlink(&second, &link).unwrap();
    assert_eq!(
        artifact.project_dependencies.invalidated_project_paths(),
        vec![first.canonicalize().unwrap()]
    );
    assert!(!artifact.project_dependencies.is_project_fresh());
    assert_eq!(fs::read(&first).unwrap(), b"AAA");
    assert_eq!(fs::read(&source).unwrap(), original);
}

#[test]
fn symlinked_project_root_keeps_one_author_source_in_snapshot() {
    use std::os::unix::fs::symlink;
    let project = tempfile::tempdir().unwrap();
    let alias_owner = tempfile::tempdir().unwrap();
    let alias = alias_owner.path().join("project-link");
    symlink(project.path(), &alias).unwrap();
    fs::create_dir_all(project.path().join("assets")).unwrap();
    fs::write(project.path().join("assets/shape.tex"), b"asset").unwrap();
    let source = alias.join("figure.v2.tex");
    let original = b"% opaque source\r\n";
    fs::write(&source, original).unwrap();
    let engine = fake_xelatex(project.path());

    let artifact = BuildService::new().run(&request(&source, &engine)).unwrap();
    assert!(artifact.project_dependencies.is_project_fresh());
    assert_eq!(
        artifact.project_dependencies.tracked_project_paths().len(),
        2
    );
    assert_eq!(fs::read(&source).unwrap(), original);
}

#[test]
fn retargeted_author_file_symlink_invalidates_compiled_snapshot() {
    use std::os::unix::fs::symlink;
    let project = tempfile::tempdir().unwrap();
    fs::create_dir_all(project.path().join("assets")).unwrap();
    fs::write(project.path().join("assets/shape.tex"), b"asset").unwrap();
    let first = project.path().join("first.tex");
    let second = project.path().join("second.tex");
    let link = project.path().join("source-link.tex");
    fs::write(&first, b"% original\r\n").unwrap();
    fs::write(&second, b"% different\r\n").unwrap();
    symlink(&first, &link).unwrap();
    let engine = fake_xelatex(project.path());

    let artifact = BuildService::new().run(&request(&link, &engine)).unwrap();
    assert!(artifact.project_dependencies.is_project_fresh());
    fs::remove_file(&link).unwrap();
    symlink(&second, &link).unwrap();
    assert!(!artifact.project_dependencies.is_project_fresh());
    assert_eq!(fs::read(&first).unwrap(), b"% original\r\n");
}

#[test]
fn cancelling_active_compilation_kills_grandchild_process_group() {
    let directory = tempfile::tempdir().unwrap();
    let source = directory.path().join("slow-grandchild.tex");
    fs::write(&source, "% wait for grandchild").unwrap();
    let engine = fake_xelatex(directory.path());
    let mut build = request(&source, &engine);
    build.options.timeout = Duration::from_secs(10);
    let service = BuildService::new();
    let worker = service.clone();
    let handle = thread::spawn(move || worker.run(&build));
    wait_for_engine_start(directory.path());
    service.cancel();
    assert!(matches!(handle.join().unwrap(), Err(BuildError::Cancelled)));

    let pid_text = fs::read_to_string(directory.path().join("grandchild.pid")).unwrap();
    let grandchild_pid: u32 = pid_text.trim().parse().unwrap();
    assert!(grandchild_pid > 0);
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        let alive = Command::new("kill")
            .args(["-0", &grandchild_pid.to_string()])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false);
        if !alive {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "grandchild process {grandchild_pid} survived process-group cancellation"
        );
        thread::sleep(Duration::from_millis(20));
    }
}

static ENV_LOCK: Mutex<()> = Mutex::new(());

struct EnvVarRestore {
    key: &'static str,
    previous: Option<OsString>,
}

impl EnvVarRestore {
    fn set(key: &'static str, value: &Path) -> Self {
        let previous = std::env::var_os(key);
        // SAFETY: tests using this guard hold `ENV_LOCK` for their entire lifetime.
        unsafe {
            std::env::set_var(key, value);
        }
        Self { key, previous }
    }
}

impl Drop for EnvVarRestore {
    fn drop(&mut self) {
        // SAFETY: `ENV_LOCK` is still held until after all guards in the test drop.
        unsafe {
            match &self.previous {
                Some(val) => std::env::set_var(self.key, val),
                None => std::env::remove_var(self.key),
            }
        }
    }
}

#[test]
fn explicit_lualatex_discovery_and_invocation_never_falls_back_to_xelatex() {
    let _lock = ENV_LOCK.lock().unwrap();
    let directory = tempfile::tempdir().unwrap();
    let assets = directory.path().join("assets");
    fs::create_dir_all(&assets).unwrap();
    fs::write(assets.join("shape.tex"), "% shape").unwrap();
    let source = directory.path().join("lualatex-fig.tex");
    fs::write(&source, "% lualatex explicit fixture\n").unwrap();

    let xelatex_bin = fake_engine_named(
        directory.path(),
        "fake-xelatex",
        "XeTeX 0.999996 (TeX Live 2025)",
    );
    let lualatex_bin = fake_engine_named(
        directory.path(),
        "fake-lualatex",
        "This is LuaHBTeX, Version 1.18.0 (TeX Live 2025)",
    );

    let _xe_guard = EnvVarRestore::set("TIKZARIUM_XELATEX", &xelatex_bin);
    {
        let _lua_guard = EnvVarRestore::set("TIKZARIUM_LUALATEX", &lualatex_bin);
        let env = TexEnvironment::discover();
        assert_eq!(
            env.engine_executable(TexEngineKind::XeLaTeX),
            Some(xelatex_bin.clone())
        );
        assert_eq!(
            env.engine_executable(TexEngineKind::LuaLaTeX),
            Some(lualatex_bin.clone())
        );
        assert!(
            env.engine_version(TexEngineKind::LuaLaTeX)
                .unwrap()
                .contains("LuaHBTeX")
        );

        let mut build = request(&source, &lualatex_bin);
        build.options.engine = TexEngineKind::LuaLaTeX;
        let artifact = BuildService::new().run(&build).unwrap();
        assert_eq!(artifact.pdf, b"%PDF-1.4\n");
    }

    let missing_lualatex = directory.path().join("missing-lualatex");
    let _missing_guard = EnvVarRestore::set("TIKZARIUM_LUALATEX", &missing_lualatex);
    let env_missing = TexEnvironment::discover();
    assert_eq!(
        env_missing.engine_executable(TexEngineKind::XeLaTeX),
        Some(xelatex_bin.clone())
    );
    assert_eq!(env_missing.engine_executable(TexEngineKind::LuaLaTeX), None);
    assert_eq!(env_missing.engine_version(TexEngineKind::LuaLaTeX), None);

    let mut missing_build = request(&source, &missing_lualatex);
    missing_build.options.engine = TexEngineKind::LuaLaTeX;
    let err = BuildService::new().run(&missing_build).unwrap_err();
    assert!(matches!(err, BuildError::MissingEngine(_)));
}
