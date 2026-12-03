import { getSpiderDb, type PodpingEventPersisted } from '../db/spider-db.ts';

export interface PodpingRecord {
  tx_id: string;
  podping_reason: string;
  iri: string;
  received_at: number;
}

export interface PodpingRecordInput {
  tx_id: string;
  podping_reason?: string | null;
  iri: string;
  received_at?: number;
}

/**
 * Ensures the podping_events table and its index exist in data/spider.db.
 */
export function ensurePodpingTable(): void {
  const db = getSpiderDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS podping_events (
      tx_id TEXT PRIMARY KEY,
      podping_reason TEXT,
      iri TEXT,
      received_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_podping_iri ON podping_events (iri);
  `);
}

/**
 * Idempotently records a podping event into data/spider.db.
 * Uses native node:sqlite ON CONFLICT(tx_id) DO NOTHING to prevent duplicate processing.
 *
 * @param event Input record containing tx_id, iri, and optional reason and received_at timestamp.
 * @returns true if the event was newly recorded; false if tx_id was already present (duplicate).
 */
export function recordPodpingEvent(event: PodpingRecordInput): boolean {
  ensurePodpingTable();
  const db = getSpiderDb();
  const receivedAt = event.received_at ?? Date.now();
  const reason = event.podping_reason ?? 'update';

  const stmt = db.prepare(`
    INSERT INTO podping_events (tx_id, podping_reason, iri, received_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(tx_id) DO NOTHING
  `);

  const result = stmt.run(event.tx_id, reason, event.iri, receivedAt);
  return result.changes > 0;
}

/**
 * Checks if a podping transaction ID has already been recorded in spider.db.
 */
export function isPodpingSeen(tx_id: string): boolean {
  ensurePodpingTable();
  const db = getSpiderDb();
  const stmt = db.prepare('SELECT 1 FROM podping_events WHERE tx_id = ?');
  const row = stmt.get(tx_id);
  return Boolean(row);
}

/**
 * Retrieves a recorded podping event by its transaction ID.
 */
export function getPodpingByTxId(tx_id: string): PodpingRecord | null {
  ensurePodpingTable();
  const db = getSpiderDb();
  const stmt = db.prepare(`
    SELECT tx_id, podping_reason, iri, received_at
    FROM podping_events
    WHERE tx_id = ?
  `);
  const row = stmt.get(tx_id) as any;
  if (!row) return null;

  return {
    tx_id: row.tx_id,
    podping_reason: row.podping_reason,
    iri: row.iri,
    received_at: Number(row.received_at),
  };
}

/**
 * Retrieves all podping events for a given feed IRI ordered by received_at descending.
 * Utilizes the idx_podping_iri index.
 */
export function getPodpingsByIri(iri: string, limit: number = 50): PodpingRecord[] {
  ensurePodpingTable();
  const db = getSpiderDb();
  const stmt = db.prepare(`
    SELECT tx_id, podping_reason, iri, received_at
    FROM podping_events
    WHERE iri = ?
    ORDER BY received_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(iri, limit) as any[];
  return rows.map((r) => ({
    tx_id: r.tx_id,
    podping_reason: r.podping_reason,
    iri: r.iri,
    received_at: Number(r.received_at),
  }));
}

/**
 * Checks whether an IRI has received any podping within the specified time window in milliseconds.
 */
export function hasRecentPodping(iri: string, windowMs: number, now: number = Date.now()): boolean {
  ensurePodpingTable();
  const db = getSpiderDb();
  const cutoff = now - windowMs;
  const stmt = db.prepare('SELECT 1 FROM podping_events WHERE iri = ? AND received_at >= ? LIMIT 1');
  const row = stmt.get(iri, cutoff);
  return Boolean(row);
}

/**
 * Prunes podping events older than the specified age in milliseconds.
 * Returns the number of pruned rows.
 */
export function pruneOldPodpings(olderThanMs: number, now: number = Date.now()): number {
  ensurePodpingTable();
  const db = getSpiderDb();
  const cutoff = now - olderThanMs;
  const stmt = db.prepare('DELETE FROM podping_events WHERE received_at < ?');
  const result = stmt.run(cutoff);
  return Number(result.changes);
}

/**
 * Clears all podping events from data/spider.db.
 */
export function clearPodpingEvents(): void {
  ensurePodpingTable();
  const db = getSpiderDb();
  db.exec('DELETE FROM podping_events');
}

/**
 * Class wrapper for Podping deduplication operations.
 */
export class PodpingDedupeManager {
  public record(event: PodpingRecordInput): boolean {
    return recordPodpingEvent(event);
  }

  public isSeen(tx_id: string): boolean {
    return isPodpingSeen(tx_id);
  }

  public getByTxId(tx_id: string): PodpingRecord | null {
    return getPodpingByTxId(tx_id);
  }

  public getByIri(iri: string, limit?: number): PodpingRecord[] {
    return getPodpingsByIri(iri, limit);
  }

  public hasRecent(iri: string, windowMs: number, now?: number): boolean {
    return hasRecentPodping(iri, windowMs, now);
  }

  public prune(olderThanMs: number, now?: number): number {
    return pruneOldPodpings(olderThanMs, now);
  }

  public clear(): void {
    clearPodpingEvents();
  }
}

export const podpingDedupeManager = new PodpingDedupeManager();
