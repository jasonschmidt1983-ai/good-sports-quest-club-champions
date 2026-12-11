import { RefObject, useEffect, useRef } from 'react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const INTERACTIVE = 'button, a, input, select, textarea, [role="button"], [contenteditable="true"]';

// Open cards, newest last. Only the top one answers keys.
const open: HTMLElement[] = [];
export const anyDialogOpen = () => open.length > 0;

interface Options {
  // Enter or Space pressed while focus is on the card itself, not on a control.
  onContinue?: () => void;
}

// Keyboard rules for every card and pop-up: Escape closes, Tab wraps (Escape is always the way out),
// Enter or Space continue, and keys never reach the map underneath. Focus returns where it was on close.
export function useDialogKeys(ref: RefObject<HTMLElement | null>, onClose: () => void, options: Options = {}) {
  const latest = useRef({ onClose, onContinue: options.onContinue });
  latest.current = { onClose, onContinue: options.onContinue };

  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const before = document.activeElement as HTMLElement | null;
    const start = box.hasAttribute('data-autofocus') ? box : box.querySelector<HTMLElement>('[data-autofocus]') ?? box.querySelector<HTMLElement>(FOCUSABLE);
    (start ?? box).focus({ preventScroll: true });

    open.push(box);
    // Listen on the document, not the card: a clicked button that disappears drops focus to the page,
    // and Escape must still close the card then.
    const onKey = (e: KeyboardEvent) => {
      if (open[open.length - 1] !== box) return;
      // Stop arrows walking and Space talking on the map while a card is open.
      e.stopPropagation();
      const target = e.target as HTMLElement;
      if (e.key === 'Escape') {
        e.preventDefault();
        latest.current.onClose();
      } else if (e.key === 'Tab') {
        const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
        if (!items.length) return;
        const first = items[0];
        const end = items[items.length - 1];
        if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); return; }
        if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) { e.preventDefault(); end.focus(); }
        else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); first.focus(); }
      } else if ((e.key === 'Enter' || e.key === ' ') && !target.closest(INTERACTIVE)) {
        if (latest.current.onContinue) {
          e.preventDefault();
          latest.current.onContinue();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      open.splice(open.indexOf(box), 1);
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [ref]);
}
