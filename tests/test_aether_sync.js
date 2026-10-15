/**
 * Unit & Integration Test Suite for Aether SYNCED Playout Queue Engine
 * Tests deterministic wall-clock client synchronization, cyclical playlists (medium="musicL", <podcast:remoteItem>),
 * Agora/Horai state machine hooks, and cohort broadcasting.
 */

const fs = require('fs');
const path = require('path');
const {
  calculateTrackPosition,
  calculateLoopOffset,
  calculateLoopIteration,
  deriveActiveTrack,
  parseDurationToMs,
  parseAetherFeed,
  aetherSyncEngine,
} = require('../src/sync/aether-sync');
const { agoraRoomManager } = require('../dist/modules/agora-room');
const { horaiScheduler } = require('../dist/modules/horai-scheduler');
const { loadRoomPlaybackState } = require('../dist/db/spider-db');

function assert(condition, message) {
  if (!condition) {
    console.error(`Assertion Failed: ${message}`);
    process.exit(1);
  }
}

async function run() {
  console.log('--- Aether SYNCED Playout Queue Engine Test Suite ---');

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // 1. Deterministic Epoch Offset Calculation
  // Track Position (ms) = (T_now_utc_ms - T_track_start_utc_ms)
  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  console.log('1. Testing deterministic epoch offset calculation...');
  const tTrackStart = 1782777600000;
  const tNow = 1782777645123;
  const expectedTrackPos = 45123;

  const calculatedPos = calculateTrackPosition(tNow, tTrackStart);
  assert(calculatedPos === expectedTrackPos, `Track position must be ${expectedTrackPos}ms, got ${calculatedPos}`);
  
  // Boundary check: tNow < tTrackStart clamps cleanly to 0
  assert(calculateTrackPosition(tTrackStart - 1000, tTrackStart) === 0, 'Negative offset clamps to 0');
  console.log('   [PASS] Deterministic track position formula verified: T_now - T_start.');

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // 2. Deterministic Cyclical Playlist Loop Offset Calculation
  // Loop Offset = (T_now_utc_ms - T_epoch_anchor_ms) mod D_total
  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  console.log('2. Testing deterministic cyclical playlist loop offset (D_total = sum d_i)...');
  const epochAnchor = 1782777600000; // June 30, 2026 12:00:00 AM UTC
  const dTotal = 720000; // 12 minutes (720,000 ms)

  // Exactly at anchor: offset 0
  assert(calculateLoopOffset(epochAnchor, epochAnchor, dTotal) === 0, 'At anchor, loop offset is 0');

  // Halfway through loop: offset 360,000ms
  assert(calculateLoopOffset(epochAnchor + 360000, epochAnchor, dTotal) === 360000, 'Halfway offset is 360,000ms');

  // End of first cycle: exactly on boundary
  assert(calculateLoopOffset(epochAnchor + dTotal, epochAnchor, dTotal) === 0, 'Boundary offset wraps to 0');

  // Into cycle 3 (2.5 cycles elapsed): offset should be 360,000ms
  const tCycle2Point5 = epochAnchor + (dTotal * 2) + 360000;
  assert(calculateLoopOffset(tCycle2Point5, epochAnchor, dTotal) === 360000, 'Cycle 3 halfway offset matches');
  assert(calculateLoopIteration(tCycle2Point5, epochAnchor, dTotal) === 2, 'Loop iteration index is 2');
  console.log('   [PASS] Cyclical playlist loop offset math verified: (T_now - T_anchor) mod D_total.');

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // 3. Derive Active Track Index & Seek Position Without Server-Side Audio Decoding
  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  console.log('3. Testing active track index & seek position derivation...');
  const testTracks = [
    {
      guid: 'track-01-synth',
      uri: 'https://cdn.aether.test/neon-awakening.mp3',
      title: 'Neon Awakening',
      durationMs: 180000, // 3:00 (180,000 ms)
    },
    {
      guid: 'track-02-retro',
      uri: 'https://cdn.aether.test/retro-grid.mp3',
      title: 'Retro Grid',
      durationMs: 240000, // 4:00 (240,000 ms)
    },
    {
      guid: 'track-03-drift',
      uri: 'https://cdn.aether.test/aether-run.mp3',
      title: 'Aether Run',
      durationMs: 300000, // 5:00 (300,000 ms)
    },
  ];
  // Total D_total = 180,000 + 240,000 + 300,000 = 720,000 ms

  // At t = 0 (offset 0): Track 0, position 0
  const snap0 = deriveActiveTrack(testTracks, epochAnchor, epochAnchor, dTotal);
  assert(snap0.trackIndex === 0, 'At t=0, track index must be 0');
  assert(snap0.trackGuid === 'track-01-synth', 'Track GUID matches Track 0');
  assert(snap0.positionMs === 0, 'Seek position is 0ms');
  assert(snap0.trackStartUtcMs === epochAnchor, 'Track start UTC matches epoch anchor');

  // At t = 100,000ms: Track 0, position 100,000ms
  const snap100k = deriveActiveTrack(testTracks, epochAnchor, epochAnchor + 100000, dTotal);
  assert(snap100k.trackIndex === 0, 'At 100s, track index is 0');
  assert(snap100k.positionMs === 100000, 'Seek position is 100,000ms');
  assert(calculateTrackPosition(epochAnchor + 100000, snap100k.trackStartUtcMs) === 100000, 'Epoch invariant holds');

  // At t = 180,000ms: Track 1 starts, position 0
  const snap180k = deriveActiveTrack(testTracks, epochAnchor, epochAnchor + 180000, dTotal);
  assert(snap180k.trackIndex === 1, 'At 180s, track index is 1 (Retro Grid)');
  assert(snap180k.trackGuid === 'track-02-retro', 'Track 1 GUID matches');
  assert(snap180k.positionMs === 0, 'Track 1 seek position is 0ms');

  // At t = 300,000ms (180k + 120k): Track 1, position 120,000ms
  const snap300k = deriveActiveTrack(testTracks, epochAnchor, epochAnchor + 300000, dTotal);
  assert(snap300k.trackIndex === 1, 'At 300s, track index is 1');
  assert(snap300k.positionMs === 120000, 'Track 1 seek position is 120,000ms');

  // At t = 420,000ms (180k + 240k): Track 2 starts, position 0
  const snap420k = deriveActiveTrack(testTracks, epochAnchor, epochAnchor + 420000, dTotal);
  assert(snap420k.trackIndex === 2, 'At 420s, track index is 2 (Aether Run)');
  assert(snap420k.trackGuid === 'track-03-drift', 'Track 2 GUID matches');
  assert(snap420k.positionMs === 0, 'Track 2 seek position is 0ms');

  // At t = 719,999ms (last millisecond of cycle): Track 2, position 299,999ms
  const snapLast = deriveActiveTrack(testTracks, epochAnchor, epochAnchor + 719999, dTotal);
  assert(snapLast.trackIndex === 2, 'At 719,999ms, track index is 2');
  assert(snapLast.positionMs === 299999, 'Track 2 seek position is 299,999ms');
  assert(snapLast.loopIteration === 0, 'Cycle iteration is 0');

  // At t = 720,000ms (first millisecond of cycle 1): Track 0 wraps, position 0ms
  const snapWrap = deriveActiveTrack(testTracks, epochAnchor, epochAnchor + 720000, dTotal);
  assert(snapWrap.trackIndex === 0, 'At 720,000ms, track index wraps to 0');
  assert(snapWrap.positionMs === 0, 'Seek position resets to 0ms');
  assert(snapWrap.loopIteration === 1, 'Cycle iteration increments to 1');
  console.log('   [PASS] Track index and seek positions derived deterministically without audio decoding.');

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // 4. Continuous 24-Hour Cohort Simulation
  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  console.log('4. Simulating continuous 24-hour listening cohort across multiple hours...');
  const hours = [1, 4, 8, 12, 18, 24, 48];
  for (const h of hours) {
    const elapsedMs = h * 3600 * 1000;
    const simTime = epochAnchor + elapsedMs;

    const snapSim = deriveActiveTrack(testTracks, epochAnchor, simTime, dTotal);
    
    // Check mathematical consistency
    assert(snapSim.loopDurationMs === dTotal, 'Loop duration matches');
    assert(snapSim.positionMs >= 0 && snapSim.positionMs < snapSim.trackDurationMs, 'Seek within track boundaries');
    assert(
      snapSim.positionMs === calculateTrackPosition(simTime, snapSim.trackStartUtcMs),
      `Epoch offset invariant must hold at T=${h}h`
    );
  }
  console.log('   [PASS] 24-hour and 48-hour continuous cohort listening simulation verified.');

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // 5. Ingestion of PC2.0 RSS Feed with medium="musicL" & <podcast:remoteItem>
  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  console.log('5. Parsing PC2.0 RSS feed with medium="musicL" & <podcast:remoteItem>...');
  const xmlPath = path.resolve(__dirname, '../docs/aether/feed-examples/synced-radio-station.xml');
  const xmlContent = fs.readFileSync(xmlPath, 'utf8');

  const stationConfig = parseAetherFeed(xmlContent, {
    defaultEpochAnchorMs: epochAnchor,
    stationId: 'midnight-synthwave-drift',
  });

  assert(stationConfig.stationId === 'midnight-synthwave-drift', 'Station ID matches');
  assert(stationConfig.medium === 'musicL', 'Medium must be musicL');
  assert(stationConfig.tracks.length === 3, 'Must parse 3 tracks from feed');
  assert(stationConfig.loopDurationMs === 671000, `Loop duration must be 671,000ms (221s + 207s + 243s), got ${stationConfig.loopDurationMs}`);

  // Verify remoteItem metadata preservation
  const track1 = stationConfig.tracks[0];
  assert(track1.guid === 'aether-seg-0001', 'Track 1 GUID matches');
  assert(track1.durationMs === 221000, 'Track 1 duration is 221,000ms');
  assert(track1.remoteItem !== undefined, 'RemoteItem is present');
  assert(track1.remoteItem.itemGuid === 'track-aaa1-0001', 'Remote itemGuid matches');
  assert(track1.remoteItem.medium === 'music', 'Remote medium is music');

  const track2 = stationConfig.tracks[1];
  assert(track2.remoteItem.itemGuid === 'track-bbb2-0002', 'Track 2 remote itemGuid matches');
  assert(track2.durationMs === 207000, 'Track 2 duration is 207,000ms');

  const track3 = stationConfig.tracks[2];
  assert(track3.remoteItem.itemGuid === 'track-ccc3-0003', 'Track 3 remote itemGuid matches');
  assert(track3.durationMs === 243000, 'Track 3 duration is 243,000ms');
  console.log('   [PASS] PC2.0 musicL feed with remoteItem valueTimeSplit parsed successfully.');

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // 6. State Machine Hooks: Agora & Horai Auto-Broadcast Integration
  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  console.log('6. Testing state machine hooks integrating with Agora & Horai...');
  const roomId = 'test-aether-agora-cohort-room';

  // Register station with engine
  aetherSyncEngine.registerStation(stationConfig);
  aetherSyncEngine.bindStationToRoom(roomId, stationConfig.stationId);

  // Set up broadcast receiver to verify payload format
  let receivedBroadcast = null;
  const unbindBroadcast = aetherSyncEngine.onBroadcast(roomId, (b) => {
    receivedBroadcast = b;
  });

  // Verify Agora event listener receives AETHER_SYNC
  let agoraSyncEvent = null;
  agoraRoomManager.onEvent(roomId, (evt) => {
    if (evt.type === 'AETHER_SYNC') {
      agoraSyncEvent = evt;
    }
  });

  // Test Time 1: 50s into track 1
  const testTime1 = epochAnchor + 50000;
  const snapshot1 = aetherSyncEngine.syncRoom(roomId, testTime1);

  assert(snapshot1 !== null, 'Room snapshot must not be null');
  assert(snapshot1.trackIndex === 0, 'Active track is track 0');
  assert(snapshot1.positionMs === 50000, 'Seek position is 50,000ms');

  // Verify payload properties: { trackGuid, uri, positionMs, syncTimestampUtc }
  assert(receivedBroadcast !== null, 'Cohort broadcast was dispatched');
  assert(receivedBroadcast.trackGuid === 'aether-seg-0001', 'Broadcast trackGuid matches');
  assert(receivedBroadcast.positionMs === 50000, 'Broadcast positionMs matches');
  assert(receivedBroadcast.syncTimestampUtc === testTime1, 'Broadcast syncTimestampUtc matches');
  assert(receivedBroadcast.uri.includes('track-aaa1-0001.mp3'), 'Broadcast uri matches');

  // Verify Agora room received event
  assert(agoraSyncEvent !== null, 'Agora received AETHER_SYNC event');
  assert(agoraSyncEvent.positionMs === 50000, 'Agora event position matches');

  // Verify Agora room playback state persisted in spider.db
  const persistedRoom = loadRoomPlaybackState(roomId);
  assert(persistedRoom !== null, 'Room state must be persisted in spider.db');
  assert(persistedRoom.episodeGuid === 'aether-seg-0001', 'Persisted episodeGuid matches');
  assert(persistedRoom.playbackPositionMs === 50000, 'Persisted position matches');
  assert(persistedRoom.isPlaying === true, 'Persisted isPlaying is true');

  // Test Horai playout delegation
  // At testTime2: 250s after anchor (221s Track 1 finished, 29s into Track 2)
  const testTime2 = epochAnchor + 250000;
  horaiScheduler.checkPlayout(roomId, testTime2);

  const roomAfterHorai = agoraRoomManager.getRoom(roomId);
  assert(roomAfterHorai !== null, 'Agora room exists');
  assert(roomAfterHorai.episodeGuid === 'aether-seg-0002', 'Horai transitioned to Track 2');
  assert(roomAfterHorai.playbackPositionMs === 29000, `Track 2 position must be 29,000ms, got ${roomAfterHorai.playbackPositionMs}`);
  assert(receivedBroadcast.trackGuid === 'aether-seg-0002', 'Cohort broadcast updated to Track 2');
  console.log('   [PASS] State machine hooks with Agora, Horai, and cohort broadcasting verified.');

  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // 7. Cohort Drift Evaluation & Playback Rate Compensation
  // â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  console.log('7. Testing cohort drift evaluation & micro-rate recommendations...');
  const evalTime = epochAnchor + 60000; // Server position = 60,000ms

  // In-sync listener (within +/- 150ms)
  const driftInSync = aetherSyncEngine.evaluateCohortDrift(stationConfig.stationId, 60080, evalTime);
  assert(driftInSync.syncStatus === 'IN_SYNC', 'Drift 80ms is IN_SYNC');
  assert(driftInSync.recommendedPlaybackRate === 1.0, 'Playback rate is 1.0');

  // Listener slightly behind by 300ms (-300ms drift): recommend 1.02x to catch up smoothly
  const driftBehind = aetherSyncEngine.evaluateCohortDrift(stationConfig.stationId, 59700, evalTime);
  assert(driftBehind.syncStatus === 'MICRO_ADJUST', 'Drift -300ms is MICRO_ADJUST');
  assert(driftBehind.recommendedPlaybackRate === 1.02, 'Behind listener recommended rate 1.02');

  // Listener slightly ahead by 500ms (+500ms drift): recommend 0.98x to slow down smoothly
  const driftAhead = aetherSyncEngine.evaluateCohortDrift(stationConfig.stationId, 60500, evalTime);
  assert(driftAhead.syncStatus === 'MICRO_ADJUST', 'Drift +500ms is MICRO_ADJUST');
  assert(driftAhead.recommendedPlaybackRate === 0.98, 'Ahead listener recommended rate 0.98');

  // Severe desync (10 seconds off): recommend HARD_SEEK
  const driftSevere = aetherSyncEngine.evaluateCohortDrift(stationConfig.stationId, 50000, evalTime);
  assert(driftSevere.syncStatus === 'HARD_SEEK', 'Drift 10,000ms requires HARD_SEEK');

  console.log('   [PASS] Cohort drift evaluations and micro-rate adjustments verified.');

  // Clean up
  unbindBroadcast();
  aetherSyncEngine.unbindRoom(roomId);
  aetherSyncEngine.unregisterStation(stationConfig.stationId);

  console.log('\n--- ALL AETHER SYNC TESTS PASSED ---');
}

run().catch((err) => {
  console.error('Aether sync test crashed:', err);
  process.exit(1);
});

