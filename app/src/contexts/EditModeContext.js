import { createContext, useContext } from 'react';

/**
 * Context flag used to put a whole subtree (typically a `LeftStack`)
 * into read-only mode. When `false`, the input components in
 * `components/input/InputFields.jsx` automatically degrade to their
 * matching read-only counterparts from `components/visualisations/ViewFields.jsx`,
 * so a page can opt the entire form into view-only by passing
 * `readOnly` to `LeftStack` without touching individual field wrappers.
 *
 * Default is `true` (editable) so any component used outside a
 * `LeftStack` (modals, side-sheet edit tables, etc.) behaves as before.
 */
export const EditModeContext = createContext(true);

/** Returns `true` when the current subtree is editable, `false` when read-only. */
export const useEditMode = () => useContext(EditModeContext);
