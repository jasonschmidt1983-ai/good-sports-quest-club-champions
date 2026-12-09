import React, { useEffect, useRef, useState } from 'react';
import { NPCS } from '../data/goodSportsQuestions';
import { sounds } from '../utils/audio';
import { NextStep } from './next-step';

const SEEN_KEY = 'gsq-welcome-seen';

export const welcomeSeen = (): boolean => {
  try { return window.localStorage.getItem(SEEN_KEY) === '1'; } catch { return false; }
};
const markSeen = () => {
  try { window.localStorage.setItem(SEEN_KEY, '1'); } catch { /* private mode: the intro shows again next visit */ }
};

const host = NPCS.find((n) => n.id === 'npc_sam_grounds');

interface WelcomeGateProps {
  nextStep: NextStep | null;
  onClose: () => void;
}

// Three short speech cards at the club gate. Enter or Space goes on, Escape skips. Shown once, then remembered.
export function WelcomeGate({ nextStep, onClose }: WelcomeGateProps) {
  const [card, setCard] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  const cards = [
    {
      title: "G'day, welcome to the club!",
      text: `I'm ${host?.name ?? 'Alex'}, the groundskeeper. Your club is working towards Good Sports accreditation. Walk the grounds, chat with the team, answer their questions and earn six training badges.`,
    },
    {
      title: 'Getting around',
      text: "Walk with the arrow keys or W A S D. On a phone, tap the map or use the thumb pad. Stand next to someone and press Space, or tap Talk. Rather not walk? Tap any teammate in the list under the map.",
    },
    nextStep
      ? {
          title: 'Who to see first',
          text: `Start with ${nextStep.npc.name}, the ${nextStep.npc.role}, at the ${nextStep.npc.locationName}. The "Next step" line above the map always shows who's next. Everyone's open, so go wherever you like.`,
        }
      : {
          title: 'Every station is done',
          text: 'Your club has answered every question. Open the Policy tab to sign your Good Sports commitment.',
        },
  ];
  const last = card === cards.length - 1;

  const close = () => {
    markSeen();
    onClose();
  };

  // Focus the main button on every card, so Enter and screen readers start in the right place.
  useEffect(() => {
    primaryRef.current?.focus();
  }, [card]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Keep keys away from the map underneath, so arrows don't walk and Space doesn't talk.
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      const buttons = boxRef.current?.querySelectorAll<HTMLButtonElement>('button');
      if (!buttons?.length) return;
      const first = buttons[0];
      const end = buttons[buttons.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); end.focus(); }
      else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); first.focus(); }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4" onKeyDown={handleKeyDown}>
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        aria-describedby="welcome-text"
        className="w-full max-w-md bg-slate-900 border-2 border-amber-400 rounded-2xl p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between">
          <p className="text-sm text-slate-300">Card {card + 1} of {cards.length}</p>
          <div className="flex gap-1.5" aria-hidden="true">
            {cards.map((_, i) => (
              <span key={i} className={`w-2.5 h-2.5 rounded-sm ${i === card ? 'bg-amber-400' : 'bg-slate-600'}`} />
            ))}
          </div>
        </div>

        <div className="bg-amber-50 text-slate-900 border-2 border-slate-950 rounded-lg p-4">
          <h2 id="welcome-title" className="text-lg font-bold mb-1.5">{cards[card].title}</h2>
          <p id="welcome-text" className="text-base leading-relaxed">{cards[card].text}</p>
        </div>

        <div className="flex items-center gap-2.5">
          <div
            className="w-9 h-9 rounded-lg flex items-center justify-center text-sm font-bold text-white border-2 border-slate-950"
            style={{ backgroundColor: host?.spriteColor ?? '#22c55e' }}
            aria-hidden="true"
          >
            {host?.name.charAt(0) ?? 'A'}
          </div>
          <p className="text-sm text-slate-200">{host?.name ?? 'Alex'} · Groundskeeper</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            ref={primaryRef}
            type="button"
            onClick={() => {
              sounds.playSelectSound();
              if (last) close();
              else setCard((c) => c + 1);
            }}
            className="min-h-11 px-4 text-base font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg"
          >
            {last ? "Let's go" : 'Next'}
          </button>
          {!last && (
            <button
              type="button"
              onClick={close}
              className="min-h-11 px-4 text-base font-semibold text-slate-200 border border-slate-600 hover:bg-slate-800 rounded-lg"
            >
              Skip intro
            </button>
          )}
        </div>
        <p className="text-sm text-slate-400">
          Press <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-600 rounded text-amber-300 font-mono text-xs">Enter</kbd> to go on, <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-600 rounded text-amber-300 font-mono text-xs">Esc</kbd> to skip.
        </p>
      </div>
    </div>
  );
}
