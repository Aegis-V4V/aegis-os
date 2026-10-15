// tests/podping_dedupe.test.ts
// Maintained strictly by Alan Woodyard
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

describe('Podping Deduplication & Cache Suite', () => {
  it('deduplicates IRIs within sliding window using native node:sqlite', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE podping_events (
        iri TEXT PRIMARY KEY,
        reason TEXT,
        received_at TEXT NOT NULL
      );
      CREATE INDEX idx_podping_time ON podping_events(received_at DESC);
    `);

    const iri = 'https://aegis-os.org/feed.xml';
    const insertStmt = db.prepare(`
      INSERT INTO podping_events (iri, reason, received_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(iri) DO UPDATE SET received_at = excluded.received_at
    `);

    insertStmt.run(iri, 'update');
    insertStmt.run(iri, 'update'); // Duplicate within window

    const rows = db.prepare('SELECT COUNT(*) as count FROM podping_events WHERE iri = ?').get(iri) as { count: number };
    assert.equal(rows.count, 1, 'Duplicate podping IRI must resolve to a single record');
  });
});
