import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { isUUID } from 'helpers/validation';
import { redirectTarget } from 'helpers/recordRoutes';

/**
 * Answers `/<page>/<uuid>`, a record link without its category, by looking
 * the category up and replacing the URL with `/<page>/<Category>/<uuid>`.
 *
 * `useLoadCurrData` deliberately skips this route (it would otherwise load
 * with no id and open the list drawer over the record we redirect to), so
 * this hook is what makes such links work. The URL is *replaced*, not
 * pushed: Back must not land on the bare uuid and redirect again.
 *
 * @param {Object} args
 * @param {string} args.type - The route's `:type` param.
 * @param {string} args.page - The top-level route, e.g. "Bag".
 * @param {(uuid: string) => Promise<{category: (string|null)}|undefined>} args.lookup
 *   Resolves the record's category label; undefined when there is no such record.
 * @param {Array<{type: string}>} [args.configs] - The page's configs; a
 *   category none of them matches counts as no category.
 * @param {string} [args.fallbackCategory] - Category page for a record with none.
 * @param {() => void} [args.onNotFound] - Called when there is nowhere to go.
 */
export function useTypeRedirect({ type, page, lookup, configs, fallbackCategory, onNotFound }) {
  const navigate = useNavigate();

  useEffect(() => {
    if (!isUUID(type)) return undefined;
    let cancelled = false;
    (async () => {
      let found;
      try {
        found = await lookup(type);
      } catch (error) {
        console.error(`Could not resolve the ${page} category:`, error);
      }
      if (cancelled) return;
      const target = redirectTarget({ page, id: type, found, configs, fallbackCategory });
      if (target) navigate(target, { replace: true });
      else onNotFound?.();
    })();
    return () => { cancelled = true; };
  }, [type]);
}
