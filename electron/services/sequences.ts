
import type Database from 'better-sqlite3';

export function consumeNextDocumentNumber(
  db: Database.Database,
  docType: 'SALE' | 'PURCHASE' | 'SUPPLIER_RETURN',
  fallbackPrefix: string
): string {
  const row = db
    .prepare('SELECT prefix, next_number FROM sequences WHERE doc_type = ?')
    .get(docType) as { prefix: string; next_number: number } | undefined;

  const prefix = row?.prefix || fallbackPrefix;
  const currentNum = row?.next_number ?? 1;
  const formatted = `${prefix}${String(currentNum).padStart(6, '0')}`;

  if (row) {
    db.prepare('UPDATE sequences SET next_number = ? WHERE doc_type = ?')
      .run(currentNum + 1, docType);
  } else {
    db.prepare(
      'INSERT INTO sequences (doc_type, prefix, next_number) VALUES (?, ?, ?)'
    ).run(docType, prefix, currentNum + 1);
  }

  return formatted;
}

/**
 * Resolves a new batch code for one product.
 * Must be called inside the same database transaction as batch creation.
 */
export function resolveBatchCode(
  db: Database.Database,
  productId: number,
  requestedCode?: string
): string {
  const docType = `BATCH:${productId}`;
  const row = db
    .prepare('SELECT next_number FROM sequences WHERE doc_type = ?')
    .get(docType) as { next_number: number } | undefined;

  const existingCodes = db
    .prepare('SELECT batch_code FROM product_batches WHERE product_id = ?')
    .all(productId) as Array<{ batch_code: string }>;

  let nextNumber = Math.max(row?.next_number ?? 1, 1);

  for (const item of existingCodes) {
    const match = /^B-(\d+)$/i.exec(item.batch_code.trim());
    if (match) {
      nextNumber = Math.max(nextNumber, Number(match[1]) + 1);
    }
  }

  const manualCode = requestedCode?.trim();
  const batchCode = manualCode || `B-${String(nextNumber).padStart(2, '0')}`;

  // A manually entered numeric B-code also advances the automatic sequence.
  const manualMatch = /^B-(\d+)$/i.exec(batchCode);
  if (manualMatch) {
    nextNumber = Math.max(nextNumber, Number(manualMatch[1]) + 1);
  } else if (!manualCode) {
    nextNumber += 1;
  }

  if (row) {
    db.prepare('UPDATE sequences SET prefix = ?, next_number = ? WHERE doc_type = ?')
      .run('B-', nextNumber, docType);
  } else {
    db.prepare(
      'INSERT INTO sequences (doc_type, prefix, next_number) VALUES (?, ?, ?)'
    ).run(docType, 'B-', nextNumber);
  }

  return batchCode;
}
