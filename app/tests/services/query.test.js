import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import axios from 'axios';

vi.mock('axios', () => ({ default: vi.fn() }));
vi.mock('@/stores/store', () => ({
  useStore: { getState: () => ({ env: { apiEndpoint: 'https://api.example/' } }) },
}));
vi.mock('helpers/platform', () => ({ isNativeApp: vi.fn(() => false) }));
vi.mock('@/offline/connectivity', () => ({
  isOffline: vi.fn(() => false),
  reportRequestFailure: vi.fn(),
  reportRequestSuccess: vi.fn(),
}));
vi.mock('@/offline/offlineStore', () => ({
  getOfflineRowStore: vi.fn(async () => ({})),
  getOutbox: vi.fn(async () => ({})),
}));
// The outbox router itself is tested in tests/offline/offlineWrites.test.js;
// here only whether and how makeRequest consults it. Default: not handled.
vi.mock('@/offline/offlineWrites', () => ({ routeWrite: vi.fn(async () => null) }));
vi.mock('@/offline/offlineFallback', () => ({ runOfflineRequest: vi.fn() }));
vi.mock('@/offline/devRecorder', () => ({ recordQuery: vi.fn() }));

const { isNativeApp } = await import('helpers/platform');
const { isOffline, reportRequestFailure, reportRequestSuccess } = await import('@/offline/connectivity');
const { runOfflineRequest } = await import('@/offline/offlineFallback');
const { routeWrite } = await import('@/offline/offlineWrites');
const { makeRequest, makeRequestRaw, replayOutboxItem } = await import('../../src/services/query.jsx');
const { setPending } = await import('../../src/offline/pendingIndex');

beforeEach(() => {
  vi.clearAllMocks();
  isNativeApp.mockReturnValue(false);
  isOffline.mockReturnValue(false);
  routeWrite.mockResolvedValue(null);
});

describe('makeRequest — online, browser (unchanged behaviour)', () => {
  it('returns response.data and never touches the offline modules', async () => {
    axios.mockResolvedValue({ data: [{ uuid: '1' }] });
    const result = await makeRequest('get', 'list_bags');
    expect(result).toEqual([{ uuid: '1' }]);
    expect(runOfflineRequest).not.toHaveBeenCalled();
    expect(reportRequestSuccess).not.toHaveBeenCalled(); // not native -> not reported either way
  });

  it('rethrows a network error without attempting the offline cache', async () => {
    axios.mockRejectedValue(new Error('network down'));
    await expect(makeRequest('get', 'list_bags')).rejects.toThrow('network down');
    expect(runOfflineRequest).not.toHaveBeenCalled();
  });
});

describe('makeRequest — native app', () => {
  it('goes straight to the offline cache when already offline, without calling axios', async () => {
    isNativeApp.mockReturnValue(true);
    isOffline.mockReturnValue(true);
    runOfflineRequest.mockResolvedValue({ data: [{ uuid: 'cached' }], headers: { 'content-range': '0-0/1' } });

    const result = await makeRequest('get', 'list_bags');
    expect(result).toEqual([{ uuid: 'cached' }]);
    expect(axios).not.toHaveBeenCalled();
  });

  it('reports success after a live request succeeds', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockResolvedValue({ data: [] });
    await makeRequest('get', 'list_bags');
    expect(reportRequestSuccess).toHaveBeenCalled();
  });

  it('falls back to the offline cache when a live GET fails, and does not throw', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockRejectedValue(new Error('timeout'));
    runOfflineRequest.mockResolvedValue({ data: [{ uuid: 'cached' }], headers: {} });

    const result = await makeRequest('get', 'list_bags');
    expect(result).toEqual([{ uuid: 'cached' }]);
    expect(reportRequestFailure).toHaveBeenCalled();
  });

  it('rethrows the original network error when the view is not cached offline either', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockRejectedValue(new Error('timeout'));
    runOfflineRequest.mockRejectedValue(new Error('not cached'));

    await expect(makeRequest('get', 'list_photo_field')).rejects.toThrow('timeout');
  });

  it('never attempts an offline fallback for a failed non-GET request', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockRejectedValue(new Error('conflict'));
    await expect(makeRequest('patch', 'edit_bag?uuid=eq.1', {})).rejects.toThrow('conflict');
    expect(runOfflineRequest).not.toHaveBeenCalled();
  });

  it('a non-GET while offline throws whatever the offline engine throws (OfflineReadOnlyError), never reaching axios', async () => {
    isNativeApp.mockReturnValue(true);
    isOffline.mockReturnValue(true);
    runOfflineRequest.mockRejectedValue(new Error('read-only offline'));
    await expect(makeRequest('patch', 'edit_bag?uuid=eq.1', {})).rejects.toThrow('read-only offline');
    expect(axios).not.toHaveBeenCalled();
  });
});

describe('makeRequest — reads about records only on this device (Phase I.2)', () => {
  const U = '43091b6c-f789-42c6-914b-0726c030f072';
  afterEach(() => setPending([]));

  // A failed context could not be opened online to fix it (WP6 device test).
  it('online, a GET naming a pending record is answered from the mirror', async () => {
    isNativeApp.mockReturnValue(true);
    setPending([U]);
    runOfflineRequest.mockResolvedValue({ data: [{ uuid: U }], headers: {} });
    expect(await makeRequest('get', `edit_context_filldeposit?uuid=eq.${U}`)).toEqual([{ uuid: U }]);
    expect(axios).not.toHaveBeenCalled();
  });

  it('...and so is a paginated one', async () => {
    isNativeApp.mockReturnValue(true);
    setPending([U]);
    runOfflineRequest.mockResolvedValue({ data: [], headers: { 'content-range': '*/0' } });
    await makeRequestRaw('get', `edit_context_asu?parent_filldeposit=eq.${U}`);
    expect(axios).not.toHaveBeenCalled();
  });

  it('other GETs still go to the server', async () => {
    isNativeApp.mockReturnValue(true);
    setPending([U]);
    axios.mockResolvedValue({ data: [] });
    await makeRequest('get', 'edit_find?uuid=eq.f35bf8dd-1a06-4926-86fc-2b7914d6ceb1');
    expect(axios).toHaveBeenCalledTimes(1);
  });
});

describe('makeRequest — writes and the outbox (Phase I.2)', () => {
  const dropped = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
  const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });

  it('offline, a write is offered to the outbox first, with offline: true', async () => {
    isNativeApp.mockReturnValue(true);
    isOffline.mockReturnValue(true);
    routeWrite.mockResolvedValue([{ uuid: 'p1', _pending: 'p1' }]);

    const result = await makeRequest('POST', 'edit_bag_pottery', { uuid: 'p1' }, { Prefer: 'return=representation' });

    expect(result).toEqual([{ uuid: 'p1', _pending: 'p1' }]);
    expect(routeWrite).toHaveBeenCalledWith('POST', 'edit_bag_pottery', { uuid: 'p1' }, expect.objectContaining({ offline: true }));
    expect(axios).not.toHaveBeenCalled();
  });

  // An edit to a record that has not synced must go into the queue even
  // online: the server does not have the record yet.
  it('online, an edit the outbox handles never reaches the server', async () => {
    isNativeApp.mockReturnValue(true);
    routeWrite.mockResolvedValue([{ uuid: 'p1' }]);
    await makeRequest('PATCH', 'edit_bag_pottery?uuid=eq.p1', { comment: 'x' });
    expect(routeWrite).toHaveBeenCalledWith('PATCH', 'edit_bag_pottery?uuid=eq.p1', { comment: 'x' }, expect.objectContaining({ offline: false }));
    expect(axios).not.toHaveBeenCalled();
  });

  it('online, a write the outbox does not handle goes to the server as before', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockResolvedValue({ data: [{ uuid: 's1' }] });
    expect(await makeRequest('PATCH', 'edit_bag?uuid=eq.s1', { a: 1 })).toEqual([{ uuid: 's1' }]);
    expect(axios).toHaveBeenCalledTimes(1);
  });

  // The connection died under a create: queue it. Safe even if it arrived,
  // because replay is idempotent (WP0).
  it('a create that loses its connection is queued instead', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockRejectedValue(dropped());
    routeWrite.mockResolvedValueOnce(null).mockResolvedValueOnce([{ uuid: 'p1' }]);

    expect(await makeRequest('POST', 'edit_bag_pottery', { uuid: 'p1' })).toEqual([{ uuid: 'p1' }]);
    expect(routeWrite).toHaveBeenLastCalledWith('POST', 'edit_bag_pottery', { uuid: 'p1' }, expect.objectContaining({ offline: true }));
    expect(reportRequestFailure).toHaveBeenCalled();
  });

  it('a create the server refused is NOT queued: the error is real', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockRejectedValue(httpError(409));
    await expect(makeRequest('POST', 'edit_bag_pottery', { uuid: 'p1' })).rejects.toThrow('HTTP 409');
    expect(routeWrite).toHaveBeenCalledTimes(1); // the up-front check only
  });

  // A page opened on a provisional row saves the whole row back, mark and all.
  it('strips the provisional mark from a write body before sending it', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockResolvedValue({ data: [] });
    await makeRequest('PATCH', 'edit_bag?uuid=eq.s1', { uuid: 's1', _pending: 's1' });
    expect(axios.mock.calls[0][0].data).toEqual({ uuid: 's1' });
  });

  it('replayOutboxItem posts the idempotent upsert, straight to the server', async () => {
    isNativeApp.mockReturnValue(true);
    isOffline.mockReturnValue(true); // must not matter: replay is never served locally
    axios.mockResolvedValue({ data: [] });

    await replayOutboxItem({ view: 'edit_bag_pottery', payload: { uuid: 'p1' } });

    const call = axios.mock.calls[0][0];
    expect(call).toMatchObject({
      method: 'POST',
      url: 'https://api.example/edit_bag_pottery?on_conflict=uuid',
      data: { uuid: 'p1' },
    });
    expect(call.headers).toEqual({ Prefer: 'resolution=ignore-duplicates,return=representation' });
    expect(routeWrite).not.toHaveBeenCalled();
  });
});

describe('server replies are not connectivity failures (expired token after a long offline spell)', () => {
  const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });

  it('a 401 on a GET is rethrown: no offline flip, no stale cached rows', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockRejectedValue(httpError(401));
    runOfflineRequest.mockResolvedValue({ data: [{ uuid: 'stale' }], headers: {} });

    await expect(makeRequest('get', 'list_bags')).rejects.toThrow('HTTP 401');
    expect(reportRequestFailure).not.toHaveBeenCalled();
    expect(runOfflineRequest).not.toHaveBeenCalled();
  });

  it('same for makeRequestRaw (Table.jsx / useRecordNav pagination)', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockRejectedValue(httpError(401));
    await expect(makeRequestRaw('get', 'list_bags', {}, { Range: '0-9' })).rejects.toThrow('HTTP 401');
    expect(reportRequestFailure).not.toHaveBeenCalled();
    expect(runOfflineRequest).not.toHaveBeenCalled();
  });
});

describe('X-Live-Only (the snapshot sync)', () => {
  it('goes to the network even while offline, and is never sent to the server', async () => {
    isNativeApp.mockReturnValue(true);
    isOffline.mockReturnValue(true);
    axios.mockResolvedValue({ data: [{ uuid: 'live' }] });

    const result = await makeRequest('get', 'edit_bag', {}, { 'X-Live-Only': '1' });
    expect(result).toEqual([{ uuid: 'live' }]);
    expect(runOfflineRequest).not.toHaveBeenCalled();
    expect(axios.mock.calls[0][0].headers).not.toHaveProperty('X-Live-Only');
  });

  it('a failed live-only GET throws instead of falling back to the cache it is filling', async () => {
    isNativeApp.mockReturnValue(true);
    axios.mockRejectedValue(new Error('502 Bad Gateway'));
    runOfflineRequest.mockResolvedValue({ data: [], headers: {} });

    await expect(makeRequest('get', 'edit_object_pottery?parent=in.(a)', {}, { 'X-Live-Only': '1' })).rejects.toThrow('502');
    expect(runOfflineRequest).not.toHaveBeenCalled();
  });

  it('strips the header in a browser too', async () => {
    axios.mockResolvedValue({ headers: {}, data: [] });
    await makeRequestRaw('get', 'list_bags?limit=0', {}, { 'X-Live-Only': '1', Prefer: 'count=exact' });
    expect(axios.mock.calls[0][0].headers).toEqual({ Prefer: 'count=exact' });
  });
});

describe('makeRequestRaw', () => {
  it('returns the raw {data, headers} shape from the offline cache when offline', async () => {
    isNativeApp.mockReturnValue(true);
    isOffline.mockReturnValue(true);
    const fake = { data: [{ uuid: '1' }], headers: { 'content-range': '0-0/1' } };
    runOfflineRequest.mockResolvedValue(fake);

    const result = await makeRequestRaw('get', 'list_bags', {}, { Range: '0-0' });
    expect(result).toBe(fake);
  });

  it('returns the full axios response when online', async () => {
    const response = { data: [{ uuid: '1' }], headers: { 'content-range': '0-0/1' } };
    axios.mockResolvedValue(response);
    const result = await makeRequestRaw('get', 'list_bags');
    expect(result).toBe(response);
  });
});
