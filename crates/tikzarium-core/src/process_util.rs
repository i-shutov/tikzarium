//! Shared subprocess tree management, Windows verbatim-path normalization,
//! and bounded file reading helpers for `tikzarium-core` runners.

#[cfg(any(windows, test))]
use std::path::PathBuf;
#[cfg(any(unix, windows))]
use std::process::Stdio;
use std::{
    fs::{self, File},
    io::{self, Read},
    path::Path,
    process::{Child, Command},
};

/// Strip Windows extended-length verbatim prefixes (`\\?\C:\...`, `\\?\UNC\server\share`)
/// returned by `Path::canonicalize()`, because external CLI tools (`asy`, `typst`, `kpsewhich`)
/// often reject verbatim paths. Safe and testable on all platforms.
#[cfg(any(windows, test))]
#[must_use]
pub(crate) fn strip_windows_verbatim_prefix(path: PathBuf) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path
}

/// Place a child process in its own headless process group (`setsid`/group 0 on Unix)
/// or suppress console window flashing (`CREATE_NO_WINDOW` on Windows).
pub(crate) fn configure_headless_process_group(command: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW prevents flashing Windows Terminal/conhost over Tauri GUI.
        command.creation_flags(0x0800_0000);
    }
    #[cfg(not(any(unix, windows)))]
    let _ = command;
}

/// Best-effort termination of a child process and its descendants, followed by reaping.
pub(crate) fn kill_child_process_tree(child: &mut Child) {
    if matches!(child.try_wait(), Ok(Some(_))) {
        return;
    }
    #[cfg(windows)]
    {
        use std::{
            os::windows::process::CommandExt,
            thread,
            time::{Duration, Instant},
        };
        let pid = child.id();
        if pid > 0
            && let Ok(mut taskkill) = Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .creation_flags(0x0800_0000)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
        {
            let deadline = Instant::now() + Duration::from_secs(3);
            while matches!(taskkill.try_wait(), Ok(None)) && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(20));
            }
            if !matches!(taskkill.try_wait(), Ok(Some(_))) {
                let _ = taskkill.kill();
                let _ = taskkill.wait();
            }
        }
    }
    #[cfg(unix)]
    {
        let pid = child.id();
        if pid > 0 {
            let _ = Command::new("kill")
                .args(["-KILL", &format!("-{pid}")])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Read a file into memory strictly enforcing `max_bytes` (metadata pre-check + bounded `take`).
/// Returns `io::ErrorKind::InvalidData` if the file exceeds `max_bytes`.
pub(crate) fn read_file_bounded(path: &Path, max_bytes: u64) -> io::Result<Vec<u8>> {
    let before = fs::metadata(path)?.len();
    if before > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("file exceeds {max_bytes} bytes limit ({before} bytes)"),
        ));
    }
    let mut buf = Vec::new();
    File::open(path)?
        .take(max_bytes.saturating_add(1))
        .read_to_end(&mut buf)?;
    if buf.len() as u64 > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("file exceeds {max_bytes} bytes limit ({} bytes)", buf.len()),
        ));
    }
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn strip_windows_verbatim_prefix_handles_drive_unc_and_plain_paths() {
        assert_eq!(
            strip_windows_verbatim_prefix(PathBuf::from(r"\\?\C:\Users\demo\fig.typ")),
            PathBuf::from(r"C:\Users\demo\fig.typ")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(PathBuf::from(r"\\?\UNC\server\share\dir\fig.asy")),
            PathBuf::from(r"\\server\share\dir\fig.asy")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(PathBuf::from("/ext/ruser/project/fig.typ")),
            PathBuf::from("/ext/ruser/project/fig.typ")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(PathBuf::from(r"D:\plain\fig.tex")),
            PathBuf::from(r"D:\plain\fig.tex")
        );
    }

    #[test]
    fn read_file_bounded_accepts_exact_limit_and_rejects_overflow() {
        let mut tmp = tempfile::NamedTempFile::new().unwrap();
        tmp.write_all(b"0123456789").unwrap();
        tmp.flush().unwrap();

        assert_eq!(read_file_bounded(tmp.path(), 10).unwrap(), b"0123456789");
        let err = read_file_bounded(tmp.path(), 9).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
    }
}
