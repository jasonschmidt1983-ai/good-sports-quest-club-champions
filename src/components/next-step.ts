import { NPC } from '../types/game';
import { NPCS } from '../data/goodSportsQuestions';

type CompletionMap = Record<string, { total: number; completed: number }>;

// A suggested route around the grounds, not a lock: every character stays open.
export const AREAS: { name: string; zones: NPC['zone'][] }[] = [
  { name: 'Clubhouse', zones: ['clubhouse'] },
  { name: 'Boardroom', zones: ['boardroom'] },
  { name: 'Oval and stands', zones: ['oval', 'spectator'] },
  { name: 'Juniors', zones: ['juniors'] },
  { name: 'Wellbeing', zones: ['wellbeing'] },
];

export interface NextStep {
  npc: NPC;
  area: string;
  areaNumber: number;
}

const hasWork = (npc: NPC, completion: CompletionMap) => {
  const c = completion[npc.id];
  return !!c && c.total > 0 && c.completed < c.total;
};

// The first character, in route order, who still has questions for this club. Null when all are done.
export function findNextStep(completion: CompletionMap): NextStep | null {
  for (let i = 0; i < AREAS.length; i++) {
    const npc = NPCS.find((n) => AREAS[i].zones.includes(n.zone) && hasWork(n, completion));
    if (npc) return { npc, area: AREAS[i].name, areaNumber: i + 1 };
  }
  return null;
}
