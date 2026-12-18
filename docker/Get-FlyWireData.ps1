$ErrorActionPreference = 'Stop'

$source = 'https://raw.githubusercontent.com/philshiu/Drosophila_brain_model/91bdd1e7dcf193f3e7ca5a8933497fcef63b7960'
$dataDirectory = Join-Path (Split-Path -Parent $PSScriptRoot) 'muxa/Drosophila_brain_model'
$files = @(
    @{
        Name = 'Completeness_783.csv'
        Sha256 = 'bbb847a4cc2caaa7a16349722d220c087317b946d148d4d592d94d250617a311'
        WindowsCheckoutSha256 = '52b0ac6094cd32c546f8d4c341e094376f48f4e791f8db9b166de5dff8199ea4'
    }
    @{
        Name = 'Connectivity_783.parquet'
        Sha256 = 'efeb23fb99098e9c390f6869969b2a121a2ee92c833cfc45ecb2c1d8e1af0347'
    }
)

foreach ($file in $files) {
    $target = Join-Path $dataDirectory $file.Name
    if (Test-Path -LiteralPath $target) {
        $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $target).Hash
        if ($actual -ne $file.Sha256 -and $actual -ne $file.WindowsCheckoutSha256) {
            throw "Unexpected SHA-256 for $target. Move that file aside and run this script again to download FlyWire v783."
        }
        Write-Output "Verified $($file.Name)"
        continue
    }

    $temporary = "$target.$([guid]::NewGuid().ToString('N')).download"
    try {
        Write-Output "Downloading $($file.Name)"
        Invoke-WebRequest -UseBasicParsing -Uri "$source/$($file.Name)" -OutFile $temporary
        $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $temporary).Hash
        if ($actual -ne $file.Sha256) {
            throw "Unexpected SHA-256 for downloaded $($file.Name). Run this script again to retry."
        }
        Move-Item -LiteralPath $temporary -Destination $target
        Write-Output "Verified $($file.Name)"
    } finally {
        if (Test-Path -LiteralPath $temporary) {
            Remove-Item -LiteralPath $temporary
        }
    }
}
