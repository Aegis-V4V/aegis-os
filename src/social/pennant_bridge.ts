// src/social/pennant_bridge.ts
// Author & Maintainer: Alan Woodyard
import { spawn } from 'node:child_process';

export interface FleetBroadcastPayload {
  profile: string;
  message: string;
  url: string;
}

/**
 * Dispatches an outbound announcement via Pennant Social's verified broadcaster.
 * Avoids bundling external social protocol SDKs (ATProto, Nostr, ActivityPub) inside Aegis-OS.
 */
export function dispatchPennantBroadcast(payload: FleetBroadcastPayload): Promise<boolean> {
  return new Promise((resolve) => {
    const pennantScript = 'C:\\dev\\repos\\pennant-social\\Publish-FleetBroadcast.ps1';
    
    const ps = spawn('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy', 'Bypass',
      '-File', pennantScript,
      '-ProfileName', payload.profile,
      '-Message', payload.message,
      '-Url', payload.url
    ], { stdio: 'inherit' });

    ps.on('close', (code) => {
      resolve(code === 0);
    });

    ps.on('error', () => {
      resolve(false);
    });
  });
}
