param([string]$SigningThumbprint)
$ErrorActionPreference = 'Stop'
$certificate = $null
if ($PSBoundParameters.ContainsKey('SigningThumbprint')) {
    if ($SigningThumbprint -notmatch '^[a-fA-F0-9]{40}$') { throw 'Invalid signing certificate thumbprint.' }
    $certificate = Get-ChildItem Cert:\CurrentUser\My,Cert:\LocalMachine\My -CodeSigningCert |
        Where-Object { $_.Thumbprint -eq $SigningThumbprint -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) } |
        Select-Object -First 1
    if (!$certificate) { throw 'No usable code signing certificate found.' }
} else {
    Write-Warning 'Unsigned build. For signed releases pass -SigningThumbprint with a trusted code signing certificate.'
}
function Set-ReleaseSignature([string]$Path) {
    if (!$certificate) { return }
    $result = Set-AuthenticodeSignature -FilePath $Path -Certificate $certificate -HashAlgorithm SHA256 -TimestampServer 'http://timestamp.digicert.com'
    if ($result.Status -ne 'Valid' -or !$result.TimeStamperCertificate) { throw "Signing or timestamp failed for $Path. $($result.StatusMessage)" }
}
Push-Location $PSScriptRoot
try {
    $compiler = Join-Path $env:SystemRoot 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    $null = New-Item -ItemType Directory -Force ../dist/tracker
    & $compiler /nologo /target:winexe /win32icon:truck.ico /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll /out:../dist/tracker/NorrFoodTracker.exe Desktop.cs Presence.cs
    if ($LASTEXITCODE) { throw 'Desktop compilation failed.' }
    Set-ReleaseSignature ../dist/tracker/NorrFoodTracker.exe
    & $compiler /nologo /target:winexe /win32icon:truck.ico /out:../public/NorrFoodSetup.exe /resource:Install.ps1 /resource:Watch.ps1 /resource:Jobs.ps1 /resource:../dist/tracker/NorrFoodTracker.exe,NorrFoodTracker.exe Setup.cs
    if ($LASTEXITCODE) { throw 'Tracker setup compilation failed.' }
    Set-ReleaseSignature ../public/NorrFoodSetup.exe
    Compress-Archive -Path Jobs.ps1,Watch.ps1,Install.ps1,README.md,../dist/tracker/NorrFoodTracker.exe -DestinationPath ../public/tracker.zip -Force
    $release = @{
        version = [Diagnostics.FileVersionInfo]::GetVersionInfo((Resolve-Path ../dist/tracker/NorrFoodTracker.exe).Path).FileVersion
        sha256 = (Get-FileHash ../public/NorrFoodSetup.exe).Hash
    }
    $release | ConvertTo-Json | Set-Content ../public/tracker-release.json -Encoding Ascii
} finally { Pop-Location }
