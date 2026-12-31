# CI portable build provenance

`archive.sha256` is the original checksum file from [GitHub Actions run 52724962850](https://github.com/i-shutov/tikzarium/actions/runs/52724962850), artifact `tauri-primary-windows-portable-52724962850-1` (artifact ID `18230181592`). The portable ZIP itself is not stored in this repository. Therefore `sha256sum -c archive.sha256` requires downloading that artifact, extracting the inner `Tikzarium-Studio-Tauri-windows-x86_64-portable.zip` next to the checksum file, and retaining the original filename. Artifact access depends on GitHub authentication and retention.

`windows-portable-audit.json` records the source revision, portable archive hash, EXE hash and scope of the hosted check. It is the original CI evidence; the Windows hotkey run and its own manifest are in the adjacent `run-c081fbf42a3545cf9d58f4cbf7307e9f` directory.
