param([Parameter(Mandatory)][string]$SourceSha, [switch]$SelectionReset)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$runRoot = $PSScriptRoot
$app = $null
$result = 1
$savedEnv = @{}
foreach ($key in 'WEBVIEW2_USER_DATA_FOLDER', 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', 'POPPLER_BIN',
    'MIKTEX_USERCONFIG', 'FONTCONFIG_PATH', 'FONTCONFIG_FILE', 'OPENTYPEFONTS', 'Path') {
    $savedEnv[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
}
try {
    $sessionId = (Get-Process -Id $PID).SessionId
    if ($sessionId -eq 0) { throw 'Expected an interactive Windows session' }
    $portable = Join-Path $runRoot 'Tikzarium-Studio-Tauri'
    $exe = Join-Path $portable 'tikzarium-studio-tauri.exe'
    $provenance = Get-Content -Raw -Encoding UTF8 (Join-Path $portable 'PROVENANCE.json') | ConvertFrom-Json
    $sha = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($provenance.source_sha -ne $SourceSha -or $provenance.app_sha256 -ne $sha) {
        throw 'Portable provenance or EXE checksum mismatch'
    }
    $port = 19519
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
        throw "QA port $port already occupied"
    }
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $runRoot 'qa-webview-profile'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-address=127.0.0.1 --remote-debugging-port=$port"
    $env:POPPLER_BIN = 'C:\DevTools\Poppler\current\Library\bin'
    if (-not (Test-Path -LiteralPath (Join-Path $env:POPPLER_BIN 'pdftoppm.exe'))) {
        throw 'Configured Poppler installation not found'
    }
    $env:Path = "$env:POPPLER_BIN;$env:Path"
    $miktexConfig = Join-Path $runRoot 'qa-miktex-config'
    $fontConfig = Join-Path $miktexConfig 'fontconfig\config\fonts.conf'
    if (Test-Path -LiteralPath $fontConfig) {
        $env:MIKTEX_USERCONFIG = $miktexConfig
        $env:FONTCONFIG_PATH = Split-Path -Parent $fontConfig
        $env:FONTCONFIG_FILE = $fontConfig
        $fontPathRecord = Join-Path $runRoot 'qa-opentype-path.txt'
        if (Test-Path -LiteralPath $fontPathRecord) {
            $directory = (Get-Content -Raw -Encoding UTF8 -LiteralPath $fontPathRecord).Trim()
            if (-not (Test-Path -LiteralPath $directory -PathType Container)) { throw 'QA font directory missing' }
            $env:OPENTYPEFONTS = "$directory;$env:OPENTYPEFONTS"
        }
    }
    $os = Get-CimInstance Win32_OperatingSystem
    # The test exercises foreground file dialogs in Studio's interactive window.
    $app = Start-Process -FilePath $exe -WorkingDirectory $portable -WindowStyle Maximized -PassThru
    [ordered]@{
        sourceSha = $SourceSha
        exeSha256 = $sha
        launchPid = $app.Id
        session = $app.SessionId
        os = $os.Caption
        build = $os.BuildNumber
        fontconfigSha256 = if (Test-Path -LiteralPath $fontConfig) { (Get-FileHash -LiteralPath $fontConfig).Hash.ToLowerInvariant() }
    } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runRoot 'launch.json') -Encoding UTF8
    $node = (Get-Command node.exe).Source
    $js = Join-Path $runRoot 'qa_native_pdf_inspector.cjs'
    $nodeArgs = ('"{0}" "{1}" {2} {3}' -f $js, $runRoot, $port, $app.Id)
    if ($SelectionReset) { $nodeArgs += ' --selection-reset' }
    $probe = Start-Process -FilePath $node -ArgumentList $nodeArgs -WindowStyle Hidden -PassThru -Wait `
        -RedirectStandardOutput (Join-Path $runRoot 'run.stdout.log') -RedirectStandardError (Join-Path $runRoot 'run.stderr.log')
    $result = $probe.ExitCode
} catch {
    $_ | Out-String | Set-Content -LiteralPath (Join-Path $runRoot 'launcher-error.txt') -Encoding UTF8
} finally {
    if ($app -and -not $app.HasExited) { Stop-Process -Id $app.Id }
    foreach ($key in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($key, $savedEnv[$key], 'Process') }
    Set-Content -LiteralPath (Join-Path $runRoot 'exit-code.txt') -Value $result -Encoding UTF8
}
exit $result
