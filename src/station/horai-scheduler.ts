import { agoraRoomManager } from './agora-room.ts';
import {
  persistTimetableItem,
  loadRoomTimetable,
  deleteRoomTimetable
} from '../db/spider-db.ts';

export interface ScheduledItem {
  id: string;
  title: string;
  feedUrl: string;
  episodeGuid: string;
  startTime: number; // Epoch timestamp (ms)
  duration: number;  // Duration in milliseconds
}

interface CacheEntry {
  data: ScheduledItem[];
  expiresAt: number;
}

/**
 * Horai (Scheduler & Automation Coordinator) Module
 * Part of the Air/Mechanics family: manages scheduling timelines, metadata caching, and automated room triggers.
 */
class HoraiScheduler {
  private schedules = new Map<string, ScheduledItem[]>();
  private scheduleCache = new Map<string, CacheEntry>();
  private aetherRooms = new Map<string, string>(); // roomId -> stationId
  
  public cacheHits = 0;
  public cacheMisses = 0;
  private cacheTtlMs = 10000; // 10s TTL for validation testing

  /**
   * Binds an Agora room to an Aether continuous synchronized station.
   */
  public bindAetherRoom(roomId: string, stationId: string): void {
    this.aetherRooms.set(roomId, stationId);
  }

  /**
   * Unbinds an Agora room from an Aether station.
   */
  public unbindAetherRoom(roomId: string): void {
    this.aetherRooms.delete(roomId);
  }

  /**
   * Returns the bound Aether stationId for a room, if any.
   */
  public getAetherRoomStation(roomId: string): string | undefined {
    return this.aetherRooms.get(roomId);
  }

  /**
   * Adds an item to the linear playout schedule for a specific room.
   */
  public addScheduledItem(roomId: string, item: ScheduledItem & { durationMs?: number; id?: string }): void {
    const duration = item.duration ?? item.durationMs;
    if (duration == null || Number.isNaN(duration)) {
      throw new Error('Scheduled item requires duration or durationMs.');
    }

    const stored: ScheduledItem = {
      id: item.id || `${roomId}:${item.episodeGuid}:${item.startTime}`,
      title: item.title,
      feedUrl: item.feedUrl,
      episodeGuid: item.episodeGuid,
      startTime: item.startTime,
      duration,
    };

    persistTimetableItem(roomId, stored);

    const list = loadRoomTimetable(roomId);
    this.schedules.set(roomId, list);
    
    // Invalidate the cache for this room
    this.scheduleCache.delete(roomId);
    
    console.log(`[Horai] Scheduled item "${item.title}" in room "${roomId}" at ${new Date(item.startTime).toISOString()}`);
  }

  /**
   * Looks up what is currently scheduled to play at a specific timestamp.
   */
  public getScheduledItem(roomId: string, timestamp: number = Date.now()): ScheduledItem | null {
    const list = loadRoomTimetable(roomId);
    if (!list || list.length === 0) return null;

    // Find the item whose active interval [startTime, startTime + duration] covers the timestamp
    const active = list.find(item => {
      const endTime = item.startTime + item.duration;
      return timestamp >= item.startTime && timestamp <= endTime;
    });

    return active ?? null;
  }

  /**
   * Cache-backed lookup of upcoming items starting after the given timestamp.
   */
  public getUpcomingSchedule(roomId: string, timestamp: number = Date.now(), limit = 5): ScheduledItem[] {
    const cacheKey = `${roomId}_${limit}`;
    const cached = this.scheduleCache.get(cacheKey);

    if (cached && cached.expiresAt > Date.now()) {
      this.cacheHits++;
      return cached.data;
    }

    this.cacheMisses++;
    const list = loadRoomTimetable(roomId);
    const upcoming = list
      .filter(item => item.startTime > timestamp)
      .slice(0, limit);

    this.scheduleCache.set(cacheKey, {
      data: upcoming,
      expiresAt: Date.now() + this.cacheTtlMs
    });

    return upcoming;
  }

  /**
   * Tick automation function: updates the associated Agora room based on the schedule at the given timestamp.
   * Auto-transitions tracks on time and handles room opening/playback changes.
   */
  public checkPlayout(roomId: string, timestamp: number = Date.now()): void {
    const aetherStationId = this.aetherRooms.get(roomId);
    if (aetherStationId) {
      const { aetherSyncEngine } = require('./aether-sync');
      aetherSyncEngine.syncRoom(roomId, timestamp);
      return;
    }

    const activeItem = this.getScheduledItem(roomId, timestamp);
    
    if (activeItem) {
      let room = agoraRoomManager.getRoom(roomId);
      if (!room) {
        console.log(`[Horai] Timetable active. Auto-opening Agora room for "${activeItem.title}"`);
        room = agoraRoomManager.initializeEpisodeRoom(
          roomId,
          activeItem.feedUrl,
          activeItem.episodeGuid,
          activeItem.title
        );
      }

      // Sync the room properties with the active scheduled item
      if (room.feedUrl !== activeItem.feedUrl || room.episodeGuid !== activeItem.episodeGuid) {
        console.log(`[Horai] Timetable event transition: advancing to track "${activeItem.title}"`);
        agoraRoomManager.syncRoomWithSchedule(roomId);
      } else if (!room.isPlaying) {
        // If room is initialized but not playing, start it
        agoraRoomManager.startRoomPlayback(roomId);
      }
    } else {
      // No active scheduled item
      const room = agoraRoomManager.getRoom(roomId);
      if (room && room.isPlaying) {
        console.log(`[Horai] Timetable event finished. Stopping room playback.`);
        agoraRoomManager.stopRoomPlayback(roomId);
      }
    }
  }

  /**
   * Gets the complete list of scheduled items for a room.
   */
  public getRoomSchedule(roomId: string): ScheduledItem[] {
    return loadRoomTimetable(roomId);
  }

  /**
   * Clears all scheduled events for a room.
   */
  public clearRoomSchedule(roomId: string): void {
    deleteRoomTimetable(roomId);
    this.schedules.delete(roomId);
    this.scheduleCache.delete(roomId);
    console.log(`[Horai] Cleared all scheduled events for room "${roomId}"`);
  }
}

export const horaiScheduler = new HoraiScheduler();
