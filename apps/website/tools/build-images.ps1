# Builds the optimised web images used by the Waslny Orders landing page
# from the official artwork that already ships with the Flutter app.
#
#   source logo  : apps/mobile/assets/icon/app_icon.png
#   source hero  : apps/mobile/assets/images/waslny_hero.png
#
# Run from anywhere:  powershell -ExecutionPolicy Bypass -File tools\build-images.ps1
# Requires Windows PowerShell 5.1+ (System.Drawing / GDI+). No third party tools.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$websiteRoot = Split-Path -Parent $PSScriptRoot
$repoRoot    = (Resolve-Path (Join-Path $websiteRoot '..\..')).Path
$srcIcon     = Join-Path $repoRoot 'apps\mobile\assets\icon\app_icon.png'
$srcHero     = Join-Path $repoRoot 'apps\mobile\assets\images\waslny_hero.png'
$outDir      = Join-Path $websiteRoot 'assets\img'

if (-not (Test-Path $srcIcon)) { throw "Missing source icon: $srcIcon" }
if (-not (Test-Path $srcHero)) { throw "Missing source hero: $srcHero" }
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
  Where-Object { $_.MimeType -eq 'image/jpeg' }

function Set-HighQuality([System.Drawing.Graphics]$g) {
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.InterpolationMode  = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode      = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode    = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingMode    = [System.Drawing.Drawing2D.CompositingMode]::SourceOver
}

function Save-Jpeg([System.Drawing.Bitmap]$bmp, [string]$path, [int]$quality) {
  $params = [System.Drawing.Imaging.EncoderParameters]::new(1)
  $params.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new(
    [System.Drawing.Imaging.Encoder]::Quality, [long]$quality)
  $bmp.Save($path, $jpegCodec, $params)
}

# Resize an image to an exact width, keeping the aspect ratio.
function Export-Resize([string]$src, [string]$dst, [int]$width, [int]$quality) {
  $input = [System.Drawing.Bitmap]::new($src)
  try {
    $height = [int][Math]::Round($input.Height * $width / $input.Width)
    $output = [System.Drawing.Bitmap]::new($width, $height,
      [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    try {
      $g = [System.Drawing.Graphics]::FromImage($output)
      try {
        Set-HighQuality $g
        $g.DrawImage($input, 0, 0, $width, $height)
      } finally { $g.Dispose() }
      Save-Jpeg $output $dst $quality
    } finally { $output.Dispose() }
  } finally { $input.Dispose() }
  Write-Host ("  {0}  ({1} KB)" -f (Split-Path $dst -Leaf),
    [Math]::Round((Get-Item $dst).Length / 1KB))
}

# Resize preserving alpha (used for logos / icons).
function Export-Png([string]$src, [string]$dst, [int]$size) {
  $input = [System.Drawing.Bitmap]::new($src)
  try {
    $ratio = [Math]::Min($size / $input.Width, $size / $input.Height)
    $w = [int][Math]::Round($input.Width * $ratio)
    $h = [int][Math]::Round($input.Height * $ratio)
    $output = [System.Drawing.Bitmap]::new($w, $h,
      [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
      $g = [System.Drawing.Graphics]::FromImage($output)
      try {
        Set-HighQuality $g
        $g.Clear([System.Drawing.Color]::Transparent)
        $g.DrawImage($input, 0, 0, $w, $h)
      } finally { $g.Dispose() }
      $output.Save($dst, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $output.Dispose() }
  } finally { $input.Dispose() }
  Write-Host ("  {0}  ({1} KB)" -f (Split-Path $dst -Leaf),
    [Math]::Round((Get-Item $dst).Length / 1KB))
}

# Center-crop (with an optional vertical anchor 0..1) then scale to an exact frame.
function Export-Crop([string]$src, [string]$dst, [int]$targetW, [int]$targetH,
                     [double]$anchorY, [int]$quality) {
  $input = [System.Drawing.Bitmap]::new($src)
  try {
    $ratio = [Math]::Max($targetW / $input.Width, $targetH / $input.Height)
    $sampleW = [int][Math]::Round($targetW / $ratio)
    $sampleH = [int][Math]::Round($targetH / $ratio)
    $x = [int][Math]::Round(($input.Width - $sampleW) / 2)
    $y = [int][Math]::Round(($input.Height - $sampleH) * $anchorY)
    if ($x -lt 0) { $x = 0 }
    if ($y -lt 0) { $y = 0 }

    $output = [System.Drawing.Bitmap]::new($targetW, $targetH,
      [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    try {
      $g = [System.Drawing.Graphics]::FromImage($output)
      try {
        Set-HighQuality $g
        $dest = [System.Drawing.Rectangle]::new(0, 0, $targetW, $targetH)
        $srcRect = [System.Drawing.Rectangle]::new($x, $y, $sampleW, $sampleH)
        $g.DrawImage($input, $dest, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
      } finally { $g.Dispose() }
      Save-Jpeg $output $dst $quality
    } finally { $output.Dispose() }
  } finally { $input.Dispose() }
  Write-Host ("  {0}  ({1} KB)" -f (Split-Path $dst -Leaf),
    [Math]::Round((Get-Item $dst).Length / 1KB))
}

# Minimal ICO container wrapping PNG images (supported by every modern browser).
function Export-Ico([string[]]$pngPaths, [string]$dst) {
  $ms = [System.IO.MemoryStream]::new()
  $bw = [System.IO.BinaryWriter]::new($ms)
  try {
    $bw.Write([uint16]0)          # reserved
    $bw.Write([uint16]1)          # type: icon
    $bw.Write([uint16]$pngPaths.Count)
    $offset = 6 + (16 * $pngPaths.Count)
    $blobs = @()
    foreach ($p in $pngPaths) {
      $bytes = [System.IO.File]::ReadAllBytes($p)
      $bmp = [System.Drawing.Bitmap]::new($p)
      $w = $bmp.Width; $h = $bmp.Height
      $bmp.Dispose()
      $bw.Write([byte]($(if ($w -ge 256) { 0 } else { $w })))
      $bw.Write([byte]($(if ($h -ge 256) { 0 } else { $h })))
      $bw.Write([byte]0)          # palette
      $bw.Write([byte]0)          # reserved
      $bw.Write([uint16]1)        # color planes
      $bw.Write([uint16]32)       # bits per pixel
      $bw.Write([uint32]$bytes.Length)
      $bw.Write([uint32]$offset)
      $offset += $bytes.Length
      $blobs += ,$bytes
    }
    foreach ($b in $blobs) { $bw.Write($b) }
    [System.IO.File]::WriteAllBytes($dst, $ms.ToArray())
  } finally {
    $bw.Dispose(); $ms.Dispose()
  }
  Write-Host ("  {0}  ({1} KB)" -f (Split-Path $dst -Leaf),
    [Math]::Round((Get-Item $dst).Length / 1KB))
}

Write-Host 'Building hero images...'
Export-Resize $srcHero (Join-Path $outDir 'hero-480.jpg')  480 76
Export-Resize $srcHero (Join-Path $outDir 'hero-916.jpg')  916 80
Export-Crop   $srcHero (Join-Path $outDir 'og-image.jpg') 1200 630 0.46 82

Write-Host 'Building logo & icons...'
Export-Png $srcIcon (Join-Path $outDir 'logo.png')        160
Export-Png $srcIcon (Join-Path $outDir 'apple-touch.png') 180
Export-Png $srcIcon (Join-Path $outDir 'icon-192.png')    192
Export-Png $srcIcon (Join-Path $outDir 'icon-512.png')    512
Export-Png $srcIcon (Join-Path $outDir 'favicon-32.png')   32

Write-Host 'Building favicon.ico...'
$tmp32 = Join-Path $outDir 'favicon-32.png'
$tmp16 = Join-Path $env:TEMP 'waslny-favicon-16.png'
Export-Png $srcIcon $tmp16 16
Export-Ico @($tmp16, $tmp32) (Join-Path $outDir 'favicon.ico')
Remove-Item $tmp16 -Force

Write-Host 'Done.'
