import { XMLParser } from 'fast-xml-parser';
import { agoraRoomManager } from '../station/agora-room.ts';
import { horaiScheduler } from '../station/horai-scheduler.ts';
import { persistRoomPlaybackState } from '../db/spider-db.ts';

/**
 * Representation of a Podcasting 2.0 <podcast:remoteItem> reference.
 */
export interface AetherRemoteItem {
  feedGuid?: string;
  itemGuid: string;
  feedUrl?: string;
  medium?: 'music' | 'podcast' | string;
  title?: string;
}

/**
 * A single playable track in an Aether station.
 */
export interface AetherTrack {
  guid: string;
  uri: string;
  title: string;
  artist?: string;
  durationMs: number;
  feedGuid?: string;
  feedUrl?: string;
  remoteItem?: AetherRemoteItem;
  valueBlock?: unknown;
}

/**
 * Configuration for an Aether continuous synchronized station.
 */
export interface AetherStationConfig {
  stationId: string;
  title: string;
  feedUrl?: string;
  medium: 'musicL';
  epochAnchorMs: number;
  tracks: AetherTrack[];
  loopDurationMs: number;
}

/**
 * State snapshot of an Aether synchronized station at a given instant.
 */
export interface AetherSyncSnapshot {
  stationId: string;
  trackGuid: string;
  uri: string;
  positionMs: number;
  syncTimestampUtc: number;
  trackIndex: number;
  totalTracks: number;
  trackTitle: string;
  trackDurationMs: number;
  trackStartUtcMs: number;
  loopOffsetMs: number;
  loopDurationMs: number;
  loopIteration: number;
}

/**
 * Payload broadcast to listening cohorts.
 */
export interface AetherSyncBroadcast {
  trackGuid: string;
  uri: string;
  positionMs: number;
  syncTimestampUtc: number;
  stationId?: string;
  trackTitle?: string;
  trackIndex?: number;
  durationMs?: number;
}

/**
 * Cohort drift analysis report.
 */
export interface CohortDriftReport {
  stationId: string;
  reportedPositionMs: number;
  serverPositionMs: number;
  driftMs: number;
  syncStatus: 'IN_SYNC' | 'MICRO_ADJUST' | 'HARD_SEEK';
  recommendedPlaybackRate: number;
}

// â”€â”€â”€ Mathematical Core â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * Deterministic epoch offset calculation for an active track instance:
 * Track Position (ms) = (T_now_utc_ms - T_track_start_utc_ms)
 */
export function calculateTrackPosition(nowUtcMs: number, trackStartUtcMs: number): number {
  return Math.max(0, nowUtcMs - trackStartUtcMs);
}

/**
 * Deterministic cyclical playlist loop offset calculation:
 * Loop Offset = (T_now_utc_ms - T_epoch_anchor_ms) mod D_total
 * Handles positive/negative clock differences deterministically.
 */
export function calculateLoopOffset(nowUtcMs: number, epochAnchorMs: number, totalDurationMs: number): number {
  if (totalDurationMs <= 0) return 0;
  const elapsed = nowUtcMs - epochAnchorMs;
  return ((elapsed % totalDurationMs) + totalDurationMs) % totalDurationMs;
}

/**
 * Computes which iteration (cycle) of the cyclical loop the station is currently in.
 */
export function calculateLoopIteration(nowUtcMs: number, epochAnchorMs: number, totalDurationMs: number): number {
  if (totalDurationMs <= 0) return 0;
  return Math.floor((nowUtcMs - epochAnchorMs) / totalDurationMs);
}

/**
 * Derives active track index, seek position within track, and absolute UTC track start time
 * from a cyclical playlist without requiring server-side audio decoding or transcoding.
 */
export function deriveActiveTrack(
  tracks: AetherTrack[],
  epochAnchorMs: number,
  nowUtcMs: number,
  totalDurationMs?: number
): AetherSyncSnapshot {
  if (!tracks || tracks.length === 0) {
    throw new Error('Aether playlist contains no tracks.');
  }

  const loopDurationMs = totalDurationMs && totalDurationMs > 0
    ? totalDurationMs
    : tracks.reduce((acc, t) => acc + t.durationMs, 0);

  if (loopDurationMs <= 0) {
    throw new Error('Total loop duration must be greater than zero.');
  }

  const loopOffsetMs = calculateLoopOffset(nowUtcMs, epochAnchorMs, loopDurationMs);
  const loopIteration = calculateLoopIteration(nowUtcMs, epochAnchorMs, loopDurationMs);
  const cycleStartUtcMs = epochAnchorMs + loopIteration * loopDurationMs;

  let cumulativeMs = 0;
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    const nextCumulativeMs = cumulativeMs + track.durationMs;

    if (loopOffsetMs >= cumulativeMs && (loopOffsetMs < nextCumulativeMs || i === tracks.length - 1)) {
      const positionMs = loopOffsetMs - cumulativeMs;
      const trackStartUtcMs = cycleStartUtcMs + cumulativeMs;

      // Note: calculateTrackPosition(nowUtcMs, trackStartUtcMs) === positionMs
      return {
        stationId: '',
        trackGuid: track.guid,
        uri: track.uri,
        positionMs,
        syncTimestampUtc: nowUtcMs,
        trackIndex: i,
        totalTracks: tracks.length,
        trackTitle: track.title,
        trackDurationMs: track.durationMs,
        trackStartUtcMs,
        loopOffsetMs,
        loopDurationMs,
        loopIteration,
      };
    }

    cumulativeMs = nextCumulativeMs;
  }

  // Fallback to first track if boundary condition
  const first = tracks[0];
  return {
    stationId: '',
    trackGuid: first.guid,
    uri: first.uri,
    positionMs: 0,
    syncTimestampUtc: nowUtcMs,
    trackIndex: 0,
    totalTracks: tracks.length,
    trackTitle: first.title,
    trackDurationMs: first.durationMs,
    trackStartUtcMs: cycleStartUtcMs,
    loopOffsetMs: 0,
    loopDurationMs,
    loopIteration,
  };
}

// â”€â”€â”€ Feed Parser (PC2.0 musicL & remoteItem) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * Parses duration from seconds, milliseconds, or HH:MM:SS format to milliseconds.
 */
export function parseDurationToMs(durationVal: unknown): number {
  if (typeof durationVal === 'number') {
    // If greater than 100,000 assume already in milliseconds
    return durationVal > 100_000 ? durationVal : Math.round(durationVal * 1000);
  }

  if (typeof durationVal === 'string') {
    const trimmed = durationVal.trim();
    if (trimmed.includes(':')) {
      const parts = trimmed.split(':').map((p) => parseFloat(p));
      if (parts.length === 3) {
        return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
      } else if (parts.length === 2) {
        return Math.round((parts[0] * 60 + parts[1]) * 1000);
      }
    }
    const num = parseFloat(trimmed);
    if (!isNaN(num)) {
      return num > 100_000 ? Math.round(num) : Math.round(num * 1000);
    }
  }

  return 180_000; // 3 minute fallback
}

/**
 * Parses a Podcasting 2.0 RSS feed with medium="musicL" and <podcast:remoteItem>
 * into a typed AetherStationConfig.
 */
export function parseAetherFeed(
  xmlContent: string,
  options?: { defaultEpochAnchorMs?: number; stationId?: string }
): AetherStationConfig {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    isArray: (name) => [
      'item',
      'podcast:remoteItem',
      'podcast:track',
      'podcast:valueRecipient',
    ].includes(name),
  });

  const parsed = parser.parse(xmlContent);
  const channel = parsed.rss?.channel;
  if (!channel) {
    throw new Error('Invalid RSS structure: missing <channel>');
  }

  const medium = channel['podcast:medium'] || 'musicL';
  const stationId = options?.stationId || channel['podcast:guid'] || channel['link'] || 'aether-station-default';
  const title = channel['title'] || 'Aether Station';
  const feedUrl = channel['link'] || undefined;

  // Extract epoch anchor and loop duration from <podcast:liveItem> or options
  let epochAnchorMs = options?.defaultEpochAnchorMs ?? 0;
  let explicitLoopDurationMs: number | undefined = undefined;

  const liveItem = channel['podcast:liveItem'];
  if (liveItem) {
    if (liveItem['@_syncEpoch']) {
      epochAnchorMs = parseInt(liveItem['@_syncEpoch'], 10);
    } else if (liveItem['@_start']) {
      const parsedStart = Date.parse(liveItem['@_start']);
      if (!isNaN(parsedStart)) epochAnchorMs = parsedStart;
    }

    if (liveItem['@_loopDuration']) {
      explicitLoopDurationMs = parseInt(liveItem['@_loopDuration'], 10);
    }
  }

  const tracks: AetherTrack[] = [];

  // Pattern 1: Items array with enclosures and optional valueTimeSplit remoteItems
  if (Array.isArray(channel['item']) && channel['item'].length > 0) {
    for (let idx = 0; idx < channel['item'].length; idx++) {
      const it = channel['item'][idx];
      const itGuid = it['guid']?.['#text'] || it['guid'] || `track-${idx}`;
      const itTitle = it['title'] || `Track ${idx + 1}`;
      const itUri = it['enclosure']?.['@_url'] || it['link'] || '';
      const dur = parseDurationToMs(it['itunes:duration'] || it['duration'] || 180);

      let remoteItem: AetherRemoteItem | undefined = undefined;
      const vts = it['podcast:valueTimeSplit'] || it['podcast:value']?.['podcast:valueTimeSplit'];
      if (vts) {
        const rawRi = vts['podcast:remoteItem'];
        const ri = Array.isArray(rawRi) ? rawRi[0] : rawRi;
        if (ri) {
          remoteItem = {
            feedGuid: ri['@_feedGuid'],
            itemGuid: ri['@_itemGuid'],
            medium: ri['@_medium'] || 'music',
            title: ri['@_title'] || itTitle,
          };
        }
      }

      tracks.push({
        guid: itGuid,
        uri: itUri,
        title: itTitle,
        durationMs: dur,
        remoteItem,
        valueBlock: it['podcast:value'],
      });
    }
  }
  // Pattern 2: Channel-level remoteItems
  else if (Array.isArray(channel['podcast:remoteItem']) && channel['podcast:remoteItem'].length > 0) {
    for (let idx = 0; idx < channel['podcast:remoteItem'].length; idx++) {
      const ri = channel['podcast:remoteItem'][idx];
      const itemGuid = ri['@_itemGuid'] || `remote-${idx}`;
      const feedGuid = ri['@_feedGuid'];
      const trackTitle = ri['@_title'] || `Track ${idx + 1}`;
      const dur = parseDurationToMs(ri['@_duration'] || 180);

      tracks.push({
        guid: itemGuid,
        uri: ri['@_url'] || '',
        title: trackTitle,
        durationMs: dur,
        feedGuid,
        remoteItem: {
          feedGuid,
          itemGuid,
          medium: ri['@_medium'] || 'music',
          title: trackTitle,
        },
      });
    }
  }
  // Pattern 3: LiveItem playlist tracks
  else if (liveItem?.['podcast:playlist']?.['podcast:track']) {
    const rawTracks = liveItem['podcast:playlist']['podcast:track'];
    const trackList = Array.isArray(rawTracks) ? rawTracks : [rawTracks];

    for (let idx = 0; idx < trackList.length; idx++) {
      const tr = trackList[idx];
      const dur = parseDurationToMs(tr['@_duration'] || 180);
      tracks.push({
        guid: tr['@_guid'] || `track-${idx}`,
        uri: tr['@_src'] || tr['@_url'] || '',
        title: tr['@_title'] || `Track ${idx + 1}`,
        artist: tr['@_artist'] || undefined,
        durationMs: dur,
      });
    }
  }

  const computedTotal = tracks.reduce((sum, t) => sum + t.durationMs, 0);
  const loopDurationMs = explicitLoopDurationMs && explicitLoopDurationMs > 0
    ? explicitLoopDurationMs
    : computedTotal;

  return {
    stationId,
    title,
    feedUrl,
    medium: 'musicL',
    epochAnchorMs,
    tracks,
    loopDurationMs,
  };
}

// â”€â”€â”€ Aether Playout Queue Engine â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export class AetherSyncEngine {
  private stations = new Map<string, AetherStationConfig>();
  private roomStationBindings = new Map<string, string>(); // roomId -> stationId
  private broadcastSubscribers = new Map<string, Set<(b: AetherSyncBroadcast) => void>>();
  private activeBroadcasters = new Map<string, NodeJS.Timeout>();

  /**
   * Registers a station configuration.
   */
  public registerStation(station: AetherStationConfig): void {
    if (station.medium !== 'musicL') {
      console.warn(`[AetherSync] Station "${station.stationId}" has medium "${station.medium}"; expected "musicL".`);
    }
    this.stations.set(station.stationId, station);
  }

  /**
   * Retrieves a registered station configuration.
   */
  public getStation(stationId: string): AetherStationConfig | null {
    return this.stations.get(stationId) ?? null;
  }

  /**
   * Removes a station configuration.
   */
  public unregisterStation(stationId: string): void {
    this.stopAutoBroadcast(stationId);
    this.stations.delete(stationId);
  }

  /**
   * Binds an Agora room to an Aether station.
   */
  public bindStationToRoom(roomId: string, stationId: string): void {
    this.roomStationBindings.set(roomId, stationId);
    horaiScheduler.bindAetherRoom(roomId, stationId);
  }

  /**
   * Unbinds an Agora room.
   */
  public unbindRoom(roomId: string): void {
    this.roomStationBindings.delete(roomId);
    horaiScheduler.unbindAetherRoom(roomId);
  }

  /**
   * Gets current synchronized playhead snapshot for a station.
   */
  public getStationSync(stationId: string, nowUtcMs: number = Date.now()): AetherSyncSnapshot {
    const station = this.stations.get(stationId);
    if (!station) {
      throw new Error(`Aether station "${stationId}" is not registered.`);
    }

    const snapshot = deriveActiveTrack(
      station.tracks,
      station.epochAnchorMs,
      nowUtcMs,
      station.loopDurationMs
    );
    snapshot.stationId = station.stationId;
    return snapshot;
  }

  /**
   * Analyzes client reported drift against server deterministic truth.
   * Recommends playback rate micro-adjustment (0.98x - 1.02x) or hard seek.
   */
  public evaluateCohortDrift(
    stationId: string,
    reportedPositionMs: number,
    nowUtcMs: number = Date.now()
  ): CohortDriftReport {
    const snapshot = this.getStationSync(stationId, nowUtcMs);
    const serverPositionMs = snapshot.positionMs;
    const driftMs = reportedPositionMs - serverPositionMs;

    let syncStatus: 'IN_SYNC' | 'MICRO_ADJUST' | 'HARD_SEEK' = 'IN_SYNC';
    let recommendedPlaybackRate = 1.0;

    const absDrift = Math.abs(driftMs);
    if (absDrift <= 150) {
      syncStatus = 'IN_SYNC';
      recommendedPlaybackRate = 1.0;
    } else if (absDrift <= 3000) {
      syncStatus = 'MICRO_ADJUST';
      // If listener is behind server (negative drift), speed up slightly; if ahead, slow down.
      recommendedPlaybackRate = driftMs < 0 ? 1.02 : 0.98;
    } else {
      syncStatus = 'HARD_SEEK';
      recommendedPlaybackRate = 1.0;
    }

    return {
      stationId,
      reportedPositionMs,
      serverPositionMs,
      driftMs,
      syncStatus,
      recommendedPlaybackRate,
    };
  }

  /**
   * Subscribes a listener callback to sync broadcasts for a given station or room.
   */
  public onBroadcast(targetId: string, callback: (b: AetherSyncBroadcast) => void): () => void {
    const subs = this.broadcastSubscribers.get(targetId) ?? new Set();
    subs.add(callback);
    this.broadcastSubscribers.set(targetId, subs);

    return () => {
      subs.delete(callback);
      if (subs.size === 0) this.broadcastSubscribers.delete(targetId);
    };
  }

  /**
   * Auto-broadcasts a sync update to cohort subscribers and connected Agora room.
   */
  public broadcastCohortSync(targetId: string, nowUtcMs: number = Date.now()): AetherSyncBroadcast {
    const stationId = this.roomStationBindings.get(targetId) || targetId;
    const snapshot = this.getStationSync(stationId, nowUtcMs);

    const broadcast: AetherSyncBroadcast = {
      trackGuid: snapshot.trackGuid,
      uri: snapshot.uri,
      positionMs: snapshot.positionMs,
      syncTimestampUtc: snapshot.syncTimestampUtc,
      stationId: snapshot.stationId,
      trackTitle: snapshot.trackTitle,
      trackIndex: snapshot.trackIndex,
      durationMs: snapshot.trackDurationMs,
    };

    // 1. Notify direct Aether cohort subscribers
    const subscribers = this.broadcastSubscribers.get(targetId);
    if (subscribers) {
      for (const cb of subscribers) {
        try {
          cb(broadcast);
        } catch (err) {
          console.error(`[AetherSync] Error in broadcast subscriber callback for "${targetId}":`, err);
        }
      }
    }

    // 2. State Machine Hook: Update Agora room state and emit AgoraRoomEvent
    const roomId = this.roomStationBindings.has(targetId) ? targetId : undefined;
    if (roomId) {
      agoraRoomManager.broadcastAetherSync(roomId, broadcast);
    }

    return broadcast;
  }

  /**
   * State Machine Hook integrating with Agora & Horai:
   * Synchronizes an Agora room to its bound Aether cyclical station.
   */
  public syncRoom(roomId: string, nowUtcMs: number = Date.now()): AetherSyncSnapshot | null {
    const stationId = this.roomStationBindings.get(roomId);
    if (!stationId) return null;

    const snapshot = this.getStationSync(stationId, nowUtcMs);
    let room = agoraRoomManager.getRoom(roomId);

    if (!room) {
      room = agoraRoomManager.initializeEpisodeRoom(
        roomId,
        snapshot.uri,
        snapshot.trackGuid,
        snapshot.trackTitle
      );
    }

    const trackChanged = room.episodeGuid !== snapshot.trackGuid;
    room.episodeGuid = snapshot.trackGuid;
    room.episodeTitle = snapshot.trackTitle;
    room.playbackPositionMs = snapshot.positionMs;
    room.playbackLastUpdatedAt = snapshot.syncTimestampUtc;
    room.isPlaying = true;
    persistRoomPlaybackState(room);

    // Auto-broadcast payload to cohort
    this.broadcastCohortSync(roomId, nowUtcMs);

    return snapshot;
  }

  /**
   * Starts periodic cohort auto-broadcasting for a station or room.
   */
  public startAutoBroadcast(targetId: string, intervalMs: number = 1000): () => void {
    this.stopAutoBroadcast(targetId);

    // Fire initial broadcast immediately
    this.broadcastCohortSync(targetId);

    const timer = setInterval(() => {
      this.broadcastCohortSync(targetId);
    }, intervalMs);

    this.activeBroadcasters.set(targetId, timer);

    return () => this.stopAutoBroadcast(targetId);
  }

  /**
   * Stops periodic cohort auto-broadcasting.
   */
  public stopAutoBroadcast(targetId: string): void {
    const timer = this.activeBroadcasters.get(targetId);
    if (timer) {
      clearInterval(timer);
      this.activeBroadcasters.delete(targetId);
    }
  }
}

export const aetherSyncEngine = new AetherSyncEngine();

