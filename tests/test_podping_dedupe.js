/**
 * Unit Test Suite for Idempotent Podping Deduplication with native node:sqlite
 */

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const {
  recordPodpingEvent,
  isPodpingSeen,
  getPodpingByTxId,
  getPodpingsByIri,
  hasRecentPodping,
  pruneOldPodpings,
  clearPodpingEvents,
  podpingDedupeManager,
} = require('../src/ingest/podping-dedupe');
const { getSpiderDb } = require('../dist/db/spider-db');

function assert(condition, message) {
  if (!condition) {
    console.error(`Assertion Failed: ${message}`);
    process.exit(1);
  }
}

async function run() {
  console.log('--- Idempotent Podping Deduplication Unit Tests ---');

  const spiderDbPath = process.env.SPIDER_DB_PATH || path.resolve(process.cwd(), 'data/spider.db');
  console.log(`1. Target spider.db: ${spiderDbPath}`);

  // Clean previous test state
  clearPodpingEvents();

  // 1. Verify table and index schema directly in spider.db using native node:sqlite
  console.log('2. Verifying native node:sqlite schema & indexes for podping_events...');
  const rawDb = new DatabaseSync(spiderDbPath);

  const tableCheck = rawDb.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='podping_events'"
  ).get();
  assert(tableCheck !== undefined && tableCheck !== null, 'Table podping_events must exist in spider.db');

  const indexCheck = rawDb.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_podping_iri'"
  ).get();
  assert(indexCheck !== undefined && indexCheck !== null, 'Index idx_podping_iri must exist in spider.db');
  console.log('   [PASS] Schema and index verified in spider.db.');

  // 2. Idempotent insertion
  console.log('3. Testing idempotent insertion & deduplication...');
  const tx1 = 'hive-tx-001a';
  const iri1 = 'https://feed.podping.cloud/cyberpunk-daily.xml';
  const now = Date.now();

  const firstInsert = recordPodpingEvent({
    tx_id: tx1,
    podping_reason: 'update',
    iri: iri1,
    received_at: now,
  });
  assert(firstInsert === true, 'First insertion of tx1 must return true (fresh)');

  const duplicateInsert = recordPodpingEvent({
    tx_id: tx1,
    podping_reason: 'update',
    iri: iri1,
    received_at: now,
  });
  assert(duplicateInsert === false, 'Duplicate insertion of tx1 must return false (idempotent rejection)');

  assert(isPodpingSeen(tx1) === true, 'isPodpingSeen(tx1) must be true');
  assert(isPodpingSeen('hive-tx-non-existent') === false, 'Non-existent tx must return false');

  const retrieved = getPodpingByTxId(tx1);
  assert(retrieved !== null, 'Event must be retrievable by tx_id');
  assert(retrieved.tx_id === tx1, 'Retrieved tx_id matches');
  assert(retrieved.podping_reason === 'update', 'Retrieved reason matches');
  assert(retrieved.iri === iri1, 'Retrieved iri matches');
  assert(retrieved.received_at === now, 'Retrieved received_at matches');
  console.log('   [PASS] Idempotent insertion and duplicate rejection verified.');

  // 3. Testing queries on indexed IRI
  console.log('4. Testing IRI queries using idx_podping_iri...');
  recordPodpingEvent({
    tx_id: 'hive-tx-002b',
    podping_reason: 'live',
    iri: iri1,
    received_at: now + 5000,
  });
  recordPodpingEvent({
    tx_id: 'hive-tx-003c',
    podping_reason: 'liveEnd',
    iri: iri1,
    received_at: now + 10000,
  });

  const iriEvents = getPodpingsByIri(iri1);
  assert(iriEvents.length === 3, 'Must retrieve all 3 events for iri1');
  assert(iriEvents[0].tx_id === 'hive-tx-003c', 'Must be ordered newest first');
  assert(iriEvents[1].tx_id === 'hive-tx-002b', 'Second event matches');
  assert(iriEvents[2].tx_id === 'hive-tx-001a', 'Third event matches');
  console.log('   [PASS] Index-based IRI queries return ordered event history.');

  // 4. Testing Recency checks
  console.log('5. Testing time-window recency evaluation...');
  const isRecent = hasRecentPodping(iri1, 60000, now + 15000);
  assert(isRecent === true, 'hasRecentPodping should return true within window');

  const isOld = hasRecentPodping(iri1, 1000, now + 20000);
  assert(isOld === false, 'hasRecentPodping should return false outside window');

  const unknownIri = hasRecentPodping('https://unknown-feed.org/rss.xml', 60000);
  assert(unknownIri === false, 'Unseen IRI returns false');
  console.log('   [PASS] Recency window evaluations verified.');

  // 5. Testing Pruning
  console.log('6. Testing event pruning...');
  const oldTimestamp = now - 100000;
  recordPodpingEvent({
    tx_id: 'hive-tx-ancient',
    podping_reason: 'update',
    iri: 'https://ancient.example.com/rss.xml',
    received_at: oldTimestamp,
  });

  assert(isPodpingSeen('hive-tx-ancient') === true, 'Ancient tx is recorded');
  const prunedCount = pruneOldPodpings(50000, now);
  assert(prunedCount === 1, `Expected 1 pruned row, got ${prunedCount}`);
  assert(isPodpingSeen('hive-tx-ancient') === false, 'Ancient tx was deleted');
  assert(isPodpingSeen(tx1) === true, 'Recent tx1 was preserved');
  console.log('   [PASS] Pruning correctly purges events older than threshold.');

  // 6. Persistence across connection resets
  console.log('7. Verifying persistence across DatabaseSync instances...');
  rawDb.close();

  const freshDb = new DatabaseSync(spiderDbPath);
  const checkTx = freshDb.prepare('SELECT tx_id FROM podping_events WHERE tx_id = ?').get(tx1);
  assert(checkTx && checkTx.tx_id === tx1, 'tx1 must survive in spider.db after instance close');
  freshDb.close();
  console.log('   [PASS] Persistence verified across DB instances.');

  // Cleanup
  clearPodpingEvents();
  console.log('\n--- ALL PODPING DEDUPE TESTS PASSED ---');
}

run().catch((err) => {
  console.error('Podping dedupe test failed:', err);
  process.exit(1);
});

