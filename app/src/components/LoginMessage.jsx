import React from 'react';
import { signOutHere } from 'helpers/authHelpers';
import { useStore } from 'stores/store';

export const LoggedOut = ({ keycloak }) => {

  return (
      <div>
        <p>You must be logged in to access this application.</p>
        <button className="w3-button" type="button" onClick={() => keycloak.login()}>
          Login
        </button>
      </div>
  );
};

// Who to contact comes from the deployment's .env (IKAROS_ACCESS_CONTACT_NAME
// and _EMAIL), not the code (#117). Without them the message stays generic.
const AccessContact = ({ name, email }) => {
  if (email) return <a href={`mailto:${email}`}>{name || email}</a>;
  if (name) return <>{name}</>;
  return <>your project administrator</>;
};

export const NoRole = ({ keycloak }) => {
  const name = useStore(state => state.env.accessContactName);
  const email = useStore(state => state.env.accessContactEmail);

  return (
      <div>
        <p>
          User has no access privileges. If you recently registered, contact{' '}
          <AccessContact name={name} email={email} /> to get access.
        </p>
        <button className="w3-button" type="button" onClick={() => signOutHere(keycloak)}>
          Logout
        </button>
      </div>
  );
};
