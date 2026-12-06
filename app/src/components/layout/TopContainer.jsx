import React from 'react';
import { useKeycloak } from '@react-keycloak/web';
import { useOfflineStatus } from 'hooks/useOfflineStatus';
import SyncStatusButton from 'components/offline/SyncStatusButton';
import { signOutHere } from 'helpers/authHelpers';

const TopContainer = ({setSidebarVisible}) => {
  const { keycloak } = useKeycloak();
  const { offline, networkBack, lastSyncedAt } = useOfflineStatus();

  function w3_open() {
    setSidebarVisible(true);
    console.log("Open sidebar");
  };

  return (
    <div className="w3-bar w3-top w3-black w3-large top-bar" style={{zIndex: 1002}}>
      <button className="w3-bar-item w3-button w3-hide-large w3-hover-none w3-hover-text-light-grey" onClick={() => w3_open()}>
        <i className="fa fa-bars"></i>  Menu
      </button>

      {networkBack ? (
        // An offline resume never signed in, so it can't go live as is: reconnecting is a reload,
        // which signs in silently with the kept token (offline/authStore.js) or shows the login page.
        <button
          className="w3-bar-item w3-button"
          type="button"
          style={{ backgroundColor: '#2e7d32', color: 'white', fontSize: '0.8em' }}
          onClick={() => window.location.reload()}
        >
          <i className="fa fa-refresh" style={{ marginRight: 6 }}></i>
          Back online — tap to reconnect
        </button>
      ) : offline && (
        <span
          className="w3-bar-item"
          style={{ backgroundColor: '#b26a00', color: 'white', borderRadius: 4, padding: '2px 10px', fontSize: '0.8em' }}
        >
          <i className="fa fa-cloud-download" style={{ marginRight: 6 }}></i>
          Offline{lastSyncedAt ? ` · data as of ${new Date(lastSyncedAt).toLocaleString()}` : ''}
        </span>
      )}

      {/* Records not yet on the server (Phase I.2); hidden when there are none. */}
      <SyncStatusButton />

      { keycloak.authenticated ? (
        <>
          <button className="w3-bar-item w3-button w3-right">
            <i className="fa fa-user"></i> {keycloak.tokenParsed?.preferred_username}
          </button>
          <button className="w3-bar-item w3-button w3-right" type="button" onClick={() => signOutHere(keycloak)}>
            Logout
          </button>
        </>
      ) : (
        <button className="w3-bar-item w3-button w3-right" type="button" onClick={() => keycloak.login()}>
          Login
        </button>
      )}
    </div>
  );
};

export default TopContainer;