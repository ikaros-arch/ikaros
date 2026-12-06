/**
 * Phase I.3 step 8: keep the mirror current while the app is in use, without
 * anyone pressing Update.
 *
 * **The probe is a gate, not a work list.** A tick asks
 * `api.offline_freshness` whether anything changed — one indexed lookup per
 * view, ~1.3 ms server-side, about 86 ms for all 66 — and if anything did, it
 * runs a normal full sync. The usual tick is therefore one small POST that
 * comes back "nothing" and does nothing else. That is why migration 058
 * survives the delta: the delta superseded it for *applying* a change, never
 * for *detecting* one, because resolving a delta costs 23-1,130 ms per view
 * (measured 2026-10-04, `edit_object_pottery` the outlier at 15 uuid columns
 * over 108k rows).
 *
 * **Why the flagged views are not synced on their own**, which was the first
 * design and was wrong: the watermark is shared across the whole snapshot
 * (see `plan.js`), and `getGlobalWatermark` takes the minimum across views.
 * Syncing a subset advances only that subset, leaving the minimum where it
 * was — so the next probe asks the same question from the same xid, flags the
 * same views, and syncs them again. On the iPad (2026-10-05) that showed up
 * as `edit_actor` being refetched on every tick, forever. The flagged list is
 * now only reported, for diagnostics.
 *
 * It also explains a thing that looks odd in the logs: the probe has no
 * column awareness, so a single `prod.actor` write flags `edit_actor` *and*
 * the six views that join it, while the column-aware delta then resolves most
 * of them to `none`. A gate that over-reports is the safe direction — it
 * costs one delta call, not a refetch.
 *
 * **What it deliberately does not do:**
 *  - Run when offline, or when the app is not visible. A suspended WebView
 *    stops its timers anyway, but checking `document.hidden` makes that
 *    explicit and testable rather than relying on iOS to do it.
 *  - Overlap a manual sync, or itself. A tick that is still working when the
 *    next one is due is skipped, not queued — the point is to stay current,
 *    and a backlog of ticks cannot do that better than one fresh tick.
 *  - Report its failures to the user. A tick runs detached from any action,
 *    so a failure is logged and retried next time; the manual sync is the
 *    path that surfaces errors.
 *  - Refresh the views that migration 065 forces to a whole refetch
 *    (today just `edit_actor`, because `settings` is excluded from
 *    `prod.actor`'s audit trigger). `offline_freshness` cannot see a column
 *    exclusion, so it reports those unchanged and the poll leaves them alone
 *    — which is right, because the alternative is refetching them on every
 *    single tick. They refresh on a manual sync, and online the app reads
 *    `edit_actor` live anyway, so the only exposure is going offline without
 *    having synced since changing a setting.
 */
import { fetchFreshness, getGlobalWatermark, liveRequest } from './snapshot';
import { OFFLINE_VIEW_NAMES } from './manifest';

/**
 * How often a tick runs.
 *
 * A policy choice, not a derived one, so here is the cost it is chosen
 * against: a tick is one `offline_freshness` call over 66 views, roughly
 * 86 ms of server-side index lookups plus a round trip. At 30 s that is
 * 120 ticks per device-hour, about 10 s of server CPU — negligible for a
 * handful of tablets, and it bounds how stale another device's edit can be
 * at half a minute. Lower it if that feels slow; the cost is linear and
 * small. It is a parameter rather than a constant for exactly that reason.
 */
export const POLL_INTERVAL_MS = 30_000;

/**
 * One poll cycle: probe, and sync if the probe says anything moved.
 *
 * @param {{rowStore: object, sync: Function, request?: Function,
 *   views?: string[], onError?: Function}} opts
 *   `sync` runs a full sync — in practice `prepareSnapshot` — and is injected
 *   so this is testable without the network or the store. It receives the
 *   flagged view names for logging only; see the header for why it must not
 *   restrict itself to them.
 * @returns {Promise<{changed: string[], synced: boolean}>}
 */
export async function pollOnce({
  rowStore, sync, request = liveRequest, views = OFFLINE_VIEW_NAMES, onError = () => {},
}) {
  try {
    const sinceXid = await getGlobalWatermark(rowStore, views);
    const freshness = await fetchFreshness(views, sinceXid, request);

    // Only an explicit `changed === false` counts as unchanged. A view the
    // server did not answer for is left out rather than assumed current —
    // the manual sync, which asks the delta directly, is the backstop.
    const changed = freshness
      .filter((r) => r.changed === true)
      .map((r) => r.view_name);

    if (changed.length === 0) return { changed: [], synced: false };

    // `prepareSnapshot({skipIfBusy})` steps aside for a sync already running
    // and says so. That is not a sync this tick did, and Phase I.2's tidy
    // step must not act as if it were.
    const result = await sync(changed);
    return { changed, synced: !result?.skipped };
  } catch (error) {
    // A tick is best-effort: it runs detached from any user action, so a
    // failure must not surface as an error dialog or an unhandled rejection.
    // The next tick tries again, and a real failure will also show up the
    // next time the user presses Update, where it *is* reported.
    onError(error);
    return { changed: [], synced: false };
  }
}

/**
 * A timer that runs `pollOnce` while the app is visible and online.
 *
 * Everything external is injected — the clock, the connectivity check, the
 * visibility check — so the start/stop and skip logic can be tested without
 * a device, which is the only part of this that is easy to get subtly wrong.
 *
 * @param {{tick: Function, isOnline: Function, isVisible: Function,
 *   intervalMs?: number, setTimer?: Function, clearTimer?: Function}} opts
 */
export function createPoller({
  tick,
  isOnline,
  isVisible,
  intervalMs = POLL_INTERVAL_MS,
  setTimer = setInterval,
  clearTimer = clearInterval,
}) {
  let handle = null;
  let running = false;

  async function run() {
    // Skipped, not queued: see the header. `running` also covers a tick that
    // outlives its interval, which is likelier on a hotspot than on wifi.
    if (running || !isOnline() || !isVisible()) return;
    running = true;
    try {
      await tick();
    } finally {
      running = false;
    }
  }

  return {
    start() {
      if (handle !== null) return;
      handle = setTimer(run, intervalMs);
    },
    stop() {
      if (handle === null) return;
      clearTimer(handle);
      handle = null;
    },
    /** For tests and for a "check now" affordance, should one ever be wanted. */
    runNow: run,
    get isRunning() { return running; },
    get isStarted() { return handle !== null; },
  };
}
