import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Eraser,
  Eye,
  FlipHorizontal2,
  FlipVertical2,
  Loader2,
  PenTool,
  Redo2,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { VirtualFileItem } from '../../types/os';

type EditorTab = 'reframe' | 'adjust' | 'filters' | 'retouch';
type AspectPreset = 'free' | '1:1' | '4:3' | '16:9' | '9:16' | '3:4';
type FilterId = 'original' | 'vivid' | 'warm' | 'cool' | 'noir' | 'chrome' | 'dramatic';
type RetouchTool = 'erase' | 'draw';

interface CropRect {
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
}

interface Adjustments {
  exposure: number; // -100..100
  brightness: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  warmth: number; // -100..100
  sharpness: number; // 0..100
  vignette: number; // 0..100
}

const DEFAULT_ADJUSTMENTS: Adjustments = {
  exposure: 0,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  sharpness: 0,
  vignette: 0,
};

const FILTER_PRESETS: Array<{ id: FilterId; label: string; cssPreview: string }> = [
  { id: 'original', label: 'Original', cssPreview: 'none' },
  { id: 'vivid', label: 'Vivid', cssPreview: 'saturate(1.42) contrast(1.08)' },
  { id: 'warm', label: 'Warm', cssPreview: 'sepia(0.24) saturate(1.2) brightness(1.03)' },
  { id: 'cool', label: 'Cool', cssPreview: 'hue-rotate(10deg) saturate(0.92) contrast(1.06)' },
  { id: 'noir', label: 'Noir', cssPreview: 'grayscale(1) contrast(1.28) brightness(0.98)' },
  { id: 'chrome', label: 'Chrome', cssPreview: 'contrast(1.22) saturate(1.18)' },
  { id: 'dramatic', label: 'Dramatic', cssPreview: 'contrast(1.36) saturate(0.84) brightness(0.92)' },
];

const MARKUP_COLORS = ['#f59e0b', '#ef4444', '#10b981', '#38bdf8', '#ffffff', '#18181b'];

interface GalleryPhotoEditorProps {
  item: VirtualFileItem;
  onCancel: () => void;
  onSaveResult: (blob: Blob, mode: 'overwrite' | 'copy') => Promise<void>;
}

/**
 * Local inward-interpolation heal/erase pass over circular masked region in ImageData.
 * Samples clean boundary ring pixels around the brushed stroke and fills inward smoothly
 * with directional weighting and micro-grain so blemishes/objects blend naturally.
 */
function healCircleOnCanvas(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number
) {
  const r = Math.max(4, Math.round(radius));
  const pad = Math.max(6, Math.round(r * 0.65));
  const x0 = Math.max(0, Math.floor(cx - r - pad));
  const y0 = Math.max(0, Math.floor(cy - r - pad));
  const x1 = Math.min(ctx.canvas.width - 1, Math.ceil(cx + r + pad));
  const y1 = Math.min(ctx.canvas.height - 1, Math.ceil(cy + r + pad));
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (w <= 2 || h <= 2) return;

  const imgData = ctx.getImageData(x0, y0, w, h);
  const src = new Uint8ClampedArray(imgData.data);
  const dst = imgData.data;

  // Gather perimeter ring samples strictly outside radius r
  const ringSamples: Array<{ rx: number; ry: number; r: number; g: number; b: number }> = [];
  const innerR2 = r * r;
  const outerR2 = (r + pad) * (r + pad);
  const step = Math.max(1, Math.floor(r / 12));

  for (let py = 0; py < h; py += step) {
    const dy = y0 + py - cy;
    for (let px = 0; px < w; px += step) {
      const dx = x0 + px - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 >= innerR2 && d2 <= outerR2) {
        const idx = (py * w + px) * 4;
        ringSamples.push({
          rx: x0 + px,
          ry: y0 + py,
          r: src[idx],
          g: src[idx + 1],
          b: src[idx + 2],
        });
      }
    }
  }

  if (ringSamples.length === 0) return;

  for (let py = 0; py < h; py++) {
    const wy = y0 + py;
    const dy = wy - cy;
    for (let px = 0; px < w; px++) {
      const wx = x0 + px;
      const dx = wx - cx;
      const dist = Math.hypot(dx, dy);
      if (dist > r) continue;

      let sumW = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;

      for (let s = 0; s < ringSamples.length; s++) {
        const samp = ringSamples[s];
        const sdx = wx - samp.rx;
        const sdy = wy - samp.ry;
        const sd2 = sdx * sdx + sdy * sdy + 1.5;
        const weight = 1 / (sd2 * Math.sqrt(sd2));
        sumW += weight;
        sumR += samp.r * weight;
        sumG += samp.g * weight;
        sumB += samp.b * weight;
      }

      if (sumW > 0) {
        const idx = (py * w + px) * 4;
        // Feathered edge blend near circumference
        const edgeRatio = dist / r;
        const alpha = edgeRatio > 0.7 ? Math.max(0, (1 - edgeRatio) / 0.3) : 1;
        const jitter = ((wx * 73856093) ^ (wy * 19349663)) % 5 - 2;
        const nr = Math.max(0, Math.min(255, sumR / sumW + jitter));
        const ng = Math.max(0, Math.min(255, sumG / sumW + jitter));
        const nb = Math.max(0, Math.min(255, sumB / sumW + jitter));
        dst[idx] = Math.round(src[idx] * (1 - alpha) + nr * alpha);
        dst[idx + 1] = Math.round(src[idx + 1] * (1 - alpha) + ng * alpha);
        dst[idx + 2] = Math.round(src[idx + 2] * (1 - alpha) + nb * alpha);
      }
    }
  }

  ctx.putImageData(imgData, x0, y0);
}

function buildFilterString(adj: Adjustments, filterId: FilterId): string {
  let exp = 1 + adj.exposure * 0.0065;
  let bri = 1 + adj.brightness * 0.0065;
  let con = 1 + adj.contrast * 0.0075;
  let sat = 1 + adj.saturation * 0.01;
  let sepia = adj.warmth > 0 ? adj.warmth * 0.004 : 0;
  let hue = adj.warmth < 0 ? adj.warmth * 0.25 : 0;
  let gray = 0;

  switch (filterId) {
    case 'vivid':
      sat *= 1.38;
      con *= 1.08;
      break;
    case 'warm':
      sepia = Math.min(1, sepia + 0.24);
      sat *= 1.18;
      bri *= 1.03;
      break;
    case 'cool':
      hue += 10;
      sat *= 0.92;
      con *= 1.06;
      break;
    case 'noir':
      gray = 1;
      con *= 1.28;
      bri *= 0.98;
      break;
    case 'chrome':
      con *= 1.22;
      sat *= 1.16;
      break;
    case 'dramatic':
      con *= 1.36;
      sat *= 0.82;
      bri *= 0.92;
      break;
    default:
      break;
  }

  return [
    `brightness(${(exp * bri).toFixed(3)})`,
    `contrast(${con.toFixed(3)})`,
    `saturate(${Math.max(0, sat).toFixed(3)})`,
    sepia > 0 ? `sepia(${sepia.toFixed(3)})` : '',
    hue !== 0 ? `hue-rotate(${hue.toFixed(1)}deg)` : '',
    gray > 0 ? `grayscale(${gray})` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function applySharpenConvolution(ctx: CanvasRenderingContext2D, strength0to100: number) {
  if (strength0to100 <= 2) return;
  const amount = (strength0to100 / 100) * 0.85;
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  if (w < 3 || h < 3) return;
  const imgData = ctx.getImageData(0, 0, w, h);
  const src = new Uint8ClampedArray(imgData.data);
  const dst = imgData.data;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = src[idx + c];
        const neighbors =
          src[((y - 1) * w + x) * 4 + c] +
          src[((y + 1) * w + x) * 4 + c] +
          src[(y * w + (x - 1)) * 4 + c] +
          src[(y * w + (x + 1)) * 4 + c];
        const sharpened = center + amount * (4 * center - neighbors);
        dst[idx + c] = Math.max(0, Math.min(255, sharpened));
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

export function GalleryPhotoEditor({ item, onCancel, onSaveResult }: GalleryPhotoEditorProps) {
  const [tab, setTab] = useState<EditorTab>('reframe');
  const [loadingImg, setLoadingImg] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [comparingOriginal, setComparingOriginal] = useState(false);

  // Transform / Reframe state
  const [rotation90, setRotation90] = useState<0 | 90 | 180 | 270>(0);
  const [straighten, setStraighten] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [aspectPreset, setAspectPreset] = useState<AspectPreset>('free');
  const [crop, setCrop] = useState<CropRect>({ x: 0, y: 0, w: 1, h: 1 });

  // Adjustments & Filter state
  const [adjustments, setAdjustments] = useState<Adjustments>(DEFAULT_ADJUSTMENTS);
  const [activeFilter, setActiveFilter] = useState<FilterId>('original');

  // Retouch / Erase & Draw state
  const [retouchTool, setRetouchTool] = useState<RetouchTool>('erase');
  const [brushSize, setBrushSize] = useState(22);
  const [markupColor, setMarkupColor] = useState('#f59e0b');
  const [retouchRevision, setRetouchRevision] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const historyIndexRef = useRef(-1);
  const isDrawingRef = useRef(false);
  const lastDrawPtRef = useRef<{ x: number; y: number } | null>(null);
  const cropDragRef = useRef<{
    mode: 'move' | 'tl' | 'tr' | 'bl' | 'br';
    startX: number;
    startY: number;
    startCrop: CropRect;
  } | null>(null);

  const pushHistorySnapshot = useCallback(() => {
    const base = baseCanvasRef.current;
    if (!base) return;
    const ctx = base.getContext('2d');
    if (!ctx) return;
    const snap = ctx.getImageData(0, 0, base.width, base.height);
    const trimmed = historyRef.current.slice(0, historyIndexRef.current + 1);
    trimmed.push(snap);
    if (trimmed.length > 20) trimmed.shift();
    historyRef.current = trimmed;
    historyIndexRef.current = trimmed.length - 1;
    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(false);
    setRetouchRevision((r) => r + 1);
  }, []);

  const handleUndo = useCallback(() => {
    if (historyIndexRef.current <= 0 || !baseCanvasRef.current) return;
    const ctx = baseCanvasRef.current.getContext('2d');
    if (!ctx) return;
    historyIndexRef.current -= 1;
    ctx.putImageData(historyRef.current[historyIndexRef.current], 0, 0);
    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
    setRetouchRevision((r) => r + 1);
  }, []);

  const handleRedo = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1 || !baseCanvasRef.current) return;
    const ctx = baseCanvasRef.current.getContext('2d');
    if (!ctx) return;
    historyIndexRef.current += 1;
    ctx.putImageData(historyRef.current[historyIndexRef.current], 0, 0);
    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
    setRetouchRevision((r) => r + 1);
  }, []);

  // Load image into working offscreen canvas
  useEffect(() => {
    if (!item.imageUrl) {
      setLoadError('Image URL is unavailable.');
      setLoadingImg(false);
      return;
    }
    let cancelled = false;
    setLoadingImg(true);
    setLoadError(null);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      const w = img.naturalWidth || 1280;
      const h = img.naturalHeight || 720;

      const base = document.createElement('canvas');
      base.width = w;
      base.height = h;
      const bCtx = base.getContext('2d');
      if (bCtx) {
        bCtx.drawImage(img, 0, 0, w, h);
        const snap = bCtx.getImageData(0, 0, w, h);
        historyRef.current = [snap];
        historyIndexRef.current = 0;
        setCanUndo(false);
        setCanRedo(false);
      }

      const orig = document.createElement('canvas');
      orig.width = w;
      orig.height = h;
      orig.getContext('2d')?.drawImage(img, 0, 0, w, h);

      baseCanvasRef.current = base;
      originalCanvasRef.current = orig;
      setLoadingImg(false);
      setRetouchRevision((r) => r + 1);
    };
    img.onerror = () => {
      if (cancelled) return;
      setLoadError('Unable to decode image for editing.');
      setLoadingImg(false);
    };
    img.src = item.imageUrl;

    return () => {
      cancelled = true;
    };
  }, [item.imageUrl]);

  // Render preview canvas whenever any parameter or retouch stroke changes
  const renderTransformedToCanvas = useCallback(
    (targetCanvas: HTMLCanvasElement, applyFinalCrop: boolean, maxDim?: number) => {
      const srcCanvas = comparingOriginal ? originalCanvasRef.current : baseCanvasRef.current;
      if (!srcCanvas) return;

      const rotRad = ((rotation90 + straighten) * Math.PI) / 180;
      const quarterSwap = rotation90 === 90 || rotation90 === 270;
      const fullW = quarterSwap ? srcCanvas.height : srcCanvas.width;
      const fullH = quarterSwap ? srcCanvas.width : srcCanvas.height;

      // Auto-zoom scale slightly when straightening so corners never show blank triangles
      const strRad = (Math.abs(straighten) * Math.PI) / 180;
      const zoomToCover =
        straighten === 0
          ? 1
          : Math.max(
              Math.abs(Math.cos(strRad)) + (fullH / Math.max(1, fullW)) * Math.abs(Math.sin(strRad)),
              Math.abs(Math.cos(strRad)) + (fullW / Math.max(1, fullH)) * Math.abs(Math.sin(strRad))
            );

      // Step 1: render rotated/flipped + filtered base onto intermediate canvas
      let scale = 1;
      if (maxDim && Math.max(fullW, fullH) > maxDim) {
        scale = maxDim / Math.max(fullW, fullH);
      }
      const rotW = Math.max(1, Math.round(fullW * scale));
      const rotH = Math.max(1, Math.round(fullH * scale));

      const inter = document.createElement('canvas');
      inter.width = rotW;
      inter.height = rotH;
      const iCtx = inter.getContext('2d');
      if (!iCtx) return;

      iCtx.save();
      iCtx.translate(rotW / 2, rotH / 2);
      if (!comparingOriginal) {
        iCtx.rotate(rotRad);
        iCtx.scale((flipH ? -1 : 1) * zoomToCover, (flipV ? -1 : 1) * zoomToCover);
        iCtx.filter = buildFilterString(adjustments, activeFilter);
      }
      iCtx.drawImage(
        srcCanvas,
        (-srcCanvas.width * scale) / 2,
        (-srcCanvas.height * scale) / 2,
        srcCanvas.width * scale,
        srcCanvas.height * scale
      );
      iCtx.restore();

      if (!comparingOriginal && adjustments.sharpness > 2) {
        applySharpenConvolution(iCtx, adjustments.sharpness);
      }

      // Vignette effect
      if (!comparingOriginal && adjustments.vignette > 0) {
        const vig = adjustments.vignette / 100;
        const grad = iCtx.createRadialGradient(
          rotW / 2,
          rotH / 2,
          Math.min(rotW, rotH) * 0.25,
          rotW / 2,
          rotH / 2,
          Math.hypot(rotW, rotH) * 0.55
        );
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(1, `rgba(0,0,0,${(vig * 0.75).toFixed(3)})`);
        iCtx.fillStyle = grad;
        iCtx.fillRect(0, 0, rotW, rotH);
      }

      if (!applyFinalCrop) {
        targetCanvas.width = rotW;
        targetCanvas.height = rotH;
        const tCtx = targetCanvas.getContext('2d');
        tCtx?.drawImage(inter, 0, 0);
        return;
      }

      const sx = Math.max(0, Math.round(crop.x * rotW));
      const sy = Math.max(0, Math.round(crop.y * rotH));
      const sw = Math.max(1, Math.round(crop.w * rotW));
      const sh = Math.max(1, Math.round(crop.h * rotH));

      targetCanvas.width = sw;
      targetCanvas.height = sh;
      const tCtx = targetCanvas.getContext('2d');
      tCtx?.drawImage(inter, sx, sy, sw, sh, 0, 0, sw, sh);
    },
    [
      comparingOriginal,
      rotation90,
      straighten,
      flipH,
      flipV,
      adjustments,
      activeFilter,
      crop,
    ]
  );

  useEffect(() => {
    if (loadingImg || !previewCanvasRef.current) return;
    // When on Reframe tab, show full uncropped canvas with crop overlay handles; otherwise show cropped live output
    const applyCrop = tab !== 'reframe' && !comparingOriginal;
    renderTransformedToCanvas(previewCanvasRef.current, applyCrop, 1100);
  }, [loadingImg, tab, comparingOriginal, retouchRevision, renderTransformedToCanvas]);

  const applyAspectPreset = (preset: AspectPreset) => {
    setAspectPreset(preset);
    if (preset === 'free') {
      setCrop({ x: 0, y: 0, w: 1, h: 1 });
      return;
    }
    const base = baseCanvasRef.current;
    const quarterSwap = rotation90 === 90 || rotation90 === 270;
    const imgW = base ? (quarterSwap ? base.height : base.width) : 4;
    const imgH = base ? (quarterSwap ? base.width : base.height) : 3;
    const imgAspect = imgW / Math.max(1, imgH);

    const [rw, rh] = preset.split(':').map(Number);
    const targetAspect = rw / rh;
    // Normalized crop width/height ratio: (w * imgW) / (h * imgH) = targetAspect => w/h = targetAspect / imgAspect
    const normRatio = targetAspect / imgAspect;
    let cw = 0.88;
    let ch = cw / normRatio;
    if (ch > 0.88) {
      ch = 0.88;
      cw = ch * normRatio;
    }
    setCrop({
      x: (1 - cw) / 2,
      y: (1 - ch) / 2,
      w: cw,
      h: ch,
    });
  };

  // Pointer handlers for Retouch Brush (Erase / Draw) on Preview Canvas
  const canvasPointToSource = (clientX: number, clientY: number) => {
    const canvas = previewCanvasRef.current;
    const base = baseCanvasRef.current;
    if (!canvas || !base) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    // Since retouch paints onto baseCanvas directly, account for current crop bounds when tab === 'retouch'
    const effX = crop.x + nx * crop.w;
    const effY = crop.y + ny * crop.h;
    return {
      x: Math.max(0, Math.min(base.width, effX * base.width)),
      y: Math.max(0, Math.min(base.height, effY * base.height)),
      scaleFactor: base.width / rect.width,
    };
  };

  const applyBrushAt = (pt: { x: number; y: number; scaleFactor: number }) => {
    const base = baseCanvasRef.current;
    if (!base) return;
    const ctx = base.getContext('2d');
    if (!ctx) return;

    const scaledRadius = Math.max(6, (brushSize / 2) * pt.scaleFactor);
    if (retouchTool === 'erase') {
      healCircleOnCanvas(ctx, pt.x, pt.y, scaledRadius);
    } else {
      ctx.save();
      ctx.strokeStyle = markupColor;
      ctx.fillStyle = markupColor;
      ctx.lineWidth = scaledRadius * 1.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (lastDrawPtRef.current) {
        ctx.beginPath();
        ctx.moveTo(lastDrawPtRef.current.x, lastDrawPtRef.current.y);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, scaledRadius * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    lastDrawPtRef.current = { x: pt.x, y: pt.y };
    setRetouchRevision((r) => r + 1);
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tab !== 'retouch' || comparingOriginal) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = canvasPointToSource(e.clientX, e.clientY);
    if (!pt) return;
    isDrawingRef.current = true;
    lastDrawPtRef.current = null;
    applyBrushAt(pt);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || tab !== 'retouch') return;
    const pt = canvasPointToSource(e.clientX, e.clientY);
    if (!pt) return;
    applyBrushAt(pt);
  };

  const handleStagePointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastDrawPtRef.current = null;
    pushHistorySnapshot();
  };

  // Crop overlay dragging
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!cropDragRef.current || !previewCanvasRef.current) return;
      const rect = previewCanvasRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dx = (e.clientX - cropDragRef.current.startX) / rect.width;
      const dy = (e.clientY - cropDragRef.current.startY) / rect.height;
      const s = cropDragRef.current.startCrop;
      const minSize = 0.12;

      if (cropDragRef.current.mode === 'move') {
        const nx = Math.max(0, Math.min(1 - s.w, s.x + dx));
        const ny = Math.max(0, Math.min(1 - s.h, s.y + dy));
        setCrop({ ...s, x: nx, y: ny });
      } else if (cropDragRef.current.mode === 'tl') {
        const nx = Math.max(0, Math.min(s.x + s.w - minSize, s.x + dx));
        const ny = Math.max(0, Math.min(s.y + s.h - minSize, s.y + dy));
        setCrop({ x: nx, y: ny, w: s.x + s.w - nx, h: s.y + s.h - ny });
      } else if (cropDragRef.current.mode === 'tr') {
        const ny = Math.max(0, Math.min(s.y + s.h - minSize, s.y + dy));
        const nw = Math.max(minSize, Math.min(1 - s.x, s.w + dx));
        setCrop({ x: s.x, y: ny, w: nw, h: s.y + s.h - ny });
      } else if (cropDragRef.current.mode === 'bl') {
        const nx = Math.max(0, Math.min(s.x + s.w - minSize, s.x + dx));
        const nh = Math.max(minSize, Math.min(1 - s.y, s.h + dy));
        setCrop({ x: nx, y: s.y, w: s.x + s.w - nx, h: nh });
      } else if (cropDragRef.current.mode === 'br') {
        const nw = Math.max(minSize, Math.min(1 - s.x, s.w + dx));
        const nh = Math.max(minSize, Math.min(1 - s.y, s.h + dy));
        setCrop({ ...s, w: nw, h: nh });
      }
    };
    const onUp = () => {
      cropDragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const handleExport = async (mode: 'overwrite' | 'copy') => {
    if (saving || !baseCanvasRef.current) return;
    setSaving(true);
    try {
      const exportCanvas = document.createElement('canvas');
      renderTransformedToCanvas(exportCanvas, true);
      const blob = await new Promise<Blob | null>((resolve) =>
        exportCanvas.toBlob(resolve, 'image/jpeg', 0.93)
      );
      if (!blob) throw new Error('Failed to render edited image.');
      await onSaveResult(blob, mode);
    } finally {
      setSaving(false);
    }
  };

  const resetAll = () => {
    setRotation90(0);
    setStraighten(0);
    setFlipH(false);
    setFlipV(false);
    setAspectPreset('free');
    setCrop({ x: 0, y: 0, w: 1, h: 1 });
    setAdjustments(DEFAULT_ADJUSTMENTS);
    setActiveFilter('original');
    if (originalCanvasRef.current && baseCanvasRef.current) {
      const bCtx = baseCanvasRef.current.getContext('2d');
      if (bCtx) {
        bCtx.drawImage(originalCanvasRef.current, 0, 0);
        pushHistorySnapshot();
      }
    }
  };

  const previewCssFilter = useMemo(
    () => buildFilterString(adjustments, activeFilter),
    [adjustments, activeFilter]
  );

  return (
    <div className="anim-120-fade absolute inset-0 z-40 bg-zinc-950 text-zinc-100 flex flex-col select-none">
      {/* Header Bar */}
      <div className="h-12 px-3 bg-zinc-900 border-b border-zinc-800 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        <button
          type="button"
          onClick={onCancel}
          className="h-8 px-2.5 rounded-[4px] bg-zinc-800 hover:bg-zinc-700 text-xs font-medium flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <X size={14} />
          Cancel
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!canUndo}
            onClick={handleUndo}
            title="Undo"
            className="w-8 h-8 rounded-[4px] border border-zinc-700 bg-zinc-900 hover:border-zinc-500 disabled:opacity-35 flex items-center justify-center cursor-pointer shrink-0"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={handleRedo}
            title="Redo"
            className="w-8 h-8 rounded-[4px] border border-zinc-700 bg-zinc-900 hover:border-zinc-500 disabled:opacity-35 flex items-center justify-center cursor-pointer shrink-0"
          >
            <Redo2 size={14} />
          </button>
          <button
            type="button"
            onClick={() => setComparingOriginal((v) => !v)}
            title="Compare Before / After"
            className={`h-8 px-2.5 rounded-[4px] border text-xs font-medium flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap ${
              comparingOriginal
                ? 'border-amber-500 bg-amber-500/20 text-amber-400'
                : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500'
            }`}
          >
            <Eye size={13} />
            <span className="hidden @sm:inline">{comparingOriginal ? 'Original' : 'Compare'}</span>
          </button>
          <button
            type="button"
            onClick={resetAll}
            title="Reset all edits"
            className="h-8 px-2.5 rounded-[4px] border border-zinc-700 bg-zinc-900 hover:border-zinc-500 text-xs text-zinc-300 flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <RotateCcw size={13} />
            <span className="hidden @sm:inline">Reset</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={saving || loadingImg || Boolean(loadError)}
            onClick={() => void handleExport('copy')}
            className="h-8 px-2.5 rounded-[4px] border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Save Copy
          </button>
          <button
            type="button"
            disabled={saving || loadingImg || Boolean(loadError)}
            onClick={() => void handleExport('overwrite')}
            className="h-8 px-3 rounded-[4px] bg-sky-500 hover:bg-sky-400 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
            Done
          </button>
        </div>
      </div>

      {/* Main Canvas Workspace */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 flex items-center justify-center p-2 @sm:p-4 bg-black relative overflow-hidden"
      >
        {loadingImg ? (
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <Loader2 size={16} className="animate-spin" />
            Loading editor...
          </div>
        ) : loadError ? (
          <div className="text-xs text-red-400">{loadError}</div>
        ) : (
          <div className="relative inline-flex items-center justify-center max-w-full max-h-full h-full">
            <canvas
              ref={previewCanvasRef}
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
              className={`max-w-full max-h-full w-auto h-auto object-contain shadow-2xl border border-zinc-800 ${
                tab === 'retouch' ? 'cursor-crosshair touch-none' : ''
              }`}
            />

            {/* Interactive Crop / Reframe Box */}
            {tab === 'reframe' && !comparingOriginal && (
              <div
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.w * 100}%`,
                  height: `${crop.h * 100}%`,
                  boxShadow: '0 0 0 9999px rgba(0,0,0,0.58)',
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  cropDragRef.current = {
                    mode: 'move',
                    startX: e.clientX,
                    startY: e.clientY,
                    startCrop: crop,
                  };
                }}
                className="absolute border-2 border-amber-400 cursor-move touch-none"
              >
                {/* Rule of Thirds Grid */}
                <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div key={idx} className="border border-white/20" />
                  ))}
                </div>
                {/* Corner Resize Handles */}
                {(['tl', 'tr', 'bl', 'br'] as const).map((corner) => (
                  <div
                    key={corner}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      cropDragRef.current = {
                        mode: corner,
                        startX: e.clientX,
                        startY: e.clientY,
                        startCrop: crop,
                      };
                    }}
                    className={`absolute w-4 h-4 bg-amber-400 border border-zinc-950 rounded-[1px] touch-none ${
                      corner === 'tl'
                        ? '-top-2 -left-2 cursor-nwse-resize'
                        : corner === 'tr'
                          ? '-top-2 -right-2 cursor-nesw-resize'
                          : corner === 'bl'
                            ? '-bottom-2 -left-2 cursor-nesw-resize'
                            : '-bottom-2 -right-2 cursor-nwse-resize'
                    }`}
                  />
                ))}
              </div>
            )}

            {comparingOriginal && (
              <div className="absolute top-2 left-2 px-2 py-0.5 bg-amber-500 text-zinc-950 text-[10px] font-bold rounded-[2px] pointer-events-none">
                ORIGINAL
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Tool Controls Panel */}
      <div className="bg-zinc-900 border-t border-zinc-800 shrink-0">
        <div className="px-3 py-2.5 max-w-3xl mx-auto">
          {tab === 'reframe' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 flex-wrap">
                  {(['free', '1:1', '4:3', '16:9', '9:16', '3:4'] as AspectPreset[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => applyAspectPreset(p)}
                      className={`h-7 px-2.5 text-[11px] font-semibold rounded-[4px] border cursor-pointer ${
                        aspectPreset === p
                          ? 'border-amber-500 bg-amber-500/20 text-amber-400'
                          : 'border-zinc-700 bg-zinc-950 text-zinc-300'
                      }`}
                    >
                      {p === 'free' ? 'Free' : p}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setRotation90((r) => ((r + 90) % 360) as 0 | 90 | 180 | 270)}
                    title="Rotate 90°"
                    className="h-7 px-2 border border-zinc-700 bg-zinc-950 hover:border-amber-500 rounded-[4px] flex items-center gap-1 text-[11px] cursor-pointer"
                  >
                    <RotateCw size={12} /> 90°
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlipH((f) => !f)}
                    title="Flip Horizontal"
                    className={`h-7 w-7 border rounded-[4px] flex items-center justify-center cursor-pointer ${
                      flipH ? 'border-amber-500 text-amber-400 bg-amber-500/15' : 'border-zinc-700 bg-zinc-950'
                    }`}
                  >
                    <FlipHorizontal2 size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlipV((f) => !f)}
                    title="Flip Vertical"
                    className={`h-7 w-7 border rounded-[4px] flex items-center justify-center cursor-pointer ${
                      flipV ? 'border-amber-500 text-amber-400 bg-amber-500/15' : 'border-zinc-700 bg-zinc-950'
                    }`}
                  >
                    <FlipVertical2 size={13} />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3 text-[11px]">
                <span className="text-zinc-400 w-20 shrink-0">Straighten</span>
                <input
                  type="range"
                  min={-45}
                  max={45}
                  step={1}
                  value={straighten}
                  onChange={(e) => setStraighten(Number(e.target.value))}
                  className="flex-1 accent-amber-500"
                />
                <span className="w-10 text-right font-mono tabular-nums text-amber-400">
                  {straighten > 0 ? `+${straighten}°` : `${straighten}°`}
                </span>
              </div>
            </div>
          )}

          {tab === 'adjust' && (
            <div className="grid grid-cols-1 @sm:grid-cols-2 gap-x-5 gap-y-1.5 max-h-24 @sm:max-h-28 overflow-y-auto pr-1">
              {(
                [
                  { key: 'exposure', label: 'Exposure', min: -100, max: 100 },
                  { key: 'brightness', label: 'Brightness', min: -100, max: 100 },
                  { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
                  { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
                  { key: 'warmth', label: 'Warmth', min: -100, max: 100 },
                  { key: 'sharpness', label: 'Sharpness', min: 0, max: 100 },
                  { key: 'vignette', label: 'Vignette', min: 0, max: 100 },
                ] as Array<{ key: keyof Adjustments; label: string; min: number; max: number }>
              ).map((ctrl) => (
                <div key={ctrl.key} className="flex items-center gap-2 text-[11px]">
                  <span className="text-zinc-400 w-20 shrink-0">{ctrl.label}</span>
                  <input
                    type="range"
                    min={ctrl.min}
                    max={ctrl.max}
                    value={adjustments[ctrl.key]}
                    onChange={(e) =>
                      setAdjustments((prev) => ({
                        ...prev,
                        [ctrl.key]: Number(e.target.value),
                      }))
                    }
                    className="flex-1 accent-sky-500"
                  />
                  <span className="w-8 text-right font-mono tabular-nums text-zinc-300">
                    {adjustments[ctrl.key]}
                  </span>
                </div>
              ))}
            </div>
          )}

          {tab === 'filters' && (
            <div className="flex items-center gap-2 overflow-x-auto py-0.5">
              {FILTER_PRESETS.map((f) => {
                const active = activeFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActiveFilter(f.id)}
                    className={`shrink-0 flex flex-col items-center gap-1 p-1 rounded-[4px] border cursor-pointer ${
                      active
                        ? 'border-sky-500 bg-sky-500/15'
                        : 'border-zinc-800 bg-zinc-950 hover:border-zinc-600'
                    }`}
                  >
                    <div className="w-12 h-10 overflow-hidden rounded-[2px] bg-zinc-900">
                      {item.imageUrl && (
                        <img
                          src={item.imageUrl}
                          alt={f.label}
                          style={{ filter: f.id === 'original' ? previewCssFilter : f.cssPreview }}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <span className="text-[10px] font-medium">{f.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {tab === 'retouch' && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRetouchTool('erase')}
                    className={`h-8 px-2.5 rounded-[4px] border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                      retouchTool === 'erase'
                        ? 'border-emerald-500 bg-emerald-500/20 text-emerald-400'
                        : 'border-zinc-700 bg-zinc-950 text-zinc-300'
                    }`}
                  >
                    <Eraser size={13} />
                    Heal / Erase Brush
                  </button>
                  <button
                    type="button"
                    onClick={() => setRetouchTool('draw')}
                    className={`h-8 px-2.5 rounded-[4px] border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                      retouchTool === 'draw'
                        ? 'border-amber-500 bg-amber-500/20 text-amber-400'
                        : 'border-zinc-700 bg-zinc-950 text-zinc-300'
                    }`}
                  >
                    <PenTool size={13} />
                    Markup Pen
                  </button>
                </div>

                {retouchTool === 'draw' && (
                  <div className="flex items-center gap-1.5">
                    {MARKUP_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setMarkupColor(c)}
                        style={{ backgroundColor: c }}
                        aria-label={`Color ${c}`}
                        className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                          markupColor === c ? 'border-sky-400 scale-110' : 'border-zinc-700'
                        }`}
                      />
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3 text-[11px]">
                <span className="text-zinc-400 w-20 shrink-0">Brush Size</span>
                <input
                  type="range"
                  min={8}
                  max={64}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="flex-1 accent-emerald-500"
                />
                <span className="w-10 text-right font-mono tabular-nums text-zinc-300">
                  {brushSize}px
                </span>
              </div>
              <p className="text-[10px] text-zinc-500">
                Paint directly on the image above to erase blemishes/objects locally or draw markup.
              </p>
            </div>
          )}
        </div>

        {/* Mode Tab Selector */}
        <div className="border-t border-zinc-800 px-2 py-1.5 flex items-center justify-start @sm:justify-center gap-2 overflow-x-auto">
          {(
            [
              { id: 'reframe', label: 'Reframe & Crop', icon: <Crop size={13} /> },
              { id: 'adjust', label: 'Adjust', icon: <SlidersHorizontal size={13} /> },
              { id: 'filters', label: 'Filters', icon: <Sparkles size={13} /> },
              { id: 'retouch', label: 'Erase & Markup', icon: <Eraser size={13} /> },
            ] as Array<{ id: EditorTab; label: string; icon: React.ReactNode }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`h-8 px-3 rounded-[4px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 whitespace-nowrap ${
                tab === t.id
                  ? 'bg-zinc-800 text-white border border-zinc-700'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t.icon}
              <span className="hidden @sm:inline">{t.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
