# Test Results

## Automated suite

- Command: `npm test`
- Result: 17 tests passed, 0 failed.
- Runtime: Electron Node test runner.
- Coverage includes:
  - Existing migration upgrade and repeatability.
  - Authentication and permission regressions.
  - Duplicate identifiers.
  - Barcode drafts and activation.
  - Purchase batch creation and supplier printed batch numbers.
  - Three-decimal quantity validation.
  - Expired-batch-excluded FIFO allocation.
  - Batch-accurate cancellation and stock restoration.
  - Sales History multi-filtering.
  - In-memory execution of real migrations.

## TypeScript verification

- `npx tsc --noEmit`: passed.
- `tsc -p tsconfig.electron.json`: passed.

## Production verification

- `npm run build`: passed.
- Vite production build: 1592 modules transformed successfully.
