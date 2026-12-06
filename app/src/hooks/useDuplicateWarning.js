/**
 * The warning a create form shows under its number field when that number is
 * already used (Phase I.2, WP5) — by a synced record, or one still waiting in
 * the outbox. A warning only: saving stays possible (decision 6).
 *
 * @param {'bag'|'context'|'asu'|'find'} kind
 * @param {object} record  the form's data
 * @returns {string|null}  the message, or null
 */
import { useEffect, useState } from 'react';
import { checkDuplicates, describeDuplicates, duplicateQuery, normaliseIdentifier } from '@/offline/duplicates';
import { readForDuplicateCheck } from 'services/query';

export function useDuplicateWarning(kind, record) {
  const [message, setMessage] = useState(null);
  const query = duplicateQuery(kind, record);
  const id = normaliseIdentifier(record?.identifier);

  useEffect(() => {
    if (!query || id === null) {
      setMessage(null);
      return undefined;
    }
    let cancelled = false;
    // Short debounce: the forms commit on blur, but picking a trench right
    // after typing a number should not check twice.
    const timer = setTimeout(async () => {
      try {
        const found = await checkDuplicates(kind, record, readForDuplicateCheck);
        if (!cancelled) setMessage(describeDuplicates(kind, record, found));
      } catch {
        if (!cancelled) setMessage(null); // a failed check must not look like a warning
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `record` changes every render; these are what matter
  }, [kind, query, id, record?.uuid, record?.parent_bag]);

  return message;
}
