import React, { useEffect, useRef, useState, useCallback, Suspense, lazy } from 'react';
import { NPC, PlayerPosition } from '../types/game';
import { NPCS } from '../data/goodSportsQuestions';
import { sounds } from '../utils/audio';
import { drawClubMap } from './clubhouse-pixel-art';
import { GRANDSTAND, MAP_COLS, MAP_HEIGHT, MAP_ROWS, MAP_WIDTH, SENIOR_FENCE, TILE_SIZE } from './club-map-geometry';
import { MessageSquare, Compass, Volume2, VolumeX, HelpCircle, Award, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, RotateCcw, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';

// The 3D view loads only when someone switches to it, so the 2D game stays light.
const ClubScene3D = lazy(() => import('./ClubScene3D'));
type View = '2d' | '3d';
type Dir = 'up' | 'down' | 'left' | 'right';
const CLOCK: Dir[] = ['up', 'right', 'down', 'left'];
const STEP: Record<Dir, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const VIEW_KEY = 'gsq-map-view';
const readView = (): View => { try { return window.localStorage.getItem(VIEW_KEY) === '3d' ? '3d' : '2d'; } catch { return '2d'; } };

// Draw at the screen's pixel density (capped at 2x) so signs and name plates stay sharp.
const RENDER_SCALE = typeof window === 'undefined' ? 1 : Math.min(2, Math.max(1, Math.round(window.devicePixelRatio || 1)));

interface ClubMapCanvasProps {
  onInteractNPC: (npc: NPC) => void;
  answeredQuestionIds: Record<string, string>;
  activeStreamQuestions: string[];
  npcCompletionMap: Record<string, { total: number; completed: number }>;
  onOpenHub: () => void;
  onOpenTraining: () => void;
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
  onOpenHub,
  onOpenTraining,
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
  const [view, setView] = useState<View>(readView);
  const [quarter, setQuarter] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [wide, setWide] = useState(false);
  const [retro, setRetro] = useState(true);
  const [viewNote, setViewNote] = useState('');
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

  // On screen, "up" walks away from you. In 3D the camera can turn, so screen directions
  // are mapped to grid directions for the current camera quarter.
  const move = useCallback((screen: Dir) => {
    const dir = view === '3d' ? CLOCK[(CLOCK.indexOf(screen) - quarter + 4) % 4] : screen;
    const [dx, dy] = STEP[dir];
    tryMove(dx, dy, dir);
  }, [view, quarter, tryMove]);

  const SIDES = ['south', 'east', 'north', 'west'];
  const rotate = useCallback((step: 1 | -1) => {
    setQuarter((q) => {
      const next = (q + step + 4) % 4;
      setViewNote(`View turned. You're looking from the ${SIDES[next]} side.`);
      return next;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
        case 'e':
        case 'E':
        case ' ':
        case 'Enter':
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

    // If clicked on or adjacent to an NPC, turn towards and interact if close
    const clickedNPC = NPCS.find(
      (n) => Math.hypot(n.x - targetTx, n.y - targetTy) <= 1.2
    );

    if (clickedNPC) {
      const dist = Math.hypot(player.x - clickedNPC.x, player.y - clickedNPC.y);
      if (dist <= 1.8) {
        sounds.playSelectSound();
        onInteractNPC(clickedNPC);
        return;
      }
    }

    // Step 1 tile towards target
    const dx = Math.sign(targetTx - player.x);
    const dy = Math.sign(targetTy - player.y);

    if (Math.abs(targetTx - player.x) >= Math.abs(targetTy - player.y)) {
      if (dx > 0) tryMove(1, 0, 'right');
      else if (dx < 0) tryMove(-1, 0, 'left');
    } else {
      if (dy > 0) tryMove(0, 1, 'down');
      else if (dy < 0) tryMove(0, -1, 'up');
    }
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
      drawClubMap(ctx, player, nearbyNPC, npcCompletionMap, reduceMotion ? 0 : timestamp / 1000);
      animationFrameRef.current = requestAnimationFrame(render);
    };

    animationFrameRef.current = requestAnimationFrame(render);
    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [player, nearbyNPC, npcCompletionMap, view]);

  return (
    <div className="relative flex flex-col items-center select-none">
      {/* Zone Header Banner & Fast Controls */}
      <div className="w-full max-w-5xl flex items-center justify-between px-4 py-2.5 bg-slate-800/90 border border-slate-700 rounded-t-xl backdrop-blur-sm">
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
        <div className="flex items-center gap-2">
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
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-300 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 rounded-lg transition-colors"
          >
            <Award className="w-3.5 h-3.5" />
            <span>Training Modules</span>
          </button>

          <button
            onClick={onOpenHub}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors shadow-sm"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Club-Dex Hub</span>
          </button>
        </div>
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
              player={player}
              nearbyNPC={nearbyNPC}
              npcCompletionMap={npcCompletionMap}
              collision={COLLISION_GRID}
              quarter={quarter}
              zoom={zoom}
              wide={wide}
              retro={retro}
              onSwipeRotate={rotate}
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

        {/* Floating Proximity Action Button when near NPC */}
        {nearbyNPC && (
          <div className="dialogue-prompt-float absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-slate-900/95 border-2 border-amber-400 rounded-xl px-4 py-2.5 shadow-xl">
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
        <li><span className="map-key__swatch map-key__swatch--done" aria-hidden="true">✓</span>Green tick: station complete</li>
        <li><span className="map-key__swatch map-key__swatch--you" aria-hidden="true"></span>You: the Club Champion in the red cap</li>
      </ul>

      {/* On-Screen Mobile / Touch Direction Controls */}
      <div className="mt-4 flex flex-col items-center gap-2 sm:hidden">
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
        <span>Click anywhere on map to step there</span>
      </div>
    </div>
  );
};
