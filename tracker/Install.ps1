param([string]$Dashboard,[string[]]$GameDirectory)
$ErrorActionPreference = 'Stop'
$setupMode = $Dashboard -eq 'DesktopSetup'
if (!$setupMode) {
    Write-Host 'This optional tracker starts at Windows sign-in and uploads routes, cargo and distances including single-player and free driving. Offline records retry automatically.'
    Write-Host 'https://norrfood-express.com/legal#tracker'
    if ((Read-Host 'Install tracker? Type YES to continue') -ne 'YES') { return }
}
if ($setupMode) {
    $Dashboard = [Console]::ReadLine()
    $key = [Console]::ReadLine()
    $custom = [Console]::ReadLine()
    if ($custom) { $GameDirectory = @($custom) }
    if (Get-Process -Name eurotrucks2,amtrucks -ErrorAction SilentlyContinue) { throw 'Close ETS2 and ATS before installing.' }
}
$profileDir = Join-Path $env:LOCALAPPDATA 'VTC Dispatch'
$desktopExe = Join-Path $profileDir 'NorrFoodTracker.exe'
if (Get-Process -Name NorrFoodTracker -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $desktopExe }) {
    throw 'Choose Exit tracker in the notification area before updating.'
}
$keep = $setupMode -and $Dashboard -eq 'KeepPairing'
if ($keep) {
    if (!(Test-Path -LiteralPath "$profileDir/config.json")) { throw 'Pairing missing. Enter a new code.' }
} else {
    if (!$Dashboard) { $Dashboard = Read-Host 'Dashboard URL (example: https://vtc.example.com)' }
    $uri = [uri]$Dashboard
    if (!$uri.IsAbsoluteUri -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or
        ($uri.Scheme -ne 'https' -and !($uri.Scheme -eq 'http' -and $uri.IsLoopback))) {
        throw 'Use an HTTPS dashboard URL (or HTTP on localhost).'
    }

    if ($setupMode) {
        try {
            $check = Invoke-RestMethod "$Dashboard/api/check-tracker" -Method Post -ContentType 'application/json' -Body '{}' -Headers @{Authorization="Bearer $key"} -TimeoutSec 12 -MaximumRedirection 0
            if (!$check.ok) { throw 'Invalid response' }
        } catch { throw 'Could not verify pairing. Check your connection and copy the latest pairing code.' }
        $token = ConvertTo-SecureString $key -AsPlainText -Force
    }
    if (!$GameDirectory) {
        $steam = (Get-ItemProperty 'HKCU:/Software/Valve/Steam' -ErrorAction SilentlyContinue).SteamPath
        if ($steam) {
            $roots = @($steam)
            $vdf = Join-Path $steam 'steamapps/libraryfolders.vdf'
            if (Test-Path $vdf) {
                $roots += [regex]::Matches([IO.File]::ReadAllText($vdf),'"path"\s+"([^"]+)"') | ForEach-Object { $_.Groups[1].Value.Replace('\\','\') }
            }
            $GameDirectory = @(foreach ($root in ($roots | Select-Object -Unique)) {
                foreach ($title in 'Euro Truck Simulator 2','American Truck Simulator') {
                    $folder = Join-Path $root "steamapps/common/$title"
                    if (Test-Path "$folder/bin/win_x64") { $folder }
                }
            })
        }
    }
    if (!$GameDirectory) { throw 'No game found. Select your Euro Truck Simulator 2 or American Truck Simulator folder.' }
    $release = 'https://github.com/RenCloud/scs-sdk-plugin/releases/download/V.1.12.1/release_v_1_12_1.zip'
    foreach ($folder in $GameDirectory) {
        $bin = Join-Path $folder 'bin/win_x64'
        if (!(Test-Path "$bin/eurotrucks2.exe") -and !(Test-Path "$bin/amtrucks.exe")) { throw "No supported game executable in $bin" }
        $plugins = Join-Path $bin 'plugins'
        $dll = Join-Path $plugins 'scs-telemetry.dll'
        if (Test-Path $dll) {
            Write-Host "Keeping existing telemetry plugin in $plugins (revision 12 required)."
            continue
        }
        $zip = [IO.Path]::GetTempFileName()
        try {
            Invoke-WebRequest $release -UseBasicParsing -OutFile $zip
            if ((Get-FileHash $zip).Hash -ne '3679EC81407DE0EBFB45241E496E2AD31E30A6E409EF0246FC86195BFEE9C9A5') {
                throw 'Unexpected release checksum; no plugin was installed.'
            }
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $archive = [IO.Compression.ZipFile]::OpenRead($zip)
            try {
                $entry = $archive.GetEntry('release_v_1_12_1/Win64/scs-telemetry.dll')
                $null = [IO.Directory]::CreateDirectory($plugins)
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$dll)
            } finally { $archive.Dispose() }
        } finally { Remove-Item -LiteralPath $zip }
    }
    $null = [IO.Directory]::CreateDirectory($profileDir)
    if (Test-Path "$profileDir/deliveries.json") {
        $old = Get-Content "$profileDir/deliveries.json" -Raw | ConvertFrom-Json
        if ($old.queue.Count -or $old.active -or $old.freeMeters) { throw 'Finish the current job and let queued deliveries upload before pairing again.' }
    }
    if (!$setupMode) { $token = Read-Host 'Paste your dashboard tracker token' -AsSecureString }
    if (!$token.Length) { throw 'A tracker token is required.' }
}
$watch = Join-Path $profileDir 'Watch.ps1'
Copy-Item "$PSScriptRoot/NorrFoodTracker.exe" -Destination $desktopExe -Force
# Only replace the legacy watcher belonging to this installation.
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.TrimEnd().EndsWith("-File `"$watch`"",[StringComparison]::OrdinalIgnoreCase)
} | ForEach-Object {
    $legacy = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
    if ($legacy) {
        Stop-Process -InputObject $legacy -ErrorAction Stop
        if (!$legacy.WaitForExit(5000)) { throw 'Previous tracker is still running. Restart Windows and retry setup.' }
    }
}
Copy-Item "$PSScriptRoot/Jobs.ps1","$PSScriptRoot/Watch.ps1" -Destination $profileDir -Force
if (!$keep) {
    @{ dashboard = $Dashboard.TrimEnd('/'); token = ConvertFrom-SecureString $token } |
        ConvertTo-Json | Set-Content "$profileDir/config.json" -Encoding UTF8
    if (Test-Path -LiteralPath "$profileDir/desktop.json") { Remove-Item -LiteralPath "$profileDir/desktop.json" }
}
$linkPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'VTC Dispatch Tracker.lnk'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($linkPath)
$link.TargetPath = $desktopExe
$link.WorkingDirectory = $profileDir
$link.Arguments = '--tray'
$link.WindowStyle = 1
$link.Save()
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'NorrFood Express Tracker.lnk'))
$shortcut.TargetPath = $desktopExe
$shortcut.WorkingDirectory = $profileDir
$shortcut.Save()
Start-Process -FilePath $desktopExe -WorkingDirectory $profileDir -WindowStyle Normal
Write-Host 'Tracker paired. Restart the game and accept its SDK plugin prompt. The dashboard can stay closed.'
