# Interactive Windows 11 Pro x64 (desktop W3) Gate helper for TikZarium Studio (Tauri v2).
# Never modifies registry, UAC, PATH, MiKTeX, FlowBridge, or installs tools/packages.
[CmdletBinding()]
param(
    [ValidateSet('SelfTest', 'PrepareWorkspace', 'CollectEvidence')]
    [string]$Action = 'SelfTest',
    [string]$Workspace = '.',
    [string]$PortableZip = '',
    [string]$SourceSha = '',
    [string]$OutDir = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-W3Spec {
    return [ordered]@{
        schema_prepare = 'tikzarium.tauri.w3.prepare.v1'
        schema_evidence = 'tikzarium.tauri.w3.evidence.v1'
        schema_selftest = 'tikzarium.tauri.w3.selftest.v1'
        dpi_targets = @(
            [ordered]@{ dpi = 96; scale_percent = 100; file = 'dpi-96.png' },
            [ordered]@{ dpi = 120; scale_percent = 125; file = 'dpi-120.png' },
            [ordered]@{ dpi = 192; scale_percent = 200; file = 'dpi-192.png' }
        )
        png_files = @(
            'dpi-96.png',
            'dpi-120.png',
            'dpi-192.png',
            'tools-and-f1.png'
        )
        mandatory_files = @(
            'dpi-96.png',
            'dpi-120.png',
            'dpi-192.png',
            'tools-and-f1.png',
            'exported.pdf',
            'saved-source.tex',
            'w3-operator-checklist.json'
        )
        checklist_booleans = @(
            'all_steps_confirmed',
            'dpi_96_confirmed',
            'dpi_120_confirmed',
            'dpi_192_confirmed',
            'route_open_edit_undo_save_build_f1_export_reopen_confirmed',
            'six_tools_confirmed'
        )
        fixtures = @(
            [ordered]@{
                id = 'windows-cyrillic'
                rel = 'examples\windows-cyrillic.tex'
                dest = 'windows-cyrillic.tex'
            },
            [ordered]@{
                id = 'surface-gaussian'
                rel = 'roadmap\AI_TIKZ_SKILLS_2026-11-10\examples\surface-gaussian.tex'
                dest = 'surface-gaussian.tex'
            }
        )
    }
}

function Test-ValidSourceSha {
    param([AllowEmptyString()][string]$Sha)
    if ([string]::IsNullOrWhiteSpace($Sha)) { return $false }
    return ($Sha -cmatch '^[0-9a-f]{40}$')
}

function Get-JsonProperty {
    param(
        $Object,
        [Parameter(Mandatory)][string]$Name
    )
    if ($null -eq $Object) { return $null }
    $prop = $Object.PSObject.Properties[$Name]
    if ($null -eq $prop) { return $null }
    return $prop.Value
}

function Decode-StrictUtf8 {
    param([byte[]]$Bytes)
    $decoder = New-Object System.Text.UTF8Encoding -ArgumentList $false, $true
    return $decoder.GetString($Bytes)
}

function Write-Utf8NoBomText {
    param(
        [Parameter(Mandatory)][string]$Path,
        [AllowEmptyString()][string]$Content
    )
    $parent = Split-Path -Parent $Path
    if (-not [string]::IsNullOrWhiteSpace($parent)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    $utf8NoBom = New-Object System.Text.UTF8Encoding -ArgumentList $false
    [IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Write-Utf8NoBomJson {
    param(
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)]$Data
    )
    $json = $Data | ConvertTo-Json -Depth 10
    Write-Utf8NoBomText -Path $Path -Content ($json + "`n")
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

function Resolve-ContainedPath {
    param(
        [Parameter(Mandatory)][string]$RootDir,
        [Parameter(Mandatory)][string]$RelativePath,
        [switch]$AllowRoot
    )
    if ([string]::IsNullOrWhiteSpace($RelativePath)) {
        if ($AllowRoot) { return [IO.Path]::GetFullPath($RootDir) }
        throw 'Empty relative path is not allowed'
    }
    if ($RelativePath.IndexOf([char]0) -ge 0) {
        throw "Relative path contains NUL byte: $RelativePath"
    }
    $normalizedRel = $RelativePath.Replace('/', '\')
    if ($normalizedRel.StartsWith('\') -or $normalizedRel.Contains(':') -or [IO.Path]::IsPathRooted($normalizedRel)) {
        throw "Rooted or drive-qualified path escapes root: $RelativePath"
    }
    foreach ($segment in ($normalizedRel -split '\\')) {
        if ($segment -eq '..') {
            throw "Parent traversal segment '..' escapes root: $RelativePath"
        }
    }
    $rootFull = [IO.Path]::GetFullPath($RootDir).TrimEnd('\')
    $rootPrefix = $rootFull + '\'
    $candidate = [IO.Path]::GetFullPath((Join-Path $rootFull $normalizedRel))
    if ($AllowRoot -and $candidate.Equals($rootFull, [StringComparison]::OrdinalIgnoreCase)) {
        return $candidate
    }
    if (-not $candidate.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Resolved path escapes root '$rootFull': $RelativePath -> $candidate"
    }
    return $candidate
}

function Get-SystemDpiInfo {
    $dpi = 0
    $method = ''
    try {
        if (-not ('TikZariumWin32Dpi' -as [type])) {
            Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class TikZariumWin32Dpi {
    [DllImport("user32.dll")]
    public static extern uint GetDpiForSystem();
}
'@
        }
        $sysDpi = [TikZariumWin32Dpi]::GetDpiForSystem()
        if ($sysDpi -gt 0) {
            $dpi = [int]$sysDpi
            $method = 'user32.GetDpiForSystem'
        }
    } catch {
        $dpi = 0
    }

    if ($dpi -le 0) {
        Add-Type -AssemblyName System.Drawing
        $gfx = [System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero)
        try {
            $dpi = [int][Math]::Round($gfx.DpiX)
            $method = 'System.Drawing.Graphics.DpiX'
        } finally {
            $gfx.Dispose()
        }
    }

    return [ordered]@{
        dpi = $dpi
        scale_percent = [int][Math]::Round(($dpi / 96.0) * 100.0)
        method = $method
    }
}

function Test-PngBytes {
    param([byte[]]$Bytes)
    if ($null -eq $Bytes -or $Bytes.Length -lt 24) {
        return [ordered]@{
            valid = $false
            byte_length = if ($null -eq $Bytes) { 0 } else { $Bytes.Length }
            width = 0
            height = 0
            error = 'PNG file shorter than 24 bytes'
        }
    }
    $magic = [byte[]]@(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
    for ($i = 0; $i -lt 8; $i++) {
        if ($Bytes[$i] -ne $magic[$i]) {
            return [ordered]@{
                valid = $false
                byte_length = $Bytes.Length
                width = 0
                height = 0
                error = 'Invalid PNG 8-byte signature'
            }
        }
    }
    $ihdrLen = ([int64]$Bytes[8] * 16777216) + ([int64]$Bytes[9] * 65536) + ([int64]$Bytes[10] * 256) + [int64]$Bytes[11]
    $ihdrTag = [System.Text.Encoding]::ASCII.GetString($Bytes, 12, 4)
    if ($ihdrTag -cne 'IHDR' -or $ihdrLen -ne 13) {
        return [ordered]@{
            valid = $false
            byte_length = $Bytes.Length
            width = 0
            height = 0
            error = "Invalid PNG IHDR header (tag='$ihdrTag', len=$ihdrLen)"
        }
    }
    $width = ([int64]$Bytes[16] * 16777216) + ([int64]$Bytes[17] * 65536) + ([int64]$Bytes[18] * 256) + [int64]$Bytes[19]
    $height = ([int64]$Bytes[20] * 16777216) + ([int64]$Bytes[21] * 65536) + ([int64]$Bytes[22] * 256) + [int64]$Bytes[23]
    if ($width -le 0 -or $height -le 0) {
        return [ordered]@{
            valid = $false
            byte_length = $Bytes.Length
            width = $width
            height = $height
            error = "Invalid PNG IHDR dimensions: ${width}x${height}"
        }
    }
    return [ordered]@{
        valid = $true
        byte_length = $Bytes.Length
        width = $width
        height = $height
        error = $null
    }
}

function Invoke-W3PdfAudit {
    param(
        [Parameter(Mandatory)][string]$PdfPath,
        [Parameter(Mandatory)][AllowEmptyCollection()][System.Collections.Generic.List[string]]$Failures
    )
    $result = [ordered]@{
        exists = (Test-Path -LiteralPath $PdfPath -PathType Leaf)
        byte_length = 0
        pdf_header = $false
        pdfinfo_path = $null
        pdfinfo_exit_code = $null
        pages = $null
        pdffonts_path = $null
        pdffonts_exit_code = $null
        font_rows_total = 0
        font_rows_valid = 0
        all_fonts_embedded_and_unicode = $false
        pdftotext_path = $null
        pdftotext_exit_code = $null
        utf8_valid = $false
        cyrillic_present = $false
        passed = $false
    }
    if (-not $result.exists) {
        if (-not $Failures.Contains('missing_file:exported.pdf')) {
            [void]$Failures.Add('missing_file:exported.pdf')
        }
        return $result
    }
    $bytes = [IO.File]::ReadAllBytes($PdfPath)
    $result.byte_length = $bytes.Length
    $result.pdf_header = ($bytes.Length -ge 100 -and [System.Text.Encoding]::ASCII.GetString($bytes, 0, 5) -ceq '%PDF-')
    if (-not $result.pdf_header) {
        [void]$Failures.Add('pdf_invalid_header_or_too_small:exported.pdf')
    }

    $pdfinfoExe = Find-GateTool -Name 'pdfinfo' -CheckPopplerPortable
    $pdffontsExe = Find-GateTool -Name 'pdffonts' -CheckPopplerPortable
    $pdftotextExe = Find-GateTool -Name 'pdftotext' -CheckPopplerPortable
    $result.pdfinfo_path = $pdfinfoExe
    $result.pdffonts_path = $pdffontsExe
    $result.pdftotext_path = $pdftotextExe

    if ($null -eq $pdfinfoExe) {
        [void]$Failures.Add('missing_tool:pdfinfo')
    } else {
        $infoRun = Invoke-ExternalTool -FilePath $pdfinfoExe -Arguments @($PdfPath)
        $result.pdfinfo_exit_code = $infoRun.ExitCode
        if ($infoRun.ExitCode -ne 0) {
            [void]$Failures.Add("pdfinfo_failed:exit_$($infoRun.ExitCode)")
        } elseif ($infoRun.Stdout -match '(?m)^Pages:\s+(\d+)\s*$') {
            $pages = [int]$matches[1]
            $result.pages = $pages
            if ($pages -lt 1) {
                [void]$Failures.Add("pdfinfo_pages_lt_1:$pages")
            }
        } else {
            [void]$Failures.Add('pdfinfo_missing_pages_line')
        }
    }

    if ($null -eq $pdffontsExe) {
        [void]$Failures.Add('missing_tool:pdffonts')
    } else {
        $fontsRun = Invoke-ExternalTool -FilePath $pdffontsExe -Arguments @($PdfPath)
        $result.pdffonts_exit_code = $fontsRun.ExitCode
        if ($fontsRun.ExitCode -ne 0) {
            [void]$Failures.Add("pdffonts_failed:exit_$($fontsRun.ExitCode)")
        } else {
            $totalRows = 0
            $validRows = 0
            $parseErrors = 0
            foreach ($line in ($fontsRun.Stdout -split '\r?\n')) {
                if ([string]::IsNullOrWhiteSpace($line)) { continue }
                if ($line -match '^\s*name\s+type\s+encoding\s+emb\s+sub\s+uni\s+object ID\s*$') { continue }
                if ($line -match '^\s*-+(?:\s+-+)+\s*$') { continue }
                if ($line -match '\s+(yes|no)\s+(yes|no)\s+(yes|no)\s+\d+\s+\d+\s*$') {
                    $totalRows++
                    $emb = $matches[1]
                    $uni = $matches[3]
                    if ($emb -ceq 'yes' -and $uni -ceq 'yes') {
                        $validRows++
                    }
                } else {
                    $parseErrors++
                }
            }
            $result.font_rows_total = $totalRows
            $result.font_rows_valid = $validRows
            $result.all_fonts_embedded_and_unicode = ($totalRows -ge 1 -and $validRows -eq $totalRows -and $parseErrors -eq 0)
            if ($totalRows -lt 1) {
                [void]$Failures.Add('pdffonts_zero_font_rows')
            } elseif ($validRows -ne $totalRows) {
                [void]$Failures.Add("pdffonts_unembedded_or_no_unicode:valid=$validRows/total=$totalRows")
            }
            if ($parseErrors -gt 0) {
                [void]$Failures.Add("pdffonts_unrecognized_rows:$parseErrors")
            }
        }
    }

    if ($null -eq $pdftotextExe) {
        [void]$Failures.Add('missing_tool:pdftotext')
    } else {
        $tempTxt = Join-Path ([IO.Path]::GetTempPath()) ('tikzarium-w3-pdftotext-' + [Guid]::NewGuid().ToString('N').Substring(0, 8) + '.txt')
        try {
            $txtRun = Invoke-ExternalTool -FilePath $pdftotextExe -Arguments @('-enc', 'UTF-8', $PdfPath, $tempTxt)
            $result.pdftotext_exit_code = $txtRun.ExitCode
            if ($txtRun.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $tempTxt -PathType Leaf)) {
                [void]$Failures.Add("pdftotext_failed:exit_$($txtRun.ExitCode)")
            } else {
                try {
                    $decoded = Decode-StrictUtf8 -Bytes ([IO.File]::ReadAllBytes($tempTxt))
                    $result.utf8_valid = $true
                    $hasCyrillic = ($decoded.Trim().Length -gt 0) -and ($decoded -cmatch '[А-Яа-яЁё]')
                    $result.cyrillic_present = $hasCyrillic
                    if (-not $hasCyrillic) {
                        [void]$Failures.Add('pdftotext_missing_cyrillic_text')
                    }
                } catch {
                    $result.utf8_valid = $false
                    [void]$Failures.Add("pdftotext_invalid_utf8:$($_.Exception.Message)")
                }
            }
        } finally {
            if (Test-Path -LiteralPath $tempTxt) {
                Remove-Item -LiteralPath $tempTxt -Force -ErrorAction SilentlyContinue
            }
        }
    }

    $result.passed = (
        $result.pdf_header -and
        ($null -ne $result.pages -and $result.pages -ge 1) -and
        $result.all_fonts_embedded_and_unicode -and
        $result.utf8_valid -and
        $result.cyrillic_present
    )
    return $result
}

function Invoke-W3PrepareWorkspace {
    param(
        [Parameter(Mandatory)][string]$WorkspacePath,
        [string]$ZipPath,
        [string]$Sha,
        [string]$TargetDir
    )
    $spec = Get-W3Spec
    if ([string]::IsNullOrWhiteSpace($ZipPath)) {
        throw 'PrepareWorkspace requires -PortableZip'
    }
    if (-not (Test-ValidSourceSha -Sha $Sha)) {
        throw "PrepareWorkspace requires exact 40-char lowercase hex -SourceSha, got: '$Sha'"
    }
    if ([string]::IsNullOrWhiteSpace($TargetDir)) {
        throw 'PrepareWorkspace requires -OutDir'
    }

    $zipFull = [IO.Path]::GetFullPath($ZipPath)
    if (-not (Test-Path -LiteralPath $zipFull -PathType Leaf)) {
        throw "Portable ZIP not found: $zipFull"
    }

    $outFull = [IO.Path]::GetFullPath($TargetDir)
    $appRoot = Join-Path $outFull 'app'
    $fixturesDir = Join-Path $outFull 'fixtures'
    $evidenceDir = Join-Path $outFull 'evidence'

    New-Item -ItemType Directory -Path $outFull -Force | Out-Null
    if (Test-Path -LiteralPath $appRoot) {
        Remove-Item -LiteralPath $appRoot -Recurse -Force
    }
    New-Item -ItemType Directory -Path $appRoot -Force | Out-Null

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $extractedCount = 0
    $zip = [System.IO.Compression.ZipFile]::OpenRead($zipFull)
    try {
        foreach ($entry in $zip.Entries) {
            $rawName = $entry.FullName
            $isDir = $rawName.EndsWith('/') -or $rawName.EndsWith('\')
            $trimmedRel = $rawName.TrimEnd('/', '\')
            if ($isDir) {
                $dirPath = Resolve-ContainedPath -RootDir $appRoot -RelativePath $trimmedRel -AllowRoot
                New-Item -ItemType Directory -Path $dirPath -Force | Out-Null
                continue
            }
            $destPath = Resolve-ContainedPath -RootDir $appRoot -RelativePath $rawName
            $destParent = Split-Path -Parent $destPath
            if (-not [string]::IsNullOrWhiteSpace($destParent)) {
                New-Item -ItemType Directory -Path $destParent -Force | Out-Null
            }
            $srcStream = $entry.Open()
            try {
                $dstStream = [IO.File]::Open($destPath, [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::None)
                try {
                    $srcStream.CopyTo($dstStream)
                } finally {
                    $dstStream.Dispose()
                }
            } finally {
                $srcStream.Dispose()
            }
            $extractedCount++
        }
    } finally {
        $zip.Dispose()
    }

    $candidateRoots = @(
        (Join-Path $appRoot 'Tikzarium-Studio-Tauri'),
        $appRoot
    )
    $bundleRoot = $null
    foreach ($cand in $candidateRoots) {
        $candProv = Join-Path $cand 'PROVENANCE.json'
        $candMan = Join-Path $cand 'MANIFEST.sha256'
        if ((Test-Path -LiteralPath $candProv -PathType Leaf) -and (Test-Path -LiteralPath $candMan -PathType Leaf)) {
            $bundleRoot = [IO.Path]::GetFullPath($cand)
            break
        }
    }
    if ($null -eq $bundleRoot) {
        throw "Extracted ZIP under '$appRoot' is missing PROVENANCE.json and MANIFEST.sha256"
    }

    $provPath = Join-Path $bundleRoot 'PROVENANCE.json'
    $provJson = Decode-StrictUtf8 -Bytes ([IO.File]::ReadAllBytes($provPath))
    $prov = $provJson | ConvertFrom-Json
    $provSha = [string](Get-JsonProperty -Object $prov -Name 'source_sha')
    $provWebView = [string](Get-JsonProperty -Object $prov -Name 'webview_install_mode')
    $provTexBundled = Get-JsonProperty -Object $prov -Name 'tex_or_fonts_bundled'
    if ($provSha -cne $Sha) {
        throw "PROVENANCE.json source_sha mismatch: expected '$Sha', got '$provSha'"
    }
    if ($provWebView -cne 'skip') {
        throw "PROVENANCE.json webview_install_mode must be 'skip', got '$provWebView'"
    }
    if (-not ($provTexBundled -is [bool]) -or $provTexBundled) {
        throw "PROVENANCE.json tex_or_fonts_bundled must be false, got '$provTexBundled'"
    }

    $manifestPath = Join-Path $bundleRoot 'MANIFEST.sha256'
    $manifestText = Decode-StrictUtf8 -Bytes ([IO.File]::ReadAllBytes($manifestPath))
    $manifestLines = @($manifestText -split '\r?\n' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    if ($manifestLines.Count -eq 0) {
        throw "MANIFEST.sha256 is empty: $manifestPath"
    }
    $verifiedEntries = 0
    foreach ($line in $manifestLines) {
        if ($line -cnotmatch '^([0-9a-f]{64})  (.+)$') {
            throw "Malformed MANIFEST.sha256 line: $line"
        }
        $expectedHash = $matches[1]
        $memberRel = $matches[2]
        $memberInBundle = Resolve-ContainedPath -RootDir $bundleRoot -RelativePath $memberRel
        $relFromApp = if ($bundleRoot.Equals($appRoot, [StringComparison]::OrdinalIgnoreCase)) {
            $memberRel
        } else {
            Join-Path (Split-Path -Leaf $bundleRoot) $memberRel
        }
        [void](Resolve-ContainedPath -RootDir $appRoot -RelativePath $relFromApp)
        if (-not (Test-Path -LiteralPath $memberInBundle -PathType Leaf)) {
            throw "MANIFEST.sha256 member missing after extraction: $memberInBundle"
        }
        $actualHash = (Get-FileHash -LiteralPath $memberInBundle -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -cne $expectedHash) {
            throw "MANIFEST.sha256 hash mismatch for '$memberRel': actual=$actualHash expected=$expectedHash"
        }
        $verifiedEntries++
    }

    New-Item -ItemType Directory -Path $fixturesDir -Force | Out-Null
    $copiedFixtures = @()
    foreach ($fx in $spec.fixtures) {
        $srcFx = Join-Path $WorkspacePath $fx.rel
        if (-not (Test-Path -LiteralPath $srcFx -PathType Leaf)) {
            throw "Canonical fixture not found: $srcFx"
        }
        $dstFx = Join-Path $fixturesDir $fx.dest
        Copy-Item -LiteralPath $srcFx -Destination $dstFx -Force
        $copiedFixtures += [ordered]@{
            id = $fx.id
            source = $srcFx
            dest = $dstFx
            sha256 = (Get-FileHash -LiteralPath $dstFx -Algorithm SHA256).Hash.ToLowerInvariant()
        }
    }

    # Copy minimal courses-tikz corpus into w3-rdp\fixtures\courses-tikz so portable app discovers samples regardless of cwd.
    $srcCorpusDir = Join-Path $WorkspacePath 'fixtures\courses-tikz'
    if (Test-Path -LiteralPath (Join-Path $srcCorpusDir 'registry.json') -PathType Leaf) {
        $dstCorpusDir = Join-Path $fixturesDir 'courses-tikz'
        if (Test-Path -LiteralPath $dstCorpusDir) {
            Remove-Item -LiteralPath $dstCorpusDir -Recurse -Force
        }
        Copy-Item -LiteralPath $srcCorpusDir -Destination $dstCorpusDir -Recurse -Force
    }

    New-Item -ItemType Directory -Path $evidenceDir -Force | Out-Null
    $dpiInfo = Get-SystemDpiInfo

    $checklistPath = Join-Path $outFull 'w3-operator-checklist.json'
    $checklistTemplate = [ordered]@{
        source_sha = $Sha
        all_steps_confirmed = $false
        dpi_96_confirmed = $false
        dpi_120_confirmed = $false
        dpi_192_confirmed = $false
        route_open_edit_undo_save_build_f1_export_reopen_confirmed = $false
        six_tools_confirmed = $false
        operator = ''
        notes = 'Japanese/CJK IME excluded by owner decision 2026-12-23'
    }
    Write-Utf8NoBomJson -Path $checklistPath -Data $checklistTemplate

    $exePath = Join-Path $bundleRoot 'tikzarium-studio-tauri.exe'
    $instructionsPath = Join-Path $outFull 'W3_INSTRUCTIONS_RU.md'
    $instructionsTemplate = @'
# Инструкция оператора для физической приёмки W3 (Windows 11 Pro x64)

- Целевой Git SHA (`SourceSha`): `__SOURCE_SHA__`
- Распакованное приложение: `__EXE_PATH__`
- Каталог фикстур: `__FIXTURES_DIR__`
- Каталог артефактов (evidence): `__EVIDENCE_DIR__`
- Определённый сейчас системный DPI при подготовке: `__DPI__` DPI (`__SCALE_PERCENT__%`, источник: `__DPI_METHOD__`)

## 1. Проверка масштабирования DPI (100% / 125% / 200%)

Поочерёдно проверьте окно приложения на физической/RDP-сессии Windows 11 Pro x64 при трёх системных масштабах экрана и сохраните скриншоты в `__EVIDENCE_DIR__`:

1. `100%` (`96 DPI`) -> `__EVIDENCE_DIR__\dpi-96.png`
2. `125%` (`120 DPI`) -> `__EVIDENCE_DIR__\dpi-120.png`
3. `200%` (`192 DPI`) -> `__EVIDENCE_DIR__\dpi-192.png`

Убедитесь, что шрифты редактора, панель инструментов, инспектор, предпросмотр PDF и диалоги не обрезаются и не расплываются.

## 2. Проверка ввода кириллицы / латиницы и отката Undo

Японский / CJK IME исключён из обязательных ворот `W3` решением владельца (`2026-12-23`).

1. Откройте `__FIXTURES_DIR__\windows-cyrillic.tex` в приложении.
2. Поставьте курсор в комментарий или `node`, введите кириллический и латинский фрагмент (например, `Точка test`) и проверьте отсутствие дублирования символов и перескоков курсора.
3. Нажмите `Ctrl+Z` (`Undo`) и убедитесь, что правка корректно откатилась.

## 3. Полный интерактивный маршрут и 6 инструментов

Пройдите полный сквозной маршрут без пропусков на доверенном файле `__FIXTURES_DIR__\windows-cyrillic.tex` (и проверьте 3D/график на `__FIXTURES_DIR__\surface-gaussian.tex`):

`Open -> Edit -> Undo -> Save -> Build -> current PDF -> F1 -> Export -> Reopen + 6 tools`

1. **Open**: откройте `__FIXTURES_DIR__\windows-cyrillic.tex`.
2. **Edit & Undo**: внесите правку в код (сохранив кириллический текст), проверьте откат через `Undo` (`Ctrl+Z`), затем восстановите/внесите финальную проверяемую правку.
3. **Save**: сохраните исходник и сохраните копию итогового `.tex` в `__EVIDENCE_DIR__\saved-source.tex`.
4. **Build -> current PDF**: выполните сборку PDF, убедитесь, что предпросмотр показывает актуальную ревизию (без маркера stale).
5. **F1 + 6 tools**: откройте справку `F1` и последовательно проверьте все 6 инструментов редактора/панели. Сделайте скриншот интерфейса с активными инструментами и справкой `F1`:
   `__EVIDENCE_DIR__\tools-and-f1.png`
6. **Export**: экспортируйте актуальный PDF в:
   `__EVIDENCE_DIR__\exported.pdf`
7. **Reopen**: закройте и заново откройте сохранённый `.tex` файл, убедившись, что кодировка UTF-8, кириллица и содержимое сохранены без искажений.

## 4. Заполнение чек-листа и сбор доказательств

1. Заполните шаблон `__CHECKLIST_PATH__`:
   - Проверьте точное совпадение `source_sha` (`__SOURCE_SHA__`);
   - Установите все поля `*_confirmed` и `all_steps_confirmed` в `true` только после фактического прохождения каждого шага;
   - Укажите `operator` и при необходимости `notes`.
2. Сохраните заполненный чек-лист в:
   `__EVIDENCE_DIR__\w3-operator-checklist.json`
3. Запустите строгую проверку и упаковку отчёта:
   `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\workstation\windows10\Invoke-TikZarium-Tauri-W3-Interactive.ps1 -Action CollectEvidence -OutDir "__OUT_DIR__" -SourceSha "__SOURCE_SHA__"`
'@
    $replacements = [ordered]@{
        '__SOURCE_SHA__' = $Sha
        '__EXE_PATH__' = $exePath
        '__FIXTURES_DIR__' = $fixturesDir
        '__EVIDENCE_DIR__' = $evidenceDir
        '__DPI__' = [string]$dpiInfo.dpi
        '__SCALE_PERCENT__' = [string]$dpiInfo.scale_percent
        '__DPI_METHOD__' = [string]$dpiInfo.method
        '__CHECKLIST_PATH__' = $checklistPath
        '__OUT_DIR__' = $outFull
    }
    $instructions = $instructionsTemplate
    foreach ($kv in $replacements.GetEnumerator()) {
        $instructions = $instructions.Replace($kv.Key, $kv.Value)
    }
    Write-Utf8NoBomText -Path $instructionsPath -Content ($instructions.TrimEnd() + "`n")

    $prepareReport = [ordered]@{
        schema = $spec.schema_prepare
        timestamp = (Get-Date -Format 'o')
        status = 'PASS_W3_WORKSPACE_PREPARED'
        portable_zip = $zipFull
        source_sha = $Sha
        out_dir = $outFull
        app_root = $appRoot
        bundle_root = $bundleRoot
        extracted_files = $extractedCount
        manifest_entries_verified = $verifiedEntries
        fixtures = $copiedFixtures
        evidence_dir = $evidenceDir
        system_dpi = $dpiInfo
        checklist_template = $checklistPath
        instructions_path = $instructionsPath
    }
    Write-Utf8NoBomJson -Path (Join-Path $outFull 'w3-prepare-report.json') -Data $prepareReport
    Write-Host ("PASS_W3_WORKSPACE_PREPARED: out_dir={0}, verified_manifest_entries={1}, system_dpi={2} ({3}%)" -f $outFull, $verifiedEntries, $dpiInfo.dpi, $dpiInfo.scale_percent)
}

function Invoke-W3CollectEvidence {
    param(
        [string]$TargetDir,
        [string]$Sha,
        [switch]$NoExit
    )
    $spec = Get-W3Spec
    if ([string]::IsNullOrWhiteSpace($TargetDir)) {
        throw 'CollectEvidence requires -OutDir'
    }
    if (-not (Test-ValidSourceSha -Sha $Sha)) {
        throw "CollectEvidence requires exact 40-char lowercase hex -SourceSha, got: '$Sha'"
    }

    $outFull = [IO.Path]::GetFullPath($TargetDir)
    New-Item -ItemType Directory -Path $outFull -Force | Out-Null
    $evidenceDir = Join-Path $outFull 'evidence'
    $failures = New-Object 'System.Collections.Generic.List[string]'

    if (-not (Test-Path -LiteralPath $evidenceDir -PathType Container)) {
        [void]$failures.Add("missing_evidence_dir:$evidenceDir")
    }

    $mandatoryStatus = [ordered]@{}
    $manifestEntries = New-Object 'System.Collections.Generic.List[string]'
    $sortedMandatory = @($spec.mandatory_files | Sort-Object)
    foreach ($fileName in $sortedMandatory) {
        $filePath = Join-Path $evidenceDir $fileName
        $exists = (Test-Path -LiteralPath $filePath -PathType Leaf)
        $size = 0
        $hash = $null
        if (-not $exists) {
            [void]$failures.Add("missing_file:$fileName")
        } else {
            $item = Get-Item -LiteralPath $filePath
            $size = [int64]$item.Length
            if ($size -le 0) {
                [void]$failures.Add("empty_file:$fileName")
            } else {
                $hash = (Get-FileHash -LiteralPath $filePath -Algorithm SHA256).Hash.ToLowerInvariant()
                [void]$manifestEntries.Add(("{0}  evidence/{1}" -f $hash, $fileName))
            }
        }
        $mandatoryStatus[$fileName] = [ordered]@{
            exists = $exists
            byte_length = $size
            sha256 = $hash
        }
    }

    $pngChecks = [ordered]@{}
    foreach ($pngName in $spec.png_files) {
        $pngPath = Join-Path $evidenceDir $pngName
        if (-not (Test-Path -LiteralPath $pngPath -PathType Leaf)) {
            $pngChecks[$pngName] = [ordered]@{ valid = $false; error = 'missing_file' }
            continue
        }
        $pngRes = Test-PngBytes -Bytes ([IO.File]::ReadAllBytes($pngPath))
        $pngChecks[$pngName] = $pngRes
        if (-not $pngRes.valid) {
            [void]$failures.Add("invalid_png:${pngName}:$($pngRes.error)")
        }
    }

    $savedTexPath = Join-Path $evidenceDir 'saved-source.tex'
    $savedTexCheck = [ordered]@{ exists = $false; utf8_valid = $false; non_empty = $false }
    if (Test-Path -LiteralPath $savedTexPath -PathType Leaf) {
        $savedTexCheck.exists = $true
        try {
            $texText = Decode-StrictUtf8 -Bytes ([IO.File]::ReadAllBytes($savedTexPath))
            $savedTexCheck.utf8_valid = $true
            $savedTexCheck.non_empty = -not [string]::IsNullOrWhiteSpace($texText)
            if (-not $savedTexCheck.non_empty) {
                [void]$failures.Add('empty_tex_content:saved-source.tex')
            }
        } catch {
            [void]$failures.Add("invalid_utf8:saved-source.tex:$($_.Exception.Message)")
        }
    }

    $pdfAudit = Invoke-W3PdfAudit -PdfPath (Join-Path $evidenceDir 'exported.pdf') -Failures $failures

    $checklistPath = Join-Path $evidenceDir 'w3-operator-checklist.json'
    $checklistAudit = [ordered]@{
        exists = (Test-Path -LiteralPath $checklistPath -PathType Leaf)
        valid_json = $false
        source_sha_matches = $false
        all_booleans_true = $false
        operator = $null
        booleans = [ordered]@{}
    }
    if ($checklistAudit.exists) {
        try {
            $clText = Decode-StrictUtf8 -Bytes ([IO.File]::ReadAllBytes($checklistPath))
            $clObj = $clText | ConvertFrom-Json
            $checklistAudit.valid_json = $true
            $clSha = [string](Get-JsonProperty -Object $clObj -Name 'source_sha')
            $checklistAudit.source_sha_matches = ($clSha -ceq $Sha)
            if (-not $checklistAudit.source_sha_matches) {
                [void]$failures.Add("checklist_source_sha_mismatch:expected=$Sha,got=$clSha")
            }
            $checklistAudit.operator = [string](Get-JsonProperty -Object $clObj -Name 'operator')
            $allBoolTrue = $true
            foreach ($boolKey in $spec.checklist_booleans) {
                $val = Get-JsonProperty -Object $clObj -Name $boolKey
                $isTrue = ($val -is [bool]) -and ($val -eq $true)
                $checklistAudit.booleans[$boolKey] = $isTrue
                if (-not $isTrue) {
                    $allBoolTrue = $false
                    [void]$failures.Add("checklist_not_confirmed:$boolKey")
                }
            }
            $checklistAudit.all_booleans_true = $allBoolTrue
        } catch {
            [void]$failures.Add("checklist_invalid_json:$($_.Exception.Message)")
        }
    }

    $manifestOutPath = Join-Path $outFull 'W3_MANIFEST.sha256'
    $manifestBody = if ($manifestEntries.Count -gt 0) { ($manifestEntries.ToArray() -join "`n") + "`n" } else { '' }
    Write-Utf8NoBomText -Path $manifestOutPath -Content $manifestBody

    $passed = ($failures.Count -eq 0)
    $status = if ($passed) { 'PASS_W3_EVIDENCE_COLLECTED' } else { 'INCOMPLETE_W3_EVIDENCE' }
    $exitCode = if ($passed) { 0 } else { 1 }

    $reportPath = Join-Path $outFull 'w3-evidence-report.json'
    $report = [ordered]@{
        schema = $spec.schema_evidence
        timestamp = (Get-Date -Format 'o')
        status = $status
        exit_code = $exitCode
        source_sha = $Sha
        out_dir = $outFull
        evidence_dir = $evidenceDir
        manifest_path = $manifestOutPath
        system_dpi = (Get-SystemDpiInfo)
        mandatory_files = $mandatoryStatus
        png_checks = $pngChecks
        saved_source_check = $savedTexCheck
        pdf_audit = $pdfAudit
        checklist_audit = $checklistAudit
        failures = @($failures.ToArray())
    }
    Write-Utf8NoBomJson -Path $reportPath -Data $report

    $resultObj = [pscustomobject]@{
        exit_code = $exitCode
        report = $report
        report_path = $reportPath
    }
    if ($NoExit) {
        return $resultObj
    }

    Write-Host ("{0}: failures={1}, report={2}" -f $status, $failures.Count, $reportPath)
    exit $exitCode
}

function Invoke-W3SelfTest {
    param([string]$TargetDir = '')

    $spec = Get-W3Spec
    if ($spec.dpi_targets.Count -ne 3) {
        throw 'SelfTest failed: expected exactly 3 DPI targets'
    }
    $expectedDpiMap = @{ 96 = 100; 120 = 125; 192 = 200 }
    foreach ($entry in $spec.dpi_targets) {
        if (-not $expectedDpiMap.ContainsKey($entry.dpi) -or $expectedDpiMap[$entry.dpi] -ne $entry.scale_percent) {
            throw "SelfTest failed: unexpected DPI mapping for $($entry.dpi)"
        }
    }
    if ($spec.mandatory_files.Count -ne 7) {
        throw 'SelfTest failed: expected 7 mandatory evidence filenames (Japanese IME excluded 2026-12-23)'
    }

    $cyrillicWord = ([char[]]@(0x0422, 0x043E, 0x0447, 0x043A, 0x0430)) -join ''
    if ($cyrillicWord -cnotmatch '[А-Яа-яЁё]' -or 'ABC123' -cmatch '[А-Яа-яЁё]') {
        throw 'SelfTest failed: Cyrillic regex check failed (verify UTF-8 BOM)'
    }

    if ((Test-ValidSourceSha -Sha ('a' * 40)) -ne $true -or (Test-ValidSourceSha -Sha ('A' * 40)) -ne $false) {
        throw 'SelfTest failed: lowercase SHA-1 validator failed'
    }

    $dpiInfo = Get-SystemDpiInfo
    if ($dpiInfo.dpi -le 0) {
        throw "SelfTest failed: invalid system DPI $($dpiInfo.dpi)"
    }

    $validPng = [byte[]]@(
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01
    )
    $pngOk = Test-PngBytes -Bytes $validPng
    if (-not $pngOk.valid -or $pngOk.width -ne 1 -or $pngOk.height -ne 1) {
        throw 'SelfTest failed: valid PNG signature/IHDR check failed'
    }
    $zeroPng = $validPng.Clone()
    $zeroPng[19] = 0
    if ((Test-PngBytes -Bytes $zeroPng).valid) {
        throw 'SelfTest failed: 0x1 PNG wrongly accepted'
    }

    $escapeBlocked = $false
    try {
        [void](Resolve-ContainedPath -RootDir ([IO.Path]::GetTempPath()) -RelativePath '..\escape.txt')
    } catch {
        $escapeBlocked = $true
    }
    if (-not $escapeBlocked) {
        throw 'SelfTest failed: path traversal was not blocked'
    }

    $tempDir = Join-Path ([IO.Path]::GetTempPath()) ('tikzarium-w3-selftest-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    $collectOutcome = $null
    try {
        New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
        $dummySha = '0' * 40
        $collectOutcome = Invoke-W3CollectEvidence -TargetDir $tempDir -Sha $dummySha -NoExit
        if ($collectOutcome.exit_code -ne 1) {
            throw "SelfTest failed: CollectEvidence on empty dir returned exit_code=$($collectOutcome.exit_code), expected 1"
        }
        if ($collectOutcome.report.status -cne 'INCOMPLETE_W3_EVIDENCE') {
            throw "SelfTest failed: CollectEvidence status='$($collectOutcome.report.status)', expected 'INCOMPLETE_W3_EVIDENCE'"
        }
        if ($collectOutcome.report.failures.Count -lt $spec.mandatory_files.Count) {
            throw 'SelfTest failed: CollectEvidence did not report all missing mandatory files'
        }
        $emptyFailures = New-Object 'System.Collections.Generic.List[string]'
        $missingPdfAudit = Invoke-W3PdfAudit -PdfPath (Join-Path $tempDir 'missing-exported.pdf') -Failures $emptyFailures
        if ($missingPdfAudit.exists -or $emptyFailures.Count -ne 1 -or $emptyFailures[0] -cne 'missing_file:exported.pdf') {
            throw "SelfTest failed: Invoke-W3PdfAudit did not handle empty Failures list cleanly (count=$($emptyFailures.Count))"
        }
        [void](Invoke-W3PdfAudit -PdfPath (Join-Path $tempDir 'missing-exported.pdf') -Failures $emptyFailures)
        if ($emptyFailures.Count -ne 1) {
            throw "SelfTest failed: Invoke-W3PdfAudit duplicated missing_file:exported.pdf (count=$($emptyFailures.Count))"
        }
    } finally {
        if (Test-Path -LiteralPath $tempDir) {
            Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($TargetDir)) {
        $outFull = [IO.Path]::GetFullPath($TargetDir)
        New-Item -ItemType Directory -Path $outFull -Force | Out-Null
        $selfReport = [ordered]@{
            schema = $spec.schema_selftest
            timestamp = (Get-Date -Format 'o')
            status = 'PASS_W3_SELFTEST'
            dpi_targets = $spec.dpi_targets
            mandatory_files = $spec.mandatory_files
            system_dpi = $dpiInfo
            empty_dir_fail_closed = [ordered]@{
                status = $collectOutcome.report.status
                exit_code = $collectOutcome.exit_code
                failure_count = $collectOutcome.report.failures.Count
            }
        }
        Write-Utf8NoBomJson -Path (Join-Path $outFull 'w3-selftest-report.json') -Data $selfReport
    }

    Write-Host 'PASS_W3_SELFTEST'
    exit 0
}

$workspaceFull = [IO.Path]::GetFullPath($Workspace)
switch ($Action) {
    'SelfTest' { Invoke-W3SelfTest -TargetDir $OutDir }
    'PrepareWorkspace' { Invoke-W3PrepareWorkspace -WorkspacePath $workspaceFull -ZipPath $PortableZip -Sha $SourceSha -TargetDir $OutDir }
    'CollectEvidence' { Invoke-W3CollectEvidence -TargetDir $OutDir -Sha $SourceSha }
}
