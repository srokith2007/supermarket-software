
import { SerialPort } from 'serialport';
import type { ScaleConfig, ScaleReading } from '../../src/shared/types';
import { createStableWeightTracker, parseScaleLine as parseSerialLine } from './scaleProtocol';

type ReadingCallback = (reading: ScaleReading) => void;
type StatusCallback = (status: string) => void;

let port: SerialPort | null = null;
let buffer = '';
let onReading: ReadingCallback | null = null;
let onStatus: StatusCallback | null = null;
let config: ScaleConfig | null = null;
let isStable: (weightGrams: number, stableHint?: boolean | null) => boolean =
  createStableWeightTracker();

const ALLOWED_BAUD_RATES = new Set([
  1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200,
]);

function validateConfig(settings: ScaleConfig): void {
  if (typeof settings.enabled !== 'boolean') {
    throw new Error('Enable or disable the RS232 integration in scale settings.');
  }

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

  if (!['unit-suffix', 'status-prefixed'].includes(settings.format)) {
    throw new Error('Select a supported scale output format.');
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
  if (!settings.enabled) {
    throw new Error('Enable RS232 integration before connecting.');
  }

  if (port) {
    throw new Error('A weighing machine connection is already active.');
  }

  validateConfig(settings);

  config = { ...settings };
  onReading = readingCallback;
  onStatus = statusCallback;
  buffer = '';
  isStable = createStableWeightTracker();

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
      if (trimmed) publishScaleLine(trimmed);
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
      isStable = createStableWeightTracker();
      onStatus?.('Disconnected');
    }
  });

  await new Promise<void>((resolve, reject) => {
    newPort.open((error) => {
      if (error) {
        if (port === newPort) port = null;
        config = null;
        buffer = '';
        isStable = createStableWeightTracker();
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

function isValidWeight(weightGrams: number, settings: ScaleConfig): boolean {
  return Number.isFinite(weightGrams) &&
    weightGrams >= 1 &&
    Math.abs(weightGrams - Math.round(weightGrams)) < 0.000001 &&
    weightGrams <= settings.maxCapacityKg * 1000;
}

function publishScaleLine(line: string): void {
  if (!config) return;

  const parsed = parseSerialLine(line, config.format);
  if (!parsed) {
    isStable = createStableWeightTracker();
    onStatus?.('Invalid scale data received. Check the selected output format.');
    return;
  }
  if (!isValidWeight(parsed.weightGrams, config)) {
    isStable(parsed.weightGrams, false);
    onStatus?.('Invalid scale weight received. Check the scale and its output format.');
    return;
  }

  onReading?.({
    weightGrams: parsed.weightGrams,
    weightKg: parsed.weightGrams / 1000,
    stable: isStable(parsed.weightGrams, parsed.stableHint),
    timestamp: Date.now(),
  });
}

export async function testScaleConnection(settings: ScaleConfig): Promise<void> {
  validateConfig(settings);

  const testPort = new SerialPort({
    path: settings.path,
    baudRate: settings.baudRate,
    dataBits: settings.dataBits,
    stopBits: settings.stopBits,
    parity: settings.parity,
    autoOpen: false,
  });

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let testBuffer = '';
    const timer = setTimeout(() => {
      finish(new Error('No valid scale data received within 4 seconds.'));
    }, 4000);

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!testPort.isOpen) {
        if (error) reject(error);
        else resolve();
        return;
      }

      testPort.close((closeError) => {
        const failure = error || closeError;
        if (failure) reject(failure);
        else resolve();
      });
    };

    testPort.on('data', (data: Buffer) => {
      testBuffer += data.toString('ascii');
      if (testBuffer.length > 1024) testBuffer = testBuffer.slice(-256);
      const lines = testBuffer.split(/[\r\n]+/);
      testBuffer = lines.pop() ?? '';

      for (const line of lines) {
        const reading = parseSerialLine(line.trim(), settings.format);
        if (reading && isValidWeight(reading.weightGrams, settings)) {
          finish();
          break;
        }
      }
    });
    testPort.on('error', (error) => finish(error));
    testPort.on('close', () => {
      if (!settled) finish(new Error('Scale disconnected before valid data was received.'));
    });

    testPort.open((error) => {
      if (error) finish(error);
    });
  });
}

export async function disconnectScale(): Promise<void> {
  const currentPort = port;

  if (!currentPort) return;

  if (!currentPort.isOpen) {
    port = null;
    config = null;
    buffer = '';
    isStable = createStableWeightTracker();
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
        isStable = createStableWeightTracker();
      }

      onStatus?.('Disconnected');
      resolve();
    });
  });
}

export function isScaleConnected(): boolean {
  return Boolean(port?.isOpen);
}
