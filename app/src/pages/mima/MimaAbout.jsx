import React, { useEffect } from 'react';
import Typography from '@mui/material/Typography'; 
import { AboutIcon } from 'components/LocalIcons';
import { FullPage, PageContent, ScrollSheet } from 'components/layout/Sheets';
import CrudButtons from 'components/buttons/DesktopCrudButtons';
import useCrudActions from '@/hooks/useCrudActions';
import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';
import { TextEditor } from 'components/input/MarkDownEditor'
import { ViewMarkdown } from '@/components/visualisations/ViewFields';


const About = () => {
  console.log("Render About")
  const editMode = useStore(state => state.editMode);
  const currData = useStore(state => state.mimaMeta);
  const setCurrData = useStore(state => state.setMimaMeta);

  const apiTable = 'v_metadata';

  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: apiTable,
    editTable: 'edit_metadata'
  });

  useEffect(() => {
    const loadData = async () => {
      try {
        const getData = await makeRequest('get', `${apiTable}?key=ilike.about`, {}, {});
        setCurrData(getData[0] || { key: 'about', value: '' });
      } catch (error) {
        console.error('Could not load data for record:', error);
      }
    };
    loadData();
  }, []);

  return (
    <>
      <header className="w3-container" >
        <Typography variant="h5" gutterBottom >
          <AboutIcon /> About
        </Typography>
      </header>
      <PageContent>
        <FullPage>
          <ScrollSheet scrollable>
            { !editMode ? (
              <ViewMarkdown
                text={currData.value}
              />
            ) : (
              <>
                <TextEditor
                  id='value'
                  currData={currData}
                  setCurrData={setCurrData}
                />
                <CrudButtons rowSelected saveOnly />
              </>
            )}
          </ScrollSheet>
        </FullPage>
      </PageContent>
    </>
  );
};

export default About;
