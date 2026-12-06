/**
 * After a sync, tell the user if anything they recorded offline turned out
 * to share a number with a record made elsewhere meanwhile (Phase I.2, WP5).
 *
 * Shared by the background poll and the manual Update. Warns, never undoes:
 * which record should be renumbered is for the people involved to decide.
 */
import { useStore } from '@/stores/store';
import { takeSentForCheck } from './flush';
import { checkSentForDuplicates } from './duplicates';
import { routeFor } from './queueView';
import { runOfflineRequest } from './offlineFallback';

/**
 * Run after a sync that actually happened. Checks the items sent since the
 * last check against the mirror, which the sync has just brought up to date.
 * @returns {Promise<object[]>} the report (empty when all is well)
 */
export async function reportDuplicatesAfterSync(rowStore) {
  const sent = takeSentForCheck();
  if (!sent.length) return [];
  const report = await checkSentForDuplicates(
    sent, async (query) => (await runOfflineRequest('get', query, {}, rowStore)).data
  );
  if (report.length) {
    // eslint-disable-next-line no-console -- also worth seeing in a device console
    console.warn('duplicate numbers after sync:', report);
    const { setSnackbarData, setSnackbarOpen, addSyncNotices } = useStore.getState();
    // Kept until dismissed (sync queue, Settings), not just a pop-up: the
    // first version showed it for 3 s and nowhere else (WP5 device test).
    const byUuid = new Map(sent.map((i) => [i.uuid, i]));
    addSyncNotices(report.map((r) => ({
      uuid: r.record.uuid,
      kind: r.kind,
      message: r.message,
      route: byUuid.has(r.record.uuid) ? routeFor(byUuid.get(r.record.uuid)) : null,
      at: new Date().toISOString(),
    })));
    setSnackbarData({
      actionType: 'sync',
      messageType: 'warning',
      persist: true,
      messageText: `Synced. ${report.length === 1 ? 'One record' : `${report.length} records`} you recorded offline `
        + `now share a number with another record:\n\n${report.map((r) => r.message).join('\n')}`,
    });
    setSnackbarOpen(true);
  }
  return report;
}
