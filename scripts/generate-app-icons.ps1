# Run from any directory on Windows to rebuild the Home Screen icons.
Add-Type -AssemblyName System.Drawing
$projectPath = Split-Path -Parent $PSScriptRoot
$iconPath = Join-Path $projectPath 'icons'
New-Item -ItemType Directory -Path $iconPath -Force | Out-Null
$logo = [System.Drawing.Image]::FromFile((Join-Path $projectPath 'sansmainLogo-W.png'))

try {
    foreach ($icon in @(
        @{ Name = 'icon-192.png'; Size = 192 },
        @{ Name = 'icon-512.png'; Size = 512 },
        @{ Name = 'icon-maskable-512.png'; Size = 512 },
        @{ Name = 'apple-touch-icon.png'; Size = 180 }
    )) {
        $size = $icon.Size
        $bitmap = [System.Drawing.Bitmap]::new($size, $size)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $bounds = [System.Drawing.Rectangle]::new(0, 0, $size, $size)
        $background = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
            $bounds, [System.Drawing.ColorTranslator]::FromHtml('#163d60'),
            [System.Drawing.ColorTranslator]::FromHtml('#05162b'), 60
        )
        try {
            $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
            $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.FillRectangle($background, $bounds)
            $logoWidth = [single]($size * 0.64)
            $logoHeight = [single]($logoWidth * $logo.Height / $logo.Width)
            $logoBounds = [System.Drawing.RectangleF]::new(
                [single](($size - $logoWidth) / 2), [single]($size * 0.45 - $logoHeight / 2), $logoWidth, $logoHeight
            )
            $graphics.DrawImage($logo, $logoBounds)
            $dotSize = [single]($size * 0.045)
            $position = 0
            foreach ($color in @('#fff18a', '#ffb4d1', '#a1efce')) {
                $brush = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($color))
                try {
                    $graphics.FillRectangle($brush, [single]($size * (0.395 + $position * 0.08)), [single]($size * 0.66), $dotSize, $dotSize)
                } finally { $brush.Dispose() }
                $position++
            }
            $bitmap.Save((Join-Path $iconPath $icon.Name), [System.Drawing.Imaging.ImageFormat]::Png)
        } finally {
            $background.Dispose()
            $graphics.Dispose()
            $bitmap.Dispose()
        }
    }
} finally { $logo.Dispose() }
