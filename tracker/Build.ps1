$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $compiler = Join-Path $env:SystemRoot 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    & $compiler /nologo /target:winexe /out:../public/NorrFoodSetup.exe /resource:Install.ps1 /resource:Watch.ps1 /resource:Jobs.ps1 Setup.cs
    if ($LASTEXITCODE) { throw 'Tracker setup compilation failed.' }
} finally { Pop-Location }
