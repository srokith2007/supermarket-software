
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const projectRoot = path.resolve(__dirname, '..');
const electronDir = path.join(projectRoot, 'node_modules', 'electron');
const distDir = path.join(electronDir, 'dist');
const executable = path.join(distDir, 'electron.exe');
const pathFile = path.join(electronDir, 'path.txt');

function findZip(directory, filename) {
  if (!fs.existsSync(directory)) return null;

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);

    if (entry.isFile() && entry.name === filename) {
      return fullPath;
    }

    if (entry.isDirectory()) {
      const found = findZip(fullPath, filename);
      if (found) return found;
    }
  }

  return null;
}

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });

  if (result.status !== 0) {
    throw new Error(`${command} failed`);
  }
}

if (process.platform === 'win32' && !fs.existsSync(executable)) {
  console.log('Electron executable missing. Repairing installation...');

  const electronPackage = require('../node_modules/electron/package.json');
  const version = electronPackage.version;
  const arch = process.arch;
  const zipName = `electron-v${version}-win32-${arch}.zip`;
  const cacheDir = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
    'electron',
    'Cache'
  );

  let zipPath = findZip(cacheDir, zipName);

  if (!zipPath) {
    console.log('Downloading Electron...');
    run(process.execPath, [path.join(electronDir, 'install.js')]);
    zipPath = findZip(cacheDir, zipName);
  }

  if (!zipPath) {
    throw new Error(`Electron ZIP not found: ${zipName}`);
  }

  fs.mkdirSync(distDir, { recursive: true });

  console.log('Extracting Electron...');
  run('tar', ['-xf', zipPath, '-C', distDir]);

  if (!fs.existsSync(executable)) {
    throw new Error('Electron extraction failed: electron.exe is missing.');
  }

  fs.writeFileSync(pathFile, 'electron.exe', 'utf8');
  console.log('Electron installation repaired successfully.');
}

console.log('Electron installation check complete.');
