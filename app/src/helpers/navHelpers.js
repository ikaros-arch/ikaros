/**
 * Scrolls to a specified element with smooth scrolling behavior, except for certain browsers where instant scrolling is applied.
 *
 * Right-stack sheets are lazily mounted (see `LazySheet` in
 * `components/layout/Sheets.jsx`): each unmounted sheet is a `100vh`
 * placeholder. If we just call `scrollIntoView` directly, the
 * `IntersectionObserver` inside each placeholder fires mid-animation,
 * the real content (with a different height) replaces the placeholder,
 * and the document below the target shifts — leaving us off-target.
 *
 * To avoid that, we synchronously force-mount every placeholder that
 * sits at or before the target in the same scroll container *before*
 * issuing the scroll. After React has flushed the mounts (two animation
 * frames is enough: one for render, one for layout) the target's
 * position is final and a single `scrollIntoView` lands correctly.
 *
 * @param {string} id - The id of the target element to scroll to.
 * @param {boolean} instant - If true, the scroll action is performed instantly; otherwise, it uses smooth scrolling.
 * @returns {void} This function does not return a value.
 */
export function scrollto(id, instant){
    const useInstant = instant && /chrome|chromium|crios|edg/i.test(navigator.userAgent);
    const opts = useInstant ? { block: 'start' } : { behavior: 'smooth', block: 'start' };

    const target = document.getElementById(id);
    if (!target) return;

    // Find the closest scrollable ancestor so we only act on placeholders
    // in the same scroll stack as the target.
    let scrollRoot = null;
    for (let p = target.parentElement; p; p = p.parentElement) {
      const overflowY = getComputedStyle(p).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        scrollRoot = p;
        break;
      }
    }
    const container = scrollRoot || document;

    // Reveal every still-unmounted placeholder at or before the target,
    // so layout above and at the target is final before we scroll.
    const placeholders = container.querySelectorAll('[data-lazysheet="placeholder"]');
    placeholders.forEach((node) => {
      // Node.DOCUMENT_POSITION_FOLLOWING (4) means `target` follows `node`.
      // We also include the target itself when it is a placeholder.
      const pos = node.compareDocumentPosition(target);
      const isBeforeOrSame = node === target || (pos & Node.DOCUMENT_POSITION_FOLLOWING);
      if (isBeforeOrSame) {
        node.dispatchEvent(new CustomEvent('lazysheet:reveal'));
      }
    });

    // Wait for React to render the newly-mounted sheets and for the
    // browser to lay them out, then scroll exactly once.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = document.getElementById(id);
        if (el) el.scrollIntoView(opts);
      });
    });
}
