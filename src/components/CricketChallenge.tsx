import { useEffect, useRef } from 'react';
import { useDialogKeys } from './useDialogKeys';
import { KeyHint } from './KeyHint';

const GAME_URL = `${import.meta.env.BASE_URL}backyard-batting.html`;

// Asked when a cricket club's player walks onto the ground.
export function CricketPrompt({ onPlay, onClose }: { onPlay: () => void; onClose: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  useDialogKeys(boxRef, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-4">
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cricket-title"
        aria-describedby="cricket-text"
        tabIndex={-1}
        className="badge-pop w-full max-w-sm bg-slate-900 border-2 border-emerald-400 rounded-2xl p-5 shadow-2xl space-y-4 outline-none"
      >
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-emerald-300">On the ground</p>
          <h2 id="cricket-title" className="text-xl font-bold text-white">Test your batting skills?</h2>
          <p id="cricket-text" className="mt-1 text-base text-slate-200">
            Face the bowler in Backyard Batting. Time your swing as the ball reaches you, and listen for the rattle.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            data-autofocus
            onClick={onPlay}
            className="min-h-11 px-4 text-base font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg"
          >
            Have a bat
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-4 text-base font-semibold text-slate-200 border border-slate-600 hover:bg-slate-800 rounded-lg"
          >
            Not now
          </button>
        </div>
        <KeyHint />
      </div>
    </div>
  );
}

// Jason's batting game, in its own frame so its page and keys stay its own. Esc inside it asks to close.
export function CricketGame({ onClose }: { onClose: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  useDialogKeys(boxRef, onClose);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === frameRef.current?.contentWindow && e.data?.type === 'backyard-batting:close') onClose();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-2 sm:p-4">
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="batting-title"
        tabIndex={-1}
        className="w-full max-w-4xl h-[94vh] flex flex-col bg-slate-900 border-2 border-emerald-500 rounded-2xl overflow-hidden outline-none"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-800 border-b border-slate-700">
          <div>
            <h2 id="batting-title" className="text-base font-bold text-white">Backyard Batting</h2>
            <p className="text-xs text-slate-300">Press Esc any time to go back to the grounds</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-4 text-sm font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg"
          >
            Back to the grounds
          </button>
        </div>
        <iframe
          ref={frameRef}
          src={GAME_URL}
          title="Backyard Batting cricket game"
          className="flex-1 w-full border-0 bg-[#0e1a10]"
          onLoad={() => frameRef.current?.contentWindow?.focus()}
        />
      </div>
    </div>
  );
}
