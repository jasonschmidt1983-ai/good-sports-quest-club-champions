const kbd = 'px-1.5 py-0.5 bg-slate-800 border border-slate-600 rounded text-amber-300 font-mono text-[11px]';

// The on-screen reminder that every card works by keyboard.
export function KeyHint({ go = 'choose', close = 'close' }: { go?: string; close?: string }) {
  return (
    <p className="text-xs text-slate-400">
      <kbd className={kbd}>Enter</kbd> or <kbd className={kbd}>Space</kbd> to {go} · <kbd className={kbd}>Esc</kbd> to {close}
    </p>
  );
}
