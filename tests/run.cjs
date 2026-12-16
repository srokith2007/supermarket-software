// Runs tests inside Electron's Node, because better-sqlite3 is built for Electron.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const testFiles = fs.readdirSync(__dirname)
  .filter((file) => file.endsWith('.test.cjs'))
  .sort()
  .map((file) => path.join(__dirname, file));
const result = spawnSync(process.env.TEST_RUNTIME || require('electron'),
  ['--test', ...testFiles],
  { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
process.exit(result.status ?? 1);
