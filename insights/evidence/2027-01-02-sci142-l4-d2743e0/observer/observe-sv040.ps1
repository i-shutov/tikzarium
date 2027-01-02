param([Parameter(Mandatory)][string]$HarnessSha256, [int]$SessionId = 2)
function Select-Sv040OwnedProcesses {
    param(
        [object[]]$ProcessStarts,
        [int]$LauncherPid,
        [int]$StudioPid,
        [int]$NodePid
    )
    $ownership = @{}
    $studioRootSeen = $false
    $nodeRootSeen = $false
    foreach ($event in ($ProcessStarts | Sort-Object created_utc)) {
        $childId = [int]$event.pid
        $parentId = [int]$event.parent_pid
        $name = [string]$event.name
        # A newer event for a reused PID ends its former relationship.
        if ($ownership.ContainsKey($childId)) { $ownership.Remove($childId) }
        $lineage = $null
        if (!$studioRootSeen -and $StudioPid -gt 0 -and $childId -eq $StudioPid -and
            $parentId -eq $LauncherPid -and $name -ieq 'tikzarium-studio-tauri.exe') {
            $lineage = 'studio'
            $studioRootSeen = $true
        } elseif (!$nodeRootSeen -and $NodePid -gt 0 -and $childId -eq $NodePid -and
            $parentId -eq $LauncherPid -and $name -ieq 'node.exe') {
            $lineage = 'node'
            $nodeRootSeen = $true
        } elseif ($ownership.ContainsKey($parentId)) {
            $lineage = $ownership[$parentId]
        }
        if ($lineage) {
            $ownership[$childId] = $lineage
            [pscustomobject][ordered]@{
                pid = $childId
                parent_pid = $parentId
                name = $name
                created_utc = $event.created_utc
                root = $lineage
            }
        }
    }
}


$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
if ((Get-Process -Id $PID).SessionId -ne 0) { throw 'Expected existing SSH session 0' }
$stage=Join-Path $env:USERPROFILE 'Documents/TikZarium-QA/native-d2743e0-2d98a6e8'
$tag='l4v3-sv040-traced'
$task='TikZarium-QA-native-d2743e0-2d98a6e8-'+$tag
$base=Join-Path $stage ('native-'+$tag)
$archive=Join-Path $stage ('harness-'+$tag+'.zip')
$sha='d2743e0298677745f8f65a0da2a830d44c2aa830'
$exeSha='368106fbf8385d01b994dc019552b6a6b9ac8c7e1e2b18381be62fb1ee3d5c9f'
$port=19547
if ((Get-FileHash -LiteralPath $archive).Hash -ine $HarnessSha256) { throw 'Wrong harness checksum' }
if (Test-Path -LiteralPath $base) { throw 'Refusing to overwrite an existing trace run' }
Expand-Archive -LiteralPath $archive -DestinationPath $base
$launchPath=Join-Path $base 'run-native-sci142-l4-baseline.ps1'
$exe=Join-Path $stage 'candidate-verified/tikzarium-studio-tauri.exe'
$config=Join-Path $env:USERPROFILE 'Documents/TikZarium-QA/Pdf-Selection-067e89d/qa-miktex-config'
$fonts=Join-Path $env:USERPROFILE 'Documents/TikZarium-QA/Pdf-Selection-067e89d/qa-opentype-path.txt'
$traceId='TikZarium-SV040-SSH-'+[Guid]::NewGuid().ToString('N')
$start=[DateTime]::UtcNow
$subscribed=$false
$registered=$false
$done=$false
try {
    Register-WmiEvent -Namespace root\CIMV2 -Query "SELECT * FROM Win32_ProcessStartTrace WHERE SessionID = $SessionId" -SourceIdentifier $traceId | Out-Null
    $subscribed=$true
    $args='-NoProfile -File "{0}" -StudioExe "{1}" -ExpectedSourceSha {2} -ExpectedExeSha256 {3} -MiKTeXConfig "{4}" -FontPathRecord "{5}" -Port {6} -Case SV-040 -ObservedTraceId {7} -ObservedTraceStart {8} -ObserverPid {9}' -f $launchPath,$exe,$sha,$exeSha,$config,$fonts,$port,$traceId,$start.ToString('o'),$PID
    $action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $args
    $identity=New-ScheduledTaskPrincipal -UserId "$env:COMPUTERNAME\Admin" -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $task -Action $action -Principal $identity | Out-Null
    $registered=$true
    Start-ScheduledTask -TaskName $task
    $limit=[DateTime]::UtcNow.AddMinutes(4)
    do {
        Start-Sleep -Milliseconds 750
        $t=Get-ScheduledTask -TaskName $task
        if ($t.State -eq 'Ready') { $done=$true; break }
    } until ([DateTime]::UtcNow -gt $limit)
    if (!$done) { throw 'The scoped native trace launch exceeded four minutes' }
    $i=Get-ScheduledTaskInfo -TaskName $task
    $run=(Get-ChildItem -LiteralPath $base -Directory -Filter 'run-*' | Select-Object -First 1).FullName
    if (!$run) { throw 'The limited Studio task did not leave its run folder' }
    $launch=Get-Content -LiteralPath (Join-Path $run 'launch.json') -Raw -Encoding utf8 | ConvertFrom-Json
    $finished=Get-Content -LiteralPath (Join-Path $run 'observer-probe.json') -Raw -Encoding utf8 | ConvertFrom-Json
    if ($launch.sourceSha -cne $sha -or $launch.exeSha256 -cne $exeSha -or $launch.session -ne $SessionId -or
        $launch.processTraceId -cne $traceId -or $launch.processTraceStartedUtc -cne $start.ToString('o') -or
        $launch.processTraceObserverPid -ne $PID -or $launch.processTraceObserver -cne 'elevated_ssh_session_0') {
        throw 'Studio identity or observer binding did not match'
    }
    Start-Sleep -Milliseconds 750
    $end=[DateTime]::UtcNow
    $starts=@(foreach($entry in @(Get-Event -SourceIdentifier $traceId -ErrorAction SilentlyContinue)) {
        $event=$entry.SourceEventArgs.NewEvent
        if (!$event -or [int]$event.SessionID -ne $SessionId) { continue }
        $when=[DateTime]::FromFileTimeUtc([long]$event.TIME_CREATED)
        if ($when -lt $start -or $when -gt $end) { continue }
        [pscustomobject]@{pid=[int]$event.ProcessID;parent_pid=[int]$event.ParentProcessID;name=[string]$event.ProcessName;created_utc=$when.ToString('o')}
    })
    $events=@(Select-Sv040OwnedProcesses -ProcessStarts $starts -LauncherPid $launch.processTraceLauncherPid -StudioPid $launch.launchPid -NodePid $finished.nodePid)
    $studio=[bool]($events | Where-Object { $_.pid -eq $launch.launchPid -and $_.root -eq 'studio' })
    $node=[bool]($events | Where-Object { $_.pid -eq $finished.nodePid -and $_.root -eq 'node' })
    $xelatex=[bool]($events | Where-Object { $_.root -eq 'studio' -and $_.name -match '^(?:miktex-)?xelatex\.exe$' })
    $driver=[bool]($events | Where-Object { $_.root -eq 'studio' -and $_.name -match '^(?:miktex-)?x?dvipdfmx\.exe$' })
    $gnuplot=[bool]($events | Where-Object { $_.name -match 'gnuplot' })
    $status=if ($gnuplot) { 'FAIL' } elseif ($studio -and $node -and $xelatex -and $driver -and $i.LastTaskResult -eq 0) { 'PASS' } else { 'INCOMPLETE' }
    $trace=[ordered]@{
        schema='SCI142_SV040_OWNED_PROCESS_TRACE_1'; status=$status; trace_id=$traceId
        source_sha=$sha; exe_sha256=$exeSha; session_id=$SessionId
        launcher_pid=$launch.processTraceLauncherPid; studio_pid=$launch.launchPid; node_pid=$finished.nodePid
        observer='elevated_ssh_session_0'; observer_pid=$PID; observer_session_id=0
        window_start_utc=$start.ToString('o'); window_end_utc=$end.ToString('o'); events=$events
        xelatex_seen=$xelatex; pdf_driver_seen=$driver; gnuplot_seen=$gnuplot; studio_root_seen=$studio; node_root_seen=$node
    }
    $utf8=[Text.UTF8Encoding]::new($false)
    [IO.File]::WriteAllText((Join-Path $run 'process-trace.json'),($trace | ConvertTo-Json -Depth 6),$utf8)
    Unregister-ScheduledTask -TaskName $task -Confirm:$false
    $registered=$false
    $cleanup=[ordered]@{task_result=$i.LastTaskResult;port_open=[bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue);task_registered=$false}
    [IO.File]::WriteAllText((Join-Path $run 'cleanup.json'),($cleanup | ConvertTo-Json),$utf8)
    $files=Get-ChildItem -LiteralPath $run | Where-Object { $_.Name -notin 'webview-profile','qa-fonts' }
    Compress-Archive -Path $files.FullName -DestinationPath (Join-Path $base 'proof.zip')
    [ordered]@{build_exit=$i.LastTaskResult;trace=$status;events=$events.Count;zip_sha256=(Get-FileHash -LiteralPath (Join-Path $base 'proof.zip')).Hash.ToLowerInvariant()} | ConvertTo-Json -Compress
} finally {
    if ($subscribed) { Unregister-Event -SourceIdentifier $traceId -ErrorAction SilentlyContinue; Get-Event -SourceIdentifier $traceId -ErrorAction SilentlyContinue | Remove-Event -ErrorAction SilentlyContinue }
    if ($registered) {
        if (!$done) { Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue }
        Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
    }
}
