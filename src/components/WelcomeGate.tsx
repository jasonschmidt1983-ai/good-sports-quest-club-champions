import React, { useEffect, useRef, useState } from 'react';
import { GOOD_SPORTS_QUESTIONS, NPCS, TRAINING_MODULES } from '../data/goodSportsQuestions';
import { Award } from 'lucide-react';
import { BADGE_ICONS } from './BadgePopup';
import { KeyHint } from './KeyHint';
import { SPORTS, sportOf } from './sports';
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
  onOpenList: () => void;
  sport: string;
  onPickSport: (label: string) => void;
}

// Real game content, so players see the work before they're asked to do it:
// one question, one action plan item and one badge, from whoever they'll meet first.
function samplesFor(nextStep: NextStep | null) {
  const npcId = nextStep?.npc.id ?? 'npc_bar_brodie';
  const question = GOOD_SPORTS_QUESTIONS.find((q) => q.npcId === npcId && q.actionItems.length) ?? GOOD_SPORTS_QUESTIONS[0];
  const giver = NPCS.find((n) => n.id === npcId);
  const badge = TRAINING_MODULES.find((m) => m.id === giver?.unlockedModuleId) ?? TRAINING_MODULES[0];
  return { question: question.prompt, action: question.actionItems[0], badge };
}

// Four short speech cards at the club gate. Enter or Space goes on, Escape skips. Shown once, then remembered.
export function WelcomeGate({ nextStep, onClose, onOpenList, sport, onPickSport }: WelcomeGateProps) {
  const picked = sportOf(sport);
  const samples = samplesFor(nextStep);
  const BadgeIcon = BADGE_ICONS[samples.badge.badgeIcon] ?? Award;
  const [card, setCard] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  const cards = [
    {
      title: "Pick your club's sport",
      text: 'The 3D club changes to match: the field, the goals and the ball. You can change it later in Settings.',
      sports: true,
    },
    {
      title: "G'day, welcome to the club!",
      text: `I'm ${host?.name ?? 'Alex'}, the groundskeeper. Your club is working towards Good Sports accreditation. Walk the grounds, chat with the team, answer their questions and earn six training badges.`,
    },
    {
      title: "What you'll do",
      text: 'Each teammate asks about how your club runs. Answer honestly: anything not done yet becomes an action plan item. Pass a drill and you earn a badge. Here is one of each:',
      samples: true,
    },
    {
      title: 'Getting around',
      text: "Walk with the arrow keys or W A S D. On a phone, tap the map or use the thumb pad. Stand next to someone and press Space, or tap Talk. Rather not walk? Use the Team list: it reaches everyone and everything.",
      list: true,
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
        className="w-full max-w-md sm:max-w-xl max-h-[92vh] overflow-y-auto bg-slate-900 border-2 border-amber-400 rounded-2xl p-5 shadow-2xl space-y-4"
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

        {'sports' in cards[card] && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Club sport">
            {SPORTS.map((s) => (
              <button
                key={s.code}
                type="button"
                aria-pressed={picked.code === s.code}
                onClick={() => { sounds.playSelectSound(); onPickSport(s.label); }}
                className={`min-h-11 min-w-0 flex-[1_1_30%] px-2 text-base font-bold rounded-lg border-2 ${picked.code === s.code ? 'bg-emerald-500 text-slate-950 border-emerald-300' : 'bg-slate-800 text-slate-100 border-slate-600 hover:bg-slate-700'}`}
              >
                {s.label}
              </button>
            ))}
            <p className="col-span-2 sm:col-span-5 text-sm text-slate-300" aria-live="polite">{picked.label}: {picked.field.toLowerCase()}.</p>
          </div>
        )}

        {'samples' in cards[card] && (
          <ul className="grid gap-2 sm:grid-cols-3" aria-label="Examples from the game">
            <li className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <p className="text-xs font-bold uppercase tracking-wider text-sky-300 mb-1">A question</p>
              <p className="text-sm text-slate-100">{samples.question}</p>
            </li>
            <li className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-300 mb-1">An action item</p>
              <p className="text-sm text-slate-100">{samples.action}</p>
            </li>
            <li className="bg-slate-800 border border-slate-700 rounded-lg p-3">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-300 mb-1">A badge</p>
              <p className="flex items-center gap-2 text-sm text-slate-100">
                <span className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center bg-amber-400 text-slate-950 border-2 border-slate-950" aria-hidden="true">
                  <BadgeIcon className="w-4 h-4" />
                </span>
                {samples.badge.badgeName}
              </p>
            </li>
          </ul>
        )}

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
          {'list' in cards[card] && (
            <button
              type="button"
              onClick={() => { markSeen(); onOpenList(); }}
              className="min-h-11 px-4 text-base font-semibold text-emerald-200 border border-emerald-600 hover:bg-emerald-900/40 rounded-lg"
            >
              Use the Team list
            </button>
          )}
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
        <KeyHint go="go on" close="skip" />
      </div>
    </div>
  );
}
