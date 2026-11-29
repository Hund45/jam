// Clipboard images for jam (Windows): terminals only paste text, so Alt+V asks PowerShell for the clipboard image
// (Lightshot, Win+Shift+S, a copied browser image) or copied image files, saves PNGs and returns their paths.
'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const IMG = /\.(png|jpe?g|gif|webp|bmp)$/i;

// PowerShell (STA, needed for the clipboard): bitmap -> PNG at $out, else image files from a file copy.
const PS = `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$out = $env:JAM_IMG_OUT
if ([Windows.Forms.Clipboard]::ContainsImage()) {
  $img = [Windows.Forms.Clipboard]::GetImage()
  $img.Save($out, [Drawing.Imaging.ImageFormat]::Png); $img.Dispose()
  "IMG $out"
} elseif ([Windows.Forms.Clipboard]::ContainsFileDropList()) {
  foreach ($f in [Windows.Forms.Clipboard]::GetFileDropList()) { "FILE $f" }
} else { "NONE" }
`;

// Resolves to an array of image paths (possibly empty). dir = where pasted bitmaps go; n = number for the file name.
function grabClipboardImages(dir, n = 1) {
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `image-${n}-${Date.now().toString(36)}.png`);
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', PS],
      { windowsHide: true, timeout: 15000, env: { ...process.env, JAM_IMG_OUT: out } },
      (err, stdout) => {
        if (err) return resolve([]);
        const paths = [];
        for (const line of String(stdout).split(/\r?\n/)) {
          if (line.startsWith('IMG ') && fs.existsSync(out)) paths.push(out);
          else if (line.startsWith('FILE ') && IMG.test(line.slice(5).trim())) paths.push(line.slice(5).trim());
        }
        resolve(paths);
      });
  });
}

module.exports = { grabClipboardImages, IMG };

if (require.main === module) grabClipboardImages(path.join(require('os').tmpdir(), 'jam-clip-test')).then(p => console.log(p.length ? p.join('\n') : 'no image on the clipboard'));
