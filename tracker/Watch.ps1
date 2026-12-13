param([string]$ProfilePath = (Join-Path $env:LOCALAPPDATA 'VTC Dispatch'),[int]$DesktopId=0)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/Jobs.ps1"
Add-Type -AssemblyName System.Net.Http
$mutex = New-Object Threading.Mutex($false,'Local\VTCDispatchDriverTracker')
try { $owned = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
if (!$owned) { return }
try {
    $config = Get-Content -LiteralPath "$ProfilePath/config.json" -Raw | ConvertFrom-Json
    $statePath = Join-Path $ProfilePath 'deliveries.json'
    $state = [pscustomobject]@{ active = $null; queue = @() }
    if (Test-Path -LiteralPath $statePath) { $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json }
    if ($null -eq $state.freeMeters) { $state | Add-Member NoteProperty freeMeters 0 }
    if ($state.active -and $null -eq $state.active.driven) { $state.active | Add-Member NoteProperty driven 0 }
    $previous = $null
    $lastSession = ''
    $lastFlush = [datetime]::UtcNow
    $client = [Net.Http.HttpClient]::new()
    $client.Timeout = [TimeSpan]::FromSeconds(10)
    $protectedToken = ConvertTo-SecureString $config.token
    $credential = New-Object Management.Automation.PSCredential('tracker',$protectedToken)
    $client.DefaultRequestHeaders.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$credential.GetNetworkCredential().Password)
    $endpoint = $config.dashboard.TrimEnd('/') + '/api/tracked'
    $liveUrl = $config.dashboard.TrimEnd('/') + '/api/live'
    $sharing = $liveTask = $null
    $nextLive = [datetime]::MinValue
    $nextSend = [datetime]::MinValue
    $sending = $null
    $pluginStatus = $null
    $nextStatus = $nextCheck = [datetime]::MinValue
    $checkTask = $null
    $connection = 'Checking dashboard'
    if ($DesktopId) {
        [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
        $desktop = Get-Process -Id $DesktopId
        $stop = [Threading.EventWaitHandle]::OpenExisting("Local\NorrFoodStop$DesktopId")
    }
    while ($true) {
        if ($DesktopId -and ($stop.WaitOne(0) -or $desktop.HasExited)) {
            Flush-Distance $state
            Save-TrackerState $state $statePath
            break
        }
        $game = Get-Process -Name eurotrucks2,amtrucks -ErrorAction SilentlyContinue | Select-Object -First 1
        $frame = $null
        if ($game) {
            $map = $view = $null
            try {
                $map = [IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting('Local\SCSTelemetry',[IO.MemoryMappedFiles.MemoryMappedFileRights]::Read)
                $view = $map.CreateViewAccessor(0,4400,[IO.MemoryMappedFiles.MemoryMappedFileAccess]::Read)
                $bytes = New-Object byte[] 4400
                $null = $view.ReadArray(0,$bytes,0,$bytes.Length)
                $revision = [BitConverter]::ToUInt32($bytes,40)
                $currentStatus = if ($revision -eq 12) { "Connected: telemetry revision 12." } else { "Incompatible telemetry revision $revision; revision 12 is required." }
                if ($currentStatus -ne $pluginStatus) {
                    $pluginStatus = $currentStatus
                    [IO.File]::WriteAllText("$ProfilePath/plugin-status.txt","$(Get-Date): $pluginStatus")
                }
                $frame = Read-GameFrame $bytes
                $session = "$($game.Id):$($game.StartTime.Ticks)"
                if ($frame) {
                    if ($lastSession -eq $session) { Update-Distance $state $frame $previous }
                    $lastSession = $session
                    if (Update-Job $state $frame $session) { Save-TrackerState $state $statePath }
                }
            } catch [IO.FileNotFoundException] {
                if ($pluginStatus -ne "Waiting for telemetry") {
                    $pluginStatus = "Waiting for telemetry"
                    [IO.File]::WriteAllText("$ProfilePath/plugin-status.txt","$(Get-Date): $pluginStatus. Check the game SDK prompt and plugin installation.")
                }
            } finally {
                if ($view) { $view.Dispose() }
                if ($map) { $map.Dispose() }
            }
        }
        # Optional presence is independent of the delivery queue. Never replay a position.
        try {
            if ($liveTask -and $liveTask.IsCompleted) {
                try {
                    $liveResponse = $liveTask.GetAwaiter().GetResult()
                    try {
                        $null = $liveResponse.EnsureSuccessStatusCode()
                        $sharing = $liveResponse.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
                        if (!$sharing.enabled) { $nextLive = [datetime]::UtcNow.AddSeconds(30) }
                        elseif (!$sentPosition) { $nextLive = [datetime]::MinValue }
                    } finally { $liveResponse.Dispose() }
                } finally { $liveContent.Dispose(); $liveTask = $null }
            }
            if (!$frame -or $frame.Paused) { $sharing = $null }
            if (!$liveTask -and [datetime]::UtcNow -ge $nextLive) {
                $sample = Get-MapSample $frame $sharing
                if ($null -ne $sample) {
                    $sentPosition = $sample.ContainsKey('x')
                    $liveContent = [Net.Http.StringContent]::new(($sample | ConvertTo-Json -Compress),[Text.Encoding]::UTF8,'application/json')
                    $liveTask = $client.PostAsync($liveUrl,$liveContent)
                    $nextLive = [datetime]::UtcNow.AddSeconds(10)
                }
            }
        } catch {
            $sharing = $null
            $nextLive = [datetime]::UtcNow.AddSeconds(30)
        }
        if ($DesktopId) {
            # Health checks run asynchronously and never enter the delivery queue.
            if ($checkTask -and $checkTask.IsCompleted) {
                try {
                    $health = $checkTask.GetAwaiter().GetResult()
                    $connection = if ($health.IsSuccessStatusCode) { 'Connected' }
                        elseif ([int]$health.StatusCode -eq 401) { 'Pairing expired' }
                        else { "Dashboard HTTP $([int]$health.StatusCode)" }
                    $health.Dispose()
                } catch { $connection = 'Offline - retrying' }
                finally { $checkBody.Dispose(); $checkTask = $null }
            }
            if (!$checkTask -and [datetime]::UtcNow -ge $nextCheck) {
                $checkBody = [Net.Http.StringContent]::new('{}',[Text.Encoding]::UTF8,'application/json')
                $checkTask = $client.PostAsync(($config.dashboard.TrimEnd('/') + '/api/check-tracker'),$checkBody)
                $nextCheck = [datetime]::UtcNow.AddSeconds($(if ($game) { 90 } else { 300 }))
            }
            if ([datetime]::UtcNow -ge $nextStatus) {
                $snapshot = Get-TrackerSnapshot $frame $game $pluginStatus $connection $state.queue.Count $sharing
                [Console]::WriteLine(($snapshot | ConvertTo-Json -Compress))
                $nextStatus = [datetime]::UtcNow.AddSeconds(1)
            }
        }
        $previous = $frame
        if ($state.freeMeters -and (!$frame -or $frame.OnJob -or $frame.Paused -or
            $state.freeMeters -ge 1000 -or ([datetime]::UtcNow - $lastFlush).TotalSeconds -ge 15)) {
            Flush-Distance $state
            Save-TrackerState $state $statePath
            $lastFlush = [datetime]::UtcNow
        }
        if ($sending -and $sending.IsCompleted) {
            try {
                $response = $sending.GetAwaiter().GetResult()
                if ($response.IsSuccessStatusCode) {
                    $connection = 'Connected'
                    $state.queue = @($state.queue | Select-Object -Skip 1)
                    Save-TrackerState $state $statePath
                    $nextSend = [datetime]::MinValue
                } else {
                    $connection = if ([int]$response.StatusCode -eq 401) { 'Pairing expired' } else { "Upload HTTP $([int]$response.StatusCode)" }
                    [IO.File]::WriteAllText("$ProfilePath/upload-status.txt","Upload returned HTTP $([int]$response.StatusCode) at $(Get-Date). Delivery retained.")
                }
                $response.Dispose()
            } catch [Net.Http.HttpRequestException] {
                $connection = 'Offline - retrying'
                # The durable queue will retry when the dashboard is reachable.
            } catch [OperationCanceledException] {
                $connection = 'Timed out - retrying'
            } finally { $content.Dispose(); $sending = $null }
        }
        if (!$sending -and $state.queue.Count -and [datetime]::UtcNow -ge $nextSend) {
            $content = [Net.Http.StringContent]::new(($state.queue[0] | ConvertTo-Json),[Text.Encoding]::UTF8,'application/json')
            $sending = $client.PostAsync($endpoint,$content)
            $nextSend = [datetime]::UtcNow.AddSeconds(15)
        }
        if ($game) { Start-Sleep -Milliseconds 400 } else { Start-Sleep -Seconds 2 }
    }
} finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
