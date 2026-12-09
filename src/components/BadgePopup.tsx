import { useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { Award, Bus, HeartPulse, ShieldAlert, Wind, Wine, type LucideIcon } from 'lucide-react';
import { NPC, TrainingModule } from '../types/game';
import { useDialogKeys } from './useDialogKeys';
import { KeyHint } from './KeyHint';

export const BADGE_ICONS: Record<string, LucideIcon> = { Wine, Award, HeartPulse, ShieldAlert, Wind, Bus };

interface BadgePopupProps {
  module: TrainingModule;
  giver: NPC | undefined;
  earned: number;
  total: number;
  onClose: () => void;
}

// One celebration per badge: the card, and confetti unless the player asked for less motion.
export function BadgePopup({ module, giver, earned, total, onClose }: BadgePopupProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  useDialogKeys(boxRef, onClose, { onContinue: onClose });
  const Icon = BADGE_ICONS[module.badgeIcon] ?? Award;

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    confetti({ particleCount: 90, spread: 75, origin: { y: 0.35 }, disableForReducedMotion: true });
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-4">
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="badge-title"
        aria-describedby="badge-text"
        tabIndex={-1}
        className="badge-pop w-full max-w-sm bg-slate-900 border-2 border-amber-400 rounded-2xl p-5 shadow-2xl space-y-4 text-center outline-none"
      >
        <div
          className="mx-auto w-16 h-16 rounded-full flex items-center justify-center border-4 border-slate-950 bg-amber-400 text-slate-950"
          aria-hidden="true"
        >
          <Icon className="w-8 h-8" />
        </div>
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-amber-300">Badge earned</p>
          <h2 id="badge-title" className="text-xl font-bold text-white">{module.badgeName}</h2>
          <p id="badge-text" className="mt-1 text-base text-slate-200">
            {giver ? `${giver.name} at the ${giver.locationName} is holding it up for you. ` : ''}
            That's {earned} of {total} badges.
          </p>
        </div>
        <button
          type="button"
          data-autofocus
          onClick={onClose}
          className="min-h-11 w-full px-4 text-base font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg"
        >
          Back to the grounds
        </button>
        <div className="flex justify-center"><KeyHint go="go on" /></div>
      </div>
    </div>
  );
}
