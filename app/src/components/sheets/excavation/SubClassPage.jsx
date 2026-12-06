import React from 'react';
import { isMobile } from 'react-device-detect';
import PageHeader from 'components/layout/PageHeader';
import TableDrawer from 'components/layout/TableDrawer';
import { PageContent, HalfPage } from "components/layout/Sheets";
import { NavLeft, menuDefs } from 'components/layout/NavMenu';

const SubClassPage = ({
  IconComponent,
  title,
  type,
  LeftComponent,
  RightComponent,
  listColumns,
  listTable,
  subCol,
  NewComp = false,
  ListComp = false,
  leftMenuItems = [menuDefs.form],
  currData,
  setCurrData,
  paginated = false,
  paginatedProps,
}) => {
  console.log("Render SubClassPage");

  return (
    <>
      <PageHeader
        IconComponent={IconComponent}
        title={title}
        currData={currData}
        listTable={listTable}
        paginated={paginated}
      />
      <PageContent>
        <HalfPage>
          <div id="form" style={{ height: '100%' }}>
            <LeftComponent currData={currData} setCurrData={setCurrData} NewComp={NewComp} />
          </div>
          {isMobile && leftMenuItems && leftMenuItems.length > 0 &&
            <NavLeft menuItems={leftMenuItems} />
          }
        </HalfPage>
        <HalfPage>
          <RightComponent currData={currData} setCurrData={setCurrData} parent={type ? type : title} />
        </HalfPage>
      </PageContent>
      <TableDrawer
        columns={listColumns}
        listTable={listTable}
        subCol={subCol}
        paginated={paginated}
        paginatedProps={paginatedProps}
      />
    </>
  );
};

export default SubClassPage;
