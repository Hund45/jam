// Watchdog for one jam with vibe on (started detached by glow.cjs watchGlow). The exit handlers miss a jam that is
// killed (Task Manager, taskkill /F) or a Terminal crash; then the live shader would stay in every new tab. This
// checks every 2 s: when the jam is gone and no other jam holds vibe on, it puts the off shader back. It ends as
// soon as that jam turns vibe off (its ~/.jam/vibe-on/<pid> file goes away). Costs no GPU, ~no CPU.
'use strict';
const fs = require('fs');
const path = require('path');
const pid = +process.argv[2];
const glow = require('./glow.cjs');
const file = path.join(glow.VIBE_DIR, String(pid));
const alive = p => { try { process.kill(p, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const tick = () => {
  if (!fs.existsSync(file)) process.exit(0);                       // vibe off or a clean exit: nothing to do
  if (alive(pid)) return;
  try { fs.rmSync(file, { force: true }); } catch {}
  if (!glow.othersVibing()) try { glow.offGlow(); } catch {}
  process.exit(0);
};
if (pid > 0) { tick(); setInterval(tick, 2000); }
