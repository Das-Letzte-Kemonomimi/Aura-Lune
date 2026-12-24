import { errorMessage, invoke } from '../api/ipc';
import type { MaintenanceResult } from '../types/maintenance';
import { applyPreferences } from './portablePreferences';

let unread: MaintenanceResult | null = null;

/**
 * Fetches what a reset or restore did during this start and takes over its preferences. Call it
 * before the first render. A failure is logged: it is no reason not to show the app.
 */
export async function receiveMaintenanceResult(): Promise<void> {
  try {
    const result = await invoke<MaintenanceResult | null>('take_maintenance_result');
    if (!result) return;
    unread = result;
    applyPreferences(result.clear, result.interface);
  } catch (e: unknown) {
    console.warn('Failed to take over the maintenance result:', errorMessage(e));
  }
}

/** The result to tell the listener about, once. */
export function takeUnreadResult(): MaintenanceResult | null {
  const result = unread;
  unread = null;
  return result;
}
