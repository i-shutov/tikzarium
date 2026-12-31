# Read-only / non-destructive Windows 11 Pro x64 (with Win10 fallback) M4 Gate helper for TikZarium Studio (Tauri v2).
# Never installs TeX, WebView2, packages, or modifies registry, UAC, PATH, or FlowBridge.
[CmdletBinding()]
param(
    [ValidateSet('Preflight', 'AuditPortable', 'W4DeployRollback')]
    [string]$Action = 'Preflight',
    [string]$Workspace = '.',
    [string]$PortableZip = '',
    [string]$AppExe = '',
    [string]$CliExe = '',
    [string]$SourceSha = '',
    [string]$OutDir = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-RegPropertyValue {
    param(
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][string]$Name
    )
    if (-not (Test-Path -LiteralPath $Path)) {
        return $null
    }
    $item = Get-ItemProperty -LiteralPath $Path -ErrorAction SilentlyContinue
    if ($null -eq $item) {
        return $null
    }
    $prop = $item.PSObject.Properties[$Name]
    if ($null -eq $prop) {
        return $null
    }
    return [string]$prop.Value
}

function Find-GateTool {
    param(
        [Parameter(Mandatory)][string]$Name,
        [switch]$CheckPopplerPortable
    )
    if ($CheckPopplerPortable) {
        $popplerRaw = @(
            $env:POPPLER_BIN,
            [Environment]::GetEnvironmentVariable('POPPLER_BIN', 'Machine'),
            [Environment]::GetEnvironmentVariable('POPPLER_BIN', 'User')
        ) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        foreach ($raw in $popplerRaw) {
            foreach ($segment in ($raw -split ';')) {
                $dir = $segment.Trim().Trim('"')
                if ([string]::IsNullOrWhiteSpace($dir)) { continue }
                try {
                    $candidate = [IO.Path]::Combine($dir, ($Name + '.exe'))
                    if ([IO.File]::Exists($candidate)) {
                        return $candidate
                    }
                } catch {
                    continue
                }
            }
        }
    }
    $cmd = Get-Command ($Name + '.exe') -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }
    $cmdAny = Get-Command $Name -ErrorAction SilentlyContinue
    if ($cmdAny) {
        return $cmdAny.Source
    }
    if ($CheckPopplerPortable -and -not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $portable = Join-Path $env:LOCALAPPDATA ('Programs\TikZariumPoppler\poppler-25.07.0\Library\bin\' + $Name + '.exe')
        if (Test-Path -LiteralPath $portable -PathType Leaf) {
            return $portable
        }
    }
    return $null
}

function Format-ProcessArguments {
    param([string[]]$Arguments)
    $quoted = New-Object 'System.Collections.Generic.List[string]'
    foreach ($arg in $Arguments) {
        if ($arg -eq '' -or $arg -match '[\s"]') {
            $escaped = $arg -replace '(\\*)"', '$1$1\"'
            $escaped = $escaped -replace '(\\+)$', '$1$1'
            [void]$quoted.Add('"' + $escaped + '"')
        } else {
            [void]$quoted.Add($arg)
        }
    }
    return ($quoted -join ' ')
}

function Invoke-ExternalTool {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$Arguments = @(),
        [string]$WorkingDirectory = '',
        [hashtable]$EnvironmentVariables = @{},
        [int]$TimeoutMs = 120000
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $psi.Arguments = Format-ProcessArguments -Arguments $Arguments
    if (-not [string]::IsNullOrWhiteSpace($WorkingDirectory)) {
        $psi.WorkingDirectory = $WorkingDirectory
    }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
    foreach ($entry in $EnvironmentVariables.GetEnumerator()) {
        $psi.EnvironmentVariables[[string]$entry.Key] = [string]$entry.Value
    }

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    [void]$proc.Start()
    $outTask = $proc.StandardOutput.ReadToEndAsync()
    $errTask = $proc.StandardError.ReadToEndAsync()
    if (-not $proc.WaitForExit($TimeoutMs)) {
        try { $proc.Kill() } catch {}
        throw "Process timed out after $TimeoutMs ms: $FilePath"
    }
    $proc.WaitForExit()
    $stdout = $outTask.GetAwaiter().GetResult()
    $stderr = $errTask.GetAwaiter().GetResult()
    return [pscustomobject]@{
        ExitCode = $proc.ExitCode
        Stdout = $stdout
        Stderr = $stderr
    }
}

function Normalize-GateText {
    param([AllowEmptyString()][string]$Value)
    if ($null -eq $Value) { return '' }
    return ([regex]::Replace($Value.Normalize([Text.NormalizationForm]::FormC), '\s+', ' ')).Trim()
}

function Decode-StrictUtf8 {
    param([byte[]]$Bytes)
    $decoder = New-Object System.Text.UTF8Encoding -ArgumentList $false, $true
    return $decoder.GetString($Bytes)
}

function Write-Utf8NoBomJson {
    param(
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)]$Data
    )
    $parent = Split-Path -Parent $Path
    if (-not [string]::IsNullOrWhiteSpace($parent)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    $json = $Data | ConvertTo-Json -Depth 8
    $utf8NoBom = New-Object System.Text.UTF8Encoding -ArgumentList $false
    [IO.File]::WriteAllText($Path, $json + "`n", $utf8NoBom)
}

function Get-FirstNonEmptyLine {
    param([AllowEmptyString()][string]$Text)
    if ([string]::IsNullOrWhiteSpace($Text)) { return '' }
    foreach ($line in ($Text -split '\r?\n')) {
        if (-not [string]::IsNullOrWhiteSpace($line)) {
            return $line.Trim()
        }
    }
    return ''
}

function Invoke-M4Preflight {
    param(
        [Parameter(Mandatory)][string]$WorkspacePath,
        [string]$ReportDir
    )
    if ([string]::IsNullOrWhiteSpace($ReportDir)) {
        $ReportDir = Join-Path ([IO.Path]::GetTempPath()) 'tikzarium-m4-preflight'
    } else {
        $ReportDir = [IO.Path]::GetFullPath($ReportDir)
    }
    New-Item -ItemType Directory -Path $ReportDir -Force | Out-Null
    $reportPath = Join-Path $ReportDir 'm4-preflight-report.json'

    $cvPath = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    $currentBuild = Get-RegPropertyValue -Path $cvPath -Name 'CurrentBuild'
    if ([string]::IsNullOrWhiteSpace($currentBuild)) {
        $currentBuild = Get-RegPropertyValue -Path $cvPath -Name 'CurrentBuildNumber'
    }
    $displayVersion = Get-RegPropertyValue -Path $cvPath -Name 'DisplayVersion'
    if ([string]::IsNullOrWhiteSpace($displayVersion)) {
        $displayVersion = Get-RegPropertyValue -Path $cvPath -Name 'ReleaseId'
    }
    $productName = Get-RegPropertyValue -Path $cvPath -Name 'ProductName'
    $osCaption = $null
    try {
        $cimOs = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
        if ($null -ne $cimOs -and -not [string]::IsNullOrWhiteSpace($cimOs.Caption)) {
            $osCaption = [string]$cimOs.Caption
        }
    } catch {
        $osCaption = $null
    }
    if ([string]::IsNullOrWhiteSpace($osCaption)) {
        $osCaption = $productName
    }
    $effectiveOsLabel = if (-not [string]::IsNullOrWhiteSpace($osCaption)) { $osCaption } else { [string]$productName }

    $buildInt = 0
    $buildValid = (-not [string]::IsNullOrWhiteSpace($currentBuild)) -and ([int]::TryParse($currentBuild, [ref]$buildInt))
    $isNotServer = ($effectiveOsLabel -notmatch 'Windows Server') -and ($productName -notmatch 'Windows Server')
    $isWin10Supported = ($buildValid -and ($buildInt -ge 19045) -and ($buildInt -lt 22000) -and $isNotServer -and [Environment]::Is64BitOperatingSystem)
    $isWin11Supported = ($buildValid -and ($buildInt -ge 22000) -and $isNotServer -and [Environment]::Is64BitOperatingSystem)
    $isDesktopSupported = ($isWin11Supported -or $isWin10Supported)

    $wv2Guid = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    $wv2MachineKey = "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$wv2Guid"
    $wv2UserKey = "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$wv2Guid"
    $wv2MachinePv = Get-RegPropertyValue -Path $wv2MachineKey -Name 'pv'
    $wv2UserPv = Get-RegPropertyValue -Path $wv2UserKey -Name 'pv'
    $wv2Present = ((-not [string]::IsNullOrWhiteSpace($wv2MachinePv) -and $wv2MachinePv -ne '0.0.0.0') -or
                  (-not [string]::IsNullOrWhiteSpace($wv2UserPv) -and $wv2UserPv -ne '0.0.0.0'))

    $toolSpecs = @(
        [pscustomobject]@{ key = 'xelatex'; name = 'xelatex'; arg = '--version'; poppler = $false },
        [pscustomobject]@{ key = 'lualatex'; name = 'lualatex'; arg = '--version'; poppler = $false },
        [pscustomobject]@{ key = 'pdftoppm'; name = 'pdftoppm'; arg = '-v'; poppler = $true },
        [pscustomobject]@{ key = 'pdftotext'; name = 'pdftotext'; arg = '-v'; poppler = $true },
        [pscustomobject]@{ key = 'pdffonts'; name = 'pdffonts'; arg = '-v'; poppler = $true }
    )
    $tools = [ordered]@{}
    foreach ($spec in $toolSpecs) {
        $exePath = Find-GateTool -Name $spec.name -CheckPopplerPortable:$spec.poppler
        if ($null -eq $exePath) {
            $tools[$spec.key] = [ordered]@{
                found = $false
                path = $null
                exit_code = $null
                version = $null
            }
            continue
        }
        $res = Invoke-ExternalTool -FilePath $exePath -Arguments @($spec.arg)
        $combined = ($res.Stdout + "`n" + $res.Stderr).Trim()
        $tools[$spec.key] = [ordered]@{
            found = $true
            path = $exePath
            exit_code = $res.ExitCode
            version = (Get-FirstNonEmptyLine -Text $combined)
        }
    }

    $findtexmfPath = Find-GateTool -Name 'findtexmf'
    $packages = [ordered]@{}
    $requiredPkgs = @('tikz.sty', 'pgfplots.sty', 'fontspec.sty', 'booktabs.sty')
    foreach ($pkg in $requiredPkgs) {
        if ($null -eq $findtexmfPath) {
            $packages[$pkg] = [ordered]@{
                found = $false
                exit_code = $null
                path = $null
                note = 'findtexmf_not_found'
            }
        } else {
            # Explicitly invoke findtexmf WITHOUT --must-exist (strictly read-only).
            $res = Invoke-ExternalTool -FilePath $findtexmfPath -Arguments @($pkg)
            $resolved = Get-FirstNonEmptyLine -Text $res.Stdout
            $packages[$pkg] = [ordered]@{
                found = ($res.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($resolved))
                exit_code = $res.ExitCode
                path = if ([string]::IsNullOrWhiteSpace($resolved)) { $null } else { $resolved }
            }
        }
    }

    $fixtures = @(
        [pscustomobject]@{
            id = 'windows-cyrillic'
            rel = 'examples\windows-cyrillic.tex'
            require_cyrillic = $true
        },
        [pscustomobject]@{
            id = 'surface-gaussian'
            rel = 'roadmap\AI_TIKZ_SKILLS_2026-11-10\examples\surface-gaussian.tex'
            require_cyrillic = $false
        }
    )

    $compileResults = [ordered]@{}
    $tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('tikzarium-m4-preflight-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    $xelatexPath = $tools['xelatex'].path
    $pdffontsPath = $tools['pdffonts'].path
    $pdftotextPath = $tools['pdftotext'].path

    try {
        New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
        foreach ($fx in $fixtures) {
            $srcPath = Join-Path $WorkspacePath $fx.rel
            $entry = [ordered]@{
                source = $srcPath
                source_exists = (Test-Path -LiteralPath $srcPath -PathType Leaf)
                status = 'NOT_RUN'
                xelatex_exit_code = $null
                pdf_valid = $false
                pdffonts_exit_code = $null
                fonts_embedded = $false
                pdftotext_exit_code = $null
                utf8_valid = $false
                token_tochka = $false
                token_kirillitsa = $false
                error = $null
            }
            if (-not $entry.source_exists) {
                $entry.status = 'FAIL_MISSING_SOURCE'
                $entry.error = "Source fixture not found: $srcPath"
                $compileResults[$fx.id] = $entry
                continue
            }
            if ($null -eq $xelatexPath) {
                $entry.status = 'SKIPPED_NO_XELATEX'
                $compileResults[$fx.id] = $entry
                continue
            }

            $workSub = Join-Path $tempRoot $fx.id
            New-Item -ItemType Directory -Path $workSub -Force | Out-Null
            $leafName = Split-Path -Leaf $srcPath
            $copiedTex = Join-Path $workSub $leafName
            Copy-Item -LiteralPath $srcPath -Destination $copiedTex -Force

            $texArgs = @('--disable-installer', '-no-shell-escape', '-interaction=nonstopmode', '-halt-on-error', $leafName)
            $texRun = Invoke-ExternalTool -FilePath $xelatexPath -Arguments $texArgs -WorkingDirectory $workSub
            $entry.xelatex_exit_code = $texRun.ExitCode

            $pdfName = [IO.Path]::ChangeExtension($leafName, '.pdf')
            $pdfPath = Join-Path $workSub $pdfName
            if ($texRun.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $pdfPath -PathType Leaf)) {
                $entry.status = 'FAIL_XELATEX'
                $entry.error = Get-FirstNonEmptyLine -Text ($texRun.Stdout + "`n" + $texRun.Stderr)
                $compileResults[$fx.id] = $entry
                continue
            }

            $pdfBytes = [IO.File]::ReadAllBytes($pdfPath)
            $hasHeader = ($pdfBytes.Length -ge 100 -and [Text.Encoding]::ASCII.GetString($pdfBytes, 0, 5) -eq '%PDF-')
            $entry.pdf_valid = $hasHeader
            if (-not $hasHeader) {
                $entry.status = 'FAIL_INVALID_PDF'
                $compileResults[$fx.id] = $entry
                continue
            }

            if ($null -ne $pdffontsPath) {
                $pfRun = Invoke-ExternalTool -FilePath $pdffontsPath -Arguments @($pdfPath) -WorkingDirectory $workSub
                $entry.pdffonts_exit_code = $pfRun.ExitCode
                if ($pfRun.ExitCode -eq 0) {
                    $fontDataLines = @($pfRun.Stdout -split '\r?\n' | Where-Object { $_ -match '\s+(?:yes|no)\s+(?:yes|no)\s+(?:yes|no)\s+\d+\s+\d+\s*$' })
                    $embeddedOkLines = @($fontDataLines | Where-Object { $_ -match '\s+yes\s+(?:yes|no)\s+yes\s+\d+\s+\d+\s*$' })
                    $entry.fonts_embedded = ($fontDataLines.Count -gt 0 -and $embeddedOkLines.Count -eq $fontDataLines.Count)
                }
            }

            if ($null -ne $pdftotextPath) {
                $txtPath = Join-Path $workSub 'extracted.txt'
                $ptRun = Invoke-ExternalTool -FilePath $pdftotextPath -Arguments @('-enc', 'UTF-8', $pdfPath, $txtPath) -WorkingDirectory $workSub
                $entry.pdftotext_exit_code = $ptRun.ExitCode
                if ($ptRun.ExitCode -eq 0 -and (Test-Path -LiteralPath $txtPath -PathType Leaf)) {
                    try {
                        $decoded = Decode-StrictUtf8 -Bytes ([IO.File]::ReadAllBytes($txtPath))
                        $norm = Normalize-GateText -Value $decoded
                        $entry.utf8_valid = $true
                        $entry.token_tochka = $norm.Contains('Точка')
                        $entry.token_kirillitsa = $norm.Contains('Кириллица')
                    } catch {
                        $entry.utf8_valid = $false
                        $entry.error = $_.Exception.Message
                    }
                }
            }

            $cyrillicOk = (-not $fx.require_cyrillic) -or ($entry.utf8_valid -and $entry.token_tochka -and $entry.token_kirillitsa)
            $fontsOk = ($null -eq $pdffontsPath) -or $entry.fonts_embedded
            $textOk = ($null -eq $pdftotextPath) -or $entry.utf8_valid
            if ($entry.pdf_valid -and $cyrillicOk -and $fontsOk -and $textOk) {
                $entry.status = 'PASS'
            } else {
                $entry.status = 'FAIL_PDF_AUDIT'
            }
            $compileResults[$fx.id] = $entry
        }
    } finally {
        if (Test-Path -LiteralPath $tempRoot) {
            Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    $allPkgsOk = $true
    foreach ($pkg in $requiredPkgs) {
        if (-not $packages[$pkg].found) { $allPkgsOk = $false }
    }
    $allCompileOk = $true
    foreach ($fx in $fixtures) {
        if ($compileResults[$fx.id].status -ne 'PASS') { $allCompileOk = $false }
    }
    $toolsOk = ($tools['xelatex'].found -and $tools['lualatex'].found -and $tools['pdftoppm'].found -and $tools['pdftotext'].found -and $tools['pdffonts'].found)
    $overallPass = ($isDesktopSupported -and $wv2Present -and $toolsOk -and $allPkgsOk -and $allCompileOk)

    $report = [ordered]@{
        schema = 'tikzarium.tauri.m4.preflight.v1'
        timestamp = (Get-Date -Format 'o')
        status = if ($overallPass) { 'PASS_M4_PREFLIGHT' } else { 'FAIL_M4_PREFLIGHT' }
        windows = [ordered]@{
            product_name = $productName
            os_caption = $osCaption
            display_version = $displayVersion
            current_build = $currentBuild
            is_64bit_os = [Environment]::Is64BitOperatingSystem
            win11_pro_x64_supported = $isWin11Supported
            win10_pro_x64_supported = $isWin10Supported
            windows_desktop_x64_supported = $isDesktopSupported
        }
        webview2 = [ordered]@{
            present = $wv2Present
            hklm_wow6432node_pv = $wv2MachinePv
            hkcu_pv = $wv2UserPv
        }
        tools = $tools
        findtexmf_path = $findtexmfPath
        findtexmf_packages = $packages
        compile_checks = $compileResults
    }

    Write-Utf8NoBomJson -Path $reportPath -Data $report
    Write-Host "M4 Preflight report: $reportPath"
    Write-Host ("Status: {0} | Build={1} ({2}) | WebView2={3}" -f $report.status, $currentBuild, $displayVersion, $wv2Present)
    if (-not $overallPass) {
        throw "M4 Preflight did not pass all checks. Inspect $reportPath"
    }
}

function Invoke-M4AuditPortable {
    param(
        [Parameter(Mandatory)][string]$WorkspacePath,
        [string]$ZipPath,
        [string]$AppPath,
        [string]$CliPath,
        [string]$Sha,
        [string]$ReportDir
    )
    if ([string]::IsNullOrWhiteSpace($ZipPath) -or [string]::IsNullOrWhiteSpace($AppPath) -or
        [string]::IsNullOrWhiteSpace($CliPath) -or [string]::IsNullOrWhiteSpace($Sha)) {
        throw 'AuditPortable requires -PortableZip, -AppExe, -CliExe, and -SourceSha'
    }
    $zipFull = [IO.Path]::GetFullPath($ZipPath)
    $appFull = [IO.Path]::GetFullPath($AppPath)
    $cliFull = [IO.Path]::GetFullPath($CliPath)
    foreach ($f in @($zipFull, $appFull, $cliFull)) {
        if (-not (Test-Path -LiteralPath $f -PathType Leaf)) {
            throw "Required file not found: $f"
        }
    }
    if ($Sha -notmatch '^[0-9a-f]{40}$') {
        throw "Invalid -SourceSha (expected 40 lowercase hex chars): $Sha"
    }

    $packager = Join-Path $WorkspacePath 'scripts\package_tauri_windows_portable.py'
    if (-not (Test-Path -LiteralPath $packager -PathType Leaf)) {
        throw "Packager script not found: $packager"
    }
    $pythonExe = Find-GateTool -Name 'python'
    if ($null -eq $pythonExe) {
        throw 'python executable not found on PATH'
    }

    $pyArgs = @('-B', $packager, '--audit', '--zip', $zipFull, '--app', $appFull, '--cli', $cliFull, '--source-sha', $Sha, '--run-extracted-cli')
    if (-not [string]::IsNullOrWhiteSpace($ReportDir)) {
        $outFull = [IO.Path]::GetFullPath($ReportDir)
        New-Item -ItemType Directory -Path $outFull -Force | Out-Null
        $pyArgs += @('--out-report', (Join-Path $outFull 'm4-portable-audit-report.json'))
    }

    $res = Invoke-ExternalTool -FilePath $pythonExe -Arguments $pyArgs -WorkingDirectory $WorkspacePath
    if (-not [string]::IsNullOrWhiteSpace($res.Stdout)) { Write-Host $res.Stdout.TrimEnd() }
    if (-not [string]::IsNullOrWhiteSpace($res.Stderr)) { Write-Host $res.Stderr.TrimEnd() }
    if ($res.ExitCode -ne 0) {
        throw "AuditPortable failed with exit code $($res.ExitCode)"
    }
}

function Invoke-M4W4DeployRollback {
    param(
        [string]$ZipPath,
        [string]$ReportDir
    )
    if ([string]::IsNullOrWhiteSpace($ZipPath)) {
        throw 'W4DeployRollback requires -PortableZip'
    }
    $zipFull = [IO.Path]::GetFullPath($ZipPath)
    if (-not (Test-Path -LiteralPath $zipFull -PathType Leaf)) {
        throw "Portable ZIP not found: $zipFull"
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $tempRoot = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath
    $sandboxRoot = Join-Path $tempRoot ('tikzarium-m4-w4-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    $deployDir = Join-Path $sandboxRoot 'Тест с пробелом'
    $createdSandbox = $false

    $verifiedCount = 0
    $doctorExit = $null
    $doctorStdout = ''
    $doctorStderr = ''
    $manifestError = $null

    try {
        New-Item -ItemType Directory -Path $sandboxRoot | Out-Null
        $createdSandbox = $true
        New-Item -ItemType Directory -Path $deployDir | Out-Null
        [System.IO.Compression.ZipFile]::ExtractToDirectory($zipFull, $deployDir)

        $bundleRoot = Join-Path $deployDir 'Tikzarium-Studio-Tauri'
        $manifestPath = Join-Path $bundleRoot 'MANIFEST.sha256'
        if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
            throw "Extracted bundle missing MANIFEST.sha256: $manifestPath"
        }

        $manifestLines = @([IO.File]::ReadAllLines($manifestPath, [System.Text.Encoding]::UTF8) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
        if ($manifestLines.Count -eq 0) {
            throw 'MANIFEST.sha256 is empty'
        }
        $normalizedBundleRoot = [IO.Path]::GetFullPath($bundleRoot).TrimEnd('\') + '\'
        foreach ($line in $manifestLines) {
            if ($line -notmatch '^([0-9a-f]{64})  (.+)$') {
                throw "Malformed MANIFEST.sha256 line: $line"
            }
            $expectedHash = $matches[1]
            $relPath = $matches[2].Replace('/', '\')
            $targetPath = [IO.Path]::GetFullPath((Join-Path $bundleRoot $relPath))
            if (-not $targetPath.StartsWith($normalizedBundleRoot, [StringComparison]::OrdinalIgnoreCase)) {
                throw "Manifest member escapes bundle root: $relPath"
            }
            if (-not (Test-Path -LiteralPath $targetPath -PathType Leaf)) {
                throw "Manifest member missing after extraction: $targetPath"
            }
            $actualHash = (Get-FileHash -LiteralPath $targetPath -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($actualHash -ne $expectedHash) {
                throw "Hash mismatch for $relPath ($actualHash != $expectedHash)"
            }
            $verifiedCount++
        }

        $cliExe = Join-Path $bundleRoot 'tikzarium-cli.exe'
        if (-not (Test-Path -LiteralPath $cliExe -PathType Leaf)) {
            throw "Extracted tikzarium-cli.exe not found: $cliExe"
        }
        $cliEnv = @{
            TIKZARIUM_DISABLE_UPDATES = '1'
            TIKZARIUM_NO_NETWORK = '1'
        }
        $docRes = Invoke-ExternalTool -FilePath $cliExe -Arguments @('doctor') -WorkingDirectory $bundleRoot -EnvironmentVariables $cliEnv
        $doctorExit = $docRes.ExitCode
        $doctorStdout = $docRes.Stdout
        $doctorStderr = $docRes.Stderr
    } catch {
        $manifestError = $_.Exception.Message
    } finally {
        if ($createdSandbox -and (Test-Path -LiteralPath $sandboxRoot)) {
            $resolvedSandbox = (Resolve-Path -LiteralPath $sandboxRoot).ProviderPath
            $sandbox = Get-Item -LiteralPath $resolvedSandbox -Force
            if ($resolvedSandbox -ine $sandboxRoot -or
                (Split-Path -LiteralPath $resolvedSandbox).TrimEnd('\') -ine $tempRoot.TrimEnd('\') -or
                ($sandbox.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw "Unexpected W4 sandbox path, refusing cleanup: $resolvedSandbox"
            }
            Remove-Item -LiteralPath $resolvedSandbox -Recurse -Force
        }
    }

    $cleanRemoved = -not (Test-Path -LiteralPath $sandboxRoot)
    $passed = ($null -eq $manifestError) -and $cleanRemoved -and ($doctorExit -eq 0)

    if (-not [string]::IsNullOrWhiteSpace($ReportDir)) {
        $outFull = [IO.Path]::GetFullPath($ReportDir)
        New-Item -ItemType Directory -Path $outFull -Force | Out-Null
        $w4Report = [ordered]@{
            schema = 'tikzarium.tauri.m4.w4_deploy_rollback.v1'
            timestamp = (Get-Date -Format 'o')
            status = if ($passed) { 'PASS_W4_DEPLOY_ROLLBACK' } else { 'FAIL_W4_DEPLOY_ROLLBACK' }
            portable_zip = $zipFull
            manifest_entries_verified = $verifiedCount
            doctor_exit_code = $doctorExit
            rollback_clean_removal = $cleanRemoved
            error = $manifestError
            doctor_stdout_excerpt = if ($doctorStdout.Length -gt 800) { $doctorStdout.Substring(0, 800) } else { $doctorStdout }
            doctor_stderr_excerpt = if ($doctorStderr.Length -gt 800) { $doctorStderr.Substring(0, 800) } else { $doctorStderr }
        }
        Write-Utf8NoBomJson -Path (Join-Path $outFull 'm4-w4-deploy-rollback-report.json') -Data $w4Report
    }

    if (-not $cleanRemoved) {
        throw "Rollback failed: temporary directory still exists: $sandboxRoot"
    }
    if ($null -ne $manifestError) {
        throw "W4DeployRollback failed: $manifestError"
    }
    if ($doctorExit -ne 0) {
        throw "W4DeployRollback tikzarium-cli.exe doctor exited with code $doctorExit"
    }
    Write-Host ("W4_DEPLOY_ROLLBACK_PASS: manifest_verified={0}, doctor_exit={1}, clean_removal={2}" -f $verifiedCount, $doctorExit, $cleanRemoved)
}

$workspaceFull = [IO.Path]::GetFullPath($Workspace)
switch ($Action) {
    'Preflight' { Invoke-M4Preflight -WorkspacePath $workspaceFull -ReportDir $OutDir }
    'AuditPortable' { Invoke-M4AuditPortable -WorkspacePath $workspaceFull -ZipPath $PortableZip -AppPath $AppExe -CliPath $CliExe -Sha $SourceSha -ReportDir $OutDir }
    'W4DeployRollback' { Invoke-M4W4DeployRollback -ZipPath $PortableZip -ReportDir $OutDir }
}
