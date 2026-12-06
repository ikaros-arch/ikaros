import React from 'react';

/**
 * Shown instead of a spinner that never ends: the native app was opened with
 * no route to the server, and there is nothing offline to resume from (no
 * prepared snapshot, or nobody has signed in on this device yet).
 */
export default function OfflineUnavailable() {
  return (
    <div className="w3-container w3-center" style={{ maxWidth: 480, margin: '20vh auto 0' }}>
      <h3><i className="fa fa-cloud-download" style={{ marginRight: 8 }}></i>No connection</h3>
      <p>
        Ikaros can't reach the server, and this device has no offline data to open yet.
      </p>
      <p>
        Connect once, sign in, then use <strong>Settings → Offline data → Prepare for
        offline</strong>. After that the app opens without a connection.
      </p>
      <button className="w3-button w3-black" type="button" onClick={() => window.location.reload()}>
        Try again
      </button>
    </div>
  );
}
