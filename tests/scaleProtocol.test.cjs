const { test, after } = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-scale-'));
const ports = [];

class FakeSerialPort extends EventEmitter {
  static autoDataOnOpen = null;

  constructor(options) {
    super();
    this.options = options;
    this.isOpen = false;
    ports.push(this);
  }

  static async list() {
    return [{ path: 'COM_TEST', manufacturer: 'Simulated scale' }];
  }

  open(callback) {
    this.isOpen = true;
    setImmediate(() => {
      callback(null);
      if (FakeSerialPort.autoDataOnOpen) {
        setImmediate(() => this.emit('data', Buffer.from(FakeSerialPort.autoDataOnOpen)));
      }
    });
  }

  close(callback) {
    this.isOpen = false;
    this.emit('close');
    callback(null);
  }

  simulateDisconnect() {
    this.isOpen = false;
    this.emit('close');
  }
}

const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') {
    return { app: { isPackaged: true, getPath: () => dir } };
  }
  if (request === 'serialport') return { SerialPort: FakeSerialPort };
  return load.call(this, request, ...rest);
};

const out = path.join(__dirname, '..', 'dist-electron');
const protocol = require(path.join(out, 'electron', 'weighing', 'scaleProtocol'));
const scale = require(path.join(out, 'electron', 'weighing', 'scaleService'));
const { getDb, closeDb } = require(path.join(out, 'electron', 'db', 'connection'));
const { runMigrations } = require(path.join(out, 'electron', 'db', 'migrations'));
const settings = require(path.join(out, 'electron', 'services', 'settingsService'));

runMigrations(getDb());

after(() => {
  try {
    closeDb();
  } finally {
    Module._load = load;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const scaleConfig = (overrides = {}) => ({
  enabled: true,
  path: 'COM_TEST',
  baudRate: 9600,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
  maxCapacityKg: 20,
  format: 'unit-suffix',
  ...overrides,
});

test('parsers accept the documented formats and reject invalid or out-of-range values', () => {
  assert.deepEqual(protocol.parseScaleLine('750 g', 'unit-suffix'), {
    weightGrams: 750,
    stableHint: null,
  });
  assert.deepEqual(protocol.parseScaleLine('0.750 kg', 'unit-suffix'), {
    weightGrams: 750,
    stableHint: null,
  });
  assert.deepEqual(protocol.parseScaleLine('ST,GS,0.750 kg', 'status-prefixed'), {
    weightGrams: 750,
    stableHint: true,
  });
  assert.deepEqual(protocol.parseScaleLine('US,GS,750 g', 'status-prefixed'), {
    weightGrams: 750,
    stableHint: false,
  });
  assert.equal(protocol.parseScaleLine('-1 g', 'unit-suffix'), null);
  assert.equal(protocol.parseScaleLine('0.750 kg', 'status-prefixed'), null);
  assert.equal(protocol.parseScaleLine('750 g', 'other'), null);
});

test('stable detection requires five in-range samples and resets after unstable data', () => {
  const isStable = protocol.createStableWeightTracker(5, 1);
  assert.equal(isStable(500), false);
  assert.equal(isStable(500.2), false);
  assert.equal(isStable(499.8), false);
  assert.equal(isStable(500.1), false);
  assert.equal(isStable(500), true);
  assert.equal(isStable(500, false), false);
  assert.equal(isStable(500), false);
});

test('scale settings persist while remaining disabled by default', () => {
  assert.equal(settings.getStoreSettings().scaleConfig.enabled, false);
  const config = scaleConfig({
    enabled: false,
    path: 'COM7',
    format: 'status-prefixed',
  });
  settings.updateStoreSettings({ scaleConfig: config });
  assert.deepEqual(settings.getStoreSettings().scaleConfig, config);
});

test('serial input validates capacity, reports disconnects, and accepts fresh readings', async () => {
  const readings = [];
  const statuses = [];
  await scale.connectScale(
    scaleConfig(),
    (reading) => readings.push(reading),
    (status) => statuses.push(status)
  );
  const connectedPort = ports[ports.length - 1];

  connectedPort.emit('data', Buffer.from('0.750 kg\r\n25 kg\r\n'));
  assert.equal(readings.length, 1);
  assert.equal(readings[0].weightGrams, 750);
  assert.equal(readings[0].stable, false);
  assert.ok(statuses.some((status) => status.includes('Invalid scale weight')));

  connectedPort.emit('data', Buffer.from('750 g\n'.repeat(5)));
  assert.equal(readings[5].stable, true);

  connectedPort.simulateDisconnect();
  assert.equal(scale.isScaleConnected(), false);
  assert.equal(statuses[statuses.length - 1], 'Disconnected');
  assert.equal(readings.length, 6);
});

test('test connection requires valid serial data and closes its temporary port', async () => {
  FakeSerialPort.autoDataOnOpen = '0.500 kg\r\n';
  await scale.testScaleConnection(scaleConfig());
  FakeSerialPort.autoDataOnOpen = null;
  assert.equal(ports[ports.length - 1].isOpen, false);
});

test('test connection reports a disconnect before valid data arrives', async () => {
  const originalOpen = FakeSerialPort.prototype.open;
  FakeSerialPort.prototype.open = function (callback) {
    this.isOpen = true;
    setImmediate(() => {
      callback(null);
      setImmediate(() => this.simulateDisconnect());
    });
  };
  try {
    await assert.rejects(
      scale.testScaleConnection(scaleConfig()),
      /disconnected before valid data/
    );
  } finally {
    FakeSerialPort.prototype.open = originalOpen;
  }
});
