import React, { useEffect, useState } from 'react';
import Typography from '@mui/material/Typography';
import { useStore } from '@/stores/store';
import TableDrawer from 'components/layout/TableDrawer';
import { FullPage, PageContent } from 'components/layout/Sheets';
import { makeRequest } from 'services/query';
import RelationshipGraph from 'components/visualisations/mima/RelationshipGraph';
import { RelationshipIcon } from 'components/LocalIcons';
import { standardColDef } from '@/helpers/renderers';
import PageHeader from '@/components/layout/PageHeader';

const apiTable = 'v_crosslist'

const Relationships = () => {
  console.log("Render Relationships")
  const [rels, setRels] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const getData = async () => {
      setLoading(true);
      const data = await makeRequest('get', `${apiTable}`, {}, {});
      setRels(data);
      setLoading(false);
    };
    getData();
    console.log("Relationships loaded.")
  }, []);

  const listColumns = [
    standardColDef('parent', 'Parent'),
    standardColDef('child', 'Child'),
    standardColDef('relationship', 'Relationship', 3),
    standardColDef('comment', 'Comment', 4),
  ]

  return (
    <>
      <PageHeader
        IconComponent={RelationshipIcon}
        title="Relationships"
      />
      <PageContent>
        <FullPage>
          <div className="sheet-element hidden-scrollbar" id="rel">
            <RelationshipGraph rels={rels} />
          </div>
        </FullPage>
      </PageContent>
      <TableDrawer
        columns={listColumns}
        listTable={apiTable}
      />
    </>
  );
};

export default Relationships;
