/**
 * How much of the window anyone can see, so that visuals can rest.
 *
 * The backend reports tray, focus, minimize and workspace (`setup/window_activity.rs`); the page
 * adds `document.hidden`, which some desktops report on their own. Either one is enough to hide.
 */
import { createSnapshotStore, useSnapshot } from './snapshotStore';

/** What the backend reports. `background`: on screen while the user works in another window. */
export type HostActivity = 'active' | 'background' | 'hidden';
/** `frozen`: in the background, and the user chose to freeze the visuals there. */
export type WindowActivity = HostActivity | 'frozen';

let hostActivity: HostActivity = 'active';
let freezesInBackground = false;
const store = createSnapshotStore<WindowActivity>('active');

function effectiveActivity(): WindowActivity {
  if (typeof document !== 'undefined' && document.hidden) return 'hidden';
  return hostActivity === 'background' && freezesInBackground ? 'frozen' : hostActivity;
}

function update(): void {
  const activity = effectiveActivity();
  // Looping CSS animations rest through this (`--loop-play` in `styles/theme.css`).
  if (typeof document !== 'undefined') document.documentElement.dataset.activity = activity;
  store.set(activity);
}

// Lives as long as the page. Tests of plain models load this without a DOM.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', update);
  update();
}

export const currentWindowActivity = store.get;
export const subscribeWindowActivity = store.subscribe;
export const useWindowActivity = () => useSnapshot(store);

/** Takes over what the backend knows about the window. */
export function setHostActivity(activity: HostActivity): void {
  hostActivity = activity;
  update();
}

/** The user's choice for a window in the background. */
export function setFreezesInBackground(freezes: boolean): void {
  freezesInBackground = freezes;
  update();
}
