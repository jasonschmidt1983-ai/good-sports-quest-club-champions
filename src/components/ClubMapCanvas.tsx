import React, { useEffect, useRef, useState, useCallback, useMemo, Suspense, lazy } from 'react';
import { NPC, PlayerPosition } from '../types/game';
import { NPCS } from '../data/goodSportsQuestions';
import { sounds } from '../utils/audio';
import { drawClubMap } from './clubhouse-pixel-art';
import { findNextStep } from './next-step';
import { sportCodeOf } from './sports';
import { WelcomeGate, welcomeSeen } from './WelcomeGate';
import { SPORT_GAMES, SportGameWindow, SportPrompt } from './SportChallenge';
import { anyDialogOpen } from './useDialogKeys';
import { GRANDSTAND, MAP_COLS, MAP_HEIGHT, MAP_ROWS, MAP_WIDTH, SENIOR_FENCE, TILE_SIZE } from './club-map-geometry';
import { MessageSquare, Compass, Flag, BookOpen, Trophy, Volume2, VolumeX, List, Award, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, RotateCcw, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';

// The 3D view loads in its own chunk, so a player who picks the 2D map never downloads it.
const ClubScene3D = lazy(() => import('./ClubScene3D'));
type View = '2d' | '3d';
type Dir = 'up' | 'down' | 'left' | 'right';
const CLOCK: Dir[] = ['up', 'right', 'down', 'left'];
const STEP: Record<Dir, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const VIEW_KEY = 'gsq-map-view';
const canDo3D = () => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } };
// Start in 3D, unless the player chose the 2D map before or the device can't show 3D.
const readView = (): View => {
  let saved: string | null = null;
  try { saved = window.localStorage.getItem(VIEW_KEY); } catch { /* storage blocked */ }
  if (saved === '2d') return '2d';
  return canDo3D() ? '3d' : '2d';
};

// Draw at the screen's pixel density (capped at 2x) so signs and name plates stay sharp.
const RENDER_SCALE = typeof window === 'undefined' ? 1 : Math.min(2, Math.max(1, Math.round(window.devicePixelRatio || 1)));

interface ClubMapCanvasProps {
  onInteractNPC: (npc: NPC) => void;
  answeredQuestionIds: Record<string, string>;
  activeStreamQuestions: string[];
  npcCompletionMap: Record<string, { total: number; completed: number }>;
  onOpenList: () => void; // the Team list under the map: play without walking
  onOpenTraining: () => void;
  badgesEarned: number;
  badgesTotal: number;
  badgeNpcId?: string | null; // teammate holding up a badge you just earned
  sport: string; // the club's sport, as stored in its profile
  clubName: string;
  onPickSport: (label: string) => void;
  isMuted: boolean;
  onToggleMute: () => void;
}

// Collision map: 1 = impassable, 0 = walkable
const createCollisionMap = (): number[][] => {
  const map: number[][] = Array(MAP_ROWS).fill(0).map(() => Array(MAP_COLS).fill(0));

  // Outer boundaries
  for (let r = 0; r < MAP_ROWS; r++) {
    map[r][0] = 1;
    map[r][MAP_COLS - 1] = 1;
  }
  for (let c = 0; c < MAP_COLS; c++) {
    map[0][c] = 1;
    map[MAP_ROWS - 1][c] = 1;
  }

  // Clubhouse exterior walls (r: 1..15, c: 1..19)
  for (let c = 1; c <= 19; c++) {
    map[1][c] = 1; // Top wall
    if (c < 9 || c > 13) {
      map[15][c] = 1; // Bottom wall except main entrance opening (c: 9..13)
    }
  }
  for (let r = 1; r <= 15; r++) {
    map[r][1] = 1; // Left wall
    if (r < 11 || r > 13) {
      map[r][19] = 1; // Right wall except patio doorway (r: 11..13)
    }
  }

  // Boardroom divider wall (r: 1..6, c: 11)
  for (let r = 1; r <= 6; r++) {
    if (r !== 5) map[r][11] = 1; // Doorway at r:5
  }
  // Boardroom table (r: 3, c: 4..8)
  for (let c = 4; c <= 8; c++) map[3][c] = 1;

  // Bar Counter (r: 7, c: 7..16)
  for (let c = 7; c <= 16; c++) {
    map[7][c] = 1;
  }
  map[8][7] = 1; // Bar side return

  // Change rooms building (r: 17..21, c: 11..16)
  for (let c = 11; c <= 16; c++) {
    map[17][c] = 1;
    if (c !== 13) map[21][c] = 1; // Door at c:13
  }
  for (let r = 17; r <= 21; r++) {
    map[r][11] = 1;
    map[r][16] = 1;
  }

  // Senior oval fence aligns with its visible west gate and east perimeter rail.
  for (let r = 2; r < 14; r++) {
    if (r * TILE_SIZE < SENIOR_FENCE.gateTopY || r * TILE_SIZE >= SENIOR_FENCE.gateBottomY) {
      map[r][20] = 1; // West gate opens into the clubhouse patio at r: 11..12.
    }
  }

  // Senior Pitch Goal Posts
  for (let r = 6; r <= 9; r++) map[r][30] = 1;

  // Junior Pitch Mini Goals
  map[19][3] = 1;

  // Junior perimeter: a centered two-tile north gate opens from the path below the clubhouse.
  for (let c = 1; c <= 10; c++) {
    if (c !== 5 && c !== 6) map[17][c] = 1;
    map[22][c] = 1;
  }
  for (let r = 18; r <= 21; r++) {
    map[r][1] = 1;
    map[r][10] = 1;
  }

  // First Aid / Wellbeing Pavilion kiosk (r: 17, c: 26..28)
  for (let c = 26; c <= 28; c++) map[17][c] = 1;

  // North-perimeter grandstand, clear of the senior playing surface.
  for (let c = GRANDSTAND.firstBlockedCol; c <= GRANDSTAND.lastBlockedCol; c++) {
    map[GRANDSTAND.blockedRow][c] = 1;
  }

  return map;
};

const COLLISION_GRID = createCollisionMap();

export const ClubMapCanvas: React.FC<ClubMapCanvasProps> = ({
  onInteractNPC,
  npcCompletionMap,
  onOpenList,
  onOpenTraining,
  badgesEarned,
  badgesTotal,
  badgeNpcId,
  sport,
  clubName,
  onPickSport,
  isMuted,
  onToggleMute,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Player state: starts near clubhouse entrance foyer
  const [player, setPlayer] = useState<PlayerPosition>({
    x: 11,
    y: 13,
    dir: 'up',
    isMoving: false,
  });

  const [nearbyNPC, setNearbyNPC] = useState<NPC | null>(null);
  const [currentZoneName, setCurrentZoneName] = useState<string>('Clubhouse Foyer');
  const [showWelcome, setShowWelcome] = useState<boolean>(() => !welcomeSeen());
  const nextStep = useMemo(() => findNextStep(npcCompletionMap), [npcCompletionMap]);
  const [view, setView] = useState<View>(readView);
  const [quarter, setQuarter] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [wide, setWide] = useState(false);
  const [retro, setRetro] = useState(true);
  const [viewNote, setViewNote] = useState('');
  const [fieldGame, setFieldGame] = useState<'off' | 'ask' | 'play'>('off');
  const gameDeclined = useRef(false);
  const askedThisVisit = useRef(false);
  const animationFrameRef = useRef<number | null>(null);

  // Determine which zone player is in
  const getZoneForPos = (x: number, y: number): string => {
    if (x <= 19 && y <= 15) {
      if (y <= 6 && x <= 11) return 'Committee Boardroom';
      if (y >= 6 && y <= 10 && x >= 7 && x <= 16) return 'Clubhouse Bar & Canteen';
      if (x >= 14 && y >= 9) return 'Lounge & Trophy Terrace';
      return 'Clubhouse Main Hall';
    }
    if (x > 19 && y <= 15) {
      if (y <= 1 && x >= GRANDSTAND.firstBlockedCol && x <= GRANDSTAND.lastBlockedCol) return 'Spectator Grandstand & Smoke-Free Zone';
      return 'Senior Oval & Match Pitch';
    }
    if (x <= 17 && y > 15) {
      if (x >= 11 && x <= 16 && y >= 17 && y <= 21) return 'Locker & Change Rooms';
      return 'Junior Academy & Netball Court';
    }
    return 'Wellbeing Garden & Recovery Nook';
  };

  // Check collision
  const isTileBlocked = useCallback((tx: number, ty: number): boolean => {
    if (tx < 0 || tx >= MAP_COLS || ty < 0 || ty >= MAP_ROWS) return true;
    if (COLLISION_GRID[ty][tx] === 1) return true;
    // Check if an NPC is on this tile
    const hitNPC = NPCS.some((n) => n.x === tx && n.y === ty);
    return hitNPC;
  }, []);

  // Proximity check for NPC interaction
  const checkNearbyNPC = useCallback((px: number, py: number): NPC | null => {
    for (const npc of NPCS) {
      const dist = Math.hypot(npc.x - px, npc.y - py);
      if (dist <= 1.45) {
        return npc;
      }
    }
    return null;
  }, []);

  // Move handler
  const tryMove = useCallback(
    (dx: number, dy: number, dir: 'down' | 'up' | 'left' | 'right') => {
      setPlayer((prev) => {
        const nextX = prev.x + dx;
        const nextY = prev.y + dy;

        if (isTileBlocked(nextX, nextY)) {
          sounds.playCollisionSound();
          // Can still turn towards that direction
          const npc = checkNearbyNPC(prev.x, prev.y);
          setNearbyNPC(npc);
          return { ...prev, dir };
        }

        sounds.playFootstepSound();
        const newZone = getZoneForPos(nextX, nextY);
        setCurrentZoneName(newZone);

        const npc = checkNearbyNPC(nextX, nextY);
        setNearbyNPC(npc);

        return {
          x: nextX,
          y: nextY,
          dir,
          isMoving: true,
        };
      });
    },
    [isTileBlocked, checkNearbyNPC]
  );

  // ---- Tap or click to walk: find a route round walls and people, then step along it ----
  const playerRef = useRef(player);
  playerRef.current = player;
  const pathRef = useRef<[number, number][]>([]);
  const pendingTalkRef = useRef<NPC | null>(null);
  const [autoWalking, setAutoWalking] = useState(false);
  const stopAutoWalk = useCallback(() => { pathRef.current = []; pendingTalkRef.current = null; setAutoWalking(false); }, []);

  const findPath = useCallback((sx: number, sy: number, goals: Set<string>): [number, number][] | null => {
    if (goals.has(`${sx},${sy}`)) return [];
    const prev = new Map<string, string>();
    const queue: [number, number][] = [[sx, sy]];
    prev.set(`${sx},${sy}`, '');
    while (queue.length) {
      const [x, y] = queue.shift() as [number, number];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, k = `${nx},${ny}`;
        if (prev.has(k) || isTileBlocked(nx, ny)) continue;
        prev.set(k, `${x},${y}`);
        if (goals.has(k)) {
          const out: [number, number][] = [];
          for (let cur = k; cur && cur !== `${sx},${sy}`; cur = prev.get(cur) as string) out.unshift(cur.split(',').map(Number) as [number, number]);
          return out;
        }
        queue.push([nx, ny]);
      }
    }
    return null;
  }, [isTileBlocked]);

  const walkTo = useCallback((tx: number, ty: number) => {
    const p = playerRef.current;
    const npc = NPCS.find((n) => Math.hypot(n.x - tx, n.y - ty) <= 1.2) ?? null;
    if (npc && Math.hypot(p.x - npc.x, p.y - npc.y) <= 1.45) {
      stopAutoWalk(); sounds.playSelectSound(); onInteractNPC(npc); return;
    }
    const cx = npc ? npc.x : tx, cy = npc ? npc.y : ty;
    const goals = new Set<string>();
    if (!npc && !isTileBlocked(cx, cy)) goals.add(`${cx},${cy}`);
    else for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!isTileBlocked(cx + dx, cy + dy)) goals.add(`${cx + dx},${cy + dy}`);
    const path = goals.size ? findPath(p.x, p.y, goals) : null;
    if (!path) { sounds.playCollisionSound(); return; }
    pathRef.current = path;
    pendingTalkRef.current = npc;
    setAutoWalking(path.length > 0);
    if (!path.length && npc) { sounds.playSelectSound(); onInteractNPC(npc); }
  }, [findPath, isTileBlocked, onInteractNPC, stopAutoWalk]);

  // The main ground is everything inside its fence, the gate included. Stepping onto it offers the sport's
  // mini-game: once per visit to the ground, as soon as no other card is open. "Not now" stops the offer for
  // this session; the Play button in the location bar works whenever you're on the ground.
  const game = SPORT_GAMES[sportCodeOf(sport)];
  const onGround = player.x >= 20 && player.x <= 31 && player.y >= 2 && player.y <= 13;
  useEffect(() => {
    if (!onGround) { askedThisVisit.current = false; return; }
    if (askedThisVisit.current || !game || gameDeclined.current || showWelcome || fieldGame !== 'off') return;
    // Walking over to talk to someone, or another card open: wait, checking twice a second, then ask.
    const tryAsk = () => {
      if (askedThisVisit.current || anyDialogOpen() || pendingTalkRef.current) return false;
      askedThisVisit.current = true;
      stopAutoWalk();
      setFieldGame('ask');
      return true;
    };
    if (tryAsk()) return;
    const id = window.setInterval(() => { if (tryAsk()) window.clearInterval(id); }, 500);
    return () => window.clearInterval(id);
  }, [player.x, player.y, onGround, game, showWelcome, fieldGame, stopAutoWalk]);
  const closeFieldGame = useCallback(() => setFieldGame('off'), []);

  useEffect(() => {
    if (!autoWalking) return;
    const id = window.setInterval(() => {
      const next = pathRef.current.shift();
      const p = playerRef.current;
      if (!next) {
        setAutoWalking(false);
        const npc = pendingTalkRef.current; pendingTalkRef.current = null;
        if (npc && Math.hypot(npc.x - p.x, npc.y - p.y) <= 1.45) { sounds.playSelectSound(); onInteractNPC(npc); }
        return;
      }
      const dx = next[0] - p.x, dy = next[1] - p.y;
      if (Math.abs(dx) + Math.abs(dy) !== 1) { stopAutoWalk(); return; }
      tryMove(dx, dy, dx > 0 ? 'right' : dx < 0 ? 'left' : dy > 0 ? 'down' : 'up');
    }, 170);
    return () => window.clearInterval(id);
  }, [autoWalking, tryMove, onInteractNPC, stopAutoWalk]);

  // On screen, "up" walks away from you. In 3D the camera can turn, so screen directions
  // are mapped to grid directions for the current camera quarter.
  const move = useCallback((screen: Dir) => {
    if (pathRef.current.length || pendingTalkRef.current) stopAutoWalk();
    const dir = view === '3d' ? CLOCK[(CLOCK.indexOf(screen) - quarter + 4) % 4] : screen;
    const [dx, dy] = STEP[dir];
    tryMove(dx, dy, dir);
  }, [view, quarter, tryMove, stopAutoWalk]);

  const SIDES = ['south', 'east', 'north', 'west'];
  const rotate = useCallback((step: 1 | -1) => {
    setQuarter((q) => {
      const next = (q + step + 4) % 4;
      setViewNote(`View turned. You're looking from the ${SIDES[next]} side.`);
      return next;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Thumb pad: press and hold to keep walking.
  const holdRef = useRef<number | null>(null);
  const moveRef = useRef(move);
  moveRef.current = move;
  const startHold = (dir: Dir) => {
    moveRef.current(dir);
    if (holdRef.current) window.clearInterval(holdRef.current);
    holdRef.current = window.setInterval(() => moveRef.current(dir), 180);
  };
  const endHold = () => { if (holdRef.current) { window.clearInterval(holdRef.current); holdRef.current = null; } };
  useEffect(() => endHold, []);
  const padProps = (dir: Dir) => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); startHold(dir); },
    onPointerUp: endHold, onPointerLeave: endHold, onPointerCancel: endHold,
    onClick: (e: React.MouseEvent) => { if (e.detail === 0) move(dir); },
  });

  const zoomBy = useCallback((d: number) => setZoom((z) => Math.min(1.6, Math.max(0.55, z + d))), []);
  const switchView = (next: View) => {
    setView(next);
    try { window.localStorage.setItem(VIEW_KEY, next); } catch { /* storage blocked: choice lasts this visit */ }
    setViewNote(next === '3d' ? '3D view on. Turn the camera with the Rotate buttons.' : '2D map on.');
  };

  // Treat each tile step as a short movement burst; stop the walk cycle cleanly at rest.
  useEffect(() => {
    if (!player.isMoving) return;
    const timer = window.setTimeout(() => {
      setPlayer((current) => (current.isMoving ? { ...current, isMoving: false } : current));
    }, 150);
    return () => window.clearTimeout(timer);
  }, [player.isMoving, player.x, player.y, player.dir]);

  // Keyboard controls
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't capture if user is typing in an input
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) {
        return;
      }

      switch (e.key) {
        case 'ArrowUp':
        case 'w':
        case 'W':
          e.preventDefault();
          move('up');
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          e.preventDefault();
          move('down');
          break;
        case 'ArrowLeft':
        case 'a':
        case 'A':
          e.preventDefault();
          move('left');
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          e.preventDefault();
          move('right');
          break;
        case ' ':
        case 'Enter':
          // A focused button or link gets its own Enter and Space, so every control works by keyboard.
          if ((e.target as HTMLElement).closest('button, a, [role="button"], summary')) break;
        // falls through
        case 'e':
        case 'E':
          e.preventDefault();
          if (nearbyNPC) {
            sounds.playSelectSound();
            onInteractNPC(nearbyNPC);
          }
          break;
        case ',':
        case '<':
          if (view === '3d') { e.preventDefault(); rotate(-1); }
          break;
        case '.':
        case '>':
          if (view === '3d') { e.preventDefault(); rotate(1); }
          break;
        case '+':
        case '=':
          if (view === '3d') { e.preventDefault(); zoomBy(-0.15); }
          break;
        case '-':
          if (view === '3d') { e.preventDefault(); zoomBy(0.15); }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [move, nearbyNPC, onInteractNPC, view, rotate, zoomBy]);

  // Click on canvas to walk towards tile
  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    // Map coordinates are in logical pixels, whatever resolution the canvas draws at.
    const scaleX = MAP_WIDTH / rect.width;
    const scaleY = MAP_HEIGHT / rect.height;

    const clickX = (e.clientX - rect.left) * scaleX;
    const clickY = (e.clientY - rect.top) * scaleY;

    const targetTx = Math.floor(clickX / TILE_SIZE);
    const targetTy = Math.floor(clickY / TILE_SIZE);

    walkTo(targetTx, targetTy);
  };

  // Rendering Game Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    // Reduced motion: freeze idle animation (breathing, tree sway, bouncing markers).
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const render = (timestamp: number) => {
      ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0);
      drawClubMap(ctx, player, nearbyNPC, npcCompletionMap, reduceMotion ? 0 : timestamp / 1000, nextStep?.npc.id, badgeNpcId);
      animationFrameRef.current = requestAnimationFrame(render);
    };

    animationFrameRef.current = requestAnimationFrame(render);
    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [player, nearbyNPC, npcCompletionMap, view, nextStep, badgeNpcId]);

  return (
    <div className="relative flex flex-col items-center select-none">
      {/* Zone Header Banner & Fast Controls */}
      <div className="w-full max-w-5xl flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-800/90 border border-slate-700 rounded-t-xl backdrop-blur-sm">
        <div className="flex items-center gap-3">
          <div className="flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-600/30 text-emerald-400 border border-emerald-500/30">
            <Compass className="w-4 h-4" />
          </div>
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">Current Location</span>
            <p className="text-sm font-bold text-white tracking-wide">{currentZoneName}</p>
          </div>
        </div>

        {/* Quick action buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {game && onGround && (
            <button
              onClick={() => setFieldGame('play')}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors"
            >
              <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Play {game.title}</span>
            </button>
          )}
          <button
            onClick={() => setShowWelcome(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-700/60 hover:bg-slate-700 rounded-lg transition-colors border border-slate-600/50"
            aria-label="How to play"
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">How to play</span>
          </button>

          <button
            onClick={onToggleMute}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-700/60 hover:bg-slate-700 rounded-lg transition-colors border border-slate-600/50"
            title="Toggle Background Music and Sound Effects"
          >
            {isMuted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-400" />}
            <span className="hidden sm:inline">{isMuted ? 'Muted' : 'Audio On'}</span>
          </button>

          <button
            onClick={onOpenTraining}
            aria-label={`Drills and badges: ${badgesEarned} of ${badgesTotal} earned`}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-300 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 rounded-lg transition-colors"
          >
            <Award className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Badges <span className="font-mono">{badgesEarned}/{badgesTotal}</span></span>
          </button>

          <button
            onClick={onOpenList}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-600 rounded-lg transition-colors shadow-sm"
          >
            <List className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Team list</span>
          </button>
        </div>
      </div>

      {/* One suggested next step, so a new player knows who to see first. Nothing is locked. */}
      <div className="w-full max-w-5xl flex items-start gap-2.5 px-4 py-2.5 bg-slate-900 border-x border-b border-slate-700 text-sm" aria-live="polite">
        <Flag className="w-4 h-4 mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
        {nextStep ? (
          <p className="text-slate-200">
            <span className="font-bold text-amber-300">Next step:</span> talk to {nextStep.npc.name} at the {nextStep.npc.locationName}.{' '}
            <span className="text-slate-400">Area {nextStep.areaNumber} of 5: {nextStep.area}.</span>
          </p>
        ) : (
          <p className="text-slate-200">
            <span className="font-bold text-emerald-400">All stations done.</span> Open the Policy tab to sign your Good Sports commitment.
          </p>
        )}
      </div>

      {/* View switch and 3D camera controls */}
      <div className="view-bar w-full max-w-5xl" role="toolbar" aria-label="Map view">
        <div className="view-bar__switch" role="group" aria-label="Map style">
          <button type="button" aria-pressed={view === '2d'} onClick={() => switchView('2d')}>2D map</button>
          <button type="button" aria-pressed={view === '3d'} onClick={() => switchView('3d')}>3D view</button>
        </div>
        {view === '3d' && (
          <div className="view-bar__cam">
            <button type="button" onClick={() => rotate(-1)} aria-label="Rotate view left"><RotateCcw className="w-4 h-4" aria-hidden="true" /><span className="view-bar__text">Rotate</span></button>
            <button type="button" onClick={() => rotate(1)} aria-label="Rotate view right"><span className="view-bar__text">Rotate</span><RotateCw className="w-4 h-4" aria-hidden="true" /></button>
            <button type="button" onClick={() => zoomBy(-0.15)} aria-label="Zoom in"><ZoomIn className="w-4 h-4" aria-hidden="true" /></button>
            <button type="button" onClick={() => zoomBy(0.15)} aria-label="Zoom out"><ZoomOut className="w-4 h-4" aria-hidden="true" /></button>
            <button type="button" aria-pressed={wide} onClick={() => { setWide((w) => !w); setViewNote(wide ? 'Follow view: the camera follows you.' : 'Wide view: the camera stays still.'); }}>Wide<span className="view-bar__text">&nbsp;view</span></button>
            <button type="button" aria-pressed={retro} onClick={() => setRetro((r) => !r)}>Retro<span className="view-bar__text">&nbsp;pixels</span></button>
          </div>
        )}
        <p className="sr-only" aria-live="polite">{viewNote}</p>
      </div>

      {/* Canvas Viewport Container */}
      <div className="relative border-x border-b border-slate-700 rounded-b-xl overflow-hidden bg-slate-950 shadow-2xl">
        {view === '3d' ? (
          <Suspense fallback={<div className="scene3d scene3d--loading">Loading the 3D club…</div>}>
            <ClubScene3D
              key={`${sportCodeOf(sport)}|${clubName}`}
              sport={sportCodeOf(sport)}
              clubName={clubName}
              holdTour={showWelcome}
              player={player}
              nearbyNPC={nearbyNPC}
              npcCompletionMap={npcCompletionMap}
              badgeNpcId={badgeNpcId}
              collision={COLLISION_GRID}
              quarter={quarter}
              zoom={zoom}
              wide={wide}
              retro={retro}
              onSwipeRotate={rotate}
              onTapTile={walkTo}
              onPinchZoom={(factor) => setZoom((z) => Math.min(1.6, Math.max(0.55, z * factor)))}
              label={`3D view of the club grounds. You are in the ${currentZoneName}.${nearbyNPC ? ` ${nearbyNPC.name}, ${nearbyNPC.role}, is next to you.` : ''} Use the arrow keys or the direction buttons to walk.`}
            />
          </Suspense>
        ) : (
        <canvas
          ref={canvasRef}
          width={MAP_COLS * TILE_SIZE * RENDER_SCALE}
          height={MAP_ROWS * TILE_SIZE * RENDER_SCALE}
          onClick={handleCanvasClick}
          role="img"
          aria-label={`Club grounds map. You are in the ${currentZoneName}.${nearbyNPC ? ` ${nearbyNPC.name}, ${nearbyNPC.role}, is next to you.` : ''} Use the arrow keys or the direction buttons to walk.`}
          className="game-map cursor-pointer block"
          style={{ imageRendering: 'pixelated', aspectRatio: `${MAP_COLS} / ${MAP_ROWS}` }}
        />
        )}

        {/* Phone thumb controls over the 3D view: pad bottom-left, Talk bottom-right */}
        {view === '3d' && (
          <div className="thumb-controls" role="group" aria-label="Walk and talk">
            <div className="thumb-pad">
              <button type="button" className="thumb-up" aria-label="Walk up" {...padProps('up')}><ChevronUp aria-hidden="true" /></button>
              <button type="button" className="thumb-left" aria-label="Walk left" {...padProps('left')}><ChevronLeft aria-hidden="true" /></button>
              <button type="button" className="thumb-right" aria-label="Walk right" {...padProps('right')}><ChevronRight aria-hidden="true" /></button>
              <button type="button" className="thumb-down" aria-label="Walk down" {...padProps('down')}><ChevronDown aria-hidden="true" /></button>
            </div>
            <button
              type="button"
              className={`thumb-talk${nearbyNPC ? ' thumb-talk--ready' : ''}`}
              aria-label={nearbyNPC ? `Talk to ${nearbyNPC.name}` : 'Talk (walk next to someone first)'}
              onClick={() => { if (nearbyNPC) { sounds.playSelectSound(); onInteractNPC(nearbyNPC); } }}
            >
              Talk
            </button>
          </div>
        )}

        {/* Floating Proximity Action Button when near NPC */}
        {nearbyNPC && (
          <div className={`dialogue-prompt-float${view === '3d' ? ' prompt--top' : ''} absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-slate-900/95 border-2 border-amber-400 rounded-xl px-4 py-2.5 shadow-xl`}>
            <MessageSquare className="w-5 h-5 text-amber-400 shrink-0" />
            <div className="text-left pr-2">
              <p className="text-xs font-bold text-white">
                Talk to {nearbyNPC.name} ({nearbyNPC.role})
              </p>
              <p className="text-[11px] text-slate-300">
                Press <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-600 rounded text-amber-300 font-mono text-[10px]">SPACE</kbd> or click Talk
              </p>
            </div>
            <button
              onClick={() => {
                sounds.playSelectSound();
                onInteractNPC(nearbyNPC);
              }}
              className="px-3.5 py-1.5 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors shrink-0 shadow-md"
            >
              Talk
            </button>
          </div>
        )}

      </div>

      {/* Map key sits under the map so it never covers the grounds */}
      <ul className="map-key" aria-label="Map key">
        <li><span className="map-key__swatch map-key__swatch--quest" aria-hidden="true">!</span>Gold marker: someone to talk to</li>
        <li><span className="map-key__swatch map-key__swatch--next" aria-hidden="true">!</span>Glowing marker: your next step</li>
        <li><span className="map-key__swatch map-key__swatch--done" aria-hidden="true">✓</span>Green tick: station complete</li>
        <li><span className="map-key__swatch map-key__swatch--you" aria-hidden="true"></span>You: the Club Champion in the red cap</li>
      </ul>

      {/* On-Screen Mobile / Touch Direction Controls */}
      <div className={`mt-4 flex-col items-center gap-2 sm:hidden ${view === '3d' ? 'hidden' : 'flex'}`}>
        <button
          aria-label="Walk up"
          onClick={() => move('up')}
          className="w-12 h-12 bg-slate-800 active:bg-slate-700 border border-slate-600 text-white rounded-lg flex items-center justify-center font-bold text-lg shadow-md"
        >
            <ChevronUp className="w-6 h-6" aria-hidden="true" />
        </button>
        <div className="flex items-center gap-3">
          <button
            aria-label="Walk left"
          onClick={() => move('left')}
            className="w-12 h-12 bg-slate-800 active:bg-slate-700 border border-slate-600 text-white rounded-lg flex items-center justify-center font-bold text-lg shadow-md"
          >
            <ChevronLeft className="w-6 h-6" aria-hidden="true" />
          </button>
          <button
            onClick={() => {
              if (nearbyNPC) {
                sounds.playSelectSound();
                onInteractNPC(nearbyNPC);
              }
            }}
            aria-label={nearbyNPC ? `Talk to ${nearbyNPC.name}` : 'Talk (walk next to someone first)'}
            className={`w-12 h-12 border rounded-lg flex items-center justify-center font-bold text-xs shadow-md ${
              nearbyNPC
                ? 'bg-amber-400 border-amber-300 text-slate-950 dialogue-prompt-float'
                : 'bg-slate-800 border-slate-600 text-slate-400'
            }`}
          >
            Talk
          </button>
          <button
            aria-label="Walk right"
          onClick={() => move('right')}
            className="w-12 h-12 bg-slate-800 active:bg-slate-700 border border-slate-600 text-white rounded-lg flex items-center justify-center font-bold text-lg shadow-md"
          >
            <ChevronRight className="w-6 h-6" aria-hidden="true" />
          </button>
        </div>
        <button
          aria-label="Walk down"
          onClick={() => move('down')}
          className="w-12 h-12 bg-slate-800 active:bg-slate-700 border border-slate-600 text-white rounded-lg flex items-center justify-center font-bold text-lg shadow-md"
        >
            <ChevronDown className="w-6 h-6" aria-hidden="true" />
        </button>
      </div>

      {/* Keyboard Controls Footer */}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-4 text-xs text-slate-400">
        <span className="flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-700 rounded text-slate-300 font-mono text-[11px]">WASD</kbd> or <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-700 rounded text-slate-300 font-mono text-[11px]">Arrows</kbd> to Walk
        </span>
        <span aria-hidden="true">·</span>
        <span className="flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-700 rounded text-slate-300 font-mono text-[11px]">Space</kbd> / <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-700 rounded text-slate-300 font-mono text-[11px]">E</kbd> to Interact
        </span>
        <span aria-hidden="true">·</span>
        <span>Click or tap anywhere on the map to walk there</span>
      </div>
      {game && fieldGame === 'ask' && <SportPrompt game={game} onPlay={() => setFieldGame('play')} onClose={() => { gameDeclined.current = true; closeFieldGame(); }} />}
      {game && fieldGame === 'play' && <SportGameWindow game={game} onClose={closeFieldGame} />}
      {showWelcome && <WelcomeGate nextStep={nextStep} sport={sport} onPickSport={onPickSport} onClose={() => setShowWelcome(false)} onOpenList={() => { setShowWelcome(false); onOpenList(); }} />}
    </div>
  );
};
