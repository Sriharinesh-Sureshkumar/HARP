# Lays photo pieces over each other and saves JPEG copies, using only what Windows includes.
# build_ground.py runs this.
param([string]$Pieces, [string]$Size, [string]$Folder, [string]$Widths)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$wide, $high = $Size.Split('|')
$whole = New-Object System.Drawing.Bitmap ([int]$wide), ([int]$high), ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$canvas = [System.Drawing.Graphics]::FromImage($whole)
foreach ($item in $Pieces.Split('|')) {
    $path, $left, $top = $item.Split('*')
    $piece = [System.Drawing.Image]::FromFile($path)
    $canvas.DrawImage($piece, [int]$left, [int]$top, $piece.Width, $piece.Height)
    $piece.Dispose()
}
$canvas.Dispose()

$jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$settings = New-Object System.Drawing.Imaging.EncoderParameters 1
$settings.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]72)
foreach ($width in $Widths.Split('|')) {
    $wide = [int]$width
    $high = [int]($whole.Height * $wide / $whole.Width)
    $small = New-Object System.Drawing.Bitmap $wide, $high, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $canvas = [System.Drawing.Graphics]::FromImage($small)
    $canvas.InterpolationMode = 'HighQualityBicubic'
    $canvas.PixelOffsetMode = 'HighQuality'
    $canvas.DrawImage($whole, 0, 0, $wide, $high)
    $file = Join-Path $Folder "photo_$wide.jpg"
    $small.Save($file, $jpeg, $settings)
    $canvas.Dispose(); $small.Dispose()
    "photo_$wide.jpg: $wide x $high, $([math]::Round((Get-Item $file).Length / 1000)) kB"
}
$whole.Dispose()
