import { useEffect, useRef } from 'react';
import { useDialogKeys } from './useDialogKeys';
import { KeyHint } from './KeyHint';
import type { SportCode } from './sports';

// A mini-game for a sport, offered when the player walks onto the main ground.
export interface SportGame { file: string; title: string; ask: string; blurb: string; play: string; closeType: string }
export const SPORT_GAMES: Partial<Record<SportCode, SportGame>> = {
  cricket: {
    file: 'backyard-batting.html', title: 'Backyard Batting', ask: 'Test your batting skills?', play: 'Have a bat',
    blurb: 'Face the bowler in Backyard Batting. Time your swing as the ball reaches you, and listen for the rattle.',
    closeType: 'backyard-batting:close',
  },
  afl: {
    file: 'afl-set-shot.html', title: 'Set Shot', ask: 'Test your goal kicking?', play: 'Line it up',
    blurb: 'Ten set shots from the mark. Lock your aim, lock your power, and allow for the wind.',
    closeType: 'afl-set-shot:close',
  },
  basketball: {
    file: 'hoops-hot-shot.html', title: 'Hot Shot', ask: 'Test your shooting?', play: 'Shoot some hoops',
    blurb: 'Five racks of five from five spots. Jump, then let it go at the top of your jump.',
    closeType: 'hoops-hot-shot:close',
  },
  soccer: {
    file: 'soccer-spot-kick.html', title: 'Spot Kick', ask: 'Take a penalty?', play: 'Step up',
    blurb: 'A penalty shootout against the visitors. Pick your spot, then go in goal and dive for theirs.',
    closeType: 'soccer-spot-kick:close',
  },
  netball: {
    file: 'netball-centre-pass.html', title: 'Centre Pass', ask: 'Test your passing?', play: 'Take the centre pass',
    blurb: 'Work the ball from the centre pass to the circle and score. Pick the open teammate before the defender closes them down.',
    closeType: 'netball-centre-pass:close',
  },
  rugby: {
    file: 'rugby-run-it.html', title: 'Run It', ask: 'Test your running game?', play: 'Run it',
    blurb: 'Carry the ball up the field and score a try. Step round the tacklers, and only pass backwards or flat.',
    closeType: 'rugby-run-it:close',
  },
};

// Asked when the player walks onto the main ground.
export function SportPrompt({ game, onPlay, onClose }: { game: SportGame; onPlay: () => void; onClose: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  useDialogKeys(boxRef, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-4">
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sport-game-title"
        aria-describedby="sport-game-text"
        tabIndex={-1}
        className="badge-pop w-full max-w-sm bg-slate-900 border-2 border-emerald-400 rounded-2xl p-5 shadow-2xl space-y-4 outline-none"
      >
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-emerald-300">On the ground</p>
          <h2 id="sport-game-title" className="text-xl font-bold text-white">{game.ask}</h2>
          <p id="sport-game-text" className="mt-1 text-base text-slate-200">{game.blurb}</p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            data-autofocus
            onClick={onPlay}
            className="min-h-11 px-4 text-base font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg"
          >
            {game.play}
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

// The game in its own frame, so its page and keys stay its own. Esc inside it asks to close.
export function SportGameWindow({ game, onClose }: { game: SportGame; onClose: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  useDialogKeys(boxRef, onClose);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source === frameRef.current?.contentWindow && e.data?.type === game.closeType) onClose();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onClose, game.closeType]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-2 sm:p-4">
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sport-game-window-title"
        tabIndex={-1}
        className="w-full max-w-4xl h-[94vh] flex flex-col bg-slate-900 border-2 border-emerald-500 rounded-2xl overflow-hidden outline-none"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-800 border-b border-slate-700">
          <div>
            <h2 id="sport-game-window-title" className="text-base font-bold text-white">{game.title}</h2>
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
          src={`${import.meta.env.BASE_URL}${game.file}`}
          title={`${game.title} game`}
          className="flex-1 w-full border-0 bg-[#0e1a10]"
          onLoad={() => frameRef.current?.contentWindow?.focus()}
        />
      </div>
    </div>
  );
}
