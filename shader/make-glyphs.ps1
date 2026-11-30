# Renders the matrix preset's glyph atlas: shader/matrix-glyphs.png, 8 x 8 cells of 64 px, white on black.
# Cells 0..55: half-width katakana (U+FF66..U+FF9D), mirrored like in the film; 56..63: digits and a few symbols.
# Windows Terminal hands this image to the shader as `image` (experimental.pixelShaderImagePath).
# Run: powershell -ExecutionPolicy Bypass -File shader\make-glyphs.ps1
Add-Type -AssemblyName System.Drawing
$cell = 64; $n = 8
$bmp = New-Object System.Drawing.Bitmap ($cell * $n), ($cell * $n)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::Black)
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$font = New-Object System.Drawing.Font 'MS Gothic', 46, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
$fmt = New-Object System.Drawing.StringFormat
$fmt.Alignment = 'Center'; $fmt.LineAlignment = 'Center'
$chars = @()
for ($c = 0xFF66; $c -le 0xFF9D; $c++) { $chars += [string][char]$c }
$chars += '0', '1', '2', '5', '7', '9', ':', '='
for ($i = 0; $i -lt 64; $i++) {
  $x = ($i % $n) * $cell; $y = [math]::Floor($i / $n) * $cell
  $state = $g.Save()
  if ($i -lt 56) {                                   # mirror katakana around the cell's centre
    $g.TranslateTransform($x + $cell, $y); $g.ScaleTransform(-1, 1)
  } else { $g.TranslateTransform($x, $y) }
  $rect = New-Object System.Drawing.RectangleF 0, 2, $cell, $cell
  $g.DrawString($chars[$i], $font, [System.Drawing.Brushes]::White, $rect, $fmt)
  $g.Restore($state)
}
$out = Join-Path $PSScriptRoot 'matrix-glyphs.png'
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
"wrote $out"
