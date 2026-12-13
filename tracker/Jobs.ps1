# RenCloud revision 12 shared-memory ABI. The delivery flag toggles on each delivery,
# including true -> false. A cancelled/disappeared job is never a delivery.
function Read-GameFrame([byte[]]$bytes) {
    if (!$bytes[0] -or [BitConverter]::ToUInt32($bytes,40) -ne 12) { return }
    function Read-Name([int]$index) {
        [Text.Encoding]::UTF8.GetString($bytes,2300 + $index * 64,64).Split([char]0)[0]
    }
    [pscustomobject]@{
        X = [BitConverter]::ToDouble($bytes,2200)
        Z = [BitConverter]::ToDouble($bytes,2216)
        Heading = [BitConverter]::ToDouble($bytes,2224)
        Speed = [Math]::Abs([double][BitConverter]::ToSingle($bytes,948)) * 3.6
        OnJob = [bool]$bytes[4300]
        Paused = [bool]$bytes[4]
        Odometer = [BitConverter]::ToSingle($bytes,1056)
        Delivered = [bool]$bytes[4303]
        Cancelled = [bool]$bytes[4302]
        Started = [BitConverter]::ToUInt32($bytes,444)
        Game = [BitConverter]::ToUInt32($bytes,52)
        Km = [BitConverter]::ToSingle($bytes,1460)
        Cargo = Read-Name 5
        Origin = Read-Name 11
        Destination = Read-Name 7
    }
}

function Get-TrackerSnapshot($frame,$game,$plugin,$connection,$queued,$sharing) {
    $playing = $null -ne $frame -and $frame.Game -in 1,2
    $sim = if (!$playing) { '' } elseif ($frame.Game -eq 1) { 'ETS2' } else { 'ATS' }
    $status = if (!$game) { 'Waiting for ETS2 or ATS' }
        elseif (!$playing) { if ($plugin -like 'Incompatible*') { 'Update telemetry plugin' } else { 'Waiting for game telemetry' } }
        elseif ($frame.Paused) { 'Paused' }
        elseif ($frame.OnJob) { 'Delivering' } else { 'Free roaming' }
    $record = @{
        game=$sim; status=$status; connection=$connection; queued=[int]$queued
        map=[bool]$sharing.enabled; route=''; cargo=''; speed=0
    }
    if ($playing) {
        if ($frame.Speed -ge 0 -and $frame.Speed -le 500) { $record.speed = [int]$frame.Speed }
        if ($frame.OnJob) {
            $record.route = "$($frame.Origin) to $($frame.Destination)"
            $record.cargo = $frame.Cargo
        }
    }
    return $record
}

function Get-MapSample($frame,$sharing) {
    if (!$frame -or $frame.Paused -or $frame.Game -notin 1,2 -or (!$frame.X -and !$frame.Z)) { return }
    if (!$sharing.enabled -or !$sharing.key) { return @{} }
    $gameName = if ($frame.Game -eq 1) { 'ETS2' } else { 'ATS' }
    $sample = @{ key=$sharing.key; game=$gameName; x=$frame.X; z=$frame.Z; heading=$frame.Heading; onJob=$frame.OnJob }
    if ($sharing.speed) { $sample.speed = [Math]::Round($frame.Speed) }
    if ($sharing.cargo -and $frame.OnJob) { $sample.cargo = $frame.Cargo }
    return $sample
}

function Update-Distance($state,$frame,$previous) {
    if (!$previous -or $frame.Paused -or $previous.Paused -or $frame.Game -ne $previous.Game) { return }
    # Subtract rounded readings to retain fractional kilometres across samples.
    $meters = [Math]::Round(1000.0 * $frame.Odometer) - [Math]::Round(1000.0 * $previous.Odometer)
    if (!($meters -gt 0 -and $meters -le 2000) -or $previous.Odometer -lt 0) { return }
    if ($previous.OnJob) {
        # Completed jobs use the simulator's final distance. Keep a fallback for cancellations.
        if ($state.active) { $state.active.driven += $meters }
    } else {
        $state.freeMeters += $meters
    }
}

function Flush-Distance($state) {
    if (!$state.freeMeters) { return }
    $state.queue = @($state.queue) + [pscustomobject]@{
        event = [guid]::NewGuid().ToString()
        kind = 'distance'
        km = $state.freeMeters / 1000.0
    }
    $state.freeMeters = 0
}

function Update-Job($state,$frame,[string]$session) {
    $changed = $false
    $active = $state.active
    if ($active -and $active.session -ne $session) {
        $state.active = $active = $null
        $changed = $true
    }
    if ($active -and $active.cancelled -ne $frame.Cancelled) {
        if ($active.driven) { $state.freeMeters += $active.driven }
        $state.active = $active = $null
        $changed = $true
    }
    if ($active -and $active.delivered -ne $frame.Delivered) {
        if ($frame.Km -ge 0.0005 -and ![float]::IsInfinity($frame.Km)) {
            $state.queue = @($state.queue) + [pscustomobject]@{
                event = $active.event; origin = $active.origin; destination = $active.destination
                cargo = $active.cargo; km = [Math]::Round([double]$frame.Km,3,[MidpointRounding]::AwayFromZero)
            }
        }
        $state.active = $active = $null
        $changed = $true
    }
    if ($frame.OnJob -and $frame.Origin -and $frame.Destination -and $frame.Cargo) {
        $key = "$($frame.Game)|$($frame.Started)|$($frame.Origin)|$($frame.Destination)|$($frame.Cargo)"
        if (!$active -or $active.key -ne $key) {
            $state.active = [pscustomobject]@{
                driven = 0
                event = [guid]::NewGuid().ToString()
                session = $session; key = $key; delivered = $frame.Delivered; cancelled = $frame.Cancelled
                origin = $frame.Origin; destination = $frame.Destination; cargo = $frame.Cargo
            }
            $changed = $true
        }
    }
    return $changed
}

function Save-TrackerState($state,[string]$path) {
    $temp = "$path.new"
    [IO.File]::WriteAllText($temp,($state | ConvertTo-Json -Depth 5))
    if ([IO.File]::Exists($path)) { [IO.File]::Replace($temp,$path,"$path.bak") }
    else { [IO.File]::Move($temp,$path) }
}
