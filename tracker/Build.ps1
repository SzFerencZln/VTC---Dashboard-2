$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $compiler = Join-Path $env:SystemRoot 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $null = New-Item -ItemType Directory -Force ../dist/tracker
    & $compiler /nologo /target:winexe /win32icon:truck.ico /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll /out:../dist/tracker/NorrFoodTracker.exe Desktop.cs Presence.cs
    if ($LASTEXITCODE) { throw 'Desktop compilation failed.' }
    & $compiler /nologo /target:winexe /win32icon:truck.ico /out:../public/NorrFoodSetup.exe /resource:Install.ps1 /resource:Watch.ps1 /resource:Jobs.ps1 /resource:../dist/tracker/NorrFoodTracker.exe,NorrFoodTracker.exe Setup.cs
    if ($LASTEXITCODE) { throw 'Tracker setup compilation failed.' }
    Compress-Archive -Path Jobs.ps1,Watch.ps1,Install.ps1,README.md,../dist/tracker/NorrFoodTracker.exe -DestinationPath ../public/tracker.zip -Force
    $release = @{
        version = [Diagnostics.FileVersionInfo]::GetVersionInfo((Resolve-Path ../dist/tracker/NorrFoodTracker.exe).Path).FileVersion
        sha256 = (Get-FileHash ../public/NorrFoodSetup.exe).Hash
    }
    $release | ConvertTo-Json | Set-Content ../public/tracker-release.json -Encoding Ascii
} finally { Pop-Location }
