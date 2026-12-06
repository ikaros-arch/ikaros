import React, { lazy } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useStore } from '@/stores/store';
import TableDrawer from 'components/layout/TableDrawer';
import { colDef, standardColDef } from '@/helpers/renderers';
import { TermIcon } from 'components/LocalIcons';
import { NavMenu } from 'components/layout/NavMenu';
import { PageContent } from 'components/layout/Sheets';
import PageHeader from 'components/layout/PageHeader';

const Terms = lazy(() => import('components/sheets/mima/MimaTerms'));
const Places = lazy(() => import('components/sheets/mima/MimaPlaces'));
const Actors = lazy(() => import('components/sheets/mima/MimaActors'));

const NavLeft = ({ userRole }) => {
  const navigate = useNavigate();
  const { id } = useParams();

  const changeType = (newType) => {
    // This function changes the category while keeping the id the same.
    navigate(`/Vocabulary/${newType}/${id ? id : ''}`);
  };

  const leftMenuItems = [
    { iconClass: 'fa fa-language fa-fw', onClick: () => changeType('Term'), title: 'Term' },
    { iconClass: 'fa fa-map-marker fa-fw', onClick: () => changeType('Place'), title: 'Place' },
  ];
  if (userRole !== 'anonymous') leftMenuItems.push(
    { iconClass: 'fa fa-users fa-fw', onClick: () => changeType('Actor'), title: 'Actor' }
  );

    return (
      <NavMenu menuItems={leftMenuItems} additionalClasses="leftMenu" />
    );
};

const Vocabulary = () => {
  console.log("Render Vocabulary");
  const userRole = useStore(state => state.userRole);

  const { type } = useParams();

  const listTable = userRole === 'anonymous' ? 'list_vocab_restricted' : 'list_vocab';

  const listColumns = [
    colDef.uuid,
    colDef.name,
    standardColDef('parent', 'Type'),
    standardColDef('type', 'Sub-Type'),
    colDef.authorities,
  ];

  return (
    <>
      <PageHeader
        IconComponent={TermIcon}
        title={type ? `${type} Vocabulary` : "Vocabulary"}
      />
      <PageContent>
      { type === 'Term' ?
        <Terms />
        : type === 'Place' ?
        <Places />
        : (type === 'Actor' && userRole !== 'anonymous') ?
        <Actors />
        : <Terms />
      }
        <NavLeft userRole={userRole} />
      </PageContent>
      <TableDrawer 
        columns={listColumns}
        listTable={listTable}
        subCol={'parent'}
      />
    </>
  );
};

export default Vocabulary;
