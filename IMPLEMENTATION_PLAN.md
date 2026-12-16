# Chennai Supermarket POS - Implementation Plan

## 1. Safety and preservation

- Preserve existing Parts 1, 2 and 7 behavior and tests.
- Use the existing Electron + React + TypeScript + SQLite architecture.
- Use repeatable migrations and in-place upgrades only.
- Never reset, replace or destructively rewrite the existing database.
- Preserve authentication, permissions, audit logging, receipts, purchases, sales, held bills and backups.

## 2. Repository implementation stages

1. **Schema and migration hardening**
   - Add barcode-draft storage and supplier-printed batch-number support.
   - Add focused indexes for batch FIFO, purchase items, stock movements and searches.
   - Reconcile only future batch sequence counters; do not rewrite historical records.

2. **Barcode drafts**
   - Unknown barcodes create or reuse one incomplete draft.
   - Existing barcodes resolve to the existing product.
   - Drafts remain outside inventory and lookup until explicitly activated.
   - Add owner permissions and audit records.

3. **Purchase and batch integrity**
   - Purchase and selling fields start blank for new purchase lines.
   - Free quantity defaults to zero.
   - Preserve decimal quantities with at most three decimal places.
   - Every purchase creates a brand-new internal batch using the shared product batch sequence.
   - Supplier printed batch numbers are stored separately from internal batch codes.
   - Selling price may exceed MRP.
   - Purchase-rate-over-selling-price is a warning and owner can proceed.
   - Selling fields are never silently overwritten.

4. **Exact batch allocation**
   - Add exact batch-level FIFO allocation for sales.
   - Exclude inactive and expired batches from automatic allocation.
   - Never create a partial sale when sufficient stock is not available.
   - Preserve original batch IDs in sale items and stock movements.
   - Cancellation restores stock to the exact original batch.

5. **Manual weighing**
   - Use manual grams/kg entry for up to three decimal quantities.
   - Keep RS232 hardware integration deferred.
   - Continue supporting the existing optional scale-reading UI.

6. **Pricing and tax**
   - Preserve GST-inclusive and GST-exclusive calculations.
   - Preserve CGST/SGST for same-state and IGST for inter-state transactions.

7. **Testing**
   - Use isolated temporary SQLite databases with real migration runner.
   - Add modular test factories and domain-service tests.
   - Cover Parts 1-12, including historical integrity and stock invariants.

## 3. Historical compatibility rules

- Existing products, batches, sales, purchases and stock movements are left unchanged.
- Duplicate products are never automatically merged.
- Batch sequences are calculated from existing codes without renumbering or deleting records.
- Purchase batch code changes apply only to newly created purchase batches.
- Migration failures roll back transactionally.

## 4. Implementation status

- Barcode-draft schema and owner-only draft IPC added.
- Purchases now create new internal batches and preserve supplier batch numbers.
- Purchase and selling prices start blank in the purchase UI.
- Selling price remains allowed to exceed MRP.
- Three-decimal quantity validation is active in domain quantity validators.
- Batch-zero sales receive exact FIFO allocation; expired and inactive batches are excluded.
- Cancelled sales restore stock to their original sale-item batches.
- Manual kilogram/gram entry remains available; RS232 integration remains deferred.
- Modular test coverage now includes in-memory migrations and 15 existing/domain tests.

