// Runs tests inside Electron's Node, because better-sqlite3 is built for Electron.
const { spawnSync } = require('child_process');
const path = require('path');
const result = spawnSync(process.env.TEST_RUNTIME || require('electron'),
  ['--test', path.join(__dirname, 'stage1.test.cjs')],
  { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
process.exit(result.status ?? 1);
