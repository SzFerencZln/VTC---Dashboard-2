# A byte-level replay of the revision-12 shared-memory interface. No game,
# tracker token, startup entry, or network access required.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/Jobs.ps1"
function Assert-Equal($actual,$expected) {
    if ($actual -ne $expected) { throw "Expected [$expected], got [$actual]" }
}
$state = [pscustomobject]@{ active = $null; queue = @() }
$bytes = New-Object byte[] 4400
$bytes[0] = 1
[BitConverter]::GetBytes([uint32]12).CopyTo($bytes,40)
[BitConverter]::GetBytes([uint32]1).CopyTo($bytes,52)
[Text.Encoding]::UTF8.GetBytes('Steel coils').CopyTo($bytes,2620)
[Text.Encoding]::UTF8.GetBytes('Linz').CopyTo($bytes,2748)
[Text.Encoding]::UTF8.GetBytes('Kiel').CopyTo($bytes,3004)
[BitConverter]::GetBytes([single]1000.4).CopyTo($bytes,1460)
function Step { $null = Update-Job $state (Read-GameFrame $bytes) 'ets2:1' }

$bytes[4300] = 1
Step
$bytes[4300] = 0
$bytes[4303] = 1
Step
Step
Assert-Equal $state.queue.Count 1
Assert-Equal $state.queue[0].km 1000.4
Assert-Equal $state.queue[0].origin Kiel
Assert-Equal $state.queue[0].destination Linz
Assert-Equal $state.queue[0].cargo 'Steel coils'
$bytes[4300] = 1
Step
$bytes[4300] = 0
$bytes[4302] = 1
Step
Assert-Equal $state.queue.Count 1
$bytes[4300] = 1
Step
$bytes[4300] = 0
$bytes[4303] = 0
Step
Assert-Equal $state.queue.Count 2
if ($state.queue[1].event -eq $state.queue[0].event) { throw 'Consecutive deliveries must have different IDs' }
$path = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
try {
    Save-TrackerState $state $path
    Save-TrackerState $state $path
    $restored = Get-Content $path -Raw | ConvertFrom-Json
    Assert-Equal $restored.queue[1].event $state.queue[1].event
} finally {
    Remove-Item -LiteralPath $path,"$path.bak" -ErrorAction SilentlyContinue
}
Write-Host 'PASS: delivery on both toggle edges, cancelled job, repeat frame, event identity, durable queue.'
$state = [pscustomobject]@{active=$null;queue=@();freeMeters=0}
function Drive([single]$reading) {
    [BitConverter]::GetBytes($reading).CopyTo($bytes,1056)
    $frame = Read-GameFrame $bytes
    Update-Distance $state $frame $script:previous
    $script:previous = $frame
    Step
}
Drive 500
Drive 500.625
Drive 501.25
Drive 9000
Drive 200
Assert-Equal $state.freeMeters 1250
$bytes[4300] = 1
Drive 200
Drive 201
$bytes[4300] = 0
$bytes[4303] = 1
Drive 201
Assert-Equal $state.freeMeters 1250
Flush-Distance $state
Assert-Equal $state.queue.Count 2
Assert-Equal $state.queue[1].km 1.25
Write-Host 'PASS: free driving, odometer jumps, delivery exclusion and fractional distance.'
