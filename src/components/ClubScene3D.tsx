import React, { useEffect, useRef, useState } from 'react';
import type { SportCode } from './sports';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { NPCS } from '../data/goodSportsQuestions';
import type { NPC, PlayerPosition } from '../types/game';
import {
  BUSH_PLACEMENTS, DIRT_PATHS, GRANDSTAND, JUNIOR_PITCH, MAP_COLS, MAP_ROWS, SENIOR_PITCH, TILE_SIZE, TREE_PLACEMENTS,
} from './club-map-geometry';
import { LOOKS, type Look } from './clubhouse-pixel-art';

// Cartoon-style 3D view of the same club grid the 2D map uses: one world unit = one tile.
// The game logic (movement, walls, who is nearby) stays in ClubMapCanvas; this only draws it.

export interface ClubScene3DProps {
  player: PlayerPosition;
  nearbyNPC: NPC | null;
  npcCompletionMap: Record<string, { total: number; completed: number }>;
  badgeNpcId?: string | null; // the teammate holding up a badge you just earned
  sport: SportCode; // builds the main field, posts and ball
  clubName: string; // on the clubhouse sign and the arrival banner
  holdTour?: boolean; // true while a card covers the view: the arrival tour waits until it's gone
  collision: number[][];
  quarter: number; // 0 = camera south of the player, 1 = east, 2 = north, 3 = west
  zoom: number;
  wide: boolean;
  retro: boolean;
  label: string;
  onSwipeRotate: (step: 1 | -1) => void;
  onTapTile: (x: number, y: number) => void;
  onPinchZoom: (factor: number) => void;
}

const T = TILE_SIZE;
const tc = (col: number) => col + 0.5; // tile centre
const SKY = 0x9cc8e3;
const TOUR_KEY = 'gsq-3d-tour-seen';
const TOUR_MS = 7500;
const tourSeen = () => { try { return window.localStorage.getItem(TOUR_KEY) === '1'; } catch { return true; } };

type Person = THREE.Group & { userData: { body: THREE.Group; legs: THREE.Group[]; arms: THREE.Group[] } };

export const ClubScene3D: React.FC<ClubScene3DProps> = (props) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const tagsRef = useRef<HTMLDivElement | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const endTourRef = useRef<() => void>(() => {});
  const [touring, setTouring] = useState(false);

  // The canvas carries the scene's description, so the tour's Skip button beside it stays reachable.
  useEffect(() => { canvasRef.current?.setAttribute('aria-label', props.label); }, [props.label]);

  useEffect(() => {
    const host = hostRef.current;
    const tagLayer = tagsRef.current;
    if (!host || !tagLayer) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      host.textContent = 'This device cannot show 3D graphics. Switch back to the 2D map.';
      return;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Film-style colour grading: richer colours, highlights that roll off instead of clipping.
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.domElement.setAttribute('role', 'img');
    renderer.domElement.setAttribute('aria-label', latest.current.label);
    canvasRef.current = renderer.domElement;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    // Swipes, pinches and taps belong to the game, not to page scrolling.
    renderer.domElement.style.touchAction = 'none';
    host.prepend(renderer.domElement);

    const scene = new THREE.Scene();
    // A sunny afternoon: deep blue overhead fading to the hazy horizon colour the fog uses.
    {
      const c = document.createElement('canvas'); c.width = 2; c.height = 256;
      const g = c.getContext('2d') as CanvasRenderingContext2D;
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, '#2f78c4'); grad.addColorStop(0.55, '#86bde3'); grad.addColorStop(0.85, '#cfe3ee'); grad.addColorStop(1, '#f3e2c2');
      g.fillStyle = grad; g.fillRect(0, 0, 2, 256);
      const sky = new THREE.CanvasTexture(c); sky.colorSpace = THREE.SRGBColorSpace;
      scene.background = sky;
    }
    scene.fog = new THREE.Fog(SKY, 16, 46);
    scene.add(new THREE.HemisphereLight(0xdff1ff, 0x4f6b3a, 0.95));
    // A low afternoon sun from the west, so shadows fall sideways where the camera can see them.
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.9);
    sun.position.set(MAP_COLS / 2 - 17, 14, MAP_ROWS / 2 + 4);
    sun.target.position.set(MAP_COLS / 2, 0, MAP_ROWS / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25, near: 1, far: 60 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.03;
    scene.add(sun, sun.target);
    // The sun's glow, far off in the direction the light comes from; it never fogs out.
    {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const g = c.getContext('2d') as CanvasRenderingContext2D;
      const rg = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      rg.addColorStop(0, 'rgba(255,250,228,1)'); rg.addColorStop(0.12, 'rgba(255,240,200,0.95)');
      rg.addColorStop(0.35, 'rgba(255,214,150,0.35)'); rg.addColorStop(1, 'rgba(255,200,140,0)');
      g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.SpriteMaterial({ map: t, fog: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending });
      const glow = new THREE.Sprite(m);
      glow.position.copy(sun.position).sub(sun.target.position).normalize().multiplyScalar(95).add(sun.target.position);
      glow.scale.setScalar(46);
      scene.add(glow);
      sun.userData.glowParts = [t, m];
    }
    const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 140);
    const disposables: { dispose: () => void }[] = [];

    // ---------- Helpers ----------
    const tex = (w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, rx = 1, ry = 1) => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      draw(c.getContext('2d') as CanvasRenderingContext2D, w, h);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      disposables.push(t);
      return t;
    };
    const noise = (g: CanvasRenderingContext2D, w: number, h: number, base: string, cols: string[], n: number) => {
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      for (let i = 0; i < n; i++) { g.fillStyle = cols[i % cols.length]; g.fillRect((Math.random() * w) | 0, (Math.random() * h) | 0, 2, 2); }
    };
    // Cartoon shading: three flat bands of light (shade, mid, lit) instead of a smooth fall-off.
    const bands = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255]), 3, 1);
    bands.minFilter = bands.magFilter = THREE.NearestFilter; bands.needsUpdate = true;
    disposables.push(bands);
    const lam = (o: THREE.MeshLambertMaterialParameters) => {
      const { flatShading: _flat, ...rest } = o;
      const m = new THREE.MeshToonMaterial({ ...(rest as THREE.MeshToonMaterialParameters), gradientMap: bands });
      disposables.push(m); return m;
    };
    const box = (w: number, h: number, d: number, mat: THREE.Material) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    const cyl = (rt: number, rb: number, h: number, mat: THREE.Material, seg = 8) => new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
    const place = <M extends THREE.Object3D>(m: M, x: number, y: number, z: number) => { m.position.set(x, y, z); scene.add(m); return m; };
    const flat = (w: number, d: number, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
      m.rotation.x = -Math.PI / 2;
      return place(m, x, y, z);
    };
    const signTexture = (text: string, bg = '#13212d', fg = '#ffffff', w = 256, h = 44) => tex(w, h, (g) => {
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      g.fillStyle = '#c99a3e'; g.fillRect(0, 0, w, 3); g.fillRect(0, h - 3, w, 3);
      // Shrink the type until the whole name fits, so any club name reads on the sign.
      let size = Math.round(h * 0.46);
      g.font = `800 ${size}px system-ui, sans-serif`;
      while (size > 8 && g.measureText(text).width > w - h * 0.5) { size -= 1; g.font = `800 ${size}px system-ui, sans-serif`; }
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(text, w / 2, h / 2 + 1);
    });

    // Things that can hide a person fade out when they sit between the camera and them.
    const occluders: THREE.Mesh[] = [];
    const occl = <M extends THREE.Mesh>(m: M) => {
      m.material = (m.material as THREE.Material).clone();
      (m.material as THREE.Material).transparent = true;
      disposables.push(m.material as THREE.Material);
      m.userData.fade = 1;
      occluders.push(m);
      return m;
    };

    // ---------- Ground and paths ----------
    const grass = tex(64, 64, (g, w, h) => noise(g, w, h, '#4f8f3f', ['#5d9c48', '#447f37', '#6aa54f', '#3e7533'], 520), 36, 30);
    flat(80, 70, lam({ map: grass }), MAP_COLS / 2, 0, MAP_ROWS / 2);
    const gravel = tex(32, 32, (g, w, h) => noise(g, w, h, '#c9a873', ['#b8955f', '#dcc08d', '#a7824f'], 180));
    DIRT_PATHS.forEach((p) => {
      const m = lam({ map: gravel.clone() });
      const w = p.w / T, d = p.h / T;
      (m.map as THREE.Texture).repeat.set(Math.max(1, w), Math.max(1, d));
      (m.map as THREE.Texture).needsUpdate = true;
      flat(w, d, m, p.x / T + w / 2, 0.01, p.y / T + d / 2);
    });

    // ---------- Clubhouse ----------
    const brick = tex(64, 64, (g, w, h) => {
      g.fillStyle = '#d9c39a'; g.fillRect(0, 0, w, h); g.fillStyle = '#bba277';
      for (let y = 0; y < h; y += 8) { g.fillRect(0, y, w, 1); for (let x = (y / 8) % 2 ? 0 : 8; x < w; x += 16) g.fillRect(x, y, 1, 8); }
    }, 1, 2);
    const plaster = lam({ color: 0xe9dfc9 });
    const brickMat = lam({ map: brick });
    const iron = tex(64, 16, (g, w, h) => { g.fillStyle = '#3d6b4a'; g.fillRect(0, 0, w, h); g.fillStyle = '#4b7c58'; for (let x = 0; x < w; x += 6) g.fillRect(x, 0, 2, h); }, 10, 8);
    const timber = tex(32, 32, (g, w, h) => { g.fillStyle = '#a8743f'; g.fillRect(0, 0, w, h); g.fillStyle = '#8f6033'; for (let y = 0; y < h; y += 6) g.fillRect(0, y, w, 1); g.fillStyle = '#b98550'; for (let i = 0; i < 40; i++) g.fillRect(Math.random() * w, Math.random() * h, 3, 1); }, 1, 1);
    const floorMat = lam({ map: timber.clone() });
    (floorMat.map as THREE.Texture).repeat.set(17, 13); (floorMat.map as THREE.Texture).needsUpdate = true;
    flat(17, 13, floorMat, 10.5, 0.02, 8.5);
    const carpet = tex(16, 16, (g, w, h) => noise(g, w, h, '#2c3f6b', ['#34497a', '#25365c'], 40), 9, 4);
    flat(9, 4, lam({ map: carpet }), 6.5, 0.03, 4);
    const lounge = tex(16, 16, (g, w, h) => noise(g, w, h, '#7a3b3b', ['#874545', '#6b3232'], 40), 5, 6);
    flat(5, 6, lam({ map: lounge }), 16.5, 0.03, 12);

    const WALL_H = 2.2;
    const wallAt = new Map<string, THREE.Mesh>();
    const wallTile = (c: number, r: number, mat: THREE.Material) => {
      const m = occl(place(box(1, WALL_H, 1, mat), tc(c), WALL_H / 2, tc(r)));
      m.userData.noOutline = true; // walls get one outline per straight run instead (below)
      wallAt.set(`${c},${r}`, m);
      return m;
    };
    const { collision } = latest.current;
    for (let r = 1; r <= 15; r++) for (let c = 1; c <= 19; c++) {
      if (collision[r]?.[c] !== 1) continue;
      const perimeter = r === 1 || r === 15 || c === 1 || c === 19;
      const divider = c === 11 && r <= 6;
      if (perimeter) wallTile(c, r, brickMat);
      else if (divider) wallTile(c, r, plaster);
    }
    // Change rooms block
    for (let r = 17; r <= 21; r++) for (let c = 11; c <= 16; c++) {
      if (collision[r]?.[c] === 1 && (r === 17 || r === 21 || c === 11 || c === 16)) wallTile(c, r, brickMat);
    }
    const tiles = tex(16, 16, (g, w, h) => { g.fillStyle = '#8fa3ad'; g.fillRect(0, 0, w, h); g.fillStyle = '#7b8f99'; g.fillRect(0, 0, w, 1); g.fillRect(0, 0, 1, h); }, 4, 3);
    flat(4, 3, lam({ map: tiles }), 14, 0.03, 19.5);
    const lockerMat = lam({ color: 0x3f6f8f });
    for (let c = 12; c <= 15; c++) place(box(0.9, 1.6, 0.35, lockerMat), tc(c), 0.8, 18.2);

    // Roofs: a Colorbond gable over the clubhouse, a flat roof over the change rooms.
    const roofMat = lam({ map: iron, flatShading: true });
    {
      const shape = new THREE.Shape();
      shape.moveTo(-8, 0); shape.lineTo(8, 0); shape.lineTo(0, 2); shape.lineTo(-8, 0);
      const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 20, bevelEnabled: false }), roofMat);
      roof.rotation.y = Math.PI / 2;
      occl(place(roof, 0.7, WALL_H, 8.5));
      const cr = place(box(6.4, 0.12, 5.4, lam({ map: iron.clone() })), 14, WALL_H + 0.06, 19.5);
      occl(cr);
      // The roofs fade away to show the rooms inside, so they must not leave them in shade either.
      roof.userData.noShadow = true; cr.userData.noShadow = true;
    }
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5, 0.9), lam({ map: signTexture((latest.current.clubName || 'Our club').toUpperCase(), '#1f6b45', '#ffffff', 640, 104) }));
    occl(place(sign, 11.5, WALL_H + 0.45, 16.03));
    const glow = lam({ color: 0xffd98a, emissive: 0xffb347, emissiveIntensity: 0.5 });
    [[4, 16.02], [7, 16.02], [16, 16.02], [18, 16.02]].forEach(([x, z]) => occl(place(box(1.1, 0.7, 0.05, glow), x, 1.3, z)));

    // Bar, boardroom table, trophy cabinet, couch
    const barTop = lam({ color: 0x5b3a29 });
    place(box(10, 1.05, 0.9, lam({ map: timber })), 12, 0.52, tc(7));
    place(box(10.2, 0.08, 1.0, barTop), 12, 1.08, tc(7));
    const chrome = lam({ color: 0xc9d1d6 });
    [9, 11, 13, 15].forEach((x) => place(cyl(0.04, 0.04, 0.35, chrome), x, 1.28, tc(7)));

    // ---------- Clubhouse inside ----------
    // Inner wall faces: north z=2, south z=15, west x=2, east x=19; divider x=11..12 (rows 1-6).
    // Furniture stays on solid tiles or tight against walls so people don't walk through it.
    const cupMat = lam({ color: 0xf4f1e6 });
    const gold = lam({ color: 0xe0b23c }), darkWood = lam({ color: 0x4a2f1f }), midWood = lam({ color: 0x6e4a2f });
    const faces = { north: 0, south: Math.PI, east: -Math.PI / 2, west: Math.PI / 2 } as const;
    const panel = (w: number, h: number, map: THREE.Texture, x: number, y: number, z: number, face: keyof typeof faces) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lam({ map }));
      m.rotation.y = faces[face];
      return place(m, x, y, z);
    };
    const framed = (w: number, h: number, map: THREE.Texture, x: number, y: number, z: number, face: keyof typeof faces) => {
      const back = box(w + 0.12, h + 0.12, 0.05, darkWood); back.rotation.y = faces[face]; place(back, x, y, z);
      const off = 0.03;
      const nx = face === 'east' ? -off : face === 'west' ? off : 0, nz = face === 'north' ? off : face === 'south' ? -off : 0;
      return panel(w, h, map, x + nx, y, z + nz, face);
    };
    const teamPhoto = (sky: string) => tex(96, 64, (g, w, h) => {
      g.fillStyle = sky; g.fillRect(0, 0, w, h); g.fillStyle = '#4f9a4a'; g.fillRect(0, h * 0.62, w, h);
      for (let row = 0; row < 2; row++) for (let i = 0; i < 9; i++) {
        const x = 8 + i * 9 + row * 4, y = 22 + row * 14;
        g.fillStyle = '#e9c19c'; g.fillRect(x, y, 5, 5);
        g.fillStyle = row ? '#e0b23c' : '#1f7a4c'; g.fillRect(x - 1, y + 5, 7, 8);
      }
    });
    const textTex = (lines: string[], bg: string, fg: string, w = 256, h = 160, size = 22) => tex(w, h, (g) => {
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      lines.forEach((line, i) => { g.font = `${i === 0 ? 800 : 600} ${i === 0 ? size : size - 4}px system-ui, sans-serif`; g.fillText(line, w / 2, (h / (lines.length + 1)) * (i + 1)); });
    });

    // Hanging signs always face the camera, so they read from every angle.
    const hangSign = (text: string, x: number, z: number, width = 2.4, bg = '#13212d') => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture(text, bg, '#ffffff', 320, 52) }));
      sp.scale.set(width, width * 52 / 320, 1);
      return place(sp, x, 2.02, z);
    };
    hangSign('CLUB BAR  ·  RSA', 12, tc(7), 3.4);
    hangSign('BOARDROOM', 6.5, 5.2, 2.8);
    hangSign('MEMBERS LOUNGE', 16.8, 10.2, 3.0, '#5a2a2a');
    const crSign = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('CHANGE ROOMS') }));
    crSign.scale.set(3.0, 0.5, 1); place(crSign, 14, 2.75, 17.2);

    // Bar: back fridge with water and soft drinks, free water station, RSA sign, stools.
    const fridgeGlass = tex(64, 96, (g, w, h) => {
      g.fillStyle = '#cfe7ef'; g.fillRect(0, 0, w, h);
      for (let shelf = 0; shelf < 4; shelf++) for (let i = 0; i < 6; i++) {
        g.fillStyle = shelf < 2 ? '#3a8fd4' : ['#f08a3c', '#e9c74a', '#d94a3d'][i % 3];
        g.fillRect(5 + i * 9, 8 + shelf * 22, 6, 14); g.fillStyle = '#ffffff'; g.fillRect(6 + i * 9, 10 + shelf * 22, 2, 4);
      }
      g.fillStyle = '#9fb3ba'; for (let shelf = 1; shelf < 4; shelf++) g.fillRect(0, shelf * 22 + 4, w, 2);
    });
    place(box(0.7, 1.7, 0.9, lam({ color: 0xdfe5e8 })), 7.5, 0.85, 8.5);
    panel(0.8, 1.5, fridgeGlass, 7.87, 0.88, 8.5, 'west');
    // Free water station on the bar top: dispenser and a stack of cups.
    place(cyl(0.16, 0.16, 0.45, lam({ color: 0x8fd0f0, transparent: true, opacity: 0.85 })), 14.6, 1.36, tc(7));
    place(cyl(0.05, 0.04, 0.12, cupMat), 15.0, 1.18, tc(7) + 0.2);
    place(cyl(0.05, 0.04, 0.12, cupMat), 15.15, 1.18, tc(7) + 0.2);
    const waterSign = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('FREE WATER', '#1f6fa8', '#ffffff', 200, 52) }));
    waterSign.scale.set(1.0, 0.26, 1); place(waterSign, 14.6, 1.85, tc(7));
    framed(1.3, 0.75, textTex(['RESPONSIBLE', 'SERVICE OF ALCOHOL', 'We don’t serve anyone', 'who is intoxicated'], '#f4f1e6', '#13212d', 256, 150, 20), 12, 0.58, 7.99, 'north');
    [[10.2, 8.3], [11.4, 8.3], [15.4, 8.3]].forEach(([x, z]) => {
      place(cyl(0.2, 0.2, 0.06, midWood, 10), x, 0.72, z);
      place(cyl(0.03, 0.05, 0.7, darkWood, 6), x, 0.36, z);
    });

    // Boardroom: chairs, trophy, whiteboard, team photos.
    place(box(5, 0.75, 1, midWood), 6.5, 0.38, tc(3));
    place(box(5.1, 0.06, 1.1, darkWood), 6.5, 0.78, tc(3));
    const chairMat = lam({ color: 0x24324a });
    [4.6, 5.8, 7.0, 8.2].forEach((x) => {
      [[2.85, 0], [4.15, Math.PI]].forEach(([z, ry]) => {
        const seat = place(box(0.42, 0.08, 0.36, chairMat), x, 0.45, z);
        const backRest = box(0.42, 0.45, 0.06, chairMat); backRest.position.set(0, 0.24, ry ? 0.18 : -0.18); seat.add(backRest);
      });
    });
    place(cyl(0.08, 0.12, 0.08, gold), 6.5, 0.85, tc(3));
    place(cyl(0.11, 0.05, 0.28, gold), 6.5, 1.03, tc(3));
    framed(2.0, 1.0, textTex(['ACTION PLAN', '1. Free water at the bar', '2. Smoke-free signs', '3. Safe transport'], '#fbfbf7', '#1f3a5a', 256, 128, 20), 2.03, 1.35, 4.5, 'west');
    framed(0.9, 0.6, teamPhoto('#9cc8e3'), 4.0, 1.45, 2.03, 'north');
    framed(0.9, 0.6, teamPhoto('#f2d7a0'), 7.5, 1.45, 2.03, 'north');

    // Main hall: honour board, trophy cabinet, windows, noticeboard, doormat, smoke-free sign, plants.
    framed(2.2, 1.0, textTex(['PREMIERS', '1998  ·  2004  ·  2016', 'Life members: ask the bar'], '#3b2416', '#e9c46a', 288, 130, 24), 15.5, 1.55, 2.03, 'north');
    place(box(2.2, 0.9, 0.35, lam({ color: 0x5a3a26 })), 15.5, 0.45, 2.2);
    place(box(2.1, 0.05, 0.3, lam({ color: 0x9ec7d6, transparent: true, opacity: 0.6 })), 15.5, 0.92, 2.22);
    [14.8, 15.5, 16.2].forEach((x, i) => place(cyl(0.09, 0.06, 0.28 + i * 0.04, gold), x, 1.08, 2.2));
    const glowIn = lam({ color: 0xffd98a, emissive: 0xffb347, emissiveIntensity: 0.45 });
    [[12.6, 2.03, 'north'], [2.03, 9, 'west'], [2.03, 12, 'west']].forEach(([x, z, f]) => {
      const w = box(1.1, 0.75, 0.04, glowIn); w.rotation.y = faces[f as keyof typeof faces]; place(w, x as number, 1.4, z as number);
    });
    const cork = tex(128, 96, (g, w, h) => {
      noise(g, w, h, '#b88a55', ['#a67a48', '#c99a63'], 200);
      [['#ffffff', 8, 8], ['#f6e27a', 48, 14], ['#a7d5f0', 88, 10], ['#ffffff', 20, 52], ['#b9e3b0', 64, 54]].forEach(([c, x, y]) => {
        g.fillStyle = c as string; g.fillRect(x as number, y as number, 32, 30); g.fillStyle = '#d94a3d'; g.fillRect((x as number) + 14, (y as number) + 2, 4, 4);
      });
      g.fillStyle = '#1f7a4c'; g.font = '800 11px system-ui'; g.fillText('GOOD', 66, 70); g.fillText('SPORTS', 66, 81);
    });
    framed(1.6, 1.0, cork, 5.5, 1.4, 14.97, 'south');
    const mat = tex(192, 64, (g, w, h) => { g.fillStyle = '#1f6b45'; g.fillRect(0, 0, w, h); g.strokeStyle = '#e0b23c'; g.lineWidth = 4; g.strokeRect(4, 4, w - 8, h - 8); g.fillStyle = '#f6c445'; g.font = '800 24px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('GOOD SPORTS', w / 2, h / 2 + 1); });
    flat(3, 1, lam({ map: mat }), 11.5, 0.04, 14.4);
    const noSmoke = tex(96, 96, (g, w, h) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#5b5b5b'; g.fillRect(22, 40, 44, 10); g.fillStyle = '#e07b39'; g.fillRect(66, 40, 8, 10);
      g.strokeStyle = '#d63a3a'; g.lineWidth = 8; g.beginPath(); g.arc(48, 45, 32, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(26, 23); g.lineTo(70, 67); g.stroke();
      g.fillStyle = '#13212d'; g.font = '800 13px system-ui'; g.textAlign = 'center'; g.fillText('SMOKE-FREE', 48, 92);
    });
    framed(0.55, 0.55, noSmoke, 8.5, 1.45, 14.97, 'south');
    const potMat = lam({ color: 0xc0623a }), leafMat = lam({ color: 0x3f8a4a, flatShading: true });
    const plant = (x: number, z: number) => {
      place(cyl(0.2, 0.15, 0.35, potMat, 8), x, 0.18, z);
      const l = place(new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 0), leafMat), x, 0.6, z); l.scale.y = 1.3;
    };
    plant(2.45, 14.55); plant(18.55, 14.55); plant(18.55, 2.45);

    // Members lounge: sofa, coffee table, rug, TV showing the footy.
    const rug = tex(64, 48, (g, w, h) => { g.fillStyle = '#c9a36a'; g.fillRect(0, 0, w, h); g.strokeStyle = '#7a3b3b'; g.lineWidth = 4; g.strokeRect(5, 5, w - 10, h - 10); });
    flat(2.2, 1.6, lam({ map: rug }), 17.6, 0.04, 12.6);
    const sofa = lam({ color: 0x2f5d8c });
    place(box(0.42, 0.42, 2.4, sofa), 18.79, 0.21, 12.6);
    place(box(0.16, 0.75, 2.4, sofa), 18.92, 0.5, 12.6);
    [11.45, 13.75].forEach((z) => place(box(0.45, 0.55, 0.16, sofa), 18.79, 0.3, z));
    const footyTv = tex(128, 72, (g, w, h) => {
      g.fillStyle = '#3f8f45'; g.fillRect(0, 0, w, h); g.fillStyle = '#4b9b50'; for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 8, h);
      g.strokeStyle = '#f4f1e6'; g.lineWidth = 2; g.beginPath(); g.ellipse(w / 2, h / 2, 54, 30, 0, 0, Math.PI * 2); g.stroke();
      [[40, 30, '#d94a3d'], [70, 42, '#1f7a4c'], [86, 26, '#d94a3d'], [56, 50, '#1f7a4c']].forEach(([x, y, c]) => { g.fillStyle = c as string; g.fillRect(x as number, y as number, 4, 6); });
      g.fillStyle = '#13212d'; g.fillRect(0, h - 12, w, 12); g.fillStyle = '#ffffff'; g.font = '700 9px system-ui'; g.fillText('ROVERS 6.4.40  ·  Q3', 6, h - 3);
    });
    framed(1.5, 0.85, footyTv, 16.5, 1.55, 14.97, 'south').material = lam({ map: footyTv, emissive: 0x223322, emissiveIntensity: 0.4 });

    // Warm pendant lights over the bar, the boardroom table and the lounge.
    const shade = lam({ color: 0x1f3a2b }), bulb = new THREE.MeshBasicMaterial({ color: 0xffe2a8 });
    disposables.push(bulb);
    [[9.5, tc(7)], [14.5, tc(7)], [6.5, tc(3)], [17.4, 12.6]].forEach(([x, z]) => {
      place(cyl(0.01, 0.01, 0.3, darkWood, 4), x, 2.08, z);
      place(cyl(0.08, 0.22, 0.14, shade, 10), x, 1.95, z);
      place(new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), bulb), x, 1.86, z);
      const light = new THREE.PointLight(0xffc77a, 3.2, 5, 1.4);
      place(light, x, 1.75, z);
    });

    // Change rooms: benches, club jerseys on the lockers, first-aid cabinet.
    [12.5, 15.5].forEach((x) => {
      place(box(0.9, 0.1, 0.4, midWood), x, 0.42, 20.6);
      [x - 0.35, x + 0.35].forEach((lx) => place(box(0.08, 0.4, 0.35, darkWood), lx, 0.2, 20.6));
    });
    const jersey = tex(32, 32, (g, w, h) => { g.fillStyle = '#1f7a4c'; g.fillRect(4, 4, 24, 26); for (let x = 4; x < 28; x += 8) { g.fillStyle = '#e0b23c'; g.fillRect(x, 4, 4, 26); } g.fillStyle = '#1f7a4c'; g.fillRect(0, 4, 4, 10); g.fillRect(28, 4, 4, 10); });
    for (let c = 12; c <= 15; c++) panel(0.55, 0.6, jersey, tc(c), 1.05, 18.39, 'north');
    framed(0.5, 0.5, tex(48, 48, (g, w, h) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); g.fillStyle = '#1f9a5a'; g.fillRect(19, 8, 10, 32); g.fillRect(8, 19, 32, 10); }), 11.97 + 0.06, 1.35, 19.5, 'west');

    // ---------- Main field: built for the club's sport ----------
    const sport = latest.current.sport;
    const ovalW = SENIOR_PITCH.w / T, ovalD = SENIOR_PITCH.h / T;
    const ovalX = SENIOR_PITCH.centerX / T, ovalZ = SENIOR_PITCH.centerY / T;
    const white = lam({ color: 0xf4f1e6 }), red = lam({ color: 0xc8392d }), blue = lam({ color: 0x2c64b0 });
    const grey = lam({ color: 0xc9cfd4 }), orange = lam({ color: 0xf08a3c });
    const LINE = '#f7f3e3';
    const grassStripes = (g: CanvasRenderingContext2D, w: number, h: number, vertical = false) => {
      g.fillStyle = '#5aa64a'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < (vertical ? w : h); i += 52) { g.fillStyle = '#64b052'; vertical ? g.fillRect(i, 0, 26, h) : g.fillRect(0, i, w, 26); }
      for (let i = 0; i < 900; i++) { g.fillStyle = i % 2 ? '#52983f' : '#6cb957'; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    };
    // Court markings, drawn to the real proportions of each court.
    const netballTex = () => tex(512, 256, (g, W, H) => {
      g.fillStyle = '#2f6c8c'; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 500; i++) { g.fillStyle = i % 2 ? '#3a7a9b' : '#285d7a'; g.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
      g.strokeStyle = LINE; g.lineWidth = 5; g.strokeRect(6, 6, W - 12, H - 12);
      g.beginPath(); g.moveTo(W / 3, 6); g.lineTo(W / 3, H - 6); g.moveTo((2 * W) / 3, 6); g.lineTo((2 * W) / 3, H - 6); g.stroke();
      g.beginPath(); g.arc(W / 2, H / 2, 10, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(6, H / 2, 80, -Math.PI / 2, Math.PI / 2); g.stroke();
      g.beginPath(); g.arc(W - 6, H / 2, 80, Math.PI / 2, Math.PI * 1.5); g.stroke();
    });
    const basketballTex = () => tex(512, 272, (g, W, H) => {
      g.fillStyle = '#c9773a'; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 600; i++) { g.fillStyle = i % 2 ? '#d38448' : '#bc6c31'; g.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
      const keyW = 90, keyL = 104, cy = H / 2;
      g.fillStyle = '#1f5f8a'; g.fillRect(6, cy - keyW / 2, keyL, keyW); g.fillRect(W - 6 - keyL, cy - keyW / 2, keyL, keyW);
      g.beginPath(); g.arc(W / 2, cy, 33, 0, Math.PI * 2); g.fill();
      g.strokeStyle = LINE; g.lineWidth = 4; g.strokeRect(6, 6, W - 12, H - 12);
      g.beginPath(); g.moveTo(W / 2, 6); g.lineTo(W / 2, H - 6); g.stroke();
      g.beginPath(); g.arc(W / 2, cy, 33, 0, Math.PI * 2); g.stroke();
      g.strokeRect(6, cy - keyW / 2, keyL, keyW); g.strokeRect(W - 6 - keyL, cy - keyW / 2, keyL, keyW);
      g.beginPath(); g.arc(6 + keyL, cy, 33, -Math.PI / 2, Math.PI / 2); g.stroke();
      g.beginPath(); g.arc(W - 6 - keyL, cy, 33, Math.PI / 2, Math.PI * 1.5); g.stroke();
      // Three-point line: straight in the corners, then an arc round the basket.
      const bx = 6 + 29, r = 122, edge = 16, a = Math.asin((cy - edge - 6) / r);
      [[bx, 1], [W - bx, -1]].forEach(([x, dir]) => {
        g.beginPath(); g.moveTo(dir > 0 ? 6 : W - 6, edge + 6); g.lineTo(x + dir * r * Math.cos(a), edge + 6);
        g.arc(x, cy, r, dir > 0 ? -a : Math.PI + a, dir > 0 ? a : Math.PI - a, dir < 0);
        g.lineTo(dir > 0 ? 6 : W - 6, H - edge - 6); g.stroke();
      });
    });
    // A hard court slab with its markings, plus goals for netball or basketball.
    const court = (kind: 'netball' | 'basketball', cx: number, cz: number, w: number, d: number) => {
      flat(w + 0.6, d + 0.6, lam({ color: kind === 'netball' ? 0x24506b : 0x2a4f3a }), cx, 0.015, cz);
      flat(w, d, lam({ map: kind === 'netball' ? netballTex() : basketballTex() }), cx, 0.02, cz);
      [[cx - w / 2 + 0.15, 1], [cx + w / 2 - 0.15, -1]].forEach(([x, dir]) => {
        if (kind === 'netball') {
          place(cyl(0.05, 0.05, 3.05, grey), x, 1.52, cz);
        } else {
          // Basketball: pole behind the line, an arm, then the backboard.
          place(cyl(0.07, 0.07, 3.3, grey), x - dir * 0.3, 1.65, cz);
          place(box(0.35, 0.07, 0.07, grey), x - dir * 0.12, 3.25, cz);
          const board = place(box(0.05, 0.62, 0.95, white), x + dir * 0.05, 3.3, cz);
          place(box(0.06, 0.24, 0.3, lam({ color: 0xd9692b })), x + dir * 0.06, 3.2, cz);
          board.userData.noOutline = false;
        }
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.03, 6, 12), orange);
        ring.rotation.x = Math.PI / 2;
        place(ring, x + dir * 0.28, 3.05, cz);
      });
    };
    // Where tufts must not grow on the main field.
    let fieldBare = (_x: number, _z: number) => false;
    let fieldSparse = (_x: number, _z: number) => false;
    if (sport === 'cricket') {
      // An oval with a roped boundary, a 30-yard circle and a centre pitch running across the ground.
      const ovalTex = tex(512, 512, (g, w, h) => {
        const cx = w / 2, cy = h / 2, rx = w / 2 - 4, ry = h / 2 - 22;
        g.save(); g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); g.clip();
        g.fillStyle = '#5aa64a'; g.fillRect(0, 0, w, h);
        for (let i = 0; i < 9; i++) { g.fillStyle = i % 2 ? '#64b052' : '#5aa64a'; g.beginPath(); g.ellipse(cx, cy, rx * (1 - i / 9), ry * (1 - i / 9), 0, 0, Math.PI * 2); g.fill(); }
        for (let i = 0; i < 900; i++) { g.fillStyle = i % 2 ? '#52983f' : '#6cb957'; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
        g.restore();
        g.strokeStyle = LINE; g.lineWidth = 3; g.setLineDash([10, 9]);
        g.beginPath(); g.ellipse(cx, cy, rx * 0.55, ry * 0.55, 0, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
        g.strokeStyle = '#ffffff'; g.lineWidth = 7;
        g.beginPath(); g.ellipse(cx, cy, rx - 5, ry - 5, 0, 0, Math.PI * 2); g.stroke();
      });
      flat(ovalW, ovalD, lam({ map: ovalTex, transparent: true }), ovalX, 0.02, ovalZ);
      const pitchL = 2.6, pitchW = 0.42;
      const strip = tex(256, 48, (g, w, h) => {
        g.fillStyle = '#d9c48b'; g.fillRect(0, 0, w, h);
        for (let i = 0; i < 300; i++) { g.fillStyle = i % 2 ? '#cdb578' : '#e3cf98'; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
        g.fillStyle = '#ffffff'; [14, 30, w - 31, w - 15].forEach((x) => g.fillRect(x, 3, 2, h - 6));
      });
      flat(pitchL, pitchW, lam({ map: strip }), ovalX, 0.025, ovalZ);
      // Three stumps and two bails at each end.
      const stump = lam({ color: 0xf2e9d0 }), bail = lam({ color: 0xc9402b });
      [ovalX - pitchL / 2 + 0.12, ovalX + pitchL / 2 - 0.12].forEach((x) => {
        [-0.07, 0, 0.07].forEach((dz) => place(cyl(0.018, 0.018, 0.5, stump, 6), x, 0.25, ovalZ + dz));
        place(box(0.03, 0.03, 0.16, bail), x, 0.51, ovalZ);
      });
      // White sight screens on the boundary behind each end, so the batter can see the ball.
      [SENIOR_PITCH.x / T + 0.25, SENIOR_PITCH.right / T - 0.25].forEach((x) => {
        place(box(0.12, 1.3, 1.8, white), x, 0.85, ovalZ);
        [-0.8, 0.8].forEach((dz) => place(cyl(0.04, 0.04, 0.3, grey), x, 0.1, ovalZ + dz));
      });
      fieldSparse = (x, z) => ((x - ovalX) / (ovalW / 2)) ** 2 + ((z - ovalZ) / (ovalD / 2)) ** 2 < 1;
      fieldBare = (x, z) => Math.abs(x - ovalX) < pitchL / 2 + 0.1 && Math.abs(z - ovalZ) < pitchW / 2 + 0.1;
    } else if (sport === 'afl') {
      const ovalTex = tex(512, 512, (g, w, h) => {
        const cx = w / 2, cy = h / 2, rx = w / 2 - 4, ry = h / 2 - 22;
        g.save(); g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); g.clip();
        grassStripes(g, w, h);
        g.strokeStyle = LINE; g.lineWidth = 4;
        g.beginPath(); g.arc(0, cy, rx * 0.6, -Math.PI / 2, Math.PI / 2); g.stroke();
        g.beginPath(); g.arc(w, cy, rx * 0.6, Math.PI / 2, Math.PI * 1.5); g.stroke();
        g.restore();
        g.strokeStyle = LINE; g.lineWidth = 6;
        g.beginPath(); g.ellipse(cx, cy, rx - 3, ry - 3, 0, 0, Math.PI * 2); g.stroke();
        g.lineWidth = 4;
        g.strokeRect(cx - 62, cy - 62, 124, 124);
        g.beginPath(); g.arc(cx, cy, 24, 0, Math.PI * 2); g.stroke();
        g.beginPath(); g.arc(cx, cy, 7, 0, Math.PI * 2); g.stroke();
        g.strokeRect(6, cy - 18, 26, 36); g.strokeRect(w - 32, cy - 18, 26, 36);
      });
      flat(ovalW, ovalD, lam({ map: ovalTex, transparent: true }), ovalX, 0.02, ovalZ);
      // Two goal posts and two shorter behind posts at each end.
      [SENIOR_PITCH.x / T + 0.15, SENIOR_PITCH.right / T - 0.15].forEach((px) => {
        [[-1.05, 2.3], [-0.35, 3.4], [0.35, 3.4], [1.05, 2.3]].forEach(([dz, hgt]) => {
          place(cyl(0.05, 0.06, hgt, white), px, hgt / 2, ovalZ + dz);
          place(cyl(0.11, 0.11, 0.5, hgt > 3 ? red : blue), px, 0.25, ovalZ + dz);
        });
      });
      fieldSparse = (x, z) => ((x - ovalX) / (ovalW / 2)) ** 2 + ((z - ovalZ) / (ovalD / 2)) ** 2 < 1;
    } else if (sport === 'rugby') {
      // 100 m by 70 m, with in-goal areas, 22 m lines, halfway, and dashed 10 m and 5 m lines.
      const pw = ovalW - 0.3, pd = pw * 0.7;
      const pitch = tex(640, 448, (g, w, h) => {
        grassStripes(g, w, h, true);
        const ig = w * 0.08, play = w - ig * 2, x = (m: number) => ig + (play * m) / 100;
        g.fillStyle = 'rgba(30, 80, 40, 0.18)'; g.fillRect(0, 0, ig, h); g.fillRect(w - ig, 0, ig, h);
        g.strokeStyle = LINE; g.lineWidth = 5; g.strokeRect(3, 3, w - 6, h - 6);
        g.lineWidth = 4;
        [0, 22, 50, 78, 100].forEach((m) => { g.beginPath(); g.moveTo(x(m), 3); g.lineTo(x(m), h - 3); g.stroke(); });
        g.setLineDash([12, 12]); g.lineWidth = 3;
        [40, 60].forEach((m) => { g.beginPath(); g.moveTo(x(m), 3); g.lineTo(x(m), h - 3); g.stroke(); });
        [5, 95].forEach((m) => { g.beginPath(); g.moveTo(x(m), 3); g.lineTo(x(m), h - 3); g.stroke(); });
        [h * 0.07, h * 0.21, h * 0.79, h * 0.93].forEach((y) => { g.beginPath(); g.moveTo(x(0), y); g.lineTo(x(100), y); g.stroke(); });
        g.setLineDash([]);
      });
      flat(pw, pd, lam({ map: pitch }), ovalX, 0.02, ovalZ);
      // H-shaped posts on each try line, padded at the base.
      const pad = lam({ color: 0x1f7a4c });
      const tryX = (pw / 2) * (1 - 0.16);
      [ovalX - tryX, ovalX + tryX].forEach((px) => {
        [-0.45, 0.45].forEach((dz) => {
          place(cyl(0.05, 0.06, 3.6, white), px, 1.8, ovalZ + dz);
          place(cyl(0.14, 0.14, 0.7, pad), px, 0.35, ovalZ + dz);
        });
        place(box(0.08, 0.08, 0.98, white), px, 1.0, ovalZ);
      });
      // Corner flags.
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
        const fx = ovalX + sx * (tryX + 0.05), fz = ovalZ + sz * (pd / 2 - 0.05);
        place(cyl(0.02, 0.02, 0.7, white), fx, 0.35, fz);
        place(box(0.02, 0.18, 0.24, red), fx, 0.6, fz + 0.12);
      });
      fieldSparse = (x, z) => Math.abs(x - ovalX) < pw / 2 && Math.abs(z - ovalZ) < pd / 2;
    } else if (sport === 'soccer') {
      // 105 m by 68 m: halfway line, centre circle, penalty and goal areas, penalty spots and arcs.
      const pw = ovalW - 0.3, pd = pw * 0.65;
      const pitch = tex(640, 416, (g, w, h) => {
        grassStripes(g, w, h, true);
        const m = 5, W = w - m * 2, H = h - m * 2, sx = W / 105, cy = h / 2;
        g.strokeStyle = LINE; g.lineWidth = 4; g.strokeRect(m, m, W, H);
        g.beginPath(); g.moveTo(w / 2, m); g.lineTo(w / 2, h - m); g.stroke();
        g.beginPath(); g.arc(w / 2, cy, 9.15 * sx, 0, Math.PI * 2); g.stroke();
        g.fillStyle = LINE;
        [[m, 1], [w - m, -1]].forEach(([x0, dir]) => {
          g.strokeRect(dir > 0 ? x0 : x0 - 16.5 * sx, cy - 20.16 * sx, 16.5 * sx, 40.32 * sx);
          g.strokeRect(dir > 0 ? x0 : x0 - 5.5 * sx, cy - 9.16 * sx, 5.5 * sx, 18.32 * sx);
          const spot = x0 + dir * 11 * sx;
          g.beginPath(); g.arc(spot, cy, 3, 0, Math.PI * 2); g.fill();
          const a = Math.acos(5.5 / 9.15);
          g.beginPath(); g.arc(spot, cy, 9.15 * sx, dir > 0 ? -a : Math.PI - a, dir > 0 ? a : Math.PI + a); g.stroke();
        });
        g.beginPath(); g.arc(w / 2, cy, 3, 0, Math.PI * 2); g.fill();
      });
      flat(pw, pd, lam({ map: pitch }), ovalX, 0.02, ovalZ);
      // A goal at each end: white frame, a see-through net behind it.
      const net = lam({ color: 0xffffff, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
      const gw = 1.1, gh = 0.6, gd = 0.45;
      [[-1, ovalX - pw / 2 + 0.05], [1, ovalX + pw / 2 - 0.05]].forEach(([dir, gx]) => {
        [-gw / 2, gw / 2].forEach((dz) => place(cyl(0.035, 0.035, gh, white), gx, gh / 2, ovalZ + dz));
        place(box(0.07, 0.07, gw + 0.07, white), gx, gh, ovalZ);
        const back = gx + dir * gd;
        place(box(0.01, gh, gw, net), back, gh / 2, ovalZ).userData.noOutline = true;
        place(box(gd, 0.01, gw, net), gx + (dir * gd) / 2, gh, ovalZ).userData.noOutline = true;
        [-gw / 2, gw / 2].forEach((dz) => { place(box(gd, gh, 0.01, net), gx + (dir * gd) / 2, gh / 2, ovalZ + dz).userData.noOutline = true; });
      });
      // Corner flags.
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
        const fx = ovalX + sx * (pw / 2 - 0.05), fz = ovalZ + sz * (pd / 2 - 0.05);
        place(cyl(0.02, 0.02, 0.6, white), fx, 0.3, fz);
        place(box(0.02, 0.16, 0.22, red), fx, 0.52, fz + 0.11);
      });
      fieldSparse = (x, z) => Math.abs(x - ovalX) < pw / 2 && Math.abs(z - ovalZ) < pd / 2;
    } else {
      // Two courts side by side down the ground, on a sealed apron.
      const w = ovalW - 0.8, d = sport === 'netball' ? w / 2 : w * 0.53, gap = 0.6;
      const apronD = d * 2 + gap + 1.0;
      flat(ovalW - 0.2, apronD, lam({ color: 0x3d4a45 }), ovalX, 0.01, ovalZ);
      court(sport, ovalX, ovalZ - (d + gap) / 2, w, d);
      court(sport, ovalX, ovalZ + (d + gap) / 2, w, d);
      fieldBare = (x, z) => Math.abs(x - ovalX) < (ovalW - 0.2) / 2 + 0.1 && Math.abs(z - ovalZ) < apronD / 2 + 0.1;
    }

    // Picket fence along every fence tile the game treats as solid (west side, with its gate gap).
    const picketGeo = new THREE.BoxGeometry(0.07, 0.55, 0.05);
    const pickets: [number, number, boolean][] = [];
    for (let r = 2; r < 14; r++) if (collision[r]?.[20] === 1) for (let i = 0; i < 4; i++) pickets.push([20.5, r + 0.125 + i * 0.25, true]);
    for (let c = 20; c < 32; c++) for (let i = 0; i < 4; i++) pickets.push([c + 0.125 + i * 0.25, 2.05, false]);
    for (let r = 2; r < 14; r++) for (let i = 0; i < 4; i++) pickets.push([31.95, r + 0.125 + i * 0.25, true]);
    // Junior fence (around the court), from its solid edge tiles. Solid tiles inside are the court's goal posts, not fence.
    for (let r = 17; r <= 22; r++) for (let c = 1; c <= 10; c++) {
      if (collision[r]?.[c] !== 1 || (r !== 17 && r !== 22 && c !== 1 && c !== 10)) continue;
      const vertical = c === 1 || c === 10;
      for (let i = 0; i < 4; i++) pickets.push(vertical ? [tc(c), r + 0.125 + i * 0.25, true] : [c + 0.125 + i * 0.25, tc(r), false]);
    }
    {
      const picket = new THREE.InstancedMesh(picketGeo, white, pickets.length);
      const rail = new THREE.InstancedMesh(new THREE.BoxGeometry(0.26, 0.05, 0.04), white, pickets.length * 2);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
      pickets.forEach(([x, z, vertical], i) => {
        q.setFromAxisAngle(up, vertical ? Math.PI / 2 : 0);
        m.compose(new THREE.Vector3(x, 0.28, z), q, s); picket.setMatrixAt(i, m);
        m.compose(new THREE.Vector3(x, 0.42, z), q, s); rail.setMatrixAt(i * 2, m);
        m.compose(new THREE.Vector3(x, 0.18, z), q, s); rail.setMatrixAt(i * 2 + 1, m);
      });
      scene.add(picket, rail);
    }

    // ---------- Grandstand ----------
    {
      const gx = GRANDSTAND.x / T, gw = GRANDSTAND.w / T, cx = gx + gw / 2;
      const seatA = lam({ color: 0x1f7a4c }), seatB = lam({ color: 0xe0b23c }), wood = lam({ color: 0xb98d5a });
      [[1.55, 0.35], [1.0, 0.75], [0.45, 1.15]].forEach(([z, hgt], i) => {
        place(box(gw, hgt, 0.55, wood), cx, hgt / 2, z);
        place(box(gw - 0.2, 0.12, 0.28, i % 2 ? seatB : seatA), cx, hgt + 0.06, z);
      });
      occl(place(box(gw, 2.6, 0.1, lam({ color: 0x8a643c })), cx, 1.3, 0.12));
      [gx + 0.1, cx, gx + gw - 0.1].forEach((x) => place(cyl(0.07, 0.07, 2.7, white), x, 1.35, 1.85));
      const roof = occl(place(box(gw + 0.4, 0.1, 2.2, lam({ map: iron.clone() })), cx, 2.75, 0.95));
      roof.rotation.x = 0.12;
      occl(place(new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.56), lam({ map: signTexture('SMOKE-FREE STANDS') })), cx, 2.42, 2.08));
    }

    // ---------- Junior court ----------
    court(sport === 'basketball' ? 'basketball' : 'netball', JUNIOR_PITCH.centerX / T, JUNIOR_PITCH.centerY / T, JUNIOR_PITCH.w / T, JUNIOR_PITCH.h / T);

    // ---------- Wellbeing pavilion ----------
    {
      const deck = lam({ map: timber.clone() });
      (deck.map as THREE.Texture).repeat.set(8, 5); (deck.map as THREE.Texture).needsUpdate = true;
      flat(8, 4.6, deck, 26.5, 0.03, 18.6);
      place(box(3, 1.0, 0.8, lam({ color: 0xb4483b })), 27.5, 0.5, tc(17));
      [[22.6, 16.4], [30.4, 16.4], [22.6, 20.8], [30.4, 20.8]].forEach(([x, z]) => place(cyl(0.07, 0.07, 2.5, white), x, 1.25, z));
      occl(place(box(8.4, 0.12, 5, lam({ color: 0xe8e1cf })), 26.5, 2.55, 18.6));
      occl(place(new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.5), lam({ map: signTexture('WELLBEING', '#b4483b') })), 26.5, 2.9, 16.08));
      const bean = [lam({ color: 0x6aa6d8 }), lam({ color: 0xf0b35a })];
      [[24, 20.3], [29, 20.3]].forEach(([x, z], i) => { const b = place(new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), bean[i]), x, 0.25, z); b.scale.y = 0.7; });
    }

    // ---------- Gum trees and bushes, at the 2D map's positions ----------
    const canopies: { mesh: THREE.Mesh; x: number; z: number; phase: number }[] = [];
    {
      const trunk = lam({ color: 0xd8d2c4 }), leafA = lam({ color: 0x6f8f4c, flatShading: true }), leafB = lam({ color: 0x5c7d40, flatShading: true });
      TREE_PLACEMENTS.forEach(({ x, y, scale }, i) => {
        const bx = (x + 18 * scale) / T, bz = (y + 40 * scale) / T, k = 0.75 + scale * 0.4;
        const t = occl(place(cyl(0.11 * k, 0.18 * k, 2.4 * k, trunk, 6), bx, 1.2 * k, bz));
        t.rotation.z = ((i % 3) - 1) * 0.06;
        ([[0, 2.8, 0, 1.0, leafA], [0.55, 2.4, 0.25, 0.75, leafB], [-0.5, 2.5, -0.2, 0.7, leafA]] as const).forEach(([dx, yy, dz, r, m]) => {
          const c = occl(place(new THREE.Mesh(new THREE.IcosahedronGeometry(r * k, 0), m), bx + dx * k, yy * k, bz + dz * k));
          c.scale.y = 0.75;
          canopies.push({ mesh: c, x: c.position.x, z: c.position.z, phase: i * 1.7 + dx });
        });
      });
      const bush = lam({ color: 0x2f6b45, flatShading: true });
      BUSH_PLACEMENTS.forEach(({ x, y }) => { const b = place(new THREE.Mesh(new THREE.IcosahedronGeometry(0.35, 0), bush), (x + 12) / T, 0.25, (y + 18) / T); b.scale.y = 0.7; });
    }

    // ---------- A living club: flags, bunting, clouds ----------
    const waving: { geo: THREE.BufferGeometry; base: Float32Array; w: number; phase: number }[] = [];
    const flag = (x: number, y: number, z: number, poleH: number, phase: number) => {
      place(cyl(0.035, 0.045, poleH, white), x, y + poleH / 2, z);
      place(new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), lam({ color: 0xe0b23c })), x, y + poleH + 0.04, z);
      const fw = 1.1, fh = 0.66;
      const geo = new THREE.PlaneGeometry(fw, fh, 12, 4);
      geo.translate(fw / 2, 0, 0); // pinned to the pole at x = 0
      const cloth = tex(64, 40, (g, w, h) => {
        g.fillStyle = '#1f6b45'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#e0b23c'; g.fillRect(0, h / 3, w, h / 3);
        g.fillStyle = '#ffffff'; g.fillRect(0, h / 3 - 2, w, 2); g.fillRect(0, (2 * h) / 3, w, 2);
      });
      const m = place(new THREE.Mesh(geo, lam({ map: cloth, side: THREE.DoubleSide })), x + 0.04, y + poleH - fh / 2, z);
      m.rotation.y = 0.5;
      waving.push({ geo, base: Float32Array.from(geo.attributes.position.array as Float32Array), w: fw, phase });
    };
    flag(3, WALL_H + 2 * 0.25, 8.5, 2.2, 0);
    flag(18.4, WALL_H + 2 * 0.25, 8.5, 2.2, 1.3);
    flag(GRANDSTAND.x / T + GRANDSTAND.w / T / 2, 2.8, 0.95, 1.6, 2.1);

    // Bunting: club-coloured pennants strung along the oval fence and across the clubhouse front.
    const pennants: { pos: THREE.Vector3; yaw: number; phase: number }[] = [];
    const string = (ax: number, az: number, bx: number, bz: number, y: number, sag: number) => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.floor(len / 0.42), yaw = Math.atan2(-(bz - az), bx - ax);
      for (let i = 0; i <= n; i++) {
        const k = i / n;
        pennants.push({ pos: new THREE.Vector3(ax + (bx - ax) * k, y - sag * 4 * k * (1 - k), az + (bz - az) * k), yaw, phase: pennants.length * 0.7 });
      }
    };
    string(20.6, 2.05, 31.9, 2.05, 1.05, 0.22);
    string(31.95, 2.2, 31.95, 13.8, 1.05, 0.22);
    string(1.4, 16.08, 8.6, 16.08, 2.05, 0.12);
    string(14.4, 16.08, 19.6, 16.08, 2.05, 0.12);
    const pennantGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.13, 0, 0), new THREE.Vector3(0.13, 0, 0), new THREE.Vector3(0, -0.24, 0)]);
    pennantGeo.computeVertexNormals();
    const bunting = new THREE.InstancedMesh(pennantGeo, lam({ side: THREE.DoubleSide }), pennants.length);
    const PCOL = [new THREE.Color(0x1f6b45), new THREE.Color(0xe0b23c), new THREE.Color(0xf4f1e6)];
    pennants.forEach((_, i) => bunting.setColorAt(i, PCOL[i % 3]));
    scene.add(bunting);
    const pm = new THREE.Matrix4(), pq = new THREE.Quaternion(), pe = new THREE.Euler(0, 0, 0, 'YXZ'), one = new THREE.Vector3(1, 1, 1);
    const swayBunting = (t: number) => {
      pennants.forEach((p, i) => {
        pe.set(reduceMotion ? 0.15 : Math.sin(t * 2.6 + p.phase) * 0.35 + 0.1, p.yaw, 0);
        pm.compose(p.pos, pq.setFromEuler(pe), one); bunting.setMatrixAt(i, pm);
      });
      bunting.instanceMatrix.needsUpdate = true;
    };
    swayBunting(0);

    // Slow clouds high above; they ignore the fog so they read as sky, not haze.
    const cloudMat = new THREE.MeshToonMaterial({ color: 0xffffff, fog: false, emissive: 0xffffff, emissiveIntensity: 0.3, gradientMap: bands });
    disposables.push(cloudMat);
    const clouds = [[-6, 15, -6], [12, 17, -12], [30, 14, -4], [44, 16, 10], [6, 18, 30], [26, 15, 34]].map(([x, y, z], i) => {
      const g = new THREE.Group();
      [[0, 0, 0, 1.6], [1.5, -0.2, 0.3, 1.2], [-1.4, -0.3, -0.2, 1.1], [0.4, 0.5, -0.4, 1.0]].forEach(([dx, dy, dz, r]) => {
        const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), cloudMat);
        puff.position.set(dx, dy, dz); puff.scale.y = 0.6; puff.userData.noShadow = true; g.add(puff);
      });
      g.scale.setScalar(1 + (i % 3) * 0.3);
      return place(g, x, y, z);
    });

    // ---------- Grass tufts ----------
    // Small blades on open grass only: never on floors, paths, courts or decks; sparser on the oval.
    const windTime = { value: 0 };
    const tufts = (() => {
      const bare = (x: number, z: number) => {
        const c = Math.floor(x), r = Math.floor(z);
        if (collision[r]?.[c] === 1) return true;
        if (x >= 1 && x < 20 && z >= 1 && z < 16) return true; // clubhouse
        if (x >= 10.8 && x < 16.2 && z >= 16.8 && z < 22) return true; // change rooms
        if (x >= 22.3 && x < 30.7 && z >= 16 && z < 21.2) return true; // wellbeing deck
        if (x >= JUNIOR_PITCH.x / T - 0.5 && x < JUNIOR_PITCH.right / T + 0.5 && z >= JUNIOR_PITCH.y / T - 0.5 && z < JUNIOR_PITCH.bottom / T + 0.5) return true;
        return DIRT_PATHS.some((d) => x >= d.x / T - 0.15 && x < (d.x + d.w) / T + 0.15 && z >= d.y / T - 0.15 && z < (d.y + d.h) / T + 0.15);
      };
      const want = 3600, mesh = new THREE.InstancedMesh(new THREE.ConeGeometry(0.05, 0.24, 3), lam({ color: 0xffffff }), want);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), axis = new THREE.Vector3(), col = new THREE.Color();
      let n = 0;
      for (let guard = 0; n < want && guard < 60000; guard++) {
        const x = -6 + Math.random() * 45, z = -5 + Math.random() * 35;
        if (bare(x, z) || fieldBare(x, z) || (fieldSparse(x, z) && Math.random() < 0.7)) continue;
        q.setFromAxisAngle(axis.set(Math.random() - 0.5, 0, Math.random() - 0.5).normalize(), Math.random() * 0.4);
        sc.setScalar(0.7 + Math.random() * 0.8);
        mesh.setMatrixAt(n, m.compose(new THREE.Vector3(x, 0.1, z), q, sc));
        mesh.setColorAt(n, col.setHSL(0.27 + Math.random() * 0.06, 0.5, 0.32 + Math.random() * 0.14));
        n++;
      }
      mesh.count = n; mesh.userData.noShadow = true;
      // A breeze: each blade's tip leans with a wave that rolls across the ground.
      (mesh.material as THREE.Material).onBeforeCompile = (sh) => {
        sh.uniforms.uWind = windTime;
        sh.vertexShader = 'uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          float tip = clamp(position.y + 0.12, 0.0, 0.24);
          vec2 at = instanceMatrix[3].xz;
          transformed.x += sin(uWind * 1.8 + at.x * 0.45 + at.y * 0.3) * tip * 0.35;
          transformed.z += cos(uWind * 1.3 + at.x * 0.3) * tip * 0.15;`);
      };
      return place(mesh, 0, 0, 0);
    })();

    // ---------- People ----------
    const blob = (r: number) => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(r, 12), new THREE.MeshBasicMaterial({ color: 0x0b1a10, transparent: true, opacity: 0.32 }));
      m.rotation.x = -Math.PI / 2; m.position.y = 0.03; return m;
    };
    const SKIN = [0xedb98c, 0xd99d78, 0xb9805e, 0x8d5a3f, 0xf1caa6];
    // Chunky, rounded people: soft-cornered blocks, capsule arms and legs, a big friendly head.
    const roundGeo = new Map<string, THREE.BufferGeometry>();
    const rounded = (w: number, h: number, d: number) => {
      const key = `${w},${h},${d}`;
      let geo = roundGeo.get(key);
      if (!geo) { geo = new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.32); roundGeo.set(key, geo); disposables.push(geo); }
      return geo;
    };
    const capsule = (r: number, len: number, mat: THREE.Material) => new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 3, 8), mat);
    const ball = (r: number, mat: THREE.Material) => new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), mat);
    const person = (shirtColor: string | number, look: Look = {}, opts: { skin?: number; hair?: number; playerCap?: boolean } = {}): Person => {
      const box = (w: number, h: number, d: number, mat: THREE.Material) => new THREE.Mesh(rounded(w, h, d), mat);
      const g = new THREE.Group() as Person, body = new THREE.Group();
      g.add(body, blob(0.38));
      const shirt = lam({ color: new THREE.Color(shirtColor) });
      const pants = lam({ color: 0x26384f }), skin = lam({ color: opts.skin ?? SKIN[0] });
      const hair = lam({ color: look.hair ? new THREE.Color(look.hair) : opts.hair ?? 0x332b28 });
      const legs = [-0.11, 0.11].map((x) => {
        const p = new THREE.Group(); p.position.set(x, 0.5, 0);
        const l = capsule(0.09, 0.3, pants); l.position.y = -0.24;
        const shoe = box(0.2, 0.1, 0.27, white); shoe.position.set(0, -0.46, 0.03);
        p.add(l, shoe); body.add(p); return p;
      });
      const torso = box(0.48, 0.52, 0.28, shirt); torso.position.y = 0.76; body.add(torso);
      const arms = [-0.32, 0.32].map((x) => {
        const p = new THREE.Group(); p.position.set(x, 0.98, 0);
        const a = capsule(0.075, 0.32, shirt); a.position.y = -0.22;
        const hand = ball(0.075, skin); hand.position.y = -0.47;
        p.add(a, hand); body.add(p); return p;
      });
      const head = new THREE.Group(); head.position.y = 1.27; body.add(head);
      head.add(box(0.46, 0.44, 0.42, skin));
      const hairTop = box(0.49, 0.15, 0.45, hair); hairTop.position.y = 0.2; head.add(hairTop);
      const hairBack = box(0.48, (look.hairStyle ?? 0) === 2 ? 0.46 : 0.28, 0.1, hair); hairBack.position.set(0, (look.hairStyle ?? 0) === 2 ? -0.03 : 0.07, -0.19); head.add(hairBack);
      const ink = lam({ color: 0x1b1f27 });
      [-0.1, 0.1].forEach((x) => { const e = ball(0.045, ink); e.scale.set(0.8, 1.15, 0.5); e.position.set(x, 0.01, 0.21); e.userData.noOutline = true; head.add(e); });
      if (look.glasses) { const gl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.05, 0.02), ink); gl.position.set(0, 0.03, 0.225); gl.userData.noOutline = true; head.add(gl); }
      const capColor = opts.playerCap ? 0xd44f45 : look.headwear === 'cap' ? new THREE.Color(look.headwearColor ?? '#1f7a4c') : null;
      if (capColor !== null) {
        const c = lam({ color: capColor });
        const top = box(0.5, 0.17, 0.47, c); top.position.y = 0.27; head.add(top);
        const brim = box(0.44, 0.05, 0.22, c); brim.position.set(0, 0.2, 0.3); head.add(brim);
      } else if (look.headwear === 'bucket') {
        const c = lam({ color: new THREE.Color(look.headwearColor ?? '#a08a5a') });
        const top = cyl(0.24, 0.27, 0.18, c, 12); top.position.y = 0.3; head.add(top);
        const brim = cyl(0.4, 0.4, 0.035, c, 14); brim.position.y = 0.21; head.add(brim);
      } else if (look.headwear === 'headset') {
        const band = box(0.5, 0.05, 0.07, ink); band.position.y = 0.28; head.add(band);
        const mic = box(0.05, 0.05, 0.2, ink); mic.position.set(0.24, -0.07, 0.14); head.add(mic);
      }
      const add = (m: THREE.Mesh, x: number, y: number, z: number) => { m.position.set(x, y, z); body.add(m); };
      if (look.outfit === 'hivis') { add(box(0.5, 0.42, 0.3, lam({ color: 0xd6ea3a })), 0, 0.8, 0); add(box(0.51, 0.05, 0.31, lam({ color: 0xf4f6f0 })), 0, 0.74, 0); }
      if (look.outfit === 'apron') add(box(0.36, 0.5, 0.03, lam({ color: 0x5b3a29 })), 0, 0.68, 0.155);
      if (look.outfit === 'blazer') { add(box(0.5, 0.5, 0.3, lam({ color: 0x22314d })), 0, 0.77, 0); add(box(0.12, 0.3, 0.02, lam({ color: 0xf5f2ea })), 0, 0.86, 0.155); add(box(0.05, 0.26, 0.02, lam({ color: 0xb3262d })), 0, 0.84, 0.165); }
      if (look.outfit === 'coat') add(box(0.5, 0.62, 0.3, lam({ color: 0xf4f2ea })), 0, 0.72, -0.005);
      if (look.outfit === 'firstaid') { add(box(0.2, 0.2, 0.02, white), 0, 0.82, 0.15); add(box(0.06, 0.16, 0.02, red), 0, 0.82, 0.162); add(box(0.16, 0.06, 0.02, red), 0, 0.82, 0.162); }
      if (look.prop === 'whistle') add(box(0.08, 0.05, 0.05, chrome), 0, 0.86, 0.17);
      if (look.prop === 'lanyard') add(box(0.1, 0.12, 0.02, white), 0, 0.82, 0.155);
      if (look.prop === 'stethoscope') add(box(0.3, 0.04, 0.02, ink), 0, 0.9, 0.16);
      if (look.prop === 'clipboard') { const cb = box(0.24, 0.3, 0.03, lam({ color: 0x8a5a32 })); cb.position.set(0, -0.3, 0.1); arms[1].add(cb); }
      g.userData = { body, legs, arms };
      g.scale.setScalar(1.15);
      return g;
    };
    const animate = (p: Person, moving: boolean, t: number, phase: number) => {
      const { body, legs, arms } = p.userData;
      const swing = moving ? Math.sin(t * 14) * 0.65 : 0;
      legs[0].rotation.x = swing; legs[1].rotation.x = -swing;
      arms[0].rotation.x = -swing * 0.8; arms[1].rotation.x = swing * 0.8;
      body.position.y = moving ? Math.abs(Math.sin(t * 14)) * 0.05 : reduceMotion ? 0 : Math.sin(t * 2 + phase) * 0.015;
    };
    const FACE = { down: 0, up: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 } as const;
    const markTex = (done: boolean) => tex(64, 64, (g) => {
      g.fillStyle = '#1b2530'; g.fillRect(4, 4, 56, 56);
      g.fillStyle = done ? '#4ade80' : '#f6c445'; g.fillRect(8, 8, 48, 48);
      g.fillStyle = '#1b2530'; g.font = '900 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(done ? '✓' : '!', 32, 35);
    });
    const MARK = markTex(false), DONE = markTex(true);
    const MEDAL = tex(64, 64, (g) => {
      g.fillStyle = '#1b2530'; g.fillRect(14, 0, 16, 26); g.fillRect(34, 0, 16, 26);
      g.fillStyle = '#2563eb'; g.fillRect(17, 0, 10, 24); g.fillStyle = '#dc2626'; g.fillRect(37, 0, 10, 24);
      g.fillStyle = '#1b2530'; g.beginPath(); g.arc(32, 40, 23, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#f6c445'; g.beginPath(); g.arc(32, 40, 19, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#1b2530'; g.font = '900 26px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('★', 32, 42);
    });
    const npcs = NPCS.map((n, i) => {
      const mesh = place(person(n.spriteColor, LOOKS[n.id], { skin: SKIN[i % SKIN.length] }), tc(n.x), 0, tc(n.y));
      mesh.rotation.y = FACE[n.direction];
      const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: MARK, fog: false }));
      marker.scale.set(0.5, 0.5, 1); marker.position.y = 2.05; mesh.add(marker);
      const tag = document.createElement('div');
      tag.className = 'scene3d-tag'; tag.textContent = n.name; tagLayer.append(tag);
      return { npc: n, mesh, marker, tag, phase: i * 1.7, baseYaw: FACE[n.direction] };
    });
    const start = latest.current.player;
    const you = place(person('#176847', {}, { playerCap: true, skin: 0xedbf98 }), tc(start.x), 0, tc(start.y));
    you.rotation.y = FACE[start.dir];
    const walk = { fx: tc(start.x), fz: tc(start.y), tx: tc(start.x), tz: tc(start.y), t: 1 };

    // Coach Reuben and Alex kick or pass the club's ball to each other on the main ground.
    const kickers = ['npc_coach_marcus', 'npc_sam_grounds'].map((id) => npcs.find((n) => n.npc.id === id));
    const ballColour = { afl: 0x9a3b1f, cricket: 0xc8241f, rugby: 0xeee8d6, soccer: 0xf4f4f0, netball: 0xf3e26a, basketball: 0xd9692b }[sport];
    const oblong = sport === 'afl' || sport === 'rugby';
    const footy = place(new THREE.Mesh(new THREE.SphereGeometry(oblong ? 0.13 : sport === 'cricket' ? 0.07 : 0.12, 12, 10), lam({ color: ballColour })), 0, 0.15, 0);
    if (oblong) footy.scale.set(sport === 'rugby' ? 1.5 : 1.45, 1, 1);
    const arc = oblong ? 2.6 : sport === 'cricket' ? 1.6 : sport === 'soccer' ? 0.35 : 0.9, handY = oblong || sport === 'soccer' ? 0.15 : 1.0;
    const [ka, kb] = kickers;
    if (ka && kb) {
      ka.baseYaw = Math.atan2(kb.mesh.position.x - ka.mesh.position.x, kb.mesh.position.z - ka.mesh.position.z);
      kb.baseYaw = Math.atan2(ka.mesh.position.x - kb.mesh.position.x, ka.mesh.position.z - kb.mesh.position.z);
      footy.position.set(ka.mesh.position.x + Math.sin(ka.baseYaw) * 0.35, 0.15, ka.mesh.position.z + Math.cos(ka.baseYaw) * 0.35);
    } else footy.visible = false;
    const kickFooty = (t: number) => {
      if (!ka || !kb || reduceMotion) return;
      const cycle = 3.2, u = (t % (cycle * 2)) / cycle, leg = Math.floor(u), k = Math.min(1, (u - leg) / 0.7);
      const [from, to] = leg === 0 ? [ka, kb] : [kb, ka];
      const fx = from.mesh.position.x + Math.sin(from.baseYaw) * 0.35, fz = from.mesh.position.z + Math.cos(from.baseYaw) * 0.35;
      const tx = to.mesh.position.x + Math.sin(to.baseYaw) * 0.35, tz = to.mesh.position.z + Math.cos(to.baseYaw) * 0.35;
      footy.position.set(fx + (tx - fx) * k, handY + Math.sin(Math.PI * k) * arc, fz + (tz - fz) * k);
      footy.rotation.set(0, Math.atan2(tx - fx, tz - fz) + Math.PI / 2, k < 1 && oblong ? k * Math.PI * 6 : 0);
    };

    // Cartoon outlines: a slightly larger dark copy drawn inside out behind each solid shape.
    // Skips flat ground, signs, instanced crowds of small things, and tiny details like eyes.
    const outlineMat = new THREE.MeshBasicMaterial({ color: 0x14181f, side: THREE.BackSide });
    disposables.push(outlineMat);
    const hulls: THREE.Mesh[] = [];
    const outline = (m: THREE.Mesh, width: number) => {
      const geo = m.geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      const bb = geo.boundingBox as THREE.Box3, size = bb.getSize(new THREE.Vector3()), mid = bb.getCenter(new THREE.Vector3());
      if (Math.max(size.x, size.y, size.z) < 0.09) return;
      const hull = new THREE.Mesh(geo, outlineMat);
      const k = new THREE.Vector3(1 + (2 * width) / Math.max(size.x, 0.02), 1 + (2 * width) / Math.max(size.y, 0.02), 1 + (2 * width) / Math.max(size.z, 0.02));
      hull.scale.copy(k);
      hull.position.set(mid.x * (1 - k.x), mid.y * (1 - k.y), mid.z * (1 - k.z)); // grow about the shape's centre
      hull.userData.isHull = true;
      m.add(hull); m.userData.hull = hull; hulls.push(hull);
    };
    // One outline per straight run of wall, so the walls read as solid, not as a row of blocks.
    // A run's outline hides while any block in it has faded to show someone behind it.
    const wallRuns: { hull: THREE.Mesh; members: THREE.Mesh[] }[] = [];
    {
      const W = 0.035, done = new Set<string>();
      const runFrom = (c: number, r: number, dc: number, dr: number) => {
        const members: THREE.Mesh[] = [];
        for (let k = 0; ; k++) { const m = wallAt.get(`${c + dc * k},${r + dr * k}`); if (!m) break; members.push(m); }
        return members;
      };
      wallAt.forEach((_, key) => {
        const [c, r] = key.split(',').map(Number);
        ([[1, 0], [0, 1]] as const).forEach(([dc, dr]) => {
          if (wallAt.has(`${c - dc},${r - dr}`)) return; // not the start of a run
          const members = runFrom(c, r, dc, dr);
          const lone = members.length === 1 && (wallAt.has(`${c - dr},${r - dc}`) || wallAt.has(`${c + dr},${r + dc}`));
          if (lone || done.has(`${key}:${members.length}`)) return; // single blocks belong to the run across them
          done.add(`${key}:${members.length}`);
          const len = members.length;
          const hull = new THREE.Mesh(new THREE.BoxGeometry((dc ? len : 1) + 2 * W, WALL_H + 2 * W, (dr ? len : 1) + 2 * W), outlineMat);
          place(hull, c + (dc ? len : 1) / 2, WALL_H / 2, r + (dr ? len : 1) / 2);
          hull.userData.isHull = true; hulls.push(hull);
          wallRuns.push({ hull, members });
        });
      });
    }
    {
      const peopleParts = new Set<THREE.Object3D>();
      [you, ...npcs.map((n) => n.mesh)].forEach((p) => p.traverse((o) => peopleParts.add(o)));
      const solids: THREE.Mesh[] = [];
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || m.userData.isHull || m.userData.noOutline || m.userData.noShadow) return;
        if (m.geometry instanceof THREE.PlaneGeometry || m.geometry instanceof THREE.CircleGeometry) return;
        if ((m.material as THREE.Material).type === 'MeshBasicMaterial' || m === footy) return;
        solids.push(m);
      });
      solids.forEach((m) => outline(m, peopleParts.has(m) ? 0.022 : 0.035));
    }

    // Shadows: everything solid casts one; flat ground and floors only receive them.
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const isFlat = m.geometry instanceof THREE.PlaneGeometry && Math.abs(m.rotation.x + Math.PI / 2) < 0.01;
      const basic = (m.material as THREE.Material).type === 'MeshBasicMaterial' || m.userData.isHull;
      m.receiveShadow = !basic;
      m.castShadow = !isFlat && !basic && !m.userData.noShadow;
    });

    // ---------- Camera, fading, tags ----------
    let yaw = latest.current.quarter * (Math.PI / 2);
    // The arrival tour plays the first time someone opens the 3D view, unless they prefer less motion.
    // It waits while a card (the welcome) covers the view, so a new player sees it once the welcome closes.
    let tour: number | null = null;
    let tourPending = !reduceMotion && !tourSeen();
    const startTourWhenClear = () => {
      if (!tourPending || latest.current.holdTour) return;
      tourPending = false; tour = performance.now(); setTouring(true);
    };
    const tourPos = new THREE.Vector3(), tourLook = new THREE.Vector3();
    const endTour = () => {
      if (tour === null) return;
      tour = null;
      try { window.localStorage.setItem(TOUR_KEY, '1'); } catch { /* private mode: the tour plays again next time */ }
      setTouring(false);
    };
    endTourRef.current = endTour;
    startTourWhenClear();
    // Any key skips the tour; the key still does its usual job.
    const skipKey = () => endTour();
    window.addEventListener('keydown', skipKey, true);
    const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), wantPos = new THREE.Vector3(), wantLook = new THREE.Vector3();
    const aim = (dt: number, snap: boolean) => {
      const { quarter, zoom, wide } = latest.current;
      const target = quarter * (Math.PI / 2);
      const diff = ((target - yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      yaw = snap || reduceMotion ? target : yaw + diff * (1 - Math.exp(-dt * 6));
      const sy = Math.sin(yaw), cy = Math.cos(yaw);
      // Tall phone screens show less side to side, so pull back and widen the lens.
      const aspect = host.clientWidth / Math.max(1, host.clientHeight);
      const portrait = aspect < 1;
      const fov = portrait ? 56 : 48;
      if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
      if (wide) {
        wantLook.set(MAP_COLS / 2, 0, MAP_ROWS / 2);
        wantPos.set(MAP_COLS / 2 + sy * 22 * zoom, 26 * zoom, MAP_ROWS / 2 + cy * 22 * zoom);
      } else {
        wantLook.set(you.position.x, 0.9, you.position.z);
        // On tall screens, climb higher rather than further back: more club, less sky.
        const lift = portrait ? 1.55 : 1, reach = portrait ? 1.1 : 1;
        wantPos.set(you.position.x + sy * 8.2 * zoom * reach, 7.2 * zoom * lift + 0.6, you.position.z + cy * 8.2 * zoom * reach);
      }
      const k = snap || reduceMotion ? 1 : 1 - Math.exp(-dt * 6);
      camLook.lerp(wantLook, k);
      camPos.lerp(wantPos, k);
      const fog = scene.fog as THREE.Fog;
      fog.near = wide ? 40 : 16 * zoom; fog.far = wide ? 95 : 46 * Math.max(1, zoom);
      if (tour) {
        // Arrival: a sweeping circle high over the club that spirals down to land behind you.
        const u = Math.min(1, (performance.now() - tour) / TOUR_MS);
        const e = u * u * (3 - 2 * u);
        const land = u < 0.6 ? 0 : ((u - 0.6) / 0.4) ** 2 * (3 - 2 * ((u - 0.6) / 0.4));
        const a = yaw + Math.PI * 1.4 * (1 - e), r = 27 - 13 * e, h = 23 - 12 * e;
        tourPos.set(MAP_COLS / 2 + Math.sin(a) * r, h, MAP_ROWS / 2 + Math.cos(a) * r);
        tourLook.set(MAP_COLS / 2, 0, MAP_ROWS / 2);
        camPos.copy(tourPos.lerp(wantPos, land));
        camLook.copy(tourLook.lerp(wantLook, land));
        fog.near += (60 - fog.near) * (1 - land); fog.far += (120 - fog.far) * (1 - land);
        if (u >= 1) endTour();
      }
      camera.position.copy(camPos); camera.lookAt(camLook);
    };
    const ray = new THREE.Raycaster(), headPos = new THREE.Vector3(), dir = new THREE.Vector3();
    const fade = (dt: number) => {
      const hit = new Set<THREE.Object3D>();
      const near = latest.current.nearbyNPC;
      const targets = [you, ...npcs.filter((n) => n.npc.id === near?.id).map((n) => n.mesh)];
      targets.forEach((m) => {
        headPos.copy(m.position); headPos.y += 1.3;
        dir.copy(headPos).sub(camera.position);
        const len = dir.length();
        ray.set(camera.position, dir.normalize()); ray.far = len;
        ray.intersectObjects(occluders, false).forEach((h) => hit.add(h.object));
      });
      const k = reduceMotion ? 1 : 1 - Math.exp(-dt * 10);
      occluders.forEach((o) => {
        const want = hit.has(o) ? 0.16 : 1;
        o.userData.fade += (want - o.userData.fade) * k;
        const mat = o.material as THREE.Material;
        mat.opacity = o.userData.fade;
        mat.depthWrite = o.userData.fade > 0.95;
        if (o.userData.hull) o.userData.hull.visible = outlinesOn && o.userData.fade > 0.9;
      });
      wallRuns.forEach((w) => { w.hull.visible = outlinesOn && w.members.every((m) => m.userData.fade > 0.9); });
    };
    const v = new THREE.Vector3();
    const placeTags = () => {
      const w = host.clientWidth, h = host.clientHeight, { wide } = latest.current;
      npcs.forEach(({ mesh, tag }) => {
        // Name tags sit at the feet, like the 2D map's name plates, so the marker or medal overhead stays visible.
        v.copy(mesh.position); v.project(camera);
        const dist = camera.position.distanceTo(mesh.position);
        const show = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05 && (wide || dist < 16);
        tag.style.display = show ? '' : 'none';
        if (show) { tag.style.left = `${((v.x + 1) / 2) * w}px`; tag.style.top = `${((1 - v.y) / 2) * h}px`; }
      });
    };

    // ---------- Size, swipe, loop ----------
    let retro = latest.current.retro;
    let quality = 1; // drops to 0.75 then 0.55 if the device struggles
    let outlinesOn = true;
    const lights: THREE.PointLight[] = [];
    scene.traverse((o) => { if ((o as THREE.PointLight).isPointLight) lights.push(o as THREE.PointLight); });
    // Finishing touches, drawn after the scene: a gentle glow on lights and windows, and a warm colour
    // grade with a soft vignette. (Ambient occlusion was tried: it blacked out the flat signs.)
    const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.28, 0.5, 0.92);
    composer.addPass(bloom);
    const grade = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, sat: { value: 1.1 }, contrast: { value: 1.04 }, warm: { value: new THREE.Vector3(1.02, 1.0, 0.97) }, vignette: { value: 0.3 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float sat; uniform float contrast; uniform vec3 warm; uniform float vignette; varying vec2 vUv;
        void main(){
          vec4 c = texture2D(tDiffuse, vUv);
          float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
          vec3 col = mix(vec3(l), c.rgb, sat) * warm;
          col = (col - 0.18) * contrast + 0.18;
          float d = distance(vUv, vec2(0.5));
          col *= 1.0 - vignette * smoothstep(0.35, 0.85, d);
          gl_FragColor = vec4(max(col, 0.0), c.a);
        }`,
    });
    composer.addPass(grade);
    composer.addPass(new OutputPass());
    let effects = true;

    const resize = () => {
      const r = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio((retro ? Math.max(0.5, r * 0.45) : r) * quality);
      renderer.setSize(host.clientWidth, host.clientHeight, false);
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(host.clientWidth, host.clientHeight);
      camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    // Touch and mouse: tap to walk, swipe sideways to turn, pinch to zoom.
    const pts = new Map<number, { x: number; y: number }>();
    let gesture: { x: number; y: number; t: number; pinch: boolean } | null = null;
    let pinchDist = 0;
    const tapRay = new THREE.Raycaster(), ndc = new THREE.Vector2(), groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hitPoint = new THREE.Vector3();
    const tapAt = (clientX: number, clientY: number) => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
      tapRay.setFromCamera(ndc, camera);
      const hitPerson = tapRay.intersectObjects(npcs.map((n) => n.mesh), true)[0];
      if (hitPerson) {
        const owner = npcs.find((n) => { let o: THREE.Object3D | null = hitPerson.object; while (o) { if (o === n.mesh) return true; o = o.parent; } return false; });
        if (owner) { latest.current.onTapTile(owner.npc.x, owner.npc.y); return; }
      }
      if (tapRay.ray.intersectPlane(groundPlane, hitPoint)) latest.current.onTapTile(Math.floor(hitPoint.x), Math.floor(hitPoint.z));
    };
    const down = (e: PointerEvent) => {
      if (tour !== null) { endTour(); return; }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) gesture = { x: e.clientX, y: e.clientY, t: performance.now(), pinch: false };
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        if (gesture) gesture.pinch = true;
      }
    };
    const moveP = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && pinchDist > 0) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (Math.abs(d - pinchDist) > 4) { latest.current.onPinchZoom(pinchDist / d); pinchDist = d; }
      }
    };
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size > 0 || !gesture) return;
      const g = gesture; gesture = null;
      if (g.pinch) return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) latest.current.onSwipeRotate(dx < 0 ? 1 : -1);
      else if (Math.hypot(dx, dy) < 10 && performance.now() - g.t < 600) tapAt(e.clientX, e.clientY);
    };
    const cancel = (e: PointerEvent) => { pts.delete(e.pointerId); if (!pts.size) gesture = null; };
    renderer.domElement.addEventListener('pointerdown', down);
    renderer.domElement.addEventListener('pointermove', moveP);
    renderer.domElement.addEventListener('pointerup', up);
    renderer.domElement.addEventListener('pointercancel', cancel);

    let lastX = start.x, lastY = start.y, raf = 0, last = performance.now();
    const started = last; let avgDt = 1 / 60, slowSince = 0;
    aim(0, true);
    const frame = (now: number) => {
      startTourWhenClear();
      const rawDt = (now - last) / 1000;
      const dt = Math.min(0.05, rawDt); last = now;
      // Slow device? After a short warm-up, drop resolution, then switch off the extra lights.
      avgDt = avgDt * 0.95 + Math.min(rawDt, 0.25) * 0.05;
      if (now - started > 2500 && quality > 0.55 && avgDt > 1 / 26) {
        if (slowSince === 0) slowSince = now;
        else if (now - slowSince > 1500) {
          quality = quality > 0.8 ? 0.75 : 0.55;
          // First step: drop the outlines and grass. Second step: the extra lights and the shadows.
          outlinesOn = false; hulls.forEach((h) => { h.visible = false; }); tufts.visible = false;
          bloom.enabled = false;
          if (quality <= 0.55) effects = false;
          if (quality <= 0.55) { lights.forEach((l) => { l.visible = false; }); sun.castShadow = false; }
          resize(); slowSince = 0; avgDt = 1 / 60;
        }
      } else slowSince = 0;
      const t = now / 1000;
      const p = latest.current;
      if (p.retro !== retro) { retro = p.retro; resize(); }
      // Walk smoothly to the tile the game moved the player to.
      if (p.player.x !== lastX || p.player.y !== lastY) {
        walk.fx = you.position.x; walk.fz = you.position.z; walk.tx = tc(p.player.x); walk.tz = tc(p.player.y); walk.t = 0;
        lastX = p.player.x; lastY = p.player.y;
      }
      if (walk.t < 1) {
        walk.t = reduceMotion ? 1 : Math.min(1, walk.t + dt / 0.15);
        you.position.x = walk.fx + (walk.tx - walk.fx) * walk.t;
        you.position.z = walk.fz + (walk.tz - walk.fz) * walk.t;
      }
      you.rotation.y = FACE[p.player.dir];
      animate(you, walk.t < 1, t, 0);
      npcs.forEach((n) => {
        const c = p.npcCompletionMap[n.npc.id];
        const done = (c?.total ?? 0) > 0 && (c?.completed ?? 0) >= (c?.total ?? 0);
        const medal = p.badgeNpcId === n.npc.id;
        const map = medal ? MEDAL : done ? DONE : MARK;
        if (n.marker.material.map !== map) { n.marker.material.map = map; n.marker.material.needsUpdate = true; }
        n.marker.scale.setScalar(medal ? 0.85 : 0.5);
        n.tag.classList.toggle('scene3d-tag--done', done);
        n.marker.position.y = (medal ? 2.3 : 2.05) + (reduceMotion ? 0 : Math.sin(t * 3 + n.phase) * 0.06);
        // Turn to face you while you're next to them.
        n.mesh.rotation.y = p.nearbyNPC?.id === n.npc.id ? Math.atan2(you.position.x - n.mesh.position.x, you.position.z - n.mesh.position.z) : n.baseYaw;
        animate(n.mesh as Person, false, t, n.phase);
      });
      // Flags ripple from the pole outwards; bunting sways; clouds drift; the footy flies.
      waving.forEach(({ geo, base, w, phase }) => {
        const pos = geo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const x = base[i * 3], reach = x / w;
          pos.setZ(i, reduceMotion ? reach * 0.12 : Math.sin(t * 5 - x * 4 + phase) * 0.12 * reach + reach * 0.05);
        }
        pos.needsUpdate = true; geo.computeVertexNormals();
      });
      if (!reduceMotion) {
        swayBunting(t);
        clouds.forEach((c) => { c.position.x += dt * 0.35; if (c.position.x > 52) c.position.x = -18; });
        windTime.value = t;
        canopies.forEach((c) => {
          const s = Math.sin(t * 1.1 + c.phase + c.x * 0.2);
          c.mesh.rotation.z = s * 0.05; c.mesh.rotation.x = Math.cos(t * 0.8 + c.phase) * 0.03;
          c.mesh.position.x = c.x + s * 0.04;
        });
      }
      kickFooty(t);
      aim(dt, false);
      fade(dt);
      if (effects) composer.render(dt); else renderer.render(scene, camera);
      placeTags();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('keydown', skipKey, true);
      endTourRef.current = () => {};
      renderer.domElement.removeEventListener('pointerdown', down);
      renderer.domElement.removeEventListener('pointermove', moveP);
      renderer.domElement.removeEventListener('pointerup', up);
      renderer.domElement.removeEventListener('pointercancel', cancel);
      npcs.forEach((n) => n.tag.remove());
      scene.traverse((o) => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); });
      disposables.forEach((d) => d.dispose());
      (sun.userData.glowParts as { dispose: () => void }[]).forEach((d) => d.dispose());
      composer.dispose(); bloom.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <div ref={hostRef} className="scene3d">
      <div ref={tagsRef} className="scene3d-tags" aria-hidden="true" />
      {touring && (
        <div className="scene3d-tour" role="status">
          <p><strong>Welcome to {props.clubName || 'the club'}</strong><span>A quick look around the grounds</span></p>
          <button type="button" onClick={() => endTourRef.current()}>Skip tour</button>
        </div>
      )}
    </div>
  );
};

export default ClubScene3D;
