const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');

// Use a throwaway folder so the real database is never touched.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-'));
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { isPackaged: true, getPath: () => dir } };
  return load.call(this, request, ...rest);
};
const out = path.join(__dirname, '..', 'dist-electron');
const get = (m) => require(path.join(out, 'electron', m));
const { getDb } = get('db/connection');
const { runMigrations } = get('db/migrations');
const auth = get('services/auth/authService');
const { canAccess } = get('services/auth/permissions');
const { IPC } = require(path.join(out, 'src/shared/channels'));
const pin = get('services/security');
const settings = get('services/settingsService');
const products = get('services/productService');
const owner = { email: 'owner@shop.in', name: 'Owner', password: 'owner-pass-1' };
const staff = { email: 'staff@shop.in', name: 'Staff', password: 'staff-pass-1' };
let codes;

test('upgrade keeps data, backs up once and is repeat-safe', () => {
  const db = getDb();
  runMigrations(db);
  db.exec("DROP TABLE recovery_codes; DROP TABLE users; ALTER TABLE audit_logs DROP COLUMN user_id; DELETE FROM schema_migrations WHERE version >= 5");
  db.prepare("INSERT INTO suppliers (name, created_at) VALUES ('Keep Me', 'now')").run();
  runMigrations(db);
  runMigrations(db);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM suppliers').get().c, 1);
  assert.ok(fs.existsSync(path.join(dir, 'backups', 'pre-auth-upgrade.sqlite')));
});

test('owner setup requires the existing PIN and happens once', async () => {
  pin.setCounterPin(null, '4321');
  await assert.rejects(auth.createOwner({ ...owner, currentPin: '0000' }));
  ({ recoveryCodes: codes } = await auth.createOwner({ ...owner, currentPin: '4321' }));
  await assert.rejects(auth.createOwner({ ...owner, email: 'x@shop.in', currentPin: '4321' }));
  const stored = getDb().prepare('SELECT password_hash h FROM users').get().h;
  assert.match(stored, /^\$argon2id\$/);
});

test('product identifiers cannot be duplicated', async () => {
  await auth.login(owner.email, owner.password);

  const baseProduct = {
    sku: 'TEST-100',
    barcode: 'BAR-100',
    shortCode: 'SHORT-100',
    name: 'Test Product',
    category: 'General',
    unit: 'PCS',
    gstRatePercent: 5,
    taxInclusive: true,
    hsnCode: '1905',
    reorderLevel: 10,
  };

  products.saveProduct(baseProduct);

  assert.throws(
    () => products.saveProduct({ ...baseProduct, name: 'Another Product' }),
    /SKU.*already assigned/i
  );

  assert.throws(
    () => products.saveProduct({
      ...baseProduct,
      sku: 'TEST-101',
      barcode: 'bar-100',
    }),
    /Barcode.*already assigned/i
  );

  assert.throws(
    () => products.saveProduct({
      ...baseProduct,
      sku: 'TEST-102',
      barcode: 'BAR-102',
      shortCode: 'short-100',
    }),
    /Short code.*already assigned/i
  );
});

test('employees cannot manage accounts or reach owner channels', async () => {
  await auth.login(owner.email, owner.password);
  await auth.createEmployee(staff);
  await auth.login(staff.email, staff.password);
  await assert.rejects(auth.createEmployee({ ...staff, email: 'y@shop.in' }), /Owner access/);
  for (const c of ['SALES_CREATE', 'PRINT_RECEIPT_80MM', 'HELD_BILLS_RESUME']) {
    assert.ok(canAccess(IPC[c], 'EMPLOYEE'), c);
  }
  for (const c of ['BACKUP_RESTORE', 'SALES_LIST', 'SETTINGS_UPDATE', 'PRODUCTS_SAVE']) {
    assert.ok(!canAccess(IPC[c], 'EMPLOYEE'), c);
  }
  assert.ok(!canAccess(IPC.SALES_CREATE, null));
});

test('deactivation ends the session', async () => {
  await auth.login(owner.email, owner.password);
  const [employee] = auth.listEmployees();
  await auth.updateEmployee(employee.id, { isActive: false });
  await assert.rejects(auth.login(staff.email, staff.password));
});

test('recovery code works once', async () => {
  await auth.resetWithRecoveryCode(owner.email, codes[0], 'new-owner-pass');
  await assert.rejects(auth.resetWithRecoveryCode(owner.email, codes[0], 'another-pass'));
  assert.ok(await auth.login(owner.email, 'new-owner-pass'));
});

test('five wrong passwords lock the account', async () => {
  for (let i = 0; i < 5; i++) await assert.rejects(auth.login(owner.email, 'wrong-password'));
  await assert.rejects(auth.login(owner.email, 'new-owner-pass'), /locked/);
  assert.equal(auth.getCurrentUser(), null);
});

test('settings update cannot touch the PIN', () => {
  const before = getDb().prepare("SELECT value FROM settings WHERE key = 'pinHash'").get().value;
  settings.updateStoreSettings({ storeName: 'New Name', pinHash: 'x', pinEnabled: false });
  assert.equal(getDb().prepare("SELECT value FROM settings WHERE key = 'pinHash'").get().value, before);
  assert.equal(settings.getStoreSettings().pinEnabled, true);
});

test('IPC guard denies, redacts costs and records the user', async () => {
  const { guard } = get('services/auth/guard');
  const run = () => ({ ok: true, data: [{ batches: [{ id: 1, purchaseRatePaise: 5 }] }] });
  auth.logout();
  assert.equal((await guard(IPC.PRODUCTS_LIST, run)).error.code, 'AUTH_REQUIRED');
  getDb().prepare('UPDATE users SET locked_until = 0, is_active = 1').run();
  const user = await auth.login(staff.email, staff.password);
  assert.equal((await guard(IPC.BACKUP_RESTORE, () => assert.fail('ran'))).error.code, 'FORBIDDEN');
  assert.deepEqual((await guard(IPC.PRODUCTS_LIST, run)).data, [{ batches: [{ id: 1 }] }]);
  assert.equal(getDb().prepare("SELECT user_id u FROM audit_logs WHERE action = 'LOGIN' ORDER BY id DESC").get().u, user.id);
});

test('restoring an old backup keeps current accounts', async () => {
  const backup = get('services/backupService');
  const old = path.join(dir, 'backups', 'pre-auth-upgrade.sqlite');
  const before = getDb().prepare('SELECT * FROM users ORDER BY id').all();
  await backup.restoreBackupFile(old);
  assert.deepEqual(getDb().prepare('SELECT * FROM users ORDER BY id').all(), before);
  assert.ok(getDb().prepare('SELECT COUNT(*) c FROM recovery_codes').get().c > 0);
});
