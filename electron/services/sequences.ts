import type Database from 'better-sqlite3';

export function consumeNextDocumentNumber(
  db: Database.Database,
  docType: 'SALE' | 'PURCHASE',
  fallbackPrefix: string
): string {
  const row = db
    .prepare('SELECT prefix, next_number FROM sequences WHERE doc_type = ?')
    .get(docType) as { prefix: string; next_number: number } | undefined;

  const prefix = row?.prefix || fallbackPrefix;
  const currentNum = row?.next_number ?? 1;
  const formatted = `${prefix}${String(currentNum).padStart(6, '0')}`;

  if (row) {
    db.prepare('UPDATE sequences SET next_number = ? WHERE doc_type = ?').run(currentNum + 1, docType);
  } else {
    db.prepare('INSERT INTO sequences (doc_type, prefix, next_number) VALUES (?, ?, ?)').run(
      docType,
      prefix,
      currentNum + 1
    );
  }
  return formatted;
}
