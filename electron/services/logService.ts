
import { app } from 'electron';
import fs from 'fs';
import path from 'path';

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
const MAX_FILES = 3;

let logDirectory = '';

function getLogDirectory(): string {
  if (!logDirectory) {
    logDirectory = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDirectory, { recursive: true });
  }
  return logDirectory;
}

function rotateLogs(): void {
  const directory = getLogDirectory();
  const current = path.join(directory, 'app.log');

  if (!fs.existsSync(current)) return;
  if (fs.statSync(current).size < MAX_FILE_SIZE) return;

  for (let i = MAX_FILES - 1; i >= 1; i--) {
    const oldFile = path.join(directory, `app.${i}.log`);
    const nextFile = path.join(directory, `app.${i + 1}.log`);

    if (fs.existsSync(oldFile)) {
      if (i + 1 >= MAX_FILES) {
        fs.unlinkSync(oldFile);
      } else {
        fs.renameSync(oldFile, nextFile);
      }
    }
  }

  fs.renameSync(current, path.join(directory, 'app.1.log'));
}

export function writeLog(
  level: 'INFO' | 'WARN' | 'ERROR',
  message: string,
  details?: unknown
): void {
  try {
    const directory = getLogDirectory();
    rotateLogs();

    const timestamp = new Date().toISOString();
    const extra = details === undefined
      ? ''
      : ` | ${details instanceof Error ? details.stack || details.message : String(details)}`;

    const line = `[${timestamp}] [${level}] ${message}${extra}\n`;

    fs.appendFileSync(
      path.join(directory, 'app.log'),
      line,
      { encoding: 'utf8' }
    );
  } catch {
    // Logging must never crash the POS application.
  }
}

export function getLogFiles(): string[] {
  const directory = getLogDirectory();

  return ['app.log', 'app.1.log', 'app.2.log']
    .map((name) => path.join(directory, name))
    .filter((file) => fs.existsSync(file));
}

export function getLogsDirectory(): string {
  return getLogDirectory();
}
