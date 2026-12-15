import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export type PreviewAttachmentKind = 'image' | 'pdf' | 'text';

export interface PreviewAttachmentItem {
  id: string;
  filename: string;
  mimeType: string;
  size?: number;
  loadBlob: () => Promise<Blob>;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i;
const PDF_EXT_RE = /\.pdf$/i;
const TEXT_EXT_RE = /\.(txt|csv|json|log|md|xml|yml|yaml)$/i;

export function getPreviewAttachmentKind(
  filename: string,
  mimeType = ''
): PreviewAttachmentKind | null {
  const mime = mimeType.toLowerCase();
  const name = filename.toLowerCase();
  if (mime.startsWith('image/') || IMAGE_EXT_RE.test(name)) return 'image';
  if (mime === 'application/pdf' || PDF_EXT_RE.test(name)) return 'pdf';
  if (
    mime === 'text/plain' ||
    mime === 'text/csv' ||
    mime === 'application/json' ||
    TEXT_EXT_RE.test(name)
  ) {
    return 'text';
  }
  return null;
}

export function isPreviewableAttachment(filename: string, mimeType = ''): boolean {
  return getPreviewAttachmentKind(filename, mimeType) !== null;
}

interface AttachmentPreviewModalProps {
  items: PreviewAttachmentItem[];
  initialIndex: number;
  onClose: () => void;
  onError?: (msg: string) => void;
}

export const AttachmentPreviewModal: React.FC<AttachmentPreviewModalProps> = ({
  items,
  initialIndex,
  onClose,
  onError,
}) => {
  const [index, setIndex] = useState(initialIndex);
  const [loading, setLoading] = useState(true);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [activeBlob, setActiveBlob] = useState<Blob | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  const item = items[index] || null;
  const kind = item ? getPreviewAttachmentKind(item.filename, item.mimeType) : null;

  useEffect(() => {
    setIndex(initialIndex);
  }, [initialIndex]);

  useEffect(() => {
    if (!item) return;
    let active = true;
    let createdUrl: string | null = null;

    setLoading(true);
    setBlobUrl(null);
    setTextContent(null);
    setActiveBlob(null);
    setZoom(1);
    setRotation(0);

    item
      .loadBlob()
      .then(async (rawBlob) => {
        if (!active) return;
        const normalizedMime =
          kind === 'pdf'
            ? 'application/pdf'
            : item.mimeType || rawBlob.type || 'application/octet-stream';
        const typedBlob =
          rawBlob.type === normalizedMime ? rawBlob : new Blob([rawBlob], { type: normalizedMime });
        setActiveBlob(typedBlob);

        if (kind === 'text') {
          const txt = await typedBlob.text();
          if (!active) return;
          setTextContent(txt.slice(0, 200_000));
        } else {
          createdUrl = URL.createObjectURL(typedBlob);
          setBlobUrl(createdUrl);
        }
      })
      .catch((err) => {
        if (!active) return;
        onError?.(err instanceof Error ? err.message : 'Impossibile caricare anteprima allegato.');
        onClose();
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [item?.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        setIndex((i) => (i + 1) % items.length);
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        setIndex((i) => (i - 1 + items.length) % items.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items.length, onClose]);

  if (!item) return null;

  const handleDownload = () => {
    if (!activeBlob) return;
    const url = URL.createObjectURL(activeBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = item.filename || 'allegato';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[150] flex flex-col bg-slate-950/85 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Modal Header */}
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-800 bg-slate-900 px-4 py-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          {kind === 'image' ? (
            <ImageIcon className="h-4 w-4 shrink-0 text-[#479EF5]" />
          ) : (
            <FileText className="h-4 w-4 shrink-0 text-[#479EF5]" />
          )}
          <span className="truncate text-sm font-semibold">{item.filename}</span>
          {items.length > 1 && (
            <span className="shrink-0 text-xs text-slate-400">
              {index + 1} / {items.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {kind === 'image' && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.25).toFixed(2))))}
                className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                title="Riduci"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="min-w-[44px] text-center font-mono text-xs text-slate-300">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                title="Ingrandisci"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                title="Ruota 90°"
              >
                <RotateCw className="h-4 w-4" />
              </button>
              <div className="mx-1 h-5 w-px bg-slate-700" />
            </>
          )}

          <button
            type="button"
            onClick={handleDownload}
            disabled={!activeBlob}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Scarica
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            title="Chiudi (Esc)"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Preview Body */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
        {items.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => setIndex((i) => (i - 1 + items.length) % items.length)}
              className="absolute left-4 top-1/2 z-10 -translate-y-1/2 rounded-full bg-slate-900/80 p-2 text-white shadow-lg hover:bg-slate-800"
              title="Precedente"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setIndex((i) => (i + 1) % items.length)}
              className="absolute right-4 top-1/2 z-10 -translate-y-1/2 rounded-full bg-slate-900/80 p-2 text-white shadow-lg hover:bg-slate-800"
              title="Successivo"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}

        {loading ? (
          <div className="flex flex-col items-center gap-2 text-slate-300">
            <Loader2 className="h-7 w-7 animate-spin text-[#479EF5]" />
            <span className="text-xs">Caricamento anteprima...</span>
          </div>
        ) : kind === 'image' && blobUrl ? (
          <img
            src={blobUrl}
            alt={item.filename}
            className="max-h-full max-w-full rounded-lg object-contain shadow-2xl transition-transform duration-150"
            style={{
              transform: `scale(${zoom}) rotate(${rotation}deg)`,
            }}
          />
        ) : kind === 'pdf' && blobUrl ? (
          <iframe
            src={blobUrl}
            title={item.filename}
            className="h-full w-full max-w-5xl rounded-lg border border-slate-700 bg-white shadow-2xl"
          />
        ) : kind === 'text' && textContent !== null ? (
          <pre
            data-email-paper="1"
            className="zeno-scroll h-full w-full max-w-4xl overflow-auto rounded-xl border border-slate-700 bg-white p-6 font-mono text-xs leading-relaxed text-slate-900 shadow-2xl"
          >
            {textContent}
          </pre>
        ) : (
          <div className="rounded-xl bg-slate-900 px-6 py-5 text-center text-sm text-slate-300">
            Anteprima non disponibile per questo formato. Usa <strong>Scarica</strong> per aprirlo.
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};
