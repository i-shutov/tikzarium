param([Parameter(Mandatory)][string]$SourceSha, [Parameter(Mandatory)][string]$ExeSha256,
    [ValidateSet('10000','100000')][string]$OnlyLines, [switch]$Profile)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$runRoot = $PSScriptRoot
$app = $null
$result = 1
$profileBefore = $env:WEBVIEW2_USER_DATA_FOLDER
$browserArgsBefore = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
try {
    if ((Get-Process -Id $PID).SessionId -eq 0) { throw 'Expected an interactive Windows session' }
    $portable = Join-Path $runRoot 'Tikzarium-Studio-Tauri'
    $exe = Join-Path $portable 'tikzarium-studio-tauri.exe'
    $provenance = Get-Content -Raw -Encoding UTF8 (Join-Path $portable 'PROVENANCE.json') | ConvertFrom-Json
    $sha = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($provenance.source_sha -cne $SourceSha -or $provenance.app_sha256 -cne $sha -or $sha -cne $ExeSha256) {
        throw 'Portable provenance or EXE checksum mismatch'
    }
    $port = 19521
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw "QA port $port already occupied" }
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $runRoot 'qa-webview-profile'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-address=127.0.0.1 --remote-debugging-port=$port"
    $os = Get-CimInstance Win32_OperatingSystem
    $app = Start-Process -FilePath $exe -WorkingDirectory $portable -WindowStyle Maximized -PassThru
    [ordered]@{
        timestamp = (Get-Date -Format o)
        sourceSha = $SourceSha
        exeSha256 = $sha
        launchPid = $app.Id
        session = $app.SessionId
        os = $os.Caption
        build = $os.BuildNumber
    } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runRoot 'launch.json') -Encoding UTF8
    $node = (Get-Command node.exe).Source
    $script = if ($Profile) { 'qa_native_g3_profile.cjs' } else { 'qa_native_g3.cjs' }
    $nodeArgs = '"{0}" "{1}" {2} {3} "{4}"' -f (Join-Path $runRoot $script), $runRoot, $port, $app.Id, 'C:\DevTools\Python313\python.exe'
    if ($OnlyLines) { $nodeArgs += " $OnlyLines" }
    $probe = Start-Process -FilePath $node -WindowStyle Hidden -PassThru -Wait -ArgumentList $nodeArgs `
        -RedirectStandardOutput (Join-Path $runRoot 'run.stdout.log') -RedirectStandardError (Join-Path $runRoot 'run.stderr.log')
    $result = $probe.ExitCode
} catch {
    $_ | Out-String | Set-Content -LiteralPath (Join-Path $runRoot 'launcher-error.txt') -Encoding UTF8
} finally {
    if ($app -and -not $app.HasExited) { Stop-Process -Id $app.Id }
    $env:WEBVIEW2_USER_DATA_FOLDER = $profileBefore
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $browserArgsBefore
    Set-Content -LiteralPath (Join-Path $runRoot 'exit-code.txt') -Value $result -Encoding UTF8
}
exit $result
