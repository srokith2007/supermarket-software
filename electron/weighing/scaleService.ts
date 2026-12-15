
import { SerialPort } from 'serialport';

export interface ScaleConfig {
  path: string;
  baudRate: number;
  dataBits: 7 | 8;
  stopBits: 1 | 2;
  parity: 'none' | 'even' | 'odd';
  maxCapacityKg: 20 | 30;
}

export interface ScaleReading {
  weightGrams: number;
  weightKg: number;
  stable: boolean;
  timestamp: number;
}

type ReadingCallback = (reading: ScaleReading) => void;
type StatusCallback = (status: string) => void;

let port: SerialPort | null = null;
let buffer = '';
let onReading: ReadingCallback | null = null;
let onStatus: StatusCallback | null = null;
let config: ScaleConfig | null = null;

const ALLOWED_BAUD_RATES = new Set([
  1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200,
]);

function validateConfig(settings: ScaleConfig): void {
  if (!settings.path?.trim()) {
    throw new Error('Select a COM port.');
  }

  if (!ALLOWED_BAUD_RATES.has(settings.baudRate)) {
    throw new Error('Unsupported baud rate.');
  }

  if (![7, 8].includes(settings.dataBits)) {
    throw new Error('Invalid data bits.');
  }

  if (![1, 2].includes(settings.stopBits)) {
    throw new Error('Invalid stop bits.');
  }

  if (!['none', 'even', 'odd'].includes(settings.parity)) {
    throw new Error('Invalid parity.');
  }

  if (![20, 30].includes(settings.maxCapacityKg)) {
    throw new Error('Invalid maximum capacity.');
  }
}

export async function getAvailablePorts() {
  return SerialPort.list();
}

export async function connectScale(
  settings: ScaleConfig,
  readingCallback: ReadingCallback,
  statusCallback: StatusCallback
): Promise<void> {
  if (port) {
    throw new Error('A weighing machine connection is already active.');
  }

  validateConfig(settings);

  config = settings;
  onReading = readingCallback;
  onStatus = statusCallback;
  buffer = '';

  const newPort = new SerialPort({
    path: settings.path,
    baudRate: settings.baudRate,
    dataBits: settings.dataBits,
    stopBits: settings.stopBits,
    parity: settings.parity,
    autoOpen: false,
  });

  port = newPort;

  newPort.on('data', (data: Buffer) => {
    if (port !== newPort) return;

    buffer += data.toString('ascii');

    if (buffer.length > 1024) {
      buffer = buffer.slice(-256);
    }

    const lines = buffer.split(/[\r\n]+/);
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed) parseScaleLine(trimmed);
    }
  });

  newPort.on('error', (error) => {
    if (port === newPort) {
      onStatus?.(`Scale error: ${error.message}`);
    }
  });

  newPort.on('close', () => {
    if (port === newPort) {
      port = null;
      config = null;
      buffer = '';
      onStatus?.('Disconnected');
    }
  });

  await new Promise<void>((resolve, reject) => {
    newPort.open((error) => {
      if (error) {
        if (port === newPort) port = null;
        config = null;
        buffer = '';
        reject(error);
        return;
      }

      if (port !== newPort) {
        reject(new Error('Scale connection was interrupted.'));
        return;
      }

      onStatus?.('Connected - waiting for scale data');
      resolve();
    });
  });
}

function parseScaleLine(line: string): void {
  if (!config) return;

  // Provisional parser. Not verified against ATMA hardware.
  const match = line.match(/^([+-]?\d+(?:\.\d+)?)\s*(kg|g)$/i);

  if (!match) return;

  const value = Number(match[1]);
  const unit = match[2].toLowerCase();

  if (!Number.isFinite(value) || value < 0) return;

  const weightGrams = unit === 'kg' ? value * 1000 : value;

  if (
    weightGrams < 40 ||
    weightGrams > config.maxCapacityKg * 1000 ||
    Math.abs(weightGrams / 2 - Math.round(weightGrams / 2)) > 0.000001
  ) {
    return;
  }

  // Never mark a reading stable until the manufacturer's protocol is confirmed.
  onReading?.({
    weightGrams,
    weightKg: weightGrams / 1000,
    stable: false,
    timestamp: Date.now(),
  });
}

export async function disconnectScale(): Promise<void> {
  const currentPort = port;

  if (!currentPort) return;

  if (!currentPort.isOpen) {
    port = null;
    config = null;
    buffer = '';
    onStatus?.('Disconnected');
    return;
  }

  await new Promise<void>((resolve, reject) => {
    currentPort.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      if (port === currentPort) {
        port = null;
        config = null;
        buffer = '';
      }

      onStatus?.('Disconnected');
      resolve();
    });
  });
}

export function isScaleConnected(): boolean {
  return Boolean(port?.isOpen);
}
