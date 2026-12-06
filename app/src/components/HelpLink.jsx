import React from 'react';
import PropTypes from 'prop-types';
import IconButton from '@mui/material/IconButton';
import Link from '@mui/material/Link';
import Tooltip from '@mui/material/Tooltip';
import HelpOutlineIcon from '@mui/icons-material/HelpOutlined';
import { useStore } from '@/stores/store';
import { resolveServerUrl } from 'helpers/platform';

/**
 * Build the absolute URL of an OtterWiki page.
 *
 * OtterWiki serves pages at `<base>/<Path>/<Sub Page>` with each path
 * segment URL-encoded (spaces become `%20`). An optional `anchor` (a
 * heading slug, without the leading `#`) can be appended to jump to a
 * section.
 *
 * @param {string} base - Wiki base URL, e.g. `https://wiki.example.org`.
 * @param {string} page - Page path, e.g. `Data Management/Access Control`.
 * @param {string} [anchor] - Optional heading slug to append as `#anchor`.
 * @returns {string} The absolute page URL.
 */
export function wikiPageUrl(base, page, anchor) {
  const cleanBase = (base || '').replace(/\/+$/, '');
  const path = String(page || '')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg.trim()))
    .join('/');
  const hash = anchor ? `#${encodeURIComponent(anchor)}` : '';
  return `${cleanBase}/${path}${hash}`;
}

/**
 * Reusable link to a help page in the project wiki (OtterWiki).
 *
 * Drop it anywhere a bit of contextual documentation would help. By
 * default it renders a small "?" icon button with a tooltip; set
 * `variant="text"` to render an inline text link with a label instead.
 * The wiki base URL comes from `env.wikiUrl` (VITE_WIKI_URL), so links
 * follow the deployment automatically. Always opens in a new tab.
 *
 * @example
 * // Icon button (default)
 * <HelpLink page="Data Management/Access Control" />
 * @example
 * // Inline text link
 * <HelpLink page="Recording Guide/Contexts" variant="text" label="Help: contexts" />
 */
const HelpLink = ({
  page,
  anchor,
  variant = 'icon',
  label = 'Help',
  tooltip,
  size = 'small',
  color = 'inherit',
  sx,
}) => {
  const wikiUrl = useStore((state) => state.env.wikiUrl);
  const domain = useStore((state) => state.env.domainName);
  const href = wikiPageUrl(resolveServerUrl(wikiUrl, domain), page, anchor);
  const tip = tooltip || `Open help: ${page}`;

  if (variant === 'text') {
    return (
      <Link
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        underline="hover"
        color={color === 'inherit' ? 'primary' : color}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.5,
          ...sx,
        }}
      >
        <HelpOutlineIcon fontSize="inherit" />
        {label}
      </Link>
    );
  }

  return (
    <Tooltip title={tip}>
      <IconButton
        component="a"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        size={size}
        color={color}
        aria-label={tip}
        sx={sx}
      >
        <HelpOutlineIcon fontSize={size === 'small' ? 'small' : 'medium'} />
      </IconButton>
    </Tooltip>
  );
};

HelpLink.propTypes = {
  /** OtterWiki page path, e.g. `Data Management/Access Control`. */
  page: PropTypes.string.isRequired,
  /** Optional heading slug to jump to (without the leading `#`). */
  anchor: PropTypes.string,
  /** `icon` (default) renders a "?" icon button; `text` an inline link. */
  variant: PropTypes.oneOf(['icon', 'text']),
  /** Label for the `text` variant. */
  label: PropTypes.string,
  /** Tooltip text for the `icon` variant. */
  tooltip: PropTypes.string,
  /** MUI size for the icon button. */
  size: PropTypes.oneOf(['small', 'medium', 'large']),
  /** MUI color. */
  color: PropTypes.string,
  /** Style overrides. */
  sx: PropTypes.object,
};

export default HelpLink;
