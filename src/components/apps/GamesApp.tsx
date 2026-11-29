import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Car,
  Gamepad2,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  writeCustomizationIDB,
} from '../../lib/osPersistence';
import { UnoGame } from './UnoGame';

type GameMode = 'snake' | 'car' | 'uno';
type Point = { x: number; y: number };
type SnakeStatus = 'TITLE' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';
type CarStatus = 'TITLE' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';
type SpeedPreset = 'chill' | 'standard' | 'fast';
type WallMode = 'walls' | 'wrap';

interface SnakeBonus {
  x: number;
  y: number;
  expiresAt: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

interface FloatingText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

interface CarObstacle {
  id: number;
  lane: number; // 0, 1, 2
  y: number;
  speed: number;
  color: string;
  type: 'sedan' | 'suv' | 'sports';
  passed: boolean;
}

interface CarPickup {
  id: number;
  lane: number;
  y: number;
  kind: 'coin' | 'nitro';
}

const SNAKE_GRID = 18;
const CAR_CANVAS_W = 320;
const CAR_CANVAS_H = 460;
const SNAKE_CANVAS_SIZE = 360;

const SNAKE_BEST_KEY = 'saffonixos_snake_best_v3';
const CAR_BEST_KEY = 'saffonixos_car_best_v2';

const SPEED_CONFIG: Record<SpeedPreset, { label: string; baseMs: number; minMs: number }> = {
  chill: { label: 'Chill', baseMs: 160, minMs: 105 },
  standard: { label: 'Standard', baseMs: 125, minMs: 75 },
  fast: { label: 'Turbo', baseMs: 90, minMs: 55 },
};

const CAR_TYPE_DIMENSIONS: Record<CarObstacle['type'], { w: number; h: number }> = {
  sports: { w: 28, h: 54 },
  sedan: { w: 30, h: 58 },
  suv: { w: 32, h: 66 },
};

function loadBestScore(key: string): number {
  const stored = safeLocalStorageGet<number>(key);
  if (typeof stored === 'number' && Number.isFinite(stored) && stored >= 0) {
    return stored;
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
  } catch {
    // ignore
  }
  return 0;
}

function saveBestScore(key: string, score: number) {
  safeLocalStorageSet(key, score);
  void writeCustomizationIDB(key, score);
}

function createInitialSnake(): Point[] {
  const midY = Math.floor(SNAKE_GRID / 2);
  const startX = Math.floor(SNAKE_GRID / 2) - 1;
  return [
    { x: startX, y: midY },
    { x: startX - 1, y: midY },
    { x: startX - 2, y: midY },
  ];
}

function spawnFreeCell(snake: Point[], extraBlocked?: Point | null): Point | null {
  const occupied = new Set(snake.map((p) => `${p.x},${p.y}`));
  if (extraBlocked) {
    occupied.add(`${extraBlocked.x},${extraBlocked.y}`);
  }
  const free: Point[] = [];
  for (let y = 0; y < SNAKE_GRID; y++) {
    for (let x = 0; x < SNAKE_GRID; x++) {
      if (!occupied.has(`${x},${y}`)) {
        free.push({ x, y });
      }
    }
  }
  if (free.length === 0) return null;
  return free[Math.floor(Math.random() * free.length)];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

interface GamesAppProps {
  isFocused: boolean;
}

export function GamesApp({ isFocused }: GamesAppProps) {
  const [activeGame, setActiveGame] = useState<GameMode>('car');
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const sharedAudioCtxRef = useRef<AudioContext | null>(null);

  // --------------------------------------------------------------------------
  // SNAKE GAME STATE & REFS
  // --------------------------------------------------------------------------
  const snakeCanvasRef = useRef<HTMLCanvasElement>(null);
  const [speedPreset, setSpeedPreset] = useState<SpeedPreset>('standard');
  const [wallMode, setWallMode] = useState<WallMode>('walls');
  const [snakeScore, setSnakeScore] = useState(0);
  const [snakeBest, setSnakeBest] = useState<number>(() => loadBestScore(SNAKE_BEST_KEY));
  const [snakeStatus, setSnakeStatus] = useState<SnakeStatus>('TITLE');
  const [snakeDeathReason, setSnakeDeathReason] = useState('');

  const speedPresetRef = useRef(speedPreset);
  speedPresetRef.current = speedPreset;
  const wallModeRef = useRef(wallMode);
  wallModeRef.current = wallMode;
  const snakeScoreRef = useRef(snakeScore);
  const snakeBestRef = useRef(snakeBest);
  snakeBestRef.current = snakeBest;

  const snakeRef = useRef<Point[]>(createInitialSnake());
  const currentDirRef = useRef<Point>({ x: 1, y: 0 });
  const dirQueueRef = useRef<Point[]>([]);
  const foodRef = useRef<Point>(spawnFreeCell(snakeRef.current) ?? { x: 13, y: 9 });
  const bonusFoodRef = useRef<SnakeBonus | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const snakeAccumulatorRef = useRef(0);
  const lastSnakeFrameRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const snakeShakeRef = useRef(0);

  // --------------------------------------------------------------------------
  // CAR RACER GAME STATE & REFS
  // --------------------------------------------------------------------------
  const carCanvasRef = useRef<HTMLCanvasElement>(null);
  const [carScore, setCarScore] = useState(0);
  const [carBest, setCarBest] = useState<number>(() => loadBestScore(CAR_BEST_KEY));
  const [carStatus, setCarStatus] = useState<CarStatus>('TITLE');
  const [carNitro, setCarNitro] = useState(100);
  const [carSpeedKmh, setCarSpeedKmh] = useState(115);

  const carScoreRef = useRef(0);
  const carBestRef = useRef(carBest);
  carBestRef.current = carBest;
  const carNitroRef = useRef(100);
  const carBonusPointsRef = useRef(0);
  const carPassedCountRef = useRef(0);

  const carPlayerLaneRef = useRef<number>(1); // 0: left, 1: center, 2: right
  const carPlayerXRef = useRef<number>(CAR_CANVAS_W / 2);
  const carObstaclesRef = useRef<CarObstacle[]>([]);
  const carPickupsRef = useRef<CarPickup[]>([]);
  const carParticlesRef = useRef<Particle[]>([]);
  const carFloatTextsRef = useRef<FloatingText[]>([]);
  const carDistanceRef = useRef<number>(0);
  const carRoadScrollRef = useRef<number>(0);
  const carNextSpawnDistRef = useRef<number>(140);
  const carNextPickupDistRef = useRef<number>(280);
  const carNitroActiveRef = useRef<boolean>(false);
  const carNitroTimerRef = useRef<number | null>(null);
  const carShakeRef = useRef(0);
  const carAnimFrameRef = useRef<number>(0);

  // Hydrate best scores from IDB / Server KV after reboot
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      readCustomizationIDB<number>(SNAKE_BEST_KEY),
      readCustomizationIDB<number>(CAR_BEST_KEY),
    ]).then(([sBest, cBest]) => {
      if (cancelled) return;
      if (typeof sBest === 'number' && Number.isFinite(sBest) && sBest > snakeBestRef.current) {
        setSnakeBest(sBest);
        snakeBestRef.current = sBest;
        safeLocalStorageSet(SNAKE_BEST_KEY, sBest);
      }
      if (typeof cBest === 'number' && Number.isFinite(cBest) && cBest > carBestRef.current) {
        setCarBest(cBest);
        carBestRef.current = cBest;
        safeLocalStorageSet(CAR_BEST_KEY, cBest);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const playBeep = useCallback(
    (freq = 440, duration = 0.08, type: OscillatorType = 'square') => {
      if (mutedRef.current) return;
      try {
        if (!sharedAudioCtxRef.current) {
          const AudioCtor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          sharedAudioCtxRef.current = new AudioCtor();
        }
        const ctx = sharedAudioCtxRef.current;
        if (ctx.state === 'suspended') void ctx.resume();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, ctx.currentTime);
        gain.gain.setValueAtTime(0.06, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + duration);
      } catch {
        // ignore audio errors
      }
    },
    []
  );
  const playBeepRef = useRef(playBeep);
  playBeepRef.current = playBeep;

  // ==========================================================================
  // SNAKE RENDERING & HELPERS
  // ==========================================================================
  const renderSnakeBoard = useCallback((nowMs: number, dt = 0.016) => {
    const canvas = snakeCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    ctx.save();
    if (snakeShakeRef.current > 0) {
      const sx = (Math.random() - 0.5) * snakeShakeRef.current;
      const sy = (Math.random() - 0.5) * snakeShakeRef.current;
      ctx.translate(sx, sy);
      snakeShakeRef.current *= Math.pow(0.06, dt);
      if (snakeShakeRef.current < 0.35) snakeShakeRef.current = 0;
    }

    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cellW = canvas.width / SNAKE_GRID;
    const cellH = canvas.height / SNAKE_GRID;

    // Subtle Arena Grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= SNAKE_GRID; x++) {
      ctx.beginPath();
      ctx.moveTo(x * cellW, 0);
      ctx.lineTo(x * cellW, canvas.height);
      ctx.stroke();
    }
    for (let y = 0; y <= SNAKE_GRID; y++) {
      ctx.beginPath();
      ctx.moveTo(0, y * cellH);
      ctx.lineTo(canvas.width, y * cellH);
      ctx.stroke();
    }

    // Wrap mode dashed edge accent vs Solid wall neon edge
    ctx.strokeStyle = wallModeRef.current === 'wrap' ? 'rgba(56,189,248,0.45)' : 'rgba(16,185,129,0.35)';
    ctx.lineWidth = 2;
    ctx.setLineDash(wallModeRef.current === 'wrap' ? [6, 6] : []);
    ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);
    ctx.setLineDash([]);

    // Draw Bonus Star
    if (bonusFoodRef.current) {
      const bf = bonusFoodRef.current;
      const cx = (bf.x + 0.5) * cellW;
      const cy = (bf.y + 0.5) * cellH;
      const pulse = 1 + Math.sin(nowMs * 0.01) * 0.14;
      const r = (cellW * 0.38) * pulse;
      ctx.fillStyle = '#f59e0b';
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r * 0.72, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r * 0.72, cy);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Draw Primary Food Orb
    const f = foodRef.current;
    const fx = (f.x + 0.5) * cellW;
    const fy = (f.y + 0.5) * cellH;
    const foodPulse = 1 + Math.sin(nowMs * 0.008) * 0.1;
    ctx.fillStyle = '#ef4444';
    ctx.shadowColor = '#ef4444';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(fx, fy, (cellW * 0.34) * foodPulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Draw Snake Segments + Directional Head Eyes
    const snake = snakeRef.current;
    const dir = currentDirRef.current;
    for (let idx = snake.length - 1; idx >= 0; idx--) {
      const p = snake[idx];
      const pad = idx === 0 ? 1.5 : 2;
      const segW = cellW - pad * 2;
      const segH = cellH - pad * 2;
      const x = p.x * cellW + pad;
      const y = p.y * cellH + pad;
      if (idx === 0) {
        ctx.fillStyle = '#34d399';
        ctx.shadowColor = '#10b981';
        ctx.shadowBlur = 10;
      } else {
        const fade = Math.max(0.45, 1 - (idx / Math.max(8, snake.length)) * 0.5);
        ctx.fillStyle = `rgba(16, 185, 129, ${fade.toFixed(2)})`;
        ctx.shadowBlur = 0;
      }
      drawRoundedRect(ctx, x, y, segW, segH, idx === 0 ? 5 : 4);
      ctx.fill();
      ctx.shadowBlur = 0;

      if (idx === 0) {
        const cx = p.x * cellW + cellW / 2;
        const cy = p.y * cellH + cellH / 2;
        const eyeOffsetFwd = 3.5;
        const eyeOffsetSide = 3.8;
        const ex1 = cx + dir.x * eyeOffsetFwd - dir.y * eyeOffsetSide;
        const ey1 = cy + dir.y * eyeOffsetFwd + dir.x * eyeOffsetSide;
        const ex2 = cx + dir.x * eyeOffsetFwd + dir.y * eyeOffsetSide;
        const ey2 = cy + dir.y * eyeOffsetFwd - dir.x * eyeOffsetSide;
        ctx.fillStyle = '#09090b';
        ctx.beginPath();
        ctx.arc(ex1, ey1, 1.8, 0, Math.PI * 2);
        ctx.arc(ex2, ey2, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Particles
    const parts = particlesRef.current;
    for (let i = parts.length - 1; i >= 0; i--) {
      const pt = parts[i];
      pt.x += pt.vx * dt * 60;
      pt.y += pt.vy * dt * 60;
      pt.life += dt * 60;
      const alpha = 1 - pt.life / pt.maxLife;
      if (alpha <= 0) {
        parts.splice(i, 1);
        continue;
      }
      ctx.fillStyle = pt.color;
      ctx.globalAlpha = alpha;
      ctx.fillRect(pt.x, pt.y, pt.size, pt.size);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }, []);

  const spawnSnakeParticle = (gx: number, gy: number, color: string, count = 8) => {
    const canvas = snakeCanvasRef.current;
    if (!canvas) return;
    const cellW = canvas.width / SNAKE_GRID;
    const cellH = canvas.height / SNAKE_GRID;
    const px = (gx + 0.5) * cellW;
    const py = (gy + 0.5) * cellH;

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.4 + Math.random() * 3.2;
      particlesRef.current.push({
        x: px,
        y: py,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0,
        maxLife: 20 + Math.random() * 14,
        color,
        size: 2.5 + Math.random() * 2.5,
      });
    }
  };

  const startSnakeGame = () => {
    snakeRef.current = createInitialSnake();
    currentDirRef.current = { x: 1, y: 0 };
    dirQueueRef.current = [];
    foodRef.current = spawnFreeCell(snakeRef.current) ?? { x: 13, y: 9 };
    bonusFoodRef.current = null;
    particlesRef.current = [];
    snakeShakeRef.current = 0;
    snakeAccumulatorRef.current = 0;
    lastSnakeFrameRef.current = null;
    snakeScoreRef.current = 0;
    setSnakeScore(0);
    setSnakeDeathReason('');
    setSnakeStatus('PLAYING');
    playBeep(520, 0.12, 'triangle');
  };

  const queueSnakeDirection = useCallback((dir: Point) => {
    const queue = dirQueueRef.current;
    const lastScheduled = queue.length > 0 ? queue[queue.length - 1] : currentDirRef.current;
    if (lastScheduled.x === dir.x && lastScheduled.y === dir.y) return;
    if (lastScheduled.x + dir.x === 0 && lastScheduled.y + dir.y === 0) return;
    if (queue.length < 2) {
      queue.push(dir);
    }
  }, []);

  // Draw initial Snake board immediately when visible & not actively looping
  useEffect(() => {
    if (activeGame === 'snake' && snakeStatus !== 'PLAYING') {
      renderSnakeBoard(performance.now(), 0.016);
    }
  }, [activeGame, snakeStatus, wallMode, renderSnakeBoard]);

  // Snake RAF Loop (deps strictly [activeGame, snakeStatus] so eating food never resets the loop)
  useEffect(() => {
    if (activeGame !== 'snake' || snakeStatus !== 'PLAYING') return;

    lastSnakeFrameRef.current = null;
    let animId = 0;

    const handleFrame = (time: number) => {
      if (lastSnakeFrameRef.current === null) {
        lastSnakeFrameRef.current = time;
      }
      const rawDtMs = time - lastSnakeFrameRef.current;
      lastSnakeFrameRef.current = time;
      const dtMs = Math.min(100, Math.max(0, rawDtMs));

      if (bonusFoodRef.current && time >= bonusFoodRef.current.expiresAt) {
        bonusFoodRef.current = null;
      }

      snakeAccumulatorRef.current += dtMs;
      const cfg = SPEED_CONFIG[speedPresetRef.current];
      const currentInterval = Math.max(
        cfg.minMs,
        cfg.baseMs - Math.floor(snakeScoreRef.current / 45) * 5
      );

      let died = false;
      while (snakeAccumulatorRef.current >= currentInterval) {
        snakeAccumulatorRef.current -= currentInterval;

        const nextDir = dirQueueRef.current.shift() ?? currentDirRef.current;
        currentDirRef.current = nextDir;

        const snake = snakeRef.current;
        const head = snake[0];
        const newHead: Point = { x: head.x + nextDir.x, y: head.y + nextDir.y };

        // Wall collisions
        if (newHead.x < 0 || newHead.x >= SNAKE_GRID || newHead.y < 0 || newHead.y >= SNAKE_GRID) {
          if (wallModeRef.current === 'wrap') {
            newHead.x = (newHead.x + SNAKE_GRID) % SNAKE_GRID;
            newHead.y = (newHead.y + SNAKE_GRID) % SNAKE_GRID;
          } else {
            snakeShakeRef.current = 12;
            setSnakeDeathReason('Hit outer boundary');
            setSnakeStatus('GAME_OVER');
            playBeepRef.current(150, 0.35, 'sawtooth');
            died = true;
            break;
          }
        }

        const ateFood = newHead.x === foodRef.current.x && newHead.y === foodRef.current.y;
        const ateBonus =
          Boolean(bonusFoodRef.current) &&
          newHead.x === bonusFoodRef.current!.x &&
          newHead.y === bonusFoodRef.current!.y;

        // If snake won't grow this step, tail cell vacates cleanly
        const bodyToCheck = ateFood || ateBonus ? snake : snake.slice(0, -1);
        if (bodyToCheck.some((p) => p.x === newHead.x && p.y === newHead.y)) {
          snakeShakeRef.current = 12;
          setSnakeDeathReason('Collided with self');
          setSnakeStatus('GAME_OVER');
          playBeepRef.current(130, 0.35, 'sawtooth');
          died = true;
          break;
        }

        snake.unshift(newHead);

        if (ateBonus && bonusFoodRef.current) {
          const nextScore = snakeScoreRef.current + 30;
          snakeScoreRef.current = nextScore;
          setSnakeScore(nextScore);
          if (nextScore > snakeBestRef.current) {
            snakeBestRef.current = nextScore;
            setSnakeBest(nextScore);
            saveBestScore(SNAKE_BEST_KEY, nextScore);
          }
          spawnSnakeParticle(newHead.x, newHead.y, '#f59e0b', 12);
          playBeepRef.current(880, 0.12, 'square');
          bonusFoodRef.current = null;
        }

        if (ateFood) {
          const nextScore = snakeScoreRef.current + 10;
          snakeScoreRef.current = nextScore;
          setSnakeScore(nextScore);
          if (nextScore > snakeBestRef.current) {
            snakeBestRef.current = nextScore;
            setSnakeBest(nextScore);
            saveBestScore(SNAKE_BEST_KEY, nextScore);
          }
          spawnSnakeParticle(newHead.x, newHead.y, '#10b981', 8);
          playBeepRef.current(680, 0.08, 'square');

          if (Math.random() < 0.28 && !bonusFoodRef.current) {
            const bCell = spawnFreeCell(snake, foodRef.current);
            if (bCell) {
              bonusFoodRef.current = { x: bCell.x, y: bCell.y, expiresAt: time + 7500 };
            }
          }

          const nextFood = spawnFreeCell(
            snake,
            bonusFoodRef.current ? { x: bonusFoodRef.current.x, y: bonusFoodRef.current.y } : null
          );
          if (nextFood) {
            foodRef.current = nextFood;
          } else {
            setSnakeDeathReason('Arena cleared!');
            setSnakeStatus('GAME_OVER');
            died = true;
            break;
          }
        } else if (!ateBonus) {
          snake.pop();
        }
      }

      renderSnakeBoard(time, dtMs / 1000);
      if (!died) {
        animId = window.requestAnimationFrame(handleFrame);
      }
    };

    animId = window.requestAnimationFrame(handleFrame);
    return () => window.cancelAnimationFrame(animId);
  }, [activeGame, snakeStatus, renderSnakeBoard]);

  // ==========================================================================
  // CAR RACER RENDERING & HELPERS
  // ==========================================================================
  const renderCarScene = useCallback((dt = 0.016) => {
    const canvas = carCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const laneWidth = width / 3;

    ctx.save();
    if (carShakeRef.current > 0) {
      const sx = (Math.random() - 0.5) * carShakeRef.current;
      const sy = (Math.random() - 0.5) * carShakeRef.current;
      ctx.translate(sx, sy);
      carShakeRef.current *= Math.pow(0.06, dt);
      if (carShakeRef.current < 0.35) carShakeRef.current = 0;
    }

    ctx.clearRect(0, 0, width, height);

    // Asphalt highway
    ctx.fillStyle = '#141417';
    ctx.fillRect(0, 0, width, height);

    // Side rumble curbs & barriers
    ctx.fillStyle = '#27272a';
    ctx.fillRect(0, 0, 12, height);
    ctx.fillRect(width - 12, 0, 12, height);

    const curbPeriod = 32;
    const curbOffset = carRoadScrollRef.current % curbPeriod;
    for (let y = -curbPeriod + curbOffset; y < height + curbPeriod; y += curbPeriod) {
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(8, y, 4, 14);
      ctx.fillRect(width - 12, y, 4, 14);
    }

    // Moving Lane Dividers (pixel-synced with world scroll)
    ctx.strokeStyle = carNitroActiveRef.current ? '#22d3ee' : 'rgba(245, 158, 11, 0.85)';
    ctx.lineWidth = 3;
    ctx.setLineDash([22, 22]);
    ctx.lineDashOffset = -(carRoadScrollRef.current % 44);

    ctx.beginPath();
    ctx.moveTo(laneWidth, 0);
    ctx.lineTo(laneWidth, height);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(laneWidth * 2, 0);
    ctx.lineTo(laneWidth * 2, height);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw Collectible Coins & Nitro Cells
    for (const item of carPickupsRef.current) {
      const cx = item.lane * laneWidth + laneWidth / 2;
      const cy = item.y;
      if (item.kind === 'coin') {
        ctx.fillStyle = '#facc15';
        ctx.shadowColor = '#facc15';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(cx, cy, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#713f12';
        ctx.font = 'bold 11px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('$', cx, cy + 0.5);
      } else {
        ctx.fillStyle = '#06b6d4';
        ctx.shadowColor = '#06b6d4';
        ctx.shadowBlur = 12;
        drawRoundedRect(ctx, cx - 9, cy - 11, 18, 22, 4);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#083344';
        ctx.font = 'bold 11px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('N', cx, cy + 0.5);
      }
    }

    // Draw Obstacle Vehicles with distinct shapes per type
    for (const obs of carObstaclesRef.current) {
      const dims = CAR_TYPE_DIMENSIONS[obs.type];
      const obsX = obs.lane * laneWidth + laneWidth / 2;
      const left = obsX - dims.w / 2;
      const top = obs.y;

      // Wheels
      ctx.fillStyle = '#09090b';
      ctx.fillRect(left - 2, top + 8, 3, 11);
      ctx.fillRect(left + dims.w - 1, top + 8, 3, 11);
      ctx.fillRect(left - 2, top + dims.h - 19, 3, 11);
      ctx.fillRect(left + dims.w - 1, top + dims.h - 19, 3, 11);

      // Chassis
      ctx.fillStyle = obs.color;
      ctx.shadowColor = obs.color;
      ctx.shadowBlur = 8;
      drawRoundedRect(ctx, left, top, dims.w, dims.h, obs.type === 'sports' ? 7 : 5);
      ctx.fill();
      ctx.shadowBlur = 0;

      // Windshield & Roof Cabin
      ctx.fillStyle = '#09090b';
      if (obs.type === 'suv') {
        drawRoundedRect(ctx, left + 4, top + 13, dims.w - 8, 24, 3);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(left + 6, top + 20, dims.w - 12, 16);
      } else if (obs.type === 'sports') {
        ctx.fillStyle = 'rgba(255,255,255,0.25)';
        ctx.fillRect(obsX - 2, top + 2, 4, dims.h - 4);
        ctx.fillStyle = '#09090b';
        drawRoundedRect(ctx, left + 4, top + 14, dims.w - 8, 16, 3);
        ctx.fill();
        // Rear spoiler
        ctx.fillStyle = '#18181b';
        ctx.fillRect(left + 1, top + dims.h - 6, dims.w - 2, 3);
      } else {
        drawRoundedRect(ctx, left + 4, top + 14, dims.w - 8, 18, 3);
        ctx.fill();
      }

      // Tail lights (top-down view, traffic moving forward with us)
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(left + 3, top + dims.h - 4, 6, 3);
      ctx.fillRect(left + dims.w - 9, top + dims.h - 4, 6, 3);
    }

    // Draw Player Supercar
    const px = carPlayerXRef.current;
    const py = height - 92;
    const pw = 32;
    const ph = 58;
    const pLeft = px - pw / 2;

    // Tires
    ctx.fillStyle = '#09090b';
    ctx.fillRect(pLeft - 2, py + 8, 3, 12);
    ctx.fillRect(pLeft + pw - 1, py + 8, 3, 12);
    ctx.fillRect(pLeft - 2, py + ph - 20, 3, 12);
    ctx.fillRect(pLeft + pw - 1, py + ph - 20, 3, 12);

    // Body
    ctx.fillStyle = carNitroActiveRef.current ? '#06b6d4' : '#f59e0b';
    ctx.shadowColor = carNitroActiveRef.current ? '#06b6d4' : '#f59e0b';
    ctx.shadowBlur = carNitroActiveRef.current ? 18 : 10;
    drawRoundedRect(ctx, pLeft, py, pw, ph, 7);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Center Racing Stripe
    ctx.fillStyle = 'rgba(9, 9, 11, 0.35)';
    ctx.fillRect(px - 2.5, py + 2, 5, ph - 4);

    // Cockpit Windshield
    ctx.fillStyle = '#09090b';
    drawRoundedRect(ctx, pLeft + 4, py + 15, pw - 8, 17, 3);
    ctx.fill();

    // Headlight Beams
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(pLeft + 4, py + 2, 6, 3);
    ctx.fillRect(pLeft + pw - 10, py + 2, 6, 3);

    // Nitro Dual Exhaust Flame
    if (carNitroActiveRef.current) {
      const flicker = 10 + Math.random() * 10;
      ctx.fillStyle = '#38bdf8';
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 10;
      ctx.fillRect(px - 9, py + ph, 5, flicker);
      ctx.fillRect(px + 4, py + ph, 5, flicker);
      ctx.shadowBlur = 0;
    }

    // Particles
    const cParts = carParticlesRef.current;
    for (let i = cParts.length - 1; i >= 0; i--) {
      const pt = cParts[i];
      pt.x += pt.vx * dt * 60;
      pt.y += pt.vy * dt * 60;
      pt.life += dt * 60;
      const alpha = 1 - pt.life / pt.maxLife;
      if (alpha <= 0) {
        cParts.splice(i, 1);
        continue;
      }
      ctx.fillStyle = pt.color;
      ctx.globalAlpha = alpha;
      ctx.fillRect(pt.x, pt.y, pt.size, pt.size);
      ctx.globalAlpha = 1;
    }

    // Floating score popups
    const floats = carFloatTextsRef.current;
    for (let i = floats.length - 1; i >= 0; i--) {
      const ft = floats[i];
      ft.y -= 36 * dt;
      ft.life += dt;
      const alpha = 1 - ft.life / ft.maxLife;
      if (alpha <= 0) {
        floats.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = alpha;
      ctx.fillStyle = ft.color;
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }, []);

  const triggerCarNitroBurst = useCallback((durationMs?: number) => {
    if (carNitroRef.current < 12) return;
    carNitroActiveRef.current = true;
    playBeepRef.current(640, 0.12, 'sawtooth');
    if (durationMs) {
      if (carNitroTimerRef.current) window.clearTimeout(carNitroTimerRef.current);
      carNitroTimerRef.current = window.setTimeout(() => {
        carNitroActiveRef.current = false;
      }, durationMs);
    }
  }, []);

  const startCarGame = () => {
    if (carNitroTimerRef.current) {
      window.clearTimeout(carNitroTimerRef.current);
      carNitroTimerRef.current = null;
    }
    carPlayerLaneRef.current = 1;
    carPlayerXRef.current = CAR_CANVAS_W / 2;
    carObstaclesRef.current = [];
    carPickupsRef.current = [];
    carParticlesRef.current = [];
    carFloatTextsRef.current = [];
    carDistanceRef.current = 0;
    carRoadScrollRef.current = 0;
    carNextSpawnDistRef.current = 120;
    carNextPickupDistRef.current = 240;
    carBonusPointsRef.current = 0;
    carPassedCountRef.current = 0;
    carNitroActiveRef.current = false;
    carNitroRef.current = 100;
    carScoreRef.current = 0;
    carShakeRef.current = 0;
    setCarScore(0);
    setCarNitro(100);
    setCarSpeedKmh(115);
    setCarStatus('PLAYING');
    playBeep(440, 0.15, 'sawtooth');
  };

  // Draw initial highway behind TITLE / PAUSED / GAME_OVER overlays
  useEffect(() => {
    if (activeGame === 'car' && carStatus !== 'PLAYING') {
      renderCarScene(0.016);
    }
  }, [activeGame, carStatus, renderCarScene]);

  // Car Racer RAF Loop (deps strictly [activeGame, carStatus] — zero stale resets!)
  useEffect(() => {
    if (activeGame !== 'car' || carStatus !== 'PLAYING') return;

    let lastTime = performance.now();
    let hudAccumulator = 0;
    let crashed = false;

    const loop = (time: number) => {
      const rawDt = (time - lastTime) / 1000;
      lastTime = time;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      const laneWidth = CAR_CANVAS_W / 3;

      // Progressive base speed scales cleanly with distance covered
      const baseSpeed = Math.min(11.5, 5.2 + carDistanceRef.current * 0.00055);
      const effectiveSpeed = carNitroActiveRef.current ? baseSpeed * 1.65 : baseSpeed;

      // Advance world distance & pixel road scroll (1 world unit = 48 px/s at speed 1)
      const deltaPixels = effectiveSpeed * 52 * dt;
      carDistanceRef.current += deltaPixels;
      carRoadScrollRef.current += deltaPixels;

      // Nitro tank drain / recharge
      if (carNitroActiveRef.current) {
        carNitroRef.current = Math.max(0, carNitroRef.current - dt * 36);
        if (carNitroRef.current <= 0) {
          carNitroActiveRef.current = false;
        }
      } else {
        carNitroRef.current = Math.min(100, carNitroRef.current + dt * 14);
      }

      // Distance-based safe spawner (independent of monitor refresh rate!)
      if (carDistanceRef.current >= carNextSpawnDistRef.current) {
        // Determine lanes that are clear near the top of the screen AND keep at least 1 drivable lane open
        const blockedNearTop = new Set<number>();
        const lanesBusyInWindow = new Set<number>();
        for (const obs of carObstaclesRef.current) {
          if (obs.y < 145) blockedNearTop.add(obs.lane);
          if (obs.y < 235) lanesBusyInWindow.add(obs.lane);
        }

        const candidateLanes = [0, 1, 2].filter((l) => !blockedNearTop.has(l));
        if (candidateLanes.length > 0 && lanesBusyInWindow.size < 2) {
          const lane = candidateLanes[Math.floor(Math.random() * candidateLanes.length)];
          const types: Array<CarObstacle['type']> = ['sedan', 'suv', 'sports'];
          const type = types[Math.floor(Math.random() * types.length)];
          const colors = ['#ef4444', '#3b82f6', '#10b981', '#a855f7', '#ec4899', '#e4e4e7'];
          const color = colors[Math.floor(Math.random() * colors.length)];
          // Traffic speed always strictly slower than player base speed so closing speed is positive and predictable
          const trafficSpeed = Math.min(baseSpeed * 0.62, 1.8 + Math.random() * 1.9);

          carObstaclesRef.current.push({
            id: Date.now() + Math.random(),
            lane,
            y: -CAR_TYPE_DIMENSIONS[type].h - 12,
            speed: trafficSpeed,
            color,
            type,
            passed: false,
          });
        }

        // Next spawn spacing shrinks gently as speed rises, minimum safe vertical gap enforced
        const gap = Math.max(128, 220 - baseSpeed * 7.5 + Math.random() * 65);
        carNextSpawnDistRef.current = carDistanceRef.current + gap;
      }

      // Distance-based pickup spawner (Coins & Nitro Cells in safe open lanes)
      if (carDistanceRef.current >= carNextPickupDistRef.current) {
        const occupiedTop = new Set(
          carObstaclesRef.current.filter((o) => o.y < 110).map((o) => o.lane)
        );
        const freeLanes = [0, 1, 2].filter((l) => !occupiedTop.has(l));
        if (freeLanes.length > 0) {
          const lane = freeLanes[Math.floor(Math.random() * freeLanes.length)];
          const kind: CarPickup['kind'] = Math.random() < 0.35 ? 'nitro' : 'coin';
          carPickupsRef.current.push({
            id: Date.now() + Math.random(),
            lane,
            y: -26,
            kind,
          });
        }
        carNextPickupDistRef.current = carDistanceRef.current + 260 + Math.random() * 180;
      }

      // Move obstacle cars downward at true relative closing velocity
      const obstacles = carObstaclesRef.current;
      for (let i = obstacles.length - 1; i >= 0; i--) {
        const obs = obstacles[i];
        const closingVel = Math.max(1.2, effectiveSpeed - obs.speed);
        obs.y += closingVel * 52 * dt;
        if (!obs.passed && obs.y > CAR_CANVAS_H - 30) {
          obs.passed = true;
          carPassedCountRef.current += 1;
          carBonusPointsRef.current += 15;
          carFloatTextsRef.current.push({
            x: obs.lane * laneWidth + laneWidth / 2,
            y: CAR_CANVAS_H - 42,
            text: '+15 PASS',
            color: '#a1a1aa',
            life: 0,
            maxLife: 0.65,
          });
        }
        if (obs.y > CAR_CANVAS_H + 90) {
          obstacles.splice(i, 1);
        }
      }

      // Move pickups at road scroll speed
      const pickups = carPickupsRef.current;
      for (let i = pickups.length - 1; i >= 0; i--) {
        const pk = pickups[i];
        pk.y += effectiveSpeed * 52 * dt;
        if (pk.y > CAR_CANVAS_H + 40) {
          pickups.splice(i, 1);
        }
      }

      // Framerate-independent exponential lane smoothing
      const targetX = carPlayerLaneRef.current * laneWidth + laneWidth / 2;
      const steerAlpha = 1 - Math.exp(-18 * dt);
      carPlayerXRef.current += (targetX - carPlayerXRef.current) * steerAlpha;

      // Tight accurate player hitbox
      const playerBox = {
        x: carPlayerXRef.current - 14,
        y: CAR_CANVAS_H - 90,
        w: 28,
        h: 54,
      };

      // Pickup collection
      for (let i = pickups.length - 1; i >= 0; i--) {
        const pk = pickups[i];
        const pkX = pk.lane * laneWidth + laneWidth / 2;
        if (
          playerBox.x < pkX + 11 &&
          playerBox.x + playerBox.w > pkX - 11 &&
          playerBox.y < pk.y + 11 &&
          playerBox.y + playerBox.h > pk.y - 11
        ) {
          if (pk.kind === 'coin') {
            carBonusPointsRef.current += 50;
            playBeepRef.current(880, 0.08, 'triangle');
            carFloatTextsRef.current.push({
              x: pkX,
              y: pk.y - 8,
              text: '+50',
              color: '#facc15',
              life: 0,
              maxLife: 0.7,
            });
          } else {
            carBonusPointsRef.current += 25;
            carNitroRef.current = Math.min(100, carNitroRef.current + 32);
            playBeepRef.current(740, 0.1, 'sine');
            carFloatTextsRef.current.push({
              x: pkX,
              y: pk.y - 8,
              text: '+NITRO',
              color: '#22d3ee',
              life: 0,
              maxLife: 0.7,
            });
          }
          pickups.splice(i, 1);
        }
      }

      // Collision checks against obstacles
      for (const obs of obstacles) {
        const dims = CAR_TYPE_DIMENSIONS[obs.type];
        const obsX = obs.lane * laneWidth + laneWidth / 2;
        const obsBox = {
          x: obsX - (dims.w - 4) / 2,
          y: obs.y + 3,
          w: dims.w - 4,
          h: dims.h - 6,
        };
        if (
          playerBox.x < obsBox.x + obsBox.w &&
          playerBox.x + playerBox.w > obsBox.x &&
          playerBox.y < obsBox.y + obsBox.h &&
          playerBox.y + playerBox.h > obsBox.y
        ) {
          carShakeRef.current = 15;
          for (let p = 0; p < 18; p++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 2 + Math.random() * 4;
            carParticlesRef.current.push({
              x: carPlayerXRef.current,
              y: CAR_CANVAS_H - 64,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              life: 0,
              maxLife: 24 + Math.random() * 14,
              color: p % 2 === 0 ? '#f59e0b' : '#ef4444',
              size: 3 + Math.random() * 3,
            });
          }
          crashed = true;
          break;
        }
      }

      // Compute exact total score (distance + overtakes + pickups)
      const distScore = Math.floor(carDistanceRef.current / 35);
      const totalScore = distScore + carBonusPointsRef.current;
      carScoreRef.current = totalScore;

      if (totalScore > carBestRef.current) {
        carBestRef.current = totalScore;
        setCarBest(totalScore);
        saveBestScore(CAR_BEST_KEY, totalScore);
      }

      // Throttle React HUD state updates cleanly (~18Hz) + immediate sync on crash
      hudAccumulator += dt;
      if (hudAccumulator >= 0.055 || crashed) {
        hudAccumulator = 0;
        setCarScore(totalScore);
        setCarNitro(Math.round(carNitroRef.current));
        setCarSpeedKmh(Math.round(effectiveSpeed * 22));
      }

      renderCarScene(dt);

      if (crashed) {
        setCarStatus('GAME_OVER');
        playBeepRef.current(110, 0.4, 'sawtooth');
        return;
      }

      carAnimFrameRef.current = requestAnimationFrame(loop);
    };

    carAnimFrameRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(carAnimFrameRef.current);
  }, [activeGame, carStatus, renderCarScene]);

  // Keyboard controls (no rapidly mutating dependencies like carNitro)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isFocused) return;
      if (activeGame === 'snake') {
        if (snakeStatus !== 'PLAYING') return;
        if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
          e.preventDefault();
          queueSnakeDirection({ x: 0, y: -1 });
        } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
          e.preventDefault();
          queueSnakeDirection({ x: 0, y: 1 });
        } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
          e.preventDefault();
          queueSnakeDirection({ x: -1, y: 0 });
        } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
          e.preventDefault();
          queueSnakeDirection({ x: 1, y: 0 });
        }
      } else if (activeGame === 'car') {
        if (carStatus !== 'PLAYING') return;
        if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
          e.preventDefault();
          carPlayerLaneRef.current = Math.max(0, carPlayerLaneRef.current - 1);
          playBeepRef.current(320, 0.04, 'triangle');
        } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
          e.preventDefault();
          carPlayerLaneRef.current = Math.min(2, carPlayerLaneRef.current + 1);
          playBeepRef.current(380, 0.04, 'triangle');
        } else if (e.key === ' ' || e.key === 'Shift') {
          e.preventDefault();
          triggerCarNitroBurst();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (activeGame === 'car' && (e.key === ' ' || e.key === 'Shift')) {
        carNitroActiveRef.current = false;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [isFocused, activeGame, snakeStatus, carStatus, queueSnakeDirection, triggerCarNitroBurst]);

  // Touch Swipe handlers
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 0) return;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent, mode: GameMode) => {
    if (!touchStartRef.current || e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
    const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
    touchStartRef.current = null;

    if (Math.abs(dx) < 16 && Math.abs(dy) < 16) {
      if (mode === 'car' && carStatus === 'PLAYING') {
        const rect = carCanvasRef.current?.getBoundingClientRect();
        if (rect) {
          const clickX = e.changedTouches[0].clientX - rect.left;
          if (clickX < rect.width * 0.35) {
            carPlayerLaneRef.current = Math.max(0, carPlayerLaneRef.current - 1);
            playBeep(320, 0.04, 'triangle');
          } else if (clickX > rect.width * 0.65) {
            carPlayerLaneRef.current = Math.min(2, carPlayerLaneRef.current + 1);
            playBeep(380, 0.04, 'triangle');
          } else {
            triggerCarNitroBurst(450);
          }
        }
      }
      return;
    }

    if (mode === 'snake' && snakeStatus === 'PLAYING') {
      if (Math.abs(dx) > Math.abs(dy)) {
        queueSnakeDirection(dx > 0 ? { x: 1, y: 0 } : { x: -1, y: 0 });
      } else {
        queueSnakeDirection(dy > 0 ? { x: 0, y: 1 } : { x: 0, y: -1 });
      }
    } else if (mode === 'car' && carStatus === 'PLAYING') {
      if (Math.abs(dx) > Math.abs(dy)) {
        if (dx > 0) {
          carPlayerLaneRef.current = Math.min(2, carPlayerLaneRef.current + 1);
          playBeep(380, 0.04, 'triangle');
        } else {
          carPlayerLaneRef.current = Math.max(0, carPlayerLaneRef.current - 1);
          playBeep(320, 0.04, 'triangle');
        }
      } else if (dy < -24) {
        triggerCarNitroBurst(500);
      }
    }
  };

  return (
    <div className="h-full flex flex-col bg-zinc-900 text-zinc-100 select-none overflow-hidden font-mono text-xs">
      {/* Top Game Switcher Ribbon */}
      <div className="h-11 px-3 bg-zinc-950 border-b border-zinc-800 flex items-center justify-between shrink-0 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 bg-amber-500 text-zinc-950 rounded-[2px] flex items-center justify-center font-bold shrink-0">
            <Gamepad2 size={13} />
          </div>
          <span className="text-xs font-bold tracking-tight truncate">Saffonixos Arcade</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveGame('car')}
            className={`gpu-120 h-8 px-2.5 @sm:px-3 text-xs font-semibold rounded-[2px] border flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              activeGame === 'car'
                ? 'bg-amber-500 text-zinc-950 border-amber-500'
                : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-amber-500'
            }`}
          >
            <Car size={13} />
            <span className="hidden @sm:inline">Turbo Racer</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveGame('snake')}
            className={`gpu-120 h-8 px-2.5 @sm:px-3 text-xs font-semibold rounded-[2px] border flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              activeGame === 'snake'
                ? 'bg-emerald-600 text-white border-emerald-500'
                : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-emerald-500'
            }`}
          >
            <Gamepad2 size={13} />
            <span className="hidden @sm:inline">Neon Snake</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveGame('uno')}
            className={`gpu-120 h-8 px-2.5 @sm:px-3 text-xs font-semibold rounded-[2px] border flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
              activeGame === 'uno'
                ? 'bg-red-600 text-white border-red-500'
                : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-red-500'
            }`}
          >
            <Layers size={13} />
            <span className="hidden @sm:inline">Uno</span>
          </button>
          <button
            type="button"
            onClick={() => setMuted((v) => !v)}
            title={muted ? 'Unmute Audio' : 'Mute Audio'}
            aria-label={muted ? 'Unmute Audio' : 'Mute Audio'}
            className="gpu-120 h-8 w-8 flex items-center justify-center border border-zinc-700 bg-zinc-900 hover:border-amber-500 rounded-[2px] text-zinc-300 cursor-pointer ml-1 shrink-0"
          >
            {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          </button>
        </div>
      </div>

      {/* GAME CONTAINER 1: TURBO CAR RACER */}
      {activeGame === 'car' && (
        <div className="flex-1 flex flex-col @md:flex-row min-h-0 overflow-y-auto @md:overflow-hidden">
          <div className="flex-1 min-h-[140px] @md:min-h-0 flex items-center justify-center p-2 @sm:p-4 bg-zinc-950 relative overflow-hidden">
            <div className="relative aspect-[320/460] h-full max-h-full max-w-full border border-amber-500/60 shadow-2xl rounded-[2px] overflow-hidden bg-zinc-900 flex items-center justify-center">
              <canvas
                ref={carCanvasRef}
                width={CAR_CANVAS_W}
                height={CAR_CANVAS_H}
                onTouchStart={handleTouchStart}
                onTouchEnd={(e) => handleTouchEnd(e, 'car')}
                className="block w-full h-full object-contain touch-none cursor-pointer"
              />

              {carStatus === 'PLAYING' && (
                <>
                  <div className="pointer-events-none absolute top-2 left-2 px-2 py-1 bg-zinc-950/80 border border-zinc-700 rounded-[2px] text-[10px] font-bold text-amber-400 tabular-nums">
                    {carSpeedKmh} km/h
                  </div>
                  <button
                    type="button"
                    onClick={() => setCarStatus('PAUSED')}
                    className="gpu-120 absolute top-2 right-2 h-7 px-2.5 bg-zinc-900/85 border border-zinc-700 hover:border-amber-500 text-zinc-200 rounded-[2px] text-[11px] flex items-center gap-1 cursor-pointer"
                  >
                    <Pause size={11} /> Pause
                  </button>
                </>
              )}

              {carStatus === 'TITLE' && (
                <div className="absolute inset-0 bg-zinc-950/82 backdrop-blur-[1px] flex flex-col items-center justify-center p-4 text-center space-y-3 overflow-y-auto">
                  <div className="w-12 h-12 rounded-[2px] bg-amber-500/15 border border-amber-500/40 text-amber-400 flex items-center justify-center shrink-0">
                    <Car size={26} />
                  </div>
                  <div className="text-base font-bold tracking-tight text-amber-400">
                    Turbo Car Racer
                  </div>
                  <p className="text-[11px] text-zinc-300 max-w-xs leading-relaxed">
                    Dodge traffic, overtake rivals (+15), grab Coins (+50) & Nitro Cells. Swipe, tap Left/Right, or use A/D / arrows.
                  </p>
                  <button
                    type="button"
                    onClick={startCarGame}
                    className="gpu-120 h-9 px-5 bg-amber-500 hover:bg-amber-400 active:scale-95 transition-transform duration-100 text-zinc-950 font-bold rounded-[2px] flex items-center gap-2 cursor-pointer shadow-lg text-xs whitespace-nowrap shrink-0"
                  >
                    <Play size={13} fill="currentColor" /> Start Engine
                  </button>
                </div>
              )}

              {carStatus === 'PAUSED' && (
                <div className="absolute inset-0 bg-zinc-950/82 backdrop-blur-[1px] flex flex-col items-center justify-center p-4 text-center space-y-3 overflow-y-auto">
                  <div className="text-base font-bold tracking-tight text-amber-400">Paused</div>
                  <button
                    type="button"
                    onClick={() => setCarStatus('PLAYING')}
                    className="gpu-120 h-9 px-5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold rounded-[2px] flex items-center gap-2 cursor-pointer text-xs whitespace-nowrap shrink-0"
                  >
                    <Play size={13} fill="currentColor" /> Resume
                  </button>
                </div>
              )}

              {carStatus === 'GAME_OVER' && (
                <div className="absolute inset-0 bg-red-950/85 backdrop-blur-[1px] flex flex-col items-center justify-center p-4 text-center space-y-3 overflow-y-auto">
                  <div className="text-base font-bold tracking-tight text-red-400">Game Over</div>
                  <div className="text-xs text-zinc-200 tabular-nums space-y-0.5">
                    <div>
                      Final Score: <span className="text-amber-400 font-bold">{carScore}</span> pts
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Cars Overtaken: {carPassedCountRef.current}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={startCarGame}
                    className="gpu-120 h-9 px-5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold rounded-[2px] flex items-center gap-2 cursor-pointer shadow-lg text-xs whitespace-nowrap shrink-0"
                  >
                    <RotateCcw size={13} /> Play Again
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="w-full @md:w-60 bg-zinc-900 border-t @md:border-t-0 @md:border-l border-zinc-800 p-2.5 @sm:p-3 flex flex-col justify-between shrink-0 gap-2 @md:overflow-y-auto">
            <div className="space-y-2.5">
              <div className="p-2.5 bg-zinc-950 border border-zinc-800 rounded-[2px] space-y-1.5 tabular-nums">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Score</span>
                  <span className="text-amber-400 font-bold text-xs">{carScore}</span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Best</span>
                  <span className="text-emerald-400 font-bold">{carBest}</span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Speed</span>
                  <span className="text-zinc-200 font-bold">{carSpeedKmh} km/h</span>
                </div>
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center justify-between text-[10px] text-cyan-400">
                    <span className="flex items-center gap-1">
                      <Zap size={10} /> Nitro
                    </span>
                    <span>{Math.round(carNitro)}%</span>
                  </div>
                  <div className="w-full h-1.5 bg-zinc-800 rounded-[1px] overflow-hidden">
                    <div
                      style={{ width: `${carNitro}%` }}
                      className="h-full bg-cyan-500 rounded-[1px]"
                    />
                  </div>
                </div>
              </div>
              <p className="hidden @md:block text-[11px] text-zinc-500 leading-relaxed">
                Arrow keys or A/D to switch lanes · Space or Shift for Nitro boost.
              </p>
            </div>

            {/* Mobile & Touch Controls */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                aria-label="Steer left"
                disabled={carStatus !== 'PLAYING'}
                onClick={() => {
                  if (carStatus !== 'PLAYING') return;
                  carPlayerLaneRef.current = Math.max(0, carPlayerLaneRef.current - 1);
                  playBeep(320, 0.04, 'triangle');
                }}
                className="gpu-120 h-11 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 active:scale-95 active:bg-amber-500 active:text-zinc-950 border border-zinc-700 rounded-[2px] flex items-center justify-center font-bold text-xs cursor-pointer touch-none shadow transition-transform duration-100"
              >
                <ArrowLeft size={18} />
              </button>
              <button
                type="button"
                disabled={carStatus !== 'PLAYING' || carNitro < 12}
                onClick={() => {
                  if (carStatus !== 'PLAYING') return;
                  triggerCarNitroBurst(480);
                }}
                className="gpu-120 h-11 bg-cyan-950/80 hover:bg-cyan-900 disabled:opacity-40 active:scale-95 active:bg-cyan-400 active:text-zinc-950 border border-cyan-800 text-cyan-300 rounded-[2px] flex items-center justify-center font-bold text-[11px] gap-1 cursor-pointer touch-none shadow transition-transform duration-100 whitespace-nowrap"
              >
                <Zap size={13} /> Boost
              </button>
              <button
                type="button"
                aria-label="Steer right"
                disabled={carStatus !== 'PLAYING'}
                onClick={() => {
                  if (carStatus !== 'PLAYING') return;
                  carPlayerLaneRef.current = Math.min(2, carPlayerLaneRef.current + 1);
                  playBeep(380, 0.04, 'triangle');
                }}
                className="gpu-120 h-11 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 active:scale-95 active:bg-amber-500 active:text-zinc-950 border border-zinc-700 rounded-[2px] flex items-center justify-center font-bold text-xs cursor-pointer touch-none shadow transition-transform duration-100"
              >
                <ArrowRight size={18} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GAME CONTAINER 2: NEON SNAKE */}
      {activeGame === 'snake' && (
        <div className="flex-1 flex flex-col @md:flex-row min-h-0 overflow-y-auto @md:overflow-hidden">
          <div className="flex-1 min-h-[140px] @md:min-h-0 flex items-center justify-center p-2 @sm:p-4 bg-zinc-950 relative overflow-hidden">
            <div className="relative aspect-square h-full max-h-full max-w-full border border-emerald-500/60 shadow-2xl rounded-[2px] overflow-hidden bg-zinc-900 flex items-center justify-center">
              <canvas
                ref={snakeCanvasRef}
                width={SNAKE_CANVAS_SIZE}
                height={SNAKE_CANVAS_SIZE}
                onTouchStart={handleTouchStart}
                onTouchEnd={(e) => handleTouchEnd(e, 'snake')}
                className="block w-full h-full object-contain touch-none cursor-pointer"
              />

              {snakeStatus === 'PLAYING' && (
                <button
                  type="button"
                  onClick={() => setSnakeStatus('PAUSED')}
                  className="gpu-120 absolute top-2 right-2 h-7 px-2.5 bg-zinc-900/85 border border-zinc-700 hover:border-emerald-500 text-zinc-200 rounded-[2px] text-[11px] flex items-center gap-1 cursor-pointer"
                >
                  <Pause size={11} /> Pause
                </button>
              )}

              {snakeStatus === 'TITLE' && (
                <div className="absolute inset-0 bg-zinc-950/82 backdrop-blur-[1px] flex flex-col items-center justify-center p-4 text-center space-y-3 overflow-y-auto">
                  <div className="w-12 h-12 rounded-[2px] bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 flex items-center justify-center shrink-0">
                    <Gamepad2 size={26} />
                  </div>
                  <div className="text-base font-bold tracking-tight text-emerald-400">
                    Neon Snake
                  </div>
                  <p className="text-[11px] text-zinc-300 max-w-xs leading-relaxed">
                    Swipe, use the D-pad, or press arrow keys to guide the snake. Collect orbs (+10) and bonus diamonds (+30).
                  </p>
                  <button
                    type="button"
                    onClick={startSnakeGame}
                    className="gpu-120 h-9 px-5 bg-emerald-600 hover:bg-emerald-500 active:scale-95 transition-transform duration-100 text-white font-bold rounded-[2px] flex items-center gap-2 cursor-pointer shadow-lg text-xs whitespace-nowrap shrink-0"
                  >
                    <Play size={13} fill="currentColor" /> Play Game
                  </button>
                </div>
              )}

              {snakeStatus === 'PAUSED' && (
                <div className="absolute inset-0 bg-zinc-950/82 backdrop-blur-[1px] flex flex-col items-center justify-center p-4 text-center space-y-3 overflow-y-auto">
                  <div className="text-base font-bold tracking-tight text-emerald-400">Paused</div>
                  <button
                    type="button"
                    onClick={() => {
                      lastSnakeFrameRef.current = null;
                      setSnakeStatus('PLAYING');
                    }}
                    className="gpu-120 h-9 px-5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-[2px] flex items-center gap-2 cursor-pointer text-xs whitespace-nowrap shrink-0"
                  >
                    <Play size={13} fill="currentColor" /> Resume
                  </button>
                </div>
              )}

              {snakeStatus === 'GAME_OVER' && (
                <div className="absolute inset-0 bg-red-950/85 backdrop-blur-[1px] flex flex-col items-center justify-center p-4 text-center space-y-3 overflow-y-auto">
                  <div className="text-base font-bold tracking-tight text-red-400">Game Over</div>
                  <div className="text-[11px] text-zinc-200">{snakeDeathReason}</div>
                  <div className="text-xs text-zinc-200 tabular-nums">
                    Score: <span className="text-emerald-400 font-bold">{snakeScore}</span>
                  </div>
                  <button
                    type="button"
                    onClick={startSnakeGame}
                    className="gpu-120 h-9 px-5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-[2px] flex items-center gap-2 cursor-pointer shadow-lg text-xs whitespace-nowrap shrink-0"
                  >
                    <RotateCcw size={13} /> Try Again
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="w-full @md:w-60 bg-zinc-900 border-t @md:border-t-0 @md:border-l border-zinc-800 p-2.5 @sm:p-3 flex flex-col justify-between shrink-0 gap-2 @md:overflow-y-auto">
            <div className="space-y-2.5">
              <div className="p-2.5 bg-zinc-950 border border-zinc-800 rounded-[2px] space-y-1.5 tabular-nums">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Score</span>
                  <span className="text-emerald-400 font-bold text-xs">{snakeScore}</span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Best</span>
                  <span className="text-amber-400 font-bold">{snakeBest}</span>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[10px] font-semibold text-zinc-400">Speed</div>
                <div className="grid grid-cols-3 gap-1">
                  {(['chill', 'standard', 'fast'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setSpeedPreset(p)}
                      className={`h-7 text-[10px] font-semibold border rounded-[2px] cursor-pointer whitespace-nowrap ${
                        speedPreset === p
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-400'
                          : 'border-zinc-700 bg-zinc-950 text-zinc-300'
                      }`}
                    >
                      {SPEED_CONFIG[p].label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[10px] font-semibold text-zinc-400">Arena Edges</div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: 'walls', label: 'Solid Walls' },
                      { id: 'wrap', label: 'Wrap Around' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setWallMode(mode.id)}
                      className={`h-7 text-[10px] font-semibold border rounded-[2px] cursor-pointer whitespace-nowrap ${
                        wallMode === mode.id
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-400'
                          : 'border-zinc-700 bg-zinc-950 text-zinc-300'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Snake D-Pad */}
            <div className="grid grid-cols-3 gap-1.5 max-w-44 mx-auto w-full pt-1">
              <div />
              <button
                type="button"
                aria-label="Move up"
                disabled={snakeStatus !== 'PLAYING'}
                onClick={() => {
                  if (snakeStatus === 'PLAYING') queueSnakeDirection({ x: 0, y: -1 });
                }}
                className="gpu-120 h-11 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 active:scale-95 active:bg-emerald-500 active:text-zinc-950 border border-zinc-700 rounded-[2px] flex items-center justify-center font-bold text-xs cursor-pointer touch-none shadow transition-transform duration-100"
              >
                <ArrowUp size={16} />
              </button>
              <div />
              <button
                type="button"
                aria-label="Move left"
                disabled={snakeStatus !== 'PLAYING'}
                onClick={() => {
                  if (snakeStatus === 'PLAYING') queueSnakeDirection({ x: -1, y: 0 });
                }}
                className="gpu-120 h-11 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 active:scale-95 active:bg-emerald-500 active:text-zinc-950 border border-zinc-700 rounded-[2px] flex items-center justify-center font-bold text-xs cursor-pointer touch-none shadow transition-transform duration-100"
              >
                <ArrowLeft size={16} />
              </button>
              <button
                type="button"
                aria-label="Move down"
                disabled={snakeStatus !== 'PLAYING'}
                onClick={() => {
                  if (snakeStatus === 'PLAYING') queueSnakeDirection({ x: 0, y: 1 });
                }}
                className="gpu-120 h-11 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 active:scale-95 active:bg-emerald-500 active:text-zinc-950 border border-zinc-700 rounded-[2px] flex items-center justify-center font-bold text-xs cursor-pointer touch-none shadow transition-transform duration-100"
              >
                <ArrowDown size={16} />
              </button>
              <button
                type="button"
                aria-label="Move right"
                disabled={snakeStatus !== 'PLAYING'}
                onClick={() => {
                  if (snakeStatus === 'PLAYING') queueSnakeDirection({ x: 1, y: 0 });
                }}
                className="gpu-120 h-11 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 active:scale-95 active:bg-emerald-500 active:text-zinc-950 border border-zinc-700 rounded-[2px] flex items-center justify-center font-bold text-xs cursor-pointer touch-none shadow transition-transform duration-100"
              >
                <ArrowRight size={16} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GAME CONTAINER 3: UNO */}
      {activeGame === 'uno' && (
        <UnoGame
          isFocused={isFocused && activeGame === 'uno'}
          muted={muted}
          playBeep={playBeep}
        />
      )}
    </div>
  );
}
