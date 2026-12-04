#!/usr/bin/env node
'use strict';
// Git pre-push hook body (installed by jam's /hooks on, see lib/testgate.cjs). Git runs hooks at the top of the work
// tree. Exit 1 stops the push; the reason goes to stderr, which the pushing AI (or the user) sees.
const T = require('./testgate.cjs');
T.prepush(process.cwd(), process.env, m => process.stderr.write(m + '\n')).then(why => {
  if (why) { process.stderr.write(`jam pre-push: push stopped: ${why}\n(skip once with JAM_PUSHGUARD=off only if the user says so)\n`); process.exit(1); }
  process.exit(0);
}, e => { process.stderr.write(`jam pre-push: check failed to run (${e.message}); push stopped\n`); process.exit(1); });
