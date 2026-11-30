// Shader probe: run inside the Windows Terminal "jam" profile. Prints some text, then animates a data row
// (G=3, B=251, R=level) like a moving spectrum for N seconds. If the shader works, a soft glow follows it.
// node shader/probe.cjs [seconds]
'use strict';
const secs = +process.argv[2] || 20, preset = +process.argv[3] || 0;   // [seconds] [preset 0..4]
const out = process.stdout;
const W = () => Math.max(10, (out.columns || 80) - 1);
console.log('jam shader probe: text should stay crisp; a soft glow should rise from the bottom.\n');
for (let i = 0; i < 6; i++) console.log(`  line ${i + 1}: The quick brown fox jumps over the lazy dog. 0123456789`);
console.log('');
out.write('\x1b[?25l');
const t0 = Date.now();
const tick = () => {
  const t = (Date.now() - t0) / 1000, w = W();
  let row = '';
  for (let x = 0; x < w; x++) {
    const u = x / w;
    const v = Math.max(0, Math.min(1, 0.45 + 0.35 * Math.sin(u * 9 - t * 2.1) * Math.cos(u * 3 + t * 0.7) + 0.2 * Math.sin(t * 3.3) * (1 - u)));
    const kick = Math.round(11 * Math.exp(-((t * 0.9) % 1) * 3.5));   // kick ~once a second, decaying envelope
    row += `\x1b[48;2;${Math.round(v * 255)};${3 + 16 * preset};${240 + kick}m `;
  }
  out.write('\r' + row + '\x1b[0m');
  if (t < secs) setTimeout(tick, 50);
  else { out.write('\r\x1b[K\x1b[?25h\nprobe done\n'); }
};
tick();
