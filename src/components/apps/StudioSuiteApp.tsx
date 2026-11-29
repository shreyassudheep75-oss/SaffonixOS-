import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BarChart3,
  Bold,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Copy,
  Download,
  Eraser,
  FileSpreadsheet,
  FileText,
  ImagePlus,
  Italic,
  Layers,
  List,
  ListOrdered,
  Maximize2,
  Minus,
  PaintBucket,
  Paintbrush,
  Pipette,
  Play,
  Plus,
  Presentation,
  Redo2,
  Save,
  Square,
  Strikethrough,
  Table,
  Trash2,
  Type as TypeIcon,
  Underline,
  Undo2,
  X,
} from 'lucide-react';

export interface StudioSavePayload {
  name: string;
  kind: 'text' | 'image';
  mimeType: string;
  content?: string;
  blob?: Blob;
}

interface StudioSuiteAppProps {
  onSaveToFiles: (payload: StudioSavePayload) => Promise<void> | void;
}

type StudioTab = 'paint' | 'word' | 'powerpoint' | 'excel';

// ============================================================================
// Safe Formula Parser for Excel Mode (Zero eval / Zero Function constructor)
// ============================================================================
interface CellFormat {
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  numFmt?: 'auto' | 'currency' | 'percent';
  bg?: string;
}

interface SpreadsheetCell {
  raw: string;
  fmt?: CellFormat;
}

function colIndexToLabel(idx: number): string {
  let n = idx;
  let label = '';
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

function parseCellRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]{1,2})(\d{1,3})$/.exec(ref.trim().toUpperCase());
  if (!m) return null;
  let col = 0;
  for (let i = 0; i < m[1].length; i++) {
    col = col * 26 + (m[1].charCodeAt(i) - 64);
  }
  const row = Number(m[2]) - 1;
  if (row < 0 || col - 1 < 0) return null;
  return { col: col - 1, row };
}

function cellKey(col: number, row: number): string {
  return `${colIndexToLabel(col)}${row + 1}`;
}

function expandRangeKeys(startRef: string, endRef: string): string[] {
  const a = parseCellRef(startRef);
  const b = parseCellRef(endRef);
  if (!a || !b) return [];
  const c1 = Math.min(a.col, b.col);
  const c2 = Math.max(a.col, b.col);
  const r1 = Math.min(a.row, b.row);
  const r2 = Math.max(a.row, b.row);
  const keys: string[] = [];
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      keys.push(cellKey(c, r));
      if (keys.length > 500) return keys;
    }
  }
  return keys;
}

type FormulaVal = number | string | boolean;

function evaluateFormula(
  raw: string,
  cells: Record<string, SpreadsheetCell>,
  visiting: Set<string>
): FormulaVal {
  if (!raw.startsWith('=')) {
    const trimmed = raw.trim();
    if (trimmed !== '' && !Number.isNaN(Number(trimmed))) {
      return Number(trimmed);
    }
    return raw;
  }

  const expr = raw.slice(1).trim();
  if (!expr) return '';

  let pos = 0;
  const skipWs = () => {
    while (pos < expr.length && /\s/.test(expr[pos])) pos++;
  };

  const getCellVal = (key: string): FormulaVal => {
    if (visiting.has(key)) return '#CYCLE!';
    const target = cells[key];
    if (!target || target.raw === '') return 0;
    visiting.add(key);
    const val = evaluateFormula(target.raw, cells, visiting);
    visiting.delete(key);
    return val;
  };

  const toNum = (v: FormulaVal): number => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    if (typeof v === 'boolean') return v ? 1 : 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const parseComparison = (): FormulaVal => {
    let left = parseAddSub();
    skipWs();
    while (pos < expr.length) {
      const two = expr.slice(pos, pos + 2);
      if (two === '>=' || two === '<=' || two === '<>' || two === '!=') {
        pos += 2;
        const right = parseAddSub();
        if (two === '>=') left = toNum(left) >= toNum(right);
        else if (two === '<=') left = toNum(left) <= toNum(right);
        else left = String(left) !== String(right);
      } else if (expr[pos] === '=' || expr[pos] === '>' || expr[pos] === '<') {
        const op = expr[pos++];
        const right = parseAddSub();
        if (op === '=') left = String(left) === String(right) || toNum(left) === toNum(right);
        else if (op === '>') left = toNum(left) > toNum(right);
        else left = toNum(left) < toNum(right);
      } else {
        break;
      }
      skipWs();
    }
    return left;
  };

  const parseAddSub = (): FormulaVal => {
    let left = parseMulDiv();
    skipWs();
    while (pos < expr.length && (expr[pos] === '+' || expr[pos] === '-')) {
      const op = expr[pos++];
      const right = parseMulDiv();
      left = op === '+' ? toNum(left) + toNum(right) : toNum(left) - toNum(right);
      skipWs();
    }
    return left;
  };

  const parseMulDiv = (): FormulaVal => {
    let left = parseUnary();
    skipWs();
    while (pos < expr.length && (expr[pos] === '*' || expr[pos] === '/')) {
      const op = expr[pos++];
      const right = parseUnary();
      if (op === '*') {
        left = toNum(left) * toNum(right);
      } else {
        const denom = toNum(right);
        if (denom === 0) return '#DIV/0!';
        left = toNum(left) / denom;
      }
      skipWs();
    }
    return left;
  };

  const parseUnary = (): FormulaVal => {
    skipWs();
    if (expr[pos] === '-') {
      pos++;
      return -toNum(parseUnary());
    }
    if (expr[pos] === '+') {
      pos++;
      return toNum(parseUnary());
    }
    return parsePrimary();
  };

  const collectArgNumbers = (rawArgSlice: string): number[] => {
    const trimmed = rawArgSlice.trim();
    const rangeMatch = /^([A-Za-z]{1,2}\d{1,3}):([A-Za-z]{1,2}\d{1,3})$/.exec(trimmed);
    if (rangeMatch) {
      return expandRangeKeys(rangeMatch[1], rangeMatch[2])
        .map((k) => {
          const cell = cells[k];
          if (!cell || cell.raw.trim() === '') return null;
          const v = getCellVal(k);
          const n = typeof v === 'number' ? v : Number(v);
          return Number.isFinite(n) ? n : null;
        })
        .filter((n): n is number => n !== null);
    }
    return [];
  };

  const parsePrimary = (): FormulaVal => {
    skipWs();
    if (pos >= expr.length) return 0;

    if (expr[pos] === '(') {
      pos++;
      const v = parseComparison();
      skipWs();
      if (expr[pos] === ')') pos++;
      return v;
    }

    if (expr[pos] === '"' || expr[pos] === "'") {
      const quote = expr[pos++];
      let str = '';
      while (pos < expr.length && expr[pos] !== quote) {
        str += expr[pos++];
      }
      if (expr[pos] === quote) pos++;
      return str;
    }

    const numMatch = /^\d+(?:\.\d+)?/.exec(expr.slice(pos));
    if (numMatch) {
      pos += numMatch[0].length;
      return Number(numMatch[0]);
    }

    const identMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(expr.slice(pos));
    if (identMatch) {
      const name = identMatch[0].toUpperCase();
      pos += identMatch[0].length;
      skipWs();
      if (expr[pos] === '(') {
        pos++; // skip '('
        const argsStart = pos;
        let depth = 1;
        let inQuote: string | null = null;
        const argParts: string[] = [];
        let partStart = argsStart;
        while (pos < expr.length && depth > 0) {
          const ch = expr[pos];
          if (inQuote) {
            if (ch === inQuote) inQuote = null;
          } else if (ch === '"' || ch === "'") {
            inQuote = ch;
          } else if (ch === '(') {
            depth++;
          } else if (ch === ')') {
            depth--;
            if (depth === 0) {
              argParts.push(expr.slice(partStart, pos));
              pos++;
              break;
            }
          } else if (ch === ',' && depth === 1) {
            argParts.push(expr.slice(partStart, pos));
            partStart = pos + 1;
          }
          pos++;
        }

        if (name === 'IF') {
          const condVal = argParts[0]
            ? evaluateFormula(`=${argParts[0]}`, cells, visiting)
            : false;
          const truthy = Boolean(condVal) && condVal !== 0 && condVal !== 'FALSE';
          const branch = truthy ? argParts[1] ?? '' : argParts[2] ?? '';
          return branch.trim() ? evaluateFormula(`=${branch}`, cells, visiting) : '';
        }

        const values: number[] = [];
        for (const part of argParts) {
          const trimmed = part.trim();
          if (!trimmed) continue;
          if (/^[A-Za-z]{1,2}\d{1,3}:[A-Za-z]{1,2}\d{1,3}$/.test(trimmed)) {
            values.push(...collectArgNumbers(trimmed));
          } else {
            const v = evaluateFormula(`=${trimmed}`, cells, visiting);
            const n = typeof v === 'number' ? v : Number(v);
            if (Number.isFinite(n)) values.push(n);
          }
        }

        switch (name) {
          case 'SUM':
            return values.reduce((a, b) => a + b, 0);
          case 'AVERAGE':
          case 'AVG':
            return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0;
          case 'MIN':
            return values.length > 0 ? Math.min(...values) : 0;
          case 'MAX':
            return values.length > 0 ? Math.max(...values) : 0;
          case 'COUNT':
            return values.length;
          case 'ABS':
            return values.length > 0 ? Math.abs(values[0]) : 0;
          case 'ROUND': {
            const val = values[0] ?? 0;
            const digits = Math.max(0, Math.min(8, Math.round(values[1] ?? 0)));
            const factor = 10 ** digits;
            return Math.round(val * factor) / factor;
          }
          default:
            return '#NAME?';
        }
      }

      const ref = parseCellRef(name);
      if (ref) {
        return getCellVal(cellKey(ref.col, ref.row));
      }
      if (name === 'TRUE') return true;
      if (name === 'FALSE') return false;
      return '#NAME?';
    }

    pos++;
    return '#ERR!';
  };

  try {
    return parseComparison();
  } catch {
    return '#ERR!';
  }
}

function formatDisplayValue(val: FormulaVal, fmt?: CellFormat): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (!Number.isFinite(val)) return String(val);
  if (fmt?.numFmt === 'currency') {
    return `$${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (fmt?.numFmt === 'percent') {
    return `${(val * 100).toFixed(1)}%`;
  }
  return Number.isInteger(val) ? String(val) : Number(val.toFixed(4)).toString();
}

// ============================================================================
// Slide Types
// ============================================================================
type SlideTheme = 'dark-studio' | 'amber-exec' | 'slate-cobalt' | 'light-paper' | 'emerald-grid';
type SlideLayout = 'title-bullets' | 'title-only' | 'two-column';

interface SlideItem {
  id: string;
  title: string;
  subtitle: string;
  bullets: string[];
  rightColumn: string;
  theme: SlideTheme;
  layout: SlideLayout;
  imageDataUrl?: string;
  tableRows?: string[][];
}

const SLIDE_THEMES: Record<
  SlideTheme,
  { label: string; bgClass: string; titleClass: string; bodyClass: string; badgeClass: string }
> = {
  'dark-studio': {
    label: 'Dark Studio',
    bgClass: 'bg-zinc-950 text-zinc-100 border-zinc-800',
    titleClass: 'text-amber-400',
    bodyClass: 'text-zinc-300',
    badgeClass: 'bg-amber-500 text-zinc-950',
  },
  'amber-exec': {
    label: 'Amber Exec',
    bgClass: 'bg-gradient-to-br from-stone-950 via-zinc-900 to-amber-950/70 text-zinc-50 border-amber-500/40',
    titleClass: 'text-amber-300',
    bodyClass: 'text-zinc-200',
    badgeClass: 'bg-amber-400 text-zinc-950',
  },
  'slate-cobalt': {
    label: 'Cobalt Slate',
    bgClass: 'bg-gradient-to-br from-slate-950 via-slate-900 to-blue-950 text-slate-100 border-blue-500/40',
    titleClass: 'text-sky-300',
    bodyClass: 'text-slate-200',
    badgeClass: 'bg-sky-400 text-slate-950',
  },
  'emerald-grid': {
    label: 'Emerald Grid',
    bgClass: 'bg-gradient-to-br from-zinc-950 via-emerald-950/60 to-zinc-900 text-zinc-100 border-emerald-500/40',
    titleClass: 'text-emerald-400',
    bodyClass: 'text-zinc-200',
    badgeClass: 'bg-emerald-400 text-zinc-950',
  },
  'light-paper': {
    label: 'Light Paper',
    bgClass: 'bg-white text-zinc-900 border-zinc-300',
    titleClass: 'text-zinc-950',
    bodyClass: 'text-zinc-700',
    badgeClass: 'bg-zinc-900 text-amber-400',
  },
};

// ============================================================================
// Paint Helpers
// ============================================================================
type PaintTool = 'brush' | 'eraser' | 'line' | 'rect' | 'circle' | 'fill' | 'text' | 'eyedropper';

const PAINT_SWATCHES = [
  '#ffffff',
  '#09090b',
  '#f59e0b',
  '#ef4444',
  '#10b981',
  '#3b82f6',
  '#a855f7',
  '#ec4899',
  '#06b6d4',
  '#84cc16',
  '#f97316',
  '#71717a',
];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((x) => Math.max(0, Math.min(255, x)).toString(16).padStart(2, '0'))
      .join('')
  );
}

function floodFillCanvas(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  fillHex: string
): boolean {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return false;

  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  const idx0 = (sy * w + sx) * 4;
  const sr = data[idx0];
  const sg = data[idx0 + 1];
  const sb = data[idx0 + 2];
  const sa = data[idx0 + 3];
  const [fr, fg, fb] = hexToRgb(fillHex);

  if (sr === fr && sg === fg && sb === fb && sa === 255) return false;

  const tol = 24;
  const match = (i: number) =>
    Math.abs(data[i] - sr) <= tol &&
    Math.abs(data[i + 1] - sg) <= tol &&
    Math.abs(data[i + 2] - sb) <= tol &&
    Math.abs(data[i + 3] - sa) <= tol;

  const visited = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let sp = 0;
  stack[sp++] = sy * w + sx;

  while (sp > 0) {
    const p = stack[--sp];
    if (visited[p]) continue;
    visited[p] = 1;
    const di = p * 4;
    if (!match(di)) continue;
    data[di] = fr;
    data[di + 1] = fg;
    data[di + 2] = fb;
    data[di + 3] = 255;

    const x = p % w;
    const y = (p - x) / w;
    if (x > 0 && !visited[p - 1]) stack[sp++] = p - 1;
    if (x + 1 < w && !visited[p + 1]) stack[sp++] = p + 1;
    if (y > 0 && !visited[p - w]) stack[sp++] = p - w;
    if (y + 1 < h && !visited[p + w]) stack[sp++] = p + w;
  }

  ctx.putImageData(img, 0, 0);
  return true;
}

export function StudioSuiteApp({ onSaveToFiles }: StudioSuiteAppProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>('paint');
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const flashNotice = useCallback((msg: string) => {
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    setNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // ==========================================================================
  // 1. MS PAINT STATE
  // ==========================================================================
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintSnapshotRef = useRef<ImageData | null>(null);
  const paintHistoryRef = useRef<ImageData[]>([]);
  const paintHistoryIdxRef = useRef<number>(-1);
  const paintStartRef = useRef<{ x: number; y: number } | null>(null);
  const drawingRef = useRef(false);

  const [paintTool, setPaintTool] = useState<PaintTool>('brush');
  const [paintColor, setPaintColor] = useState('#f59e0b');
  const [brushSize, setBrushSize] = useState(5);
  const [shapeFilled, setShapeFilled] = useState(false);
  const [paintBg, setPaintBg] = useState<'#ffffff' | '#09090b'>('#ffffff');
  const [paintHistoryMeta, setPaintHistoryMeta] = useState({ idx: -1, len: 0 });
  const [textDraftPos, setTextDraftPos] = useState<{ x: number; y: number } | null>(null);
  const [textDraftValue, setTextDraftValue] = useState('');
  const [paintFilename, setPaintFilename] = useState('Untitled.png');

  const pushPaintHistory = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const trimmed = paintHistoryRef.current.slice(0, paintHistoryIdxRef.current + 1);
    trimmed.push(snap);
    if (trimmed.length > 25) trimmed.shift();
    paintHistoryRef.current = trimmed;
    paintHistoryIdxRef.current = trimmed.length - 1;
    setPaintHistoryMeta({ idx: paintHistoryIdxRef.current, len: trimmed.length });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (paintHistoryRef.current.length > 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = paintBg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    pushPaintHistory();
  }, [paintBg, pushPaintHistory]);

  const undoPaint = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || paintHistoryIdxRef.current <= 0) return;
    paintHistoryIdxRef.current -= 1;
    ctx.putImageData(paintHistoryRef.current[paintHistoryIdxRef.current], 0, 0);
    setPaintHistoryMeta({ idx: paintHistoryIdxRef.current, len: paintHistoryRef.current.length });
  };

  const redoPaint = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || paintHistoryIdxRef.current >= paintHistoryRef.current.length - 1) return;
    paintHistoryIdxRef.current += 1;
    ctx.putImageData(paintHistoryRef.current[paintHistoryIdxRef.current], 0, 0);
    setPaintHistoryMeta({ idx: paintHistoryIdxRef.current, len: paintHistoryRef.current.length });
  };

  const clearPaintCanvas = (bg: '#ffffff' | '#09090b' = paintBg) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    pushPaintHistory();
    flashNotice('Cleared Paint canvas');
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const handlePaintPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const pt = getCanvasPoint(e);

    if (paintTool === 'eyedropper') {
      const px = ctx.getImageData(Math.floor(pt.x), Math.floor(pt.y), 1, 1).data;
      setPaintColor(rgbToHex(px[0], px[1], px[2]));
      setPaintTool('brush');
      flashNotice('Sampled color');
      return;
    }

    if (paintTool === 'fill') {
      if (floodFillCanvas(ctx, pt.x, pt.y, paintColor)) {
        pushPaintHistory();
      }
      return;
    }

    if (paintTool === 'text') {
      setTextDraftPos(pt);
      setTextDraftValue('');
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    paintStartRef.current = pt;
    paintSnapshotRef.current = ctx.getImageData(0, 0, canvas.width, canvas.height);

    if (paintTool === 'brush' || paintTool === 'eraser') {
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = brushSize;
      ctx.strokeStyle = paintTool === 'eraser' ? paintBg : paintColor;
      ctx.lineTo(pt.x + 0.01, pt.y + 0.01);
      ctx.stroke();
    }
  };

  const handlePaintPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const start = paintStartRef.current;
    if (!canvas || !ctx || !start) return;

    const pt = getCanvasPoint(e);

    if (paintTool === 'brush' || paintTool === 'eraser') {
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      return;
    }

    if (paintSnapshotRef.current) {
      ctx.putImageData(paintSnapshotRef.current, 0, 0);
    }

    ctx.lineWidth = brushSize;
    ctx.strokeStyle = paintColor;
    ctx.fillStyle = paintColor;
    ctx.lineCap = 'round';

    if (paintTool === 'line') {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    } else if (paintTool === 'rect') {
      const x = Math.min(start.x, pt.x);
      const y = Math.min(start.y, pt.y);
      const w = Math.abs(pt.x - start.x);
      const h = Math.abs(pt.y - start.y);
      if (shapeFilled) ctx.fillRect(x, y, w, h);
      else ctx.strokeRect(x, y, w, h);
    } else if (paintTool === 'circle') {
      const rx = Math.abs(pt.x - start.x) / 2;
      const ry = Math.abs(pt.y - start.y) / 2;
      const cx = (start.x + pt.x) / 2;
      const cy = (start.y + pt.y) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      if (shapeFilled) ctx.fill();
      else ctx.stroke();
    }
  };

  const handlePaintPointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    paintSnapshotRef.current = null;
    paintStartRef.current = null;
    pushPaintHistory();
  };

  const commitCanvasText = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx && textDraftPos && textDraftValue.trim()) {
      ctx.fillStyle = paintColor;
      ctx.font = `600 ${Math.max(14, brushSize * 3)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(textDraftValue.trim(), textDraftPos.x, textDraftPos.y);
      pushPaintHistory();
    }
    setTextDraftPos(null);
    setTextDraftValue('');
  };

  const getPaintDataUrl = (): string | null => {
    return canvasRef.current ? canvasRef.current.toDataURL('image/png') : null;
  };

  const savePaintToFiles = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const cleanName = (paintFilename.trim() || 'Untitled').replace(/\.png$/i, '') + '.png';
      void Promise.resolve(
        onSaveToFiles({
          name: cleanName,
          kind: 'image',
          mimeType: 'image/png',
          blob,
        })
      ).then(() => flashNotice(`Saved ${cleanName} to Files`));
    }, 'image/png');
  };

  const downloadPaintPng = () => {
    const url = getPaintDataUrl();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = (paintFilename.trim() || 'Untitled').replace(/\.png$/i, '') + '.png';
    a.click();
  };

  // ==========================================================================
  // 2. MS WORD STATE
  // ==========================================================================
  const wordEditorRef = useRef<HTMLDivElement | null>(null);
  const [docTitle, setDocTitle] = useState('Document1.html');
  const [wordFont, setWordFont] = useState('Plus Jakarta Sans, sans-serif');
  const [wordColor, setWordColor] = useState('#18181b');
  const [wordStats, setWordStats] = useState({ words: 0, chars: 0 });
  const [wordIsEmpty, setWordIsEmpty] = useState(true);

  const updateWordStats = useCallback(() => {
    const el = wordEditorRef.current;
    if (!el) return;
    const text = (el.innerText || '').trim();
    const words = text ? text.split(/\s+/).length : 0;
    const hasMedia = Boolean(el.querySelector('img, table'));
    setWordStats({ words, chars: text.length });
    setWordIsEmpty(!text && !hasMedia);
  }, []);

  const clearWordDocument = () => {
    const el = wordEditorRef.current;
    if (el) el.replaceChildren();
    setWordStats({ words: 0, chars: 0 });
    setWordIsEmpty(true);
    flashNotice('Cleared Word page');
  };

  const execWordCmd = (cmd: string, value?: string) => {
    wordEditorRef.current?.focus();
    document.execCommand(cmd, false, value);
    updateWordStats();
  };

  const insertPaintIntoWord = () => {
    const dataUrl = getPaintDataUrl();
    if (!dataUrl) {
      flashNotice('Open Paint tab first to initialize canvas');
      return;
    }
    setActiveTab('word');
    window.setTimeout(() => {
      const editor = wordEditorRef.current;
      if (!editor) return;
      const wrapper = document.createElement('p');
      wrapper.style.margin = '12px 0';
      const img = document.createElement('img');
      img.src = dataUrl;
      img.alt = 'Paint Illustration';
      img.style.maxWidth = '100%';
      img.style.border = '1px solid #d4d4d8';
      img.style.borderRadius = '2px';
      wrapper.appendChild(img);
      editor.appendChild(wrapper);
      updateWordStats();
      flashNotice('Inserted Paint artwork into Word');
    }, 30);
  };

  // ==========================================================================
  // 3. MS POWERPOINT STATE
  // ==========================================================================
  const [deckTitle, setDeckTitle] = useState('Presentation1.json');
  const [slides, setSlides] = useState<SlideItem[]>([
    {
      id: 'slide-1',
      title: '',
      subtitle: '',
      bullets: [],
      rightColumn: '',
      theme: 'dark-studio',
      layout: 'title-bullets',
    },
  ]);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [presenting, setPresenting] = useState(false);

  const activeSlide = slides[activeSlideIdx] ?? slides[0];

  const updateActiveSlide = (patch: Partial<SlideItem>) => {
    setSlides((prev) =>
      prev.map((s, idx) => (idx === activeSlideIdx ? { ...s, ...patch } : s))
    );
  };

  const addSlide = () => {
    const newSlide: SlideItem = {
      id: `slide-${Date.now()}`,
      title: '',
      subtitle: '',
      bullets: [],
      rightColumn: '',
      theme: activeSlide.theme,
      layout: 'title-bullets',
    };
    setSlides((prev) => [...prev, newSlide]);
    setActiveSlideIdx(slides.length);
  };

  const duplicateSlide = () => {
    const copy: SlideItem = {
      ...activeSlide,
      id: `slide-${Date.now()}`,
      title: activeSlide.title ? `${activeSlide.title} (Copy)` : '',
      bullets: [...activeSlide.bullets],
    };
    const next = [...slides];
    next.splice(activeSlideIdx + 1, 0, copy);
    setSlides(next);
    setActiveSlideIdx(activeSlideIdx + 1);
  };

  const clearActiveSlide = () => {
    updateActiveSlide({
      title: '',
      subtitle: '',
      bullets: [],
      rightColumn: '',
      imageDataUrl: undefined,
      tableRows: undefined,
    });
    flashNotice(`Cleared Slide ${activeSlideIdx + 1}`);
  };

  const deleteSlide = () => {
    if (slides.length <= 1) return;
    const next = slides.filter((_, idx) => idx !== activeSlideIdx);
    setSlides(next);
    setActiveSlideIdx(Math.max(0, Math.min(activeSlideIdx, next.length - 1)));
  };

  const moveSlide = (dir: -1 | 1) => {
    const target = activeSlideIdx + dir;
    if (target < 0 || target >= slides.length) return;
    const next = [...slides];
    const [item] = next.splice(activeSlideIdx, 1);
    next.splice(target, 0, item);
    setSlides(next);
    setActiveSlideIdx(target);
  };

  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPresenting(false);
      else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveSlideIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presenting, slides.length]);

  const insertPaintIntoSlide = () => {
    const dataUrl = getPaintDataUrl();
    if (!dataUrl) {
      flashNotice('Open Paint tab first to initialize canvas');
      return;
    }
    updateActiveSlide({ imageDataUrl: dataUrl });
    setActiveTab('powerpoint');
    flashNotice(`Added Paint artwork to ${activeSlide.title ? `"${activeSlide.title}"` : `Slide ${activeSlideIdx + 1}`}`);
  };

  // ==========================================================================
  // 4. MS EXCEL STATE
  // ==========================================================================
  const [sheetName, setSheetName] = useState('Sheet1.csv');
  const [excelCols, setExcelCols] = useState(8);
  const [excelRows, setExcelRows] = useState(18);
  const [cells, setCells] = useState<Record<string, SpreadsheetCell>>({});
  const [selectedCell, setSelectedCell] = useState('A1');
  const [editingCell, setEditingCell] = useState<string | null>(null);
  const [showExcelChart, setShowExcelChart] = useState(false);

  const computedGrid = useMemo(() => {
    const result: Record<string, { val: FormulaVal; display: string }> = {};
    for (let r = 0; r < excelRows; r++) {
      for (let c = 0; c < excelCols; c++) {
        const k = cellKey(c, r);
        const cell = cells[k];
        if (!cell || cell.raw === '') {
          result[k] = { val: '', display: '' };
        } else {
          const val = evaluateFormula(cell.raw, cells, new Set([k]));
          result[k] = { val, display: formatDisplayValue(val, cell.fmt) };
        }
      }
    }
    return result;
  }, [cells, excelCols, excelRows]);

  const setCellRaw = (key: string, raw: string) => {
    setCells((prev) => ({
      ...prev,
      [key]: { ...prev[key], raw },
    }));
  };

  const updateSelectedCellFmt = (patch: Partial<CellFormat>) => {
    setCells((prev) => {
      const existing = prev[selectedCell] ?? { raw: '' };
      return {
        ...prev,
        [selectedCell]: {
          ...existing,
          fmt: { ...existing.fmt, ...patch },
        },
      };
    });
  };

  const chartSeries = useMemo(() => {
    const items: Array<{ label: string; value: number }> = [];
    for (let r = 1; r < Math.min(excelRows, 10); r++) {
      const lbl = computedGrid[cellKey(0, r)]?.display || `R${r + 1}`;
      const v1 = computedGrid[cellKey(1, r)]?.val;
      if (lbl.toLowerCase() === 'total') continue;
      if (typeof v1 === 'number' && Number.isFinite(v1)) {
        items.push({ label: lbl.slice(0, 10), value: v1 });
      }
    }
    const maxVal = Math.max(1, ...items.map((i) => Math.abs(i.value)));
    return { items, maxVal };
  }, [computedGrid, excelRows]);

  const extractNonEmptyTable = (): string[][] => {
    let maxR = 0;
    let maxC = 0;
    for (let r = 0; r < excelRows; r++) {
      for (let c = 0; c < excelCols; c++) {
        const disp = computedGrid[cellKey(c, r)]?.display;
        if (disp) {
          maxR = Math.max(maxR, r);
          maxC = Math.max(maxC, c);
        }
      }
    }
    const rows: string[][] = [];
    for (let r = 0; r <= Math.min(maxR, 12); r++) {
      const rowVals: string[] = [];
      for (let c = 0; c <= Math.min(maxC, 8); c++) {
        rowVals.push(computedGrid[cellKey(c, r)]?.display ?? '');
      }
      rows.push(rowVals);
    }
    return rows;
  };

  const insertExcelIntoWord = () => {
    const rows = extractNonEmptyTable();
    setActiveTab('word');
    window.setTimeout(() => {
      const editor = wordEditorRef.current;
      if (!editor) return;
      const tbl = document.createElement('table');
      tbl.style.width = '100%';
      tbl.style.borderCollapse = 'collapse';
      tbl.style.margin = '12px 0';
      tbl.style.fontSize = '12px';

      rows.forEach((rowVals, rIdx) => {
        const tr = document.createElement('tr');
        rowVals.forEach((val) => {
          const cellEl = document.createElement(rIdx === 0 ? 'th' : 'td');
          cellEl.textContent = val;
          cellEl.style.border = '1px solid #d4d4d8';
          cellEl.style.padding = '5px 8px';
          cellEl.style.textAlign = 'left';
          if (rIdx === 0) {
            cellEl.style.backgroundColor = '#f4f4f5';
            cellEl.style.fontWeight = '700';
          }
          tr.appendChild(cellEl);
        });
        tbl.appendChild(tr);
      });
      editor.appendChild(tbl);
      updateWordStats();
      flashNotice('Inserted Excel table into Word');
    }, 30);
  };

  const insertExcelIntoSlide = () => {
    const rows = extractNonEmptyTable().slice(0, 7);
    updateActiveSlide({ tableRows: rows });
    setActiveTab('powerpoint');
    flashNotice(`Added Excel table to ${activeSlide.title ? `"${activeSlide.title}"` : `Slide ${activeSlideIdx + 1}`}`);
  };

  const buildCsvString = (): string => {
    const rows = extractNonEmptyTable();
    return rows
      .map((row) =>
        row
          .map((cell) => {
            const escaped = cell.replace(/"/g, '""');
            return /[",\n]/.test(escaped) ? `"${escaped}"` : escaped;
          })
          .join(',')
      )
      .join('\n');
  };

  const saveWordToFiles = () => {
    const text = wordEditorRef.current?.innerText ?? '';
    const html = wordEditorRef.current?.innerHTML ?? '';
    const hasRichNodes = Boolean(wordEditorRef.current?.querySelector('img, table'));
    const cleanName = (docTitle.trim() || 'Document').replace(/\.(html|txt)$/i, '') + '.html';
    const doc = `<!doctype html><html><head><meta charset="utf-8"><title>${cleanName.replace(
      /[<>&"]/g,
      ''
    )}</title></head><body style="font-family:sans-serif;max-width:760px;margin:32px auto;line-height:1.6;">${html}</body></html>`;
    void Promise.resolve(
      onSaveToFiles({
        name: cleanName,
        kind: 'text',
        mimeType: 'text/html',
        content: text.trim() || hasRichNodes ? doc : '',
      })
    ).then(() => flashNotice(`Saved ${cleanName} to Files`));
  };

  const downloadWordFile = () => {
    const html = wordEditorRef.current?.innerHTML ?? '';
    const cleanName = (docTitle.trim() || 'Document').replace(/\.(html|doc)$/i, '') + '.html';
    const doc = `<!doctype html><html><head><meta charset="utf-8"><title>${cleanName.replace(
      /[<>&"]/g,
      ''
    )}</title></head><body style="font-family:sans-serif;max-width:760px;margin:32px auto;line-height:1.6;">${html}</body></html>`;
    const blob = new Blob([doc], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cleanName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const saveDeckToFiles = () => {
    const cleanName = (deckTitle.trim() || 'Presentation').replace(/\.(json|html)$/i, '') + '.json';
    void Promise.resolve(
      onSaveToFiles({
        name: cleanName,
        kind: 'text',
        mimeType: 'application/json',
        content: JSON.stringify({ title: cleanName, slides }, null, 2),
      })
    ).then(() => flashNotice(`Saved ${cleanName} to Files`));
  };

  const saveExcelToFiles = () => {
    const cleanName = (sheetName.trim() || 'Spreadsheet').replace(/\.csv$/i, '') + '.csv';
    void Promise.resolve(
      onSaveToFiles({
        name: cleanName,
        kind: 'text',
        mimeType: 'text/csv',
        content: buildCsvString(),
      })
    ).then(() => flashNotice(`Saved ${cleanName} to Files`));
  };

  const downloadExcelCsv = () => {
    const cleanName = (sheetName.trim() || 'Spreadsheet').replace(/\.csv$/i, '') + '.csv';
    const blob = new Blob([buildCsvString()], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cleanName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const selectedCellObj = cells[selectedCell] ?? { raw: '' };

  return (
    <div className="h-full flex flex-col bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 select-none relative overflow-hidden">
      {/* Top Suite Switcher Bar */}
      <div className="h-11 px-3 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-1.5 min-w-max">
          <div className="flex items-center gap-1.5 mr-1.5 pr-2.5 border-r border-zinc-200 dark:border-zinc-800 shrink-0">
            <div className="w-6 h-6 bg-amber-500 text-zinc-950 rounded-[2px] flex items-center justify-center">
              <Layers size={14} />
            </div>
            <span className="text-xs font-bold tracking-tight hidden @sm:inline whitespace-nowrap">
              Studio Suite
            </span>
          </div>

          {(
            [
              { id: 'paint', label: 'Paint', icon: Paintbrush, accent: 'bg-pink-600 text-white border-pink-500' },
              { id: 'word', label: 'Word', icon: FileText, accent: 'bg-blue-600 text-white border-blue-500' },
              { id: 'powerpoint', label: 'PowerPoint', icon: Presentation, accent: 'bg-orange-600 text-white border-orange-500' },
              { id: 'excel', label: 'Excel', icon: FileSpreadsheet, accent: 'bg-emerald-600 text-white border-emerald-500' },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`gpu-120 h-8 px-2.5 text-xs font-semibold rounded-[2px] border flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? tab.accent
                    : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 hover:border-amber-500'
                }`}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {notice && (
          <div className="px-2.5 py-1 bg-emerald-500/15 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-[11px] font-semibold rounded-[2px] flex items-center gap-1 whitespace-nowrap shrink-0">
            <Check size={12} />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* ==================================================================== */}
      {/* MODE 1: MS PAINT                                                     */}
      {/* ==================================================================== */}
      <div className={`flex-1 flex flex-col min-h-0 ${activeTab === 'paint' ? '' : 'hidden'}`}>
        {/* Paint Ribbon */}
        <div className="px-2.5 py-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900/70 flex flex-nowrap @md:flex-wrap items-center gap-2 overflow-x-auto shrink-0">
          <div className="flex items-center gap-0.5 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-0.5 rounded-[2px] shrink-0">
            {(
              [
                { id: 'brush', icon: Paintbrush, label: 'Brush' },
                { id: 'eraser', icon: Eraser, label: 'Eraser' },
                { id: 'fill', icon: PaintBucket, label: 'Fill Bucket' },
                { id: 'line', icon: Minus, label: 'Line' },
                { id: 'rect', icon: Square, label: 'Rectangle' },
                { id: 'circle', icon: Circle, label: 'Circle' },
                { id: 'text', icon: TypeIcon, label: 'Text' },
                { id: 'eyedropper', icon: Pipette, label: 'Color Picker' },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  title={t.label}
                  onClick={() => setPaintTool(t.id)}
                  className={`w-7 h-7 flex items-center justify-center rounded-[2px] cursor-pointer ${
                    paintTool === t.id
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                  }`}
                >
                  <Icon size={13} />
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 text-[11px] pr-2 border-r border-zinc-200 dark:border-zinc-800 shrink-0">
            <span className="text-zinc-500 font-mono tabular-nums whitespace-nowrap">Size {brushSize}px</span>
            <input
              type="range"
              min={1}
              max={32}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              className="w-16 accent-amber-500 cursor-pointer"
            />
          </div>

          {(paintTool === 'rect' || paintTool === 'circle') && (
            <button
              type="button"
              onClick={() => setShapeFilled((v) => !v)}
              className={`h-7 px-2 text-[11px] font-semibold border rounded-[2px] cursor-pointer whitespace-nowrap shrink-0 ${
                shapeFilled
                  ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                  : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950'
              }`}
            >
              {shapeFilled ? 'Filled Shape' : 'Outline'}
            </button>
          )}

          {/* Color Palette */}
          <div className="flex items-center gap-1 pr-2 border-r border-zinc-200 dark:border-zinc-800 shrink-0">
            {PAINT_SWATCHES.map((sw) => (
              <button
                key={sw}
                type="button"
                aria-label={`Color ${sw}`}
                onClick={() => {
                  setPaintColor(sw);
                  if (paintTool === 'eraser') setPaintTool('brush');
                }}
                style={{ backgroundColor: sw }}
                className={`w-4 h-4 rounded-[1px] border cursor-pointer shrink-0 ${
                  paintColor.toLowerCase() === sw
                    ? 'border-amber-500 ring-2 ring-amber-500 ring-offset-1 dark:ring-offset-zinc-900'
                    : 'border-zinc-400 dark:border-zinc-600'
                }`}
              />
            ))}
            <input
              type="color"
              value={paintColor}
              onChange={(e) => setPaintColor(e.target.value)}
              title="Custom Color"
              className="w-6 h-5 border border-zinc-400 dark:border-zinc-600 rounded-[1px] bg-transparent cursor-pointer shrink-0"
            />
          </div>

          <div className="flex items-center gap-1 ml-auto shrink-0">
            <button
              type="button"
              disabled={paintHistoryMeta.idx <= 0}
              onClick={undoPaint}
              title="Undo"
              className="h-7 px-2 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] disabled:opacity-40 cursor-pointer shrink-0"
            >
              <Undo2 size={13} />
            </button>
            <button
              type="button"
              disabled={paintHistoryMeta.idx >= paintHistoryMeta.len - 1}
              onClick={redoPaint}
              title="Redo"
              className="h-7 px-2 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] disabled:opacity-40 cursor-pointer shrink-0"
            >
              <Redo2 size={13} />
            </button>
            <button
              type="button"
              onClick={() => {
                const nextBg = paintBg === '#ffffff' ? '#09090b' : '#ffffff';
                setPaintBg(nextBg);
                clearPaintCanvas(nextBg);
              }}
              className="h-7 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] cursor-pointer whitespace-nowrap shrink-0"
            >
              {paintBg === '#ffffff' ? 'Dark Sheet' : 'White Sheet'}
            </button>
            <button
              type="button"
              onClick={() => clearPaintCanvas()}
              className="h-7 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:border-red-500 rounded-[2px] cursor-pointer whitespace-nowrap shrink-0"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={insertPaintIntoWord}
              className="h-7 px-2 text-[11px] font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-[2px] cursor-pointer whitespace-nowrap shrink-0"
            >
              + Word
            </button>
            <button
              type="button"
              onClick={insertPaintIntoSlide}
              className="h-7 px-2 text-[11px] font-semibold bg-orange-600 hover:bg-orange-500 text-white rounded-[2px] cursor-pointer whitespace-nowrap shrink-0"
            >
              + Slide
            </button>
            <input
              type="text"
              value={paintFilename}
              onChange={(e) => setPaintFilename(e.target.value)}
              className="h-7 w-28 px-2 text-[11px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] select-text shrink-0"
            />
            <button
              type="button"
              onClick={savePaintToFiles}
              className="gpu-120 h-7 px-2.5 text-[11px] font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Save size={12} />
              Save
            </button>
            <button
              type="button"
              onClick={downloadPaintPng}
              title="Download PNG"
              className="h-7 px-2 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] cursor-pointer shrink-0"
            >
              <Download size={12} />
            </button>
          </div>
        </div>

        {/* Paint Canvas Viewport */}
        <div className="flex-1 min-h-0 overflow-auto bg-zinc-200 dark:bg-zinc-950 p-2 @sm:p-3 flex items-center justify-center relative">
          <div className="relative shadow-xl border border-zinc-300 dark:border-zinc-700 bg-white max-w-full max-h-full flex items-center justify-center">
            <canvas
              ref={canvasRef}
              width={960}
              height={540}
              onPointerDown={handlePaintPointerDown}
              onPointerMove={handlePaintPointerMove}
              onPointerUp={handlePaintPointerUp}
              onPointerCancel={handlePaintPointerUp}
              className="block max-w-full max-h-full w-auto h-auto touch-none cursor-crosshair"
            />
            {textDraftPos && (
              <div
                style={{
                  left: `${(textDraftPos.x / 960) * 100}%`,
                  top: `${(textDraftPos.y / 540) * 100}%`,
                }}
                className="absolute z-10 flex items-center gap-1 bg-zinc-950/90 border border-amber-500 p-1 rounded-[2px]"
              >
                <input
                  type="text"
                  autoFocus
                  value={textDraftValue}
                  onChange={(e) => setTextDraftValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitCanvasText();
                    if (e.key === 'Escape') setTextDraftPos(null);
                  }}
                  placeholder="Type text..."
                  className="h-6 px-1.5 text-xs bg-zinc-900 text-white border border-zinc-700 rounded-[2px] focus:outline-none select-text"
                />
                <button
                  type="button"
                  onClick={commitCanvasText}
                  className="h-6 px-2 text-[11px] font-semibold bg-amber-500 text-zinc-950 rounded-[2px] cursor-pointer"
                >
                  Add
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* MODE 2: MS WORD                                                      */}
      {/* ==================================================================== */}
      <div className={`flex-1 flex flex-col min-h-0 ${activeTab === 'word' ? '' : 'hidden'}`}>
        {/* Word Ribbon */}
        <div className="px-2.5 py-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900/70 flex flex-nowrap @md:flex-wrap items-center gap-1.5 overflow-x-auto shrink-0">
          <select
            value={wordFont}
            onChange={(e) => {
              setWordFont(e.target.value);
              execWordCmd('fontName', e.target.value);
            }}
            className="h-7 px-1.5 text-[11px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] shrink-0"
          >
            <option value="Plus Jakarta Sans, sans-serif">Sans (Jakarta)</option>
            <option value="Georgia, serif">Serif (Editorial)</option>
            <option value="JetBrains Mono, monospace">Monospace</option>
          </select>

          <select
            defaultValue="P"
            onChange={(e) => execWordCmd('formatBlock', e.target.value)}
            className="h-7 px-1.5 text-[11px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] shrink-0"
          >
            <option value="P">Normal</option>
            <option value="H1">Heading 1</option>
            <option value="H2">Heading 2</option>
            <option value="H3">Heading 3</option>
            <option value="BLOCKQUOTE">Quote</option>
          </select>

          <div className="flex items-center gap-0.5 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-0.5 rounded-[2px] shrink-0">
            <button type="button" title="Bold" onClick={() => execWordCmd('bold')} className="w-7 h-6 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-[2px] cursor-pointer"><Bold size={13} /></button>
            <button type="button" title="Italic" onClick={() => execWordCmd('italic')} className="w-7 h-6 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-[2px] cursor-pointer"><Italic size={13} /></button>
            <button type="button" title="Underline" onClick={() => execWordCmd('underline')} className="w-7 h-6 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-[2px] cursor-pointer"><Underline size={13} /></button>
            <button type="button" title="Strikethrough" onClick={() => execWordCmd('strikeThrough')} className="w-7 h-6 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-[2px] cursor-pointer"><Strikethrough size={13} /></button>
          </div>

          <div className="flex items-center gap-0.5 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-0.5 rounded-[2px] shrink-0">
            <button type="button" title="Align Left" onClick={() => execWordCmd('justifyLeft')} className="w-7 h-6 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-[2px] cursor-pointer"><AlignLeft size={13} /></button>
            <button type="button" title="Align Center" onClick={() => execWordCmd('justifyCenter')} className="w-7 h-6 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-[2px] cursor-pointer"><AlignCenter size={13} /></button>
            <button type="button" title="Align Right" onClick={() => execWordCmd('justifyRight')} className="w-7 h-6 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-[2px] cursor-pointer"><AlignRight size={13} /></button>
          </div>

          <div className="flex items-center gap-0.5 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-0.5 rounded-[2px] shrink-0">
            <button type="button" title="Bullet List" onClick={() => execWordCmd('insertUnorderedList')} className="w-7 h-6 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-[2px] cursor-pointer"><List size={13} /></button>
            <button type="button" title="Numbered List" onClick={() => execWordCmd('insertOrderedList')} className="w-7 h-6 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-[2px] cursor-pointer"><ListOrdered size={13} /></button>
          </div>

          <label className="flex items-center gap-1 text-[11px] text-zinc-500 cursor-pointer shrink-0">
            <span>Ink</span>
            <input
              type="color"
              value={wordColor}
              onChange={(e) => {
                setWordColor(e.target.value);
                execWordCmd('foreColor', e.target.value);
              }}
              className="w-6 h-5 border border-zinc-300 dark:border-zinc-700 rounded-[1px] bg-transparent cursor-pointer"
            />
          </label>

          <button
            type="button"
            onClick={insertPaintIntoWord}
            className="h-7 px-2 text-[11px] font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:border-pink-500 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ImagePlus size={12} />
            <span>Insert Paint</span>
          </button>
          <button
            type="button"
            onClick={insertExcelIntoWord}
            className="h-7 px-2 text-[11px] font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:border-emerald-500 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Table size={12} />
            <span>Insert Excel Table</span>
          </button>

          <div className="flex items-center gap-1 ml-auto shrink-0">
            <button
              type="button"
              onClick={clearWordDocument}
              className="h-7 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:border-red-500 rounded-[2px] cursor-pointer whitespace-nowrap"
            >
              Clear
            </button>
            <input
              type="text"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              className="h-7 w-28 px-2 text-[11px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] select-text"
            />
            <button
              type="button"
              onClick={saveWordToFiles}
              className="gpu-120 h-7 px-2.5 text-[11px] font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Save size={12} />
              Save
            </button>
            <button
              type="button"
              onClick={downloadWordFile}
              title="Download HTML Document"
              className="h-7 px-2 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] cursor-pointer"
            >
              <Download size={12} />
            </button>
          </div>
        </div>

        {/* Word Paper Canvas */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-zinc-200 dark:bg-zinc-950 p-3 @sm:p-6 flex justify-center">
          <div className="w-full max-w-3xl min-h-[260px] @sm:min-h-[420px] bg-white text-zinc-900 border border-zinc-300 shadow-lg rounded-[2px] p-4 @sm:p-10 relative">
            {wordIsEmpty && (
              <div className="pointer-events-none absolute top-4 left-4 @sm:top-10 @sm:left-10 text-sm text-zinc-400 select-none">
                Start typing on your blank document...
              </div>
            )}
            <div
              ref={wordEditorRef}
              contentEditable
              suppressContentEditableWarning
              onInput={updateWordStats}
              className="min-h-[220px] @sm:min-h-[360px] outline-none text-sm leading-relaxed select-text relative [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_blockquote]:border-l-2 [&_blockquote]:border-amber-500 [&_blockquote]:pl-3 [&_blockquote]:text-zinc-600"
            />
          </div>
        </div>

        {/* Word Footer Status */}
        <div className="h-7 px-3 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-500 shrink-0">
          <span>Word Document · Rich Formatting</span>
          <span>
            {wordStats.words} words · {wordStats.chars} chars
          </span>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* MODE 3: MS POWERPOINT                                                */}
      {/* ==================================================================== */}
      <div className={`flex-1 flex flex-col min-h-0 ${activeTab === 'powerpoint' ? '' : 'hidden'}`}>
        {/* PowerPoint Ribbon */}
        <div className="px-2.5 py-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900/70 flex flex-nowrap @md:flex-wrap items-center gap-1.5 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={addSlide}
            className="gpu-120 h-7 px-2.5 text-[11px] font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus size={12} />
            New Slide
          </button>
          <button
            type="button"
            onClick={duplicateSlide}
            className="h-7 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Copy size={12} />
            Duplicate
          </button>
          <button
            type="button"
            disabled={slides.length <= 1}
            onClick={deleteSlide}
            title="Delete slide"
            className="h-7 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] disabled:opacity-40 cursor-pointer shrink-0"
          >
            <Trash2 size={12} />
          </button>

          <select
            value={activeSlide.layout}
            onChange={(e) => updateActiveSlide({ layout: e.target.value as SlideLayout })}
            className="h-7 px-1.5 text-[11px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] shrink-0"
          >
            <option value="title-bullets">Title + Bullets</option>
            <option value="two-column">Two Column</option>
            <option value="title-only">Hero Title</option>
          </select>

          <select
            value={activeSlide.theme}
            onChange={(e) => updateActiveSlide({ theme: e.target.value as SlideTheme })}
            className="h-7 px-1.5 text-[11px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] shrink-0"
          >
            {Object.entries(SLIDE_THEMES).map(([k, info]) => (
              <option key={k} value={k}>
                {info.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={insertPaintIntoSlide}
            className="h-7 px-2 text-[11px] font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:border-pink-500 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ImagePlus size={12} />
            <span>Insert Paint</span>
          </button>
          <button
            type="button"
            onClick={insertExcelIntoSlide}
            className="h-7 px-2 text-[11px] font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:border-emerald-500 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Table size={12} />
            <span>Insert Excel</span>
          </button>

          <div className="flex items-center gap-1 ml-auto shrink-0">
            <button
              type="button"
              onClick={clearActiveSlide}
              className="h-7 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:border-red-500 rounded-[2px] cursor-pointer whitespace-nowrap"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setPresenting(true)}
              className="gpu-120 h-7 px-2.5 text-[11px] font-semibold bg-orange-600 hover:bg-orange-500 text-white rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Play size={11} fill="currentColor" />
              Present
            </button>
            <input
              type="text"
              value={deckTitle}
              onChange={(e) => setDeckTitle(e.target.value)}
              className="h-7 w-28 px-2 text-[11px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] select-text"
            />
            <button
              type="button"
              onClick={saveDeckToFiles}
              className="gpu-120 h-7 px-2.5 text-[11px] font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Save size={12} />
              Save
            </button>
          </div>
        </div>

        {/* Slide Sorter + Editor */}
        <div className="flex-1 flex flex-col @md:flex-row min-h-0 overflow-y-auto @md:overflow-hidden">
          {/* Left Slide List */}
          <div className="@md:w-44 border-b @md:border-b-0 @md:border-r border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 p-2 flex @md:flex-col gap-2 overflow-x-auto @md:overflow-y-auto shrink-0 min-h-0">
            {slides.map((sl, idx) => {
              const t = SLIDE_THEMES[sl.theme];
              const isSel = idx === activeSlideIdx;
              return (
                <div key={sl.id} className="shrink-0 w-32 @md:w-full space-y-1">
                  <button
                    type="button"
                    onClick={() => setActiveSlideIdx(idx)}
                    className={`w-full aspect-video p-2 border rounded-[2px] text-left flex flex-col justify-between overflow-hidden cursor-pointer ${t.bgClass} ${
                      isSel ? 'ring-2 ring-amber-500 border-amber-500' : 'opacity-80 hover:opacity-100'
                    }`}
                  >
                    <div className={`text-[10px] font-bold truncate ${t.titleClass}`}>
                      {idx + 1}. {sl.title || 'Untitled'}
                    </div>
                    <div className="text-[9px] opacity-75 truncate">{sl.subtitle}</div>
                  </button>
                  {isSel && (
                    <div className="flex items-center justify-end gap-1">
                      <button type="button" onClick={() => moveSlide(-1)} disabled={idx === 0} aria-label="Move slide up" className="w-6 h-6 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 rounded-[2px] disabled:opacity-30 cursor-pointer"><ChevronUp size={12} /></button>
                      <button type="button" onClick={() => moveSlide(1)} disabled={idx === slides.length - 1} aria-label="Move slide down" className="w-6 h-6 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 rounded-[2px] disabled:opacity-30 cursor-pointer"><ChevronDown size={12} /></button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Center Slide Canvas */}
          <div className="flex-1 min-h-0 overflow-auto p-3 @sm:p-6 bg-zinc-200 dark:bg-zinc-950 flex items-center justify-center">
            <div
              className={`w-full max-w-3xl aspect-video border rounded-[2px] shadow-2xl p-4 @sm:p-8 flex flex-col gap-3 overflow-y-auto ${SLIDE_THEMES[activeSlide.theme].bgClass}`}
            >
              <div className="flex items-start justify-between gap-2">
                <input
                  type="text"
                  value={activeSlide.title}
                  onChange={(e) => updateActiveSlide({ title: e.target.value })}
                  placeholder="Slide Title"
                  className={`w-full bg-transparent text-lg @sm:text-2xl font-bold tracking-tight focus:outline-none border-b border-transparent focus:border-amber-500 select-text ${SLIDE_THEMES[activeSlide.theme].titleClass}`}
                />
                <span className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded-[2px] shrink-0 ${SLIDE_THEMES[activeSlide.theme].badgeClass}`}>
                  {activeSlideIdx + 1}/{slides.length}
                </span>
              </div>

              <input
                type="text"
                value={activeSlide.subtitle}
                onChange={(e) => updateActiveSlide({ subtitle: e.target.value })}
                placeholder="Subtitle"
                className="w-full bg-transparent text-xs @sm:text-sm opacity-80 focus:outline-none border-b border-transparent focus:border-amber-500 select-text"
              />

              {activeSlide.layout !== 'title-only' && (
                <div className={`grid gap-4 flex-1 mt-1 ${activeSlide.layout === 'two-column' || activeSlide.imageDataUrl || activeSlide.tableRows ? 'grid-cols-1 @sm:grid-cols-2' : 'grid-cols-1'}`}>
                  <div className="space-y-1.5">
                    {activeSlide.bullets.map((b, bIdx) => (
                      <div key={bIdx} className="flex items-center gap-1.5">
                        <span className="text-amber-500 font-bold">•</span>
                        <input
                          type="text"
                          value={b}
                          placeholder="Bullet point..."
                          onChange={(e) => {
                            const next = [...activeSlide.bullets];
                            next[bIdx] = e.target.value;
                            updateActiveSlide({ bullets: next });
                          }}
                          className={`flex-1 bg-transparent text-xs @sm:text-sm focus:outline-none border-b border-transparent focus:border-amber-500 select-text ${SLIDE_THEMES[activeSlide.theme].bodyClass}`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateActiveSlide({
                              bullets: activeSlide.bullets.filter((_, i) => i !== bIdx),
                            })
                          }
                          className="opacity-40 hover:opacity-100 cursor-pointer"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => updateActiveSlide({ bullets: [...activeSlide.bullets, ''] })}
                      className="text-[11px] font-semibold text-amber-500 hover:underline cursor-pointer pt-1"
                    >
                      + Add Bullet
                    </button>
                  </div>

                  {(activeSlide.layout === 'two-column' || activeSlide.imageDataUrl || activeSlide.tableRows) && (
                    <div className="space-y-2 flex flex-col">
                      {activeSlide.imageDataUrl && (
                        <div className="relative border border-zinc-700/60 rounded-[2px] overflow-hidden bg-black/20">
                          <img src={activeSlide.imageDataUrl} alt="Slide visual" className="w-full max-h-40 object-contain" />
                          <button
                            type="button"
                            onClick={() => updateActiveSlide({ imageDataUrl: undefined })}
                            title="Remove Paint visual"
                            className="absolute top-1 right-1 p-1 bg-black/70 text-white rounded-[2px] cursor-pointer"
                          >
                            <X size={10} />
                          </button>
                        </div>
                      )}
                      {activeSlide.tableRows && activeSlide.tableRows.length > 0 && (
                        <div className="relative border border-zinc-700/60 rounded-[2px] overflow-x-auto bg-black/20 p-1.5">
                          <button
                            type="button"
                            onClick={() => updateActiveSlide({ tableRows: undefined })}
                            title="Remove Excel table"
                            className="absolute top-1 right-1 p-0.5 bg-black/70 text-white rounded-[2px] cursor-pointer"
                          >
                            <X size={10} />
                          </button>
                          <table className="w-full text-[10px] border-collapse">
                            <tbody>
                              {activeSlide.tableRows.map((r, rI) => (
                                <tr key={rI}>
                                  {r.map((cell, cI) => (
                                    <td key={cI} className={`px-1.5 py-0.5 border border-zinc-500/30 ${rI === 0 ? 'font-bold bg-amber-500/20' : ''}`}>
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {activeSlide.layout === 'two-column' && (
                        <textarea
                          value={activeSlide.rightColumn}
                          onChange={(e) => updateActiveSlide({ rightColumn: e.target.value })}
                          placeholder="Notes or right-column content..."
                          rows={4}
                          className="w-full flex-1 bg-black/15 border border-zinc-500/30 rounded-[2px] p-2 text-xs focus:outline-none focus:border-amber-500 resize-none select-text"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Fullscreen Presentation Overlay */}
      {presenting && (
        <div className="absolute inset-0 z-50 bg-black flex flex-col items-center justify-center p-2.5 @sm:p-6 overflow-y-auto">
          <div className="w-full max-w-4xl max-h-[calc(100%-52px)] aspect-video border rounded-[2px] shadow-2xl p-4 @sm:p-10 flex flex-col gap-3 relative overflow-hidden">
            <div className={`absolute inset-0 p-5 @sm:p-12 flex flex-col gap-4 overflow-y-auto ${SLIDE_THEMES[activeSlide.theme].bgClass}`}>
              <div className={`text-xl @sm:text-4xl font-bold tracking-tight ${SLIDE_THEMES[activeSlide.theme].titleClass}`}>
                {activeSlide.title}
              </div>
              {activeSlide.subtitle && (
                <div className="text-xs @sm:text-lg opacity-80">{activeSlide.subtitle}</div>
              )}
              {activeSlide.layout !== 'title-only' && (
                <div className="grid grid-cols-1 @sm:grid-cols-2 gap-4 @sm:gap-6 flex-1 items-start mt-2">
                  <ul className="space-y-2 text-xs @sm:text-base">
                    {activeSlide.bullets.map((b, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="text-amber-500 font-bold">•</span>
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="space-y-3">
                    {activeSlide.imageDataUrl && (
                      <img src={activeSlide.imageDataUrl} alt="Slide" className="w-full max-h-56 object-contain border border-zinc-500/30 rounded-[2px]" />
                    )}
                    {activeSlide.tableRows && (
                      <table className="w-full text-xs border-collapse">
                        <tbody>
                          {activeSlide.tableRows.map((r, rI) => (
                            <tr key={rI}>
                              {r.map((c, cI) => (
                                <td key={cI} className={`px-2 py-1 border border-zinc-500/30 ${rI === 0 ? 'font-bold bg-amber-500/20' : ''}`}>
                                  {c}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {activeSlide.layout === 'two-column' && (
                      <div className="text-sm whitespace-pre-wrap opacity-90">{activeSlide.rightColumn}</div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              disabled={activeSlideIdx === 0}
              onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
              className="h-8 px-3 bg-zinc-900 border border-zinc-700 text-white text-xs rounded-[2px] flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft size={14} /> Prev
            </button>
            <span className="text-xs font-mono text-zinc-400 px-2">
              {activeSlideIdx + 1} / {slides.length}
            </span>
            <button
              type="button"
              disabled={activeSlideIdx === slides.length - 1}
              onClick={() => setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
              className="h-8 px-3 bg-zinc-900 border border-zinc-700 text-white text-xs rounded-[2px] flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              Next <ChevronRight size={14} />
            </button>
            <button
              type="button"
              onClick={() => setPresenting(false)}
              className="h-8 px-3 bg-amber-500 text-zinc-950 font-semibold text-xs rounded-[2px] ml-3 cursor-pointer"
            >
              Exit Show
            </button>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODE 4: MS EXCEL                                                     */}
      {/* ==================================================================== */}
      <div className={`flex-1 flex flex-col min-h-0 ${activeTab === 'excel' ? '' : 'hidden'}`}>
        {/* Excel Ribbon + Formula Bar */}
        <div className="px-2.5 py-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900/70 space-y-1.5 shrink-0">
          <div className="flex flex-nowrap @md:flex-wrap items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => updateSelectedCellFmt({ bold: !selectedCellObj.fmt?.bold })}
              className={`w-7 h-7 flex items-center justify-center border rounded-[2px] cursor-pointer shrink-0 ${
                selectedCellObj.fmt?.bold
                  ? 'border-amber-500 bg-amber-500 text-zinc-950'
                  : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950'
              }`}
            >
              <Bold size={13} />
            </button>
            <button
              type="button"
              onClick={() =>
                updateSelectedCellFmt({
                  numFmt: selectedCellObj.fmt?.numFmt === 'currency' ? 'auto' : 'currency',
                })
              }
              className={`h-7 px-2 text-xs font-mono font-bold border rounded-[2px] cursor-pointer shrink-0 ${
                selectedCellObj.fmt?.numFmt === 'currency'
                  ? 'border-amber-500 bg-amber-500/20 text-amber-500'
                  : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950'
              }`}
            >
              $
            </button>
            <button
              type="button"
              onClick={() =>
                updateSelectedCellFmt({
                  numFmt: selectedCellObj.fmt?.numFmt === 'percent' ? 'auto' : 'percent',
                })
              }
              className={`h-7 px-2 text-xs font-mono font-bold border rounded-[2px] cursor-pointer shrink-0 ${
                selectedCellObj.fmt?.numFmt === 'percent'
                  ? 'border-amber-500 bg-amber-500/20 text-amber-500'
                  : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950'
              }`}
            >
              %
            </button>

            <button
              type="button"
              onClick={() => setExcelRows((r) => Math.min(40, r + 4))}
              className="h-7 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] cursor-pointer whitespace-nowrap shrink-0"
            >
              + Rows
            </button>
            <button
              type="button"
              onClick={() => setExcelCols((c) => Math.min(18, c + 2))}
              className="h-7 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] cursor-pointer whitespace-nowrap shrink-0"
            >
              + Cols
            </button>
            <button
              type="button"
              onClick={() => setShowExcelChart((v) => !v)}
              className={`h-7 px-2 text-[11px] font-semibold border rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 ${
                showExcelChart
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-500'
                  : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950'
              }`}
            >
              <BarChart3 size={12} />
              Chart
            </button>

            <button
              type="button"
              onClick={insertExcelIntoWord}
              className="h-7 px-2 text-[11px] font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-[2px] cursor-pointer whitespace-nowrap shrink-0"
            >
              + Word
            </button>
            <button
              type="button"
              onClick={insertExcelIntoSlide}
              className="h-7 px-2 text-[11px] font-semibold bg-orange-600 hover:bg-orange-500 text-white rounded-[2px] cursor-pointer whitespace-nowrap shrink-0"
            >
              + Slide
            </button>

            <div className="flex items-center gap-1 ml-auto shrink-0">
              <button
                type="button"
                onClick={() => {
                  setCells({});
                  setSelectedCell('A1');
                  setEditingCell(null);
                  flashNotice('Cleared spreadsheet');
                }}
                className="h-7 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:border-red-500 rounded-[2px] cursor-pointer whitespace-nowrap"
              >
                Clear
              </button>
              <input
                type="text"
                value={sheetName}
                onChange={(e) => setSheetName(e.target.value)}
                className="h-7 w-28 px-2 text-[11px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] select-text"
              />
              <button
                type="button"
                onClick={saveExcelToFiles}
                className="gpu-120 h-7 px-2.5 text-[11px] font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Save size={12} />
                Save
              </button>
              <button
                type="button"
                onClick={downloadExcelCsv}
                title="Download CSV"
                className="h-7 px-2 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] cursor-pointer"
              >
                <Download size={12} />
              </button>
            </div>
          </div>

          {/* Formula Bar */}
          <div className="flex items-center gap-1.5">
            <span className="h-7 min-w-12 px-2 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] flex items-center justify-center text-xs font-mono tabular-nums font-bold text-amber-500">
              {selectedCell}
            </span>
            <span className="text-xs font-mono italic text-zinc-400 px-1">fx</span>
            <input
              type="text"
              value={selectedCellObj.raw}
              onChange={(e) => setCellRaw(selectedCell, e.target.value)}
              placeholder="Enter value or formula e.g. =SUM(B2:B5)"
              className="flex-1 h-7 px-2 text-xs font-mono border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500 select-text"
            />
          </div>
        </div>

        {/* Spreadsheet Grid + Optional Live Chart */}
        <div className="flex-1 flex flex-col @lg:flex-row min-h-0 overflow-y-auto @lg:overflow-hidden">
          <div className="flex-1 min-h-[180px] @lg:min-h-0 overflow-auto bg-white dark:bg-zinc-950">
            <table className="border-collapse text-xs font-mono tabular-nums w-max min-w-full">
              <thead className="sticky top-0 z-10 bg-zinc-100 dark:bg-zinc-900">
                <tr>
                  <th className="w-10 h-6 border border-zinc-300 dark:border-zinc-800 text-[10px] text-zinc-500" />
                  {Array.from({ length: excelCols }).map((_, c) => (
                    <th
                      key={c}
                      className="min-w-24 h-6 px-2 border border-zinc-300 dark:border-zinc-800 text-[11px] font-semibold text-zinc-600 dark:text-zinc-400"
                    >
                      {colIndexToLabel(c)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: excelRows }).map((_, r) => (
                  <tr key={r}>
                    <td className="sticky left-0 bg-zinc-100 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 text-center text-[10px] text-zinc-500 font-semibold">
                      {r + 1}
                    </td>
                    {Array.from({ length: excelCols }).map((_, c) => {
                      const k = cellKey(c, r);
                      const cell = cells[k];
                      const computed = computedGrid[k];
                      const isSel = selectedCell === k;
                      const isEdit = editingCell === k;
                      return (
                        <td
                          key={k}
                          onClick={() => setSelectedCell(k)}
                          onDoubleClick={() => setEditingCell(k)}
                          style={
                            cell?.fmt?.bg
                              ? { backgroundColor: cell.fmt.bg, color: '#fafafa' }
                              : undefined
                          }
                          className={`min-w-24 max-w-44 h-7 px-1.5 border border-zinc-200 dark:border-zinc-800 cursor-cell relative ${
                            isSel ? 'outline-2 outline-amber-500 -outline-offset-2 z-[2]' : ''
                          } ${cell?.fmt?.bold ? 'font-bold' : ''}`}
                        >
                          {isEdit ? (
                            <input
                              type="text"
                              autoFocus
                              value={cell?.raw ?? ''}
                              onChange={(e) => setCellRaw(k, e.target.value)}
                              onBlur={() => setEditingCell(null)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === 'Escape') {
                                  setEditingCell(null);
                                }
                              }}
                              className="w-full h-full bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-none select-text"
                            />
                          ) : (
                            <div
                              className={`truncate ${
                                cell?.fmt?.align === 'right'
                                  ? 'text-right'
                                  : cell?.fmt?.align === 'center'
                                    ? 'text-center'
                                    : 'text-left'
                              }`}
                            >
                              {computed?.display ?? ''}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {showExcelChart && (
            <div className="@lg:w-64 border-t @lg:border-t-0 @lg:border-l border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 p-3 flex flex-col gap-2.5 shrink-0">
              <div className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 flex items-center justify-between">
                <span>Live Column B Chart</span>
                <Maximize2 size={11} className="text-zinc-400" />
              </div>
              {chartSeries.items.length > 0 ? (
                <>
                  <div className="flex-1 flex items-end gap-2 min-h-32 pt-4 pb-1 border-b border-zinc-300 dark:border-zinc-700">
                    {chartSeries.items.map((item, idx) => {
                      const pct = Math.max(6, Math.round((Math.abs(item.value) / chartSeries.maxVal) * 100));
                      const shortVal =
                        Math.abs(item.value) >= 1000
                          ? `${Math.round(item.value / 1000)}k`
                          : String(Math.round(item.value * 100) / 100);
                      return (
                        <div key={idx} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                          <span className="text-[9px] font-mono tabular-nums text-zinc-500 truncate max-w-full">
                            {shortVal}
                          </span>
                          <div
                            style={{ height: `${pct}%` }}
                            className="w-full bg-emerald-500 hover:bg-amber-500 transition-colors rounded-t-[1px]"
                            title={`${item.label}: ${item.value}`}
                          />
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between gap-1 text-[9px] font-mono text-zinc-500">
                    {chartSeries.items.map((item, idx) => (
                      <span key={idx} className="flex-1 text-center truncate">
                        {item.label}
                      </span>
                    ))}
                  </div>
                </>
              ) : (
                <div className="flex-1 min-h-28 flex items-center justify-center text-center text-[11px] text-zinc-500 border border-dashed border-zinc-300 dark:border-zinc-700 rounded-[2px] p-3">
                  Enter labels in Column A and numeric values in Column B (starting row 2) to plot a live chart.
                </div>
              )}
              <div className="text-[10px] text-zinc-500 leading-snug pt-1">
                Supports `=SUM`, `=AVERAGE`, `=MIN`, `=MAX`, `=COUNT`, `=IF`, and arithmetic. Double-click any cell to edit.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
