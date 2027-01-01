import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  Image as ImageIcon,
  PenTool,
  Redo2,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';

export interface SketchImageOption {
  id: string;
  src: string;
  alt: string;
  width?: number;
  height?: number;
}

export interface EmailSketchInsertResult {
  dataUrl: string;
  alt: string;
  replaceImageId?: string | null;
  mimeType: 'image/png' | 'image/webp';
  width: number;
  height: number;
}

interface EmailSketchModalProps {
  open: boolean;
  mode: 'new' | 'annotate';
  images?: SketchImageOption[];
  initialImageId?: string | null;
  onClose: () => void;
  onInsert: (result: EmailSketchInsertResult) => void;
  onNotify?: (message: string, type?: 'success' | 'error') => void;
}

interface StrokePoint {
  x: number;
  y: number;
  pressure: number;
}

const DEFAULT_WIDTH = 1200;
const DEFAULT_HEIGHT = 720;
const MAX_CANVAS_WIDTH = 1280;
const MAX_CANVAS_HEIGHT = 1200;
const MAX_HISTORY_STEPS = 30;
const MAX_DPR = 2;

const COLOR_PALETTE = [
  { hex: '#0F172A', label: 'Nero' },
  { hex: '#0F6CBD', label: 'Blu' },
  { hex: '#DC2626', label: 'Rosso' },
  { hex: '#16A34A', label: 'Verde' },
  { hex: '#EA580C', label: 'Arancione' },
  { hex: '#7C3AED', label: 'Viola' },
  { hex: '#CA8A04', label: 'Ocra' },
  { hex: '#64748B', label: 'Grigio' },
];

const STROKE_SIZES = [
  { value: 2, label: 'Sottile', dotClass: 'h-1.5 w-1.5' },
  { value: 4, label: 'Medio', dotClass: 'h-2.5 w-2.5' },
  { value: 8, label: 'Spesso', dotClass: 'h-3.5 w-3.5' },
  { value: 14, label: 'Largo', dotClass: 'h-4.5 w-4.5' },
];

type ToolMode = 'pen' | 'eraser';
type ExportFormat = 'image/png' | 'image/webp';

function loadImageElement(src: string, useCors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Impossibile caricare l\'immagine selezionata.'));
    img.src = src;
  });
}

function isCanvasReadable(canvas: HTMLCanvasElement): boolean {
  try {
    const probe = canvas.toDataURL('image/png');
    return probe.startsWith('data:image/png');
  } catch {
    return false;
  }
}

export const EmailSketchModal: React.FC<EmailSketchModalProps> = ({
  open,
  mode,
  images = [],
  initialImageId = null,
  onClose,
  onInsert,
  onNotify,
}) => {
  const [activeMode, setActiveMode] = useState<'new' | 'annotate'>(mode);
  const [selectedImageId, setSelectedImageId] = useState<string | null>(initialImageId);
  const [tool, setTool] = useState<ToolMode>('pen');
  const [color, setColor] = useState<string>('#0F6CBD');
  const [strokeWidth, setStrokeWidth] = useState<number>(4);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('image/png');
  const [canvasDims, setCanvasDims] = useState<{ width: number; height: number }>({
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
  });
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const [loadingImage, setLoadingImage] = useState(false);
  const [imageLoadError, setImageLoadError] = useState<string | null>(null);
  const [bgReady, setBgReady] = useState(false);

  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dprRef = useRef<number>(1);
  const logicalDimsRef = useRef<{ width: number; height: number }>({
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
  });

  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const pointsRef = useRef<StrokePoint[]>([]);
  const rafRef = useRef<number | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const lastLoadedKeyRef = useRef<string>('');

  const ensureOffscreenCanvases = useCallback((logicalW: number, logicalH: number, dpr: number) => {
    const pixelW = Math.max(1, Math.round(logicalW * dpr));
    const pixelH = Math.max(1, Math.round(logicalH * dpr));

    if (!bgCanvasRef.current) {
      bgCanvasRef.current = document.createElement('canvas');
    }
    bgCanvasRef.current.width = pixelW;
    bgCanvasRef.current.height = pixelH;

    if (!inkCanvasRef.current) {
      inkCanvasRef.current = document.createElement('canvas');
    }
    inkCanvasRef.current.width = pixelW;
    inkCanvasRef.current.height = pixelH;

    const display = displayCanvasRef.current;
    if (display) {
      display.width = pixelW;
      display.height = pixelH;
    }

    dprRef.current = dpr;
    logicalDimsRef.current = { width: logicalW, height: logicalH };
  }, []);

  const compositeDisplay = useCallback(() => {
    const display = displayCanvasRef.current;
    const bg = bgCanvasRef.current;
    const ink = inkCanvasRef.current;
    if (!display || !bg || !ink) return;
    const ctx = display.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, display.width, display.height);
    ctx.drawImage(bg, 0, 0);
    ctx.drawImage(ink, 0, 0);
    ctx.restore();
  }, []);

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
  }, []);

  const resetHistoryWithCurrentInk = useCallback(() => {
    const ink = inkCanvasRef.current;
    if (!ink) return;
    const ctx = ink.getContext('2d');
    if (!ctx) return;
    const snap = ctx.getImageData(0, 0, ink.width, ink.height);
    historyRef.current = [snap];
    historyIndexRef.current = 0;
    setHasInk(false);
    syncHistoryFlags();
  }, [syncHistoryFlags]);

  const pushHistorySnapshot = useCallback(() => {
    const ink = inkCanvasRef.current;
    if (!ink) return;
    const ctx = ink.getContext('2d');
    if (!ctx) return;
    const snap = ctx.getImageData(0, 0, ink.width, ink.height);
    const next = historyRef.current.slice(0, historyIndexRef.current + 1);
    next.push(snap);
    if (next.length > MAX_HISTORY_STEPS) {
      next.shift();
    }
    historyRef.current = next;
    historyIndexRef.current = next.length - 1;
    syncHistoryFlags();
  }, [syncHistoryFlags]);

  const initBlankCanvas = useCallback(() => {
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const logicalW = DEFAULT_WIDTH;
    const logicalH = DEFAULT_HEIGHT;
    ensureOffscreenCanvases(logicalW, logicalH, dpr);

    const bg = bgCanvasRef.current;
    if (bg) {
      const bgCtx = bg.getContext('2d');
      if (bgCtx) {
        bgCtx.setTransform(1, 0, 0, 1, 0, 0);
        bgCtx.fillStyle = '#FFFFFF';
        bgCtx.fillRect(0, 0, bg.width, bg.height);
      }
    }
    const ink = inkCanvasRef.current;
    if (ink) {
      const inkCtx = ink.getContext('2d');
      if (inkCtx) {
        inkCtx.setTransform(1, 0, 0, 1, 0, 0);
        inkCtx.clearRect(0, 0, ink.width, ink.height);
      }
    }
    setCanvasDims({ width: logicalW, height: logicalH });
    setImageLoadError(null);
    setBgReady(true);
    resetHistoryWithCurrentInk();
    compositeDisplay();
  }, [ensureOffscreenCanvases, resetHistoryWithCurrentInk, compositeDisplay]);

  const initAnnotateCanvas = useCallback(
    async (imageOption: SketchImageOption) => {
      setLoadingImage(true);
      setImageLoadError(null);
      setBgReady(false);
      const src = (imageOption.src || '').trim();
      const isLocalSrc = src.startsWith('data:image/') || src.startsWith('blob:');

      try {
        const img = await loadImageElement(src, !isLocalSrc);
        const natW = Math.max(1, img.naturalWidth || imageOption.width || DEFAULT_WIDTH);
        const natH = Math.max(1, img.naturalHeight || imageOption.height || DEFAULT_HEIGHT);

        let scale = 1;
        if (natW > MAX_CANVAS_WIDTH) {
          scale = Math.min(scale, MAX_CANVAS_WIDTH / natW);
        }
        if (natH > MAX_CANVAS_HEIGHT) {
          scale = Math.min(scale, MAX_CANVAS_HEIGHT / natH);
        }
        const logicalW = Math.max(240, Math.round(natW * scale));
        const logicalH = Math.max(180, Math.round(natH * scale));
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

        ensureOffscreenCanvases(logicalW, logicalH, dpr);

        const bg = bgCanvasRef.current;
        if (!bg) throw new Error('Canvas non disponibile.');
        const bgCtx = bg.getContext('2d');
        if (!bgCtx) throw new Error('Contesto 2D non disponibile.');

        bgCtx.setTransform(1, 0, 0, 1, 0, 0);
        bgCtx.fillStyle = '#FFFFFF';
        bgCtx.fillRect(0, 0, bg.width, bg.height);
        bgCtx.imageSmoothingEnabled = true;
        bgCtx.imageSmoothingQuality = 'high';
        // Preserve aspect ratio centered on white background if clamped to minimum size
        const drawScale = Math.min(bg.width / natW, bg.height / natH);
        const drawW = natW * drawScale;
        const drawH = natH * drawScale;
        const offsetX = (bg.width - drawW) / 2;
        const offsetY = (bg.height - drawH) / 2;
        bgCtx.drawImage(img, offsetX, offsetY, drawW, drawH);

        if (!isCanvasReadable(bg)) {
          throw new Error(
            'Questa immagine esterna blocca la modifica diretta (policy CORS). Usa "Nuovo bozzetto" oppure incolla/carica lo screenshot localmente.'
          );
        }

        const ink = inkCanvasRef.current;
        if (ink) {
          const inkCtx = ink.getContext('2d');
          if (inkCtx) {
            inkCtx.setTransform(1, 0, 0, 1, 0, 0);
            inkCtx.clearRect(0, 0, ink.width, ink.height);
          }
        }
        setCanvasDims({ width: logicalW, height: logicalH });
        setBgReady(true);
        resetHistoryWithCurrentInk();
        compositeDisplay();
      } catch (err) {
        initBlankCanvas();
        setImageLoadError(
          err instanceof Error
            ? err.message
            : 'Impossibile caricare l\'immagine sul canvas (possibile blocco CORS).'
        );
      } finally {
        setLoadingImage(false);
      }
    },
    [ensureOffscreenCanvases, resetHistoryWithCurrentInk, compositeDisplay, initBlankCanvas]
  );

  // Sync mode/selected image when modal opens
  useEffect(() => {
    if (!open) {
      lastLoadedKeyRef.current = '';
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      isDrawingRef.current = false;
      activePointerIdRef.current = null;
      return;
    }
    const hasImages = images.length > 0;
    const nextMode: 'new' | 'annotate' =
      mode === 'annotate' && hasImages ? 'annotate' : 'new';
    const nextImgId =
      initialImageId && images.some((i) => i.id === initialImageId)
        ? initialImageId
        : images[0]?.id || null;
    setActiveMode(nextMode);
    setSelectedImageId(nextImgId);
    setTool('pen');
    setImageLoadError(null);
  }, [open, mode, initialImageId, images]);

  // Initialize canvas whenever activeMode or selectedImageId changes while open
  useEffect(() => {
    if (!open) return;
    if (activeMode === 'annotate') {
      const target = images.find((i) => i.id === selectedImageId) || images[0];
      if (!target) {
        setActiveMode('new');
        return;
      }
      const key = `annotate:${target.id}:${target.src.slice(0, 64)}:${target.src.length}`;
      if (lastLoadedKeyRef.current === key) return;
      lastLoadedKeyRef.current = key;
      void initAnnotateCanvas(target);
      return;
    }
    const key = 'new:blank';
    if (lastLoadedKeyRef.current === key) return;
    lastLoadedKeyRef.current = key;
    initBlankCanvas();
  }, [open, activeMode, selectedImageId, images, initAnnotateCanvas, initBlankCanvas]);

  const handleUndo = useCallback(() => {
    const ink = inkCanvasRef.current;
    if (!ink || historyIndexRef.current <= 0) return;
    const ctx = ink.getContext('2d');
    if (!ctx) return;
    historyIndexRef.current -= 1;
    const snap = historyRef.current[historyIndexRef.current];
    if (snap) {
      ctx.putImageData(snap, 0, 0);
      compositeDisplay();
    }
    setHasInk(historyIndexRef.current > 0);
    syncHistoryFlags();
  }, [compositeDisplay, syncHistoryFlags]);

  const handleRedo = useCallback(() => {
    const ink = inkCanvasRef.current;
    if (!ink || historyIndexRef.current >= historyRef.current.length - 1) return;
    const ctx = ink.getContext('2d');
    if (!ctx) return;
    historyIndexRef.current += 1;
    const snap = historyRef.current[historyIndexRef.current];
    if (snap) {
      ctx.putImageData(snap, 0, 0);
      compositeDisplay();
    }
    setHasInk(historyIndexRef.current > 0);
    syncHistoryFlags();
  }, [compositeDisplay, syncHistoryFlags]);

  const handleClear = useCallback(() => {
    const ink = inkCanvasRef.current;
    if (!ink) return;
    const ctx = ink.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ink.width, ink.height);
    compositeDisplay();
    pushHistorySnapshot();
    setHasInk(false);
  }, [compositeDisplay, pushHistorySnapshot]);

  // Keyboard shortcuts (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y, Escape)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      const hasMod = (e.ctrlKey || e.metaKey) && !e.altKey;
      if (!hasMod) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        handleUndo();
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        e.stopPropagation();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose, handleUndo, handleRedo]);

  const getPointFromEvent = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint | null => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const { width: logicalW, height: logicalH } = logicalDimsRef.current;
    const x = ((e.clientX - rect.left) / rect.width) * logicalW;
    const y = ((e.clientY - rect.top) / rect.height) * logicalH;
    const isPen = e.pointerType === 'pen';
    const rawPressure = isPen && e.pressure > 0 ? e.pressure : 0.5;
    const pressure = Math.max(0.2, Math.min(1, rawPressure));
    return { x, y, pressure };
  };

  const drawSegment = useCallback(
    (from: StrokePoint, to: StrokePoint, pressureFactor: number) => {
      const ink = inkCanvasRef.current;
      if (!ink) return;
      const ctx = ink.getContext('2d');
      if (!ctx) return;
      const dpr = dprRef.current;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (tool === 'eraser') {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
        ctx.lineWidth = Math.max(8, strokeWidth * 3.2) * pressureFactor;
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = color;
        ctx.lineWidth = strokeWidth * pressureFactor;
      }
      ctx.beginPath();
      const midX = (from.x + to.x) / 2;
      const midY = (from.y + to.y) / 2;
      ctx.moveTo(from.x, from.y);
      ctx.quadraticCurveTo(from.x, from.y, midX, midY);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.restore();
    },
    [tool, color, strokeWidth]
  );

  const scheduleComposite = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      compositeDisplay();
    });
  }, [compositeDisplay]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (loadingImage || !bgReady) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const pt = getPointFromEvent(e);
    if (!pt) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unsupported
    }
    isDrawingRef.current = true;
    activePointerIdRef.current = e.pointerId;
    pointsRef.current = [pt];

    // Draw immediate dot for taps/clicks
    const ink = inkCanvasRef.current;
    if (ink) {
      const ctx = ink.getContext('2d');
      if (ctx) {
        const dpr = dprRef.current;
        const pFactor = e.pointerType === 'pen' ? 0.55 + pt.pressure * 0.8 : 1;
        const radius =
          tool === 'eraser'
            ? (Math.max(8, strokeWidth * 3.2) * pFactor) / 2
            : (strokeWidth * pFactor) / 2;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
        ctx.fillStyle = tool === 'eraser' ? 'rgba(0,0,0,1)' : color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(0.5, radius), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        scheduleComposite();
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    const nativeEv = e.nativeEvent as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] };
    const coalesced =
      typeof nativeEv.getCoalescedEvents === 'function' ? nativeEv.getCoalescedEvents() : [];
    const canvas = displayCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const { width: logicalW, height: logicalH } = logicalDimsRef.current;

    const eventsToProcess = coalesced.length > 0 ? coalesced : [nativeEv];
    for (const ev of eventsToProcess) {
      const x = ((ev.clientX - rect.left) / rect.width) * logicalW;
      const y = ((ev.clientY - rect.top) / rect.height) * logicalH;
      const isPen = ev.pointerType === 'pen';
      const rawPressure = isPen && ev.pressure > 0 ? ev.pressure : 0.5;
      const pressure = Math.max(0.2, Math.min(1, rawPressure));
      const nextPt: StrokePoint = { x, y, pressure };
      const prevPt = pointsRef.current[pointsRef.current.length - 1];
      if (!prevPt) {
        pointsRef.current.push(nextPt);
        continue;
      }
      if (Math.hypot(nextPt.x - prevPt.x, nextPt.y - prevPt.y) < 0.75) continue;
      const pFactor = isPen ? 0.55 + pressure * 0.8 : 1;
      drawSegment(prevPt, nextPt, pFactor);
      pointsRef.current.push(nextPt);
    }
    scheduleComposite();
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    pointsRef.current = [];
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    compositeDisplay();
    pushHistorySnapshot();
    setHasInk(true);
  };

  const exportSketch = (replaceExisting: boolean) => {
    const bg = bgCanvasRef.current;
    const ink = inkCanvasRef.current;
    if (!bg || !ink) return;

    const { width: logicalW, height: logicalH } = logicalDimsRef.current;
    const exportCanvas = document.createElement('canvas');
    // Normalize export width to <= 1280px while preserving crisp DPR rendering when possible
    const exportScale = Math.min(
      Math.max(1, dprRef.current),
      MAX_CANVAS_WIDTH / Math.max(1, logicalW)
    );
    exportCanvas.width = Math.max(1, Math.round(logicalW * exportScale));
    exportCanvas.height = Math.max(1, Math.round(logicalH * exportScale));

    const ctx = exportCanvas.getContext('2d');
    if (!ctx) {
      onNotify?.('Impossibile esportare il disegno.', 'error');
      return;
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bg, 0, 0, exportCanvas.width, exportCanvas.height);
    ctx.drawImage(ink, 0, 0, exportCanvas.width, exportCanvas.height);

    let chosenMime: ExportFormat = exportFormat;
    let dataUrl = '';
    try {
      if (chosenMime === 'image/webp') {
        dataUrl = exportCanvas.toDataURL('image/webp', 0.86);
        if (!dataUrl.startsWith('data:image/webp;base64,')) {
          chosenMime = 'image/png';
          dataUrl = exportCanvas.toDataURL('image/png');
        }
      } else {
        dataUrl = exportCanvas.toDataURL('image/png');
      }
    } catch {
      onNotify?.(
        'Impossibile esportare l\'immagine (possibile restrizione CORS sull\'immagine di origine).',
        'error'
      );
      return;
    }

    if (!dataUrl.startsWith('data:image/')) {
      onNotify?.('Esportazione immagine non riuscita.', 'error');
      return;
    }

    const activeImg =
      activeMode === 'annotate' && !imageLoadError
        ? images.find((i) => i.id === selectedImageId) || images[0]
        : undefined;

    onInsert({
      dataUrl,
      alt: activeImg ? `${activeImg.alt || 'Immagine'} (annotata)` : 'Bozzetto',
      replaceImageId: replaceExisting && activeImg ? activeImg.id : null,
      mimeType: chosenMime,
      width: logicalW,
      height: logicalH,
    });
    onClose();
  };

  if (!open) return null;

  const canAnnotate = images.length > 0 && activeMode === 'annotate' && !imageLoadError;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Editor di disegni e annotazioni email"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-5"
    >
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0F6CBD]/10 text-[#0F6CBD] dark:bg-[#479EF5]/15 dark:text-[#479EF5]">
              <PenTool className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                Disegno e annotazioni inline
              </h2>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                Mouse, trackpad, touch o Apple Pencil · esportazione nitida per client email
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {images.length > 0 && (
              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setActiveMode('new')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    activeMode === 'new'
                      ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Nuovo bozzetto
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMode('annotate')}
                  className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    activeMode === 'annotate'
                      ? 'bg-white text-[#0F6CBD] shadow-xs dark:bg-slate-900 dark:text-[#479EF5]'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  <ImageIcon className="h-3 w-3" />
                  Annota immagine ({images.length})
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi editor disegno"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Optional image picker when >= 2 images exist and annotate mode is active */}
        {activeMode === 'annotate' && images.length >= 2 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2 dark:border-slate-800 dark:bg-slate-950/50">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Immagine da annotare:
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {images.map((img, idx) => {
                const selected = img.id === (selectedImageId || images[0]?.id);
                return (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => setSelectedImageId(img.id)}
                    className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                      selected
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/50 dark:text-[#479EF5]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <img
                      src={img.src}
                      alt=""
                      className="h-5 w-7 rounded object-cover ring-1 ring-slate-200 dark:ring-slate-700"
                    />
                    <span className="max-w-[130px] truncate">
                      {img.alt || `Immagine ${idx + 1}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex flex-wrap items-center gap-2">
            {/* Pen / Eraser */}
            <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setTool('pen')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  tool === 'pen'
                    ? 'bg-[#0F6CBD] text-white'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
                title="Penna"
              >
                <PenTool className="h-3.5 w-3.5" />
                <span>Penna</span>
              </button>
              <button
                type="button"
                onClick={() => setTool('eraser')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  tool === 'eraser'
                    ? 'bg-[#0F6CBD] text-white'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
                title="Gomma (cancella solo il disegno)"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>Gomma</span>
              </button>
            </div>

            <div className="h-5 w-px bg-slate-200 dark:bg-slate-700" />

            {/* Color palette */}
            <div className="flex items-center gap-1">
              {COLOR_PALETTE.map((c) => {
                const selected = tool === 'pen' && color.toUpperCase() === c.hex.toUpperCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    title={c.label}
                    aria-label={`Colore ${c.label}`}
                    onClick={() => {
                      setColor(c.hex);
                      setTool('pen');
                    }}
                    className={`flex h-6 w-6 items-center justify-center rounded-full border transition-transform hover:scale-110 ${
                      selected
                        ? 'border-slate-900 ring-2 ring-[#0F6CBD] dark:border-white'
                        : 'border-black/15 dark:border-white/20'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  >
                    {selected && <Check className="h-3 w-3 text-white drop-shadow-xs" />}
                  </button>
                );
              })}
              <input
                type="color"
                value={color}
                onChange={(e) => {
                  setColor(e.target.value.toUpperCase());
                  setTool('pen');
                }}
                title="Colore personalizzato"
                aria-label="Colore personalizzato"
                className="ml-0.5 h-6 w-7 cursor-pointer rounded border border-slate-300 bg-transparent p-0 dark:border-slate-600"
              />
            </div>

            <div className="h-5 w-px bg-slate-200 dark:bg-slate-700" />

            {/* Stroke thickness */}
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-900">
              {STROKE_SIZES.map((sz) => {
                const active = strokeWidth === sz.value;
                return (
                  <button
                    key={sz.value}
                    type="button"
                    title={`Spessore ${sz.label} (${sz.value} px)`}
                    aria-label={`Spessore ${sz.label}`}
                    onClick={() => setStrokeWidth(sz.value)}
                    className={`flex h-6 w-6 items-center justify-center rounded-md transition-colors ${
                      active
                        ? 'bg-sky-100 text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className={`rounded-full bg-current ${sz.dotClass}`} />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Undo / Redo / Clear */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!canUndo}
              onClick={handleUndo}
              title="Annulla (Ctrl+Z / ⌘Z)"
              aria-label="Annulla tratto"
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={handleRedo}
              title="Ripeti (Ctrl+Shift+Z / ⌘⇧Z)"
              aria-label="Ripeti tratto"
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleClear}
              title="Pulisci tutti i tratti"
              className="ml-1 flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-red-800 dark:hover:bg-red-950/40 dark:hover:text-red-400"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Pulisci</span>
            </button>
          </div>
        </div>

        {/* Error banner for CORS / image load failure */}
        {imageLoadError && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            {imageLoadError}
          </div>
        )}

        {/* Canvas workspace */}
        <div className="flex min-h-[260px] flex-1 items-center justify-center overflow-auto bg-slate-200/75 p-4 dark:bg-slate-950">
          <div className="relative flex max-w-full items-center justify-center overflow-hidden rounded-lg border border-slate-300 bg-white shadow-md dark:border-slate-700">
            {loadingImage && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/80 text-xs font-medium text-slate-600">
                Caricamento immagine…
              </div>
            )}
            <canvas
              ref={displayCanvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
              className={`block max-h-[60vh] max-w-full touch-none bg-white ${
                tool === 'eraser' ? 'cursor-cell' : 'cursor-crosshair'
              }`}
              style={{
                aspectRatio: `${canvasDims.width} / ${canvasDims.height}`,
                width: `${Math.min(canvasDims.width, 920)}px`,
              }}
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-mono">
              {canvasDims.width} × {canvasDims.height} px
            </span>
            <label className="flex items-center gap-1.5">
              <span>Formato:</span>
              <select
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
                aria-label="Formato esportazione immagine"
                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value="image/png">PNG (Consigliato)</option>
                <option value="image/webp">WebP (con fallback PNG)</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Annulla
            </button>
            {canAnnotate ? (
              <>
                <button
                  type="button"
                  disabled={loadingImage}
                  onClick={() => exportSketch(false)}
                  className="rounded-lg border border-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-50 disabled:opacity-50 dark:border-[#479EF5] dark:text-[#479EF5] dark:hover:bg-sky-950/40"
                >
                  Inserisci copia
                </button>
                <button
                  type="button"
                  disabled={loadingImage}
                  onClick={() => exportSketch(true)}
                  className="rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
                >
                  Sostituisci immagine
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={loadingImage || (!hasInk && activeMode === 'new')}
                onClick={() => exportSketch(false)}
                className="rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                Inserisci nel testo
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
