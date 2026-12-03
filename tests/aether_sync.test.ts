// tests/aether_sync.test.ts
// Maintained strictly by Alan Woodyard
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateTrackPosition } from '../src/sync/aether-sync.ts';
import { horaiScheduler } from '../src/station/horai-scheduler.ts';

describe('Aether SYNCED Engine Suite', () => {
  it('calculates deterministic track playback offset against UTC wall-clock', () => {
    const trackStartUtcMs = 1700000000000;
    const nowUtcMs = 1700000045000; // 45 seconds into playout
    const positionMs = calculateTrackPosition(nowUtcMs, trackStartUtcMs);

    assert.equal(positionMs, 45000);
  });

  it('programs and retrieves linear playout items via Horai Scheduler', () => {
    const roomId = 'room-sovereign-radio';
    const now = Date.now();
    
    horaiScheduler.addScheduledItem(roomId, {
      title: 'Postmodern Cereal Playout',
      feedUrl: 'https://aegis-os.org/feeds/cereal.xml',
      episodeGuid: 'cereal-ep-42',
      startTime: now - 10000,
      durationMs: 60000
    });

    const current = horaiScheduler.getScheduledItem(roomId, now);
    assert.ok(current, 'Must retrieve currently active scheduled item');
    assert.equal(current.episodeGuid, 'cereal-ep-42');
  });
});
