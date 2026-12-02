const assert = require('assert');
const { check } = require('../lib/guard.cjs');
const blocked = [
  'rm -rf /', 'rm -rf /*', 'rm -rf ~', 'rm -rf ~/', 'rm -fr /c/', 'rm -rf "C:\\"', 'rm -r -f C:/', 'rm -rf $HOME',
  'rm -rf /c/Users/alice', 'rm -rf /c/Windows', 'cd x && rm -rf / ; echo',
  'Remove-Item -Recurse -Force C:\\', 'Remove-Item C:\\Users\\alice -Recurse -Force', 'Remove-Item -Path C:\\Windows -Recurse',
  'rd /s /q C:\\', 'rmdir /s C:\\Users', 'del /s /q C:\\*', 'Remove-Item -Recurse $env:USERPROFILE',
  'format D:', 'Format-Volume -DriveLetter C', 'Clear-Disk -Number 0', 'diskpart', 'reg delete HKLM\\Software\\X',
];
const allowed = [
  'rm -rf node_modules', 'rm -rf ./dist', 'rm -rf /c/Users/alice/Desktop/Projects/jam/tmp', 'rm file.txt',
  'Remove-Item -Recurse -Force .\\build', 'Remove-Item C:\\Users\\alice\\Desktop\\old -Recurse',
  'rd /s /q build', 'git status', 'ls C:\\', 'Get-ChildItem C:\\Users\\alice', 'node bin/jam.cjs --format plain',
  'del notes.txt', 'echo "rm -rf is dangerous"',
];
for (const c of blocked) assert.ok(check(c), 'should block: ' + c);
for (const c of allowed) assert.strictEqual(check(c), null, 'should allow: ' + c);
process.stderr.write(`ok: guard blocks ${blocked.length} catastrophic commands, allows ${allowed.length} normal ones\n`);
