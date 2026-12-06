import React, { useState, useEffect } from 'react';
import { isMobile } from 'react-device-detect';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import CardContent from '@mui/material/CardContent';
import BottomNavigation from '@mui/material/BottomNavigation';
import BottomNavigationAction from '@mui/material/BottomNavigationAction';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import { useStore } from '@/stores/store';
import useCrudActions from 'hooks/useCrudActions';
import { categorySlug } from '@/helpers/recordRoutes';


/**
 * NewMenu — opens a dropdown of vocabulary terms (e.g. media types,
 * find categories) and POSTs a new row to the matching edit table.
 *
 * Per-type table resolution
 * -------------------------
 * Historically the menu derived the target table as
 * `edit_${parent}_${name}` where `name` was the term's text_value.
 * That convention only holds for a subset of pages
 * (`edit_photo_field` etc.) and silently produces 404s elsewhere
 * (`edit_media_raster` is not a real table — the row is `edit_raster`).
 *
 * Pass `apiTableForType(textValue) => 'edit_xxx'` to override the
 * mapping. The hook still falls back to the legacy concatenation when
 * the lookup returns nothing, so existing call-sites keep working.
 */
const NewMenu = ({
  initialData,
  currData,
  setCurrData,
  apiTable,
  terms,
  typeCol,
  parent,
  apiTableForType,
}) => {
  const buttonAction = useStore(state => state.buttonAction);
  const setButtonAction = useStore(state => state.setButtonAction);
  const [editTable, setEditTable] = useState(apiTable);
  const [newType, setNewType] = useState(false);
  const [anchorEl, setAnchorEl] = useState(null);
  const [updateData, setUpdateData] = useState({});

  const crudActions = useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    initialData: updateData,
    viewTable: apiTable,
    editTable: editTable,
    newType: newType,
    // Only `new` is used here; Save, Revert and Delete belong to the record sheet.
    listen: false,
  });

  useEffect(() => {
    console.log("Edit table: ", editTable);
    console.log("Add new: ", newType);
    if (editTable && newType) {
      // Invoke the action directly instead of broadcasting through
      // the global `buttonAction` store. Any Left/Right component on
      // the same page also calls `useCrudActions`, and a global flag
      // would make every one of them fire its own POST in addition to
      // ours, creating duplicate rows.
      crudActions?.new?.();
      setNewType(false);
      handleClose();
    }
  }, [editTable, newType]);


  const handleClick = (event) => {
    setAnchorEl(event.currentTarget);
  };

  const handleClose = () => {
    setAnchorEl(null);
  };

  const handleSelection = (item) => {
    const value = item.value;
    const name = item.text_value;

    const newData = { ...(initialData ? initialData : {}), [typeCol]: value };
    setUpdateData(newData);
    console.log("Initial data: ", newData);

    // Resolve the edit table for the chosen term. Prefer an explicit
    // lookup (passed by the parent page) which receives the whole term
    // so it can match on label / text_value / value as appropriate.
    // Fall back to the legacy `edit_${parent}_${name}` convention used
    // by the photo pages — only valid when text_value is populated.
    const resolved =
      (apiTableForType && apiTableForType(item)) ||
      (name ? `edit_${parent}_${name}` : null);

    if (!resolved) {
      console.warn(
        `NewMenu: could not resolve an edit table for term`,
        item,
        `(parent='${parent}'). Term needs text_value or apiTableForType lookup.`,
      );
      handleClose();
      return;
    }

    setEditTable(resolved);
    // newType drives the post-create navigation (`./<newType>/<uuid>`), so
    // it is the page's category segment, built from the term's *label*.
    // text_value names the edit view, not the page: "filldeposit" is the
    // view behind Fill, Deposit and Grave fill alike, "bone_animal" the one
    // behind Animal bone (#60).
    setNewType(categorySlug(item.label || name || ''));
  };

  return (
    <div>
      {isMobile ? (
        <BottomNavigation showLabels >
          <BottomNavigationAction label="New" icon={<AddIcon />} onClick={handleClick} />
        </BottomNavigation>
      ) : (
        <CardContent onClick={handleClick}>
          <AddIcon />
          <Typography gutterBottom variant="b" component="p">
            New
          </Typography>
        </CardContent>
      )}
      <Menu
        anchorEl={anchorEl}
        open={Boolean(anchorEl)}
        onClose={handleClose}
        PaperProps={{
          style: {
            width: anchorEl ? ( isMobile ? '100vw' : anchorEl.clientWidth ) : undefined,
            height: anchorEl && isMobile ? '100vh' : undefined,
          },
        }}
      >
        {terms
          .slice()
          .sort((a, b) => a.order - b.order)
          .map((item) => (
            <MenuItem key={item.value} onClick={() => handleSelection(item)}>
              <Typography variant="button">
                {item.label}
              </Typography>
            </MenuItem>
          ))}
      </Menu>
    </div>
  );
};

export default NewMenu;
