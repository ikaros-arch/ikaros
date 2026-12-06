import { isMobile, isTablet } from 'react-device-detect';

/**
 * Return the className to apply to a modal's inner Box.
 *
 * Phones and tablets get the fullscreen variant so form fields and upload
 * widgets have room to breathe; desktop keeps the side-anchored panel that
 * sits next to the gallery.
 *
 * Style definitions live in src/assets/css/main.css under `.modal-panel`
 * and `.modal-panel--fullscreen`.
 */
export const modalPanelClass = () =>
  (isMobile || isTablet)
    ? 'modal-panel modal-panel--fullscreen'
    : 'modal-panel';

export default modalPanelClass;
