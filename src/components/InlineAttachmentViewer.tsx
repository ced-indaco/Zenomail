import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  getPreviewAttachmentKind,
  PreviewAttachmentItem,
} from './AttachmentPreviewModal';

interface InlineAttachmentViewerProps {
  items: PreviewAttachmentItem[];
  index: number;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  onExpandFullscreen: () => void;
  onError?: (msg: string) => void;
}

export const InlineAttachmentViewer: React.FC<InlineAttachmentViewerProps> = ({
  items,
  index,
  onChangeIndex,
  onClose,
  onExpandFullscreen,
  onError,
}) => {
  const [loading, setLoading] = useState(true);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [activeBlob, setActiveBlob] = useState<Blob | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  const safeIndex = Math.max(0, Math.min(index, Math.max(0, items.length - 1)));
  const item = items[safeIndex] || null;
  const kind = item ? getPreviewAttachmentKind(item.filename, item.mimeType) : null;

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
          rawBlob.type === normalizedMime
            ? rawBlob
            : new Blob([rawBlob], { type: normalizedMime });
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
        onError?.(
          err instanceof Error ? err.message : 'Impossibile caricare anteprima allegato.'
        );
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

  return (
    <div className="mb-4 overflow-hidden rounded-xl border border-[#0F6CBD]/30 bg-slate-50 shadow-xs dark:border-[#479EF5]/35 dark:bg-slate-950">
      {/* Inline Viewer Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex min-w-0 items-center gap-2">
          {kind === 'image' ? (
            <ImageIcon className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
          ) : (
            <FileText className="h-4 w-4 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
          )}
          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
            {item.filename}
          </span>
          {items.length > 1 && (
            <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-slate-200 bg-slate-50 px-1 py-0.5 dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => onChangeIndex((safeIndex - 1 + items.length) % items.length)}
                className="rounded p-0.5 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-700"
                title="Allegato precedente"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-1 font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                {safeIndex + 1}/{items.length}
              </span>
              <button
                type="button"
                onClick={() => onChangeIndex((safeIndex + 1) % items.length)}
                className="rounded p-0.5 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-700"
                title="Allegato successivo"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {kind === 'image' && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.25).toFixed(2))))}
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Riduci"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[38px] text-center font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Ingrandisci"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Ruota 90°"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleDownload}
            disabled={!activeBlob}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            title="Scarica allegato"
          >
            <Download className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
            Scarica
          </button>

          <button
            type="button"
            onClick={onExpandFullscreen}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            title="Apri anteprima a schermo intero"
          >
            <Maximize2 className="h-3 w-3 text-[#0F6CBD] dark:text-[#479EF5]" />
            Espandi
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            title="Chiudi anteprima"
            aria-label="Chiudi anteprima allegato"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Inline Preview Viewport */}
      <div className="relative flex h-[420px] w-full items-center justify-center overflow-auto bg-slate-100/80 p-3 dark:bg-slate-950 sm:h-[480px]">
        {loading ? (
          <div className="flex flex-col items-center gap-2 text-slate-500 dark:text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin text-[#0F6CBD] dark:text-[#479EF5]" />
            <span className="text-xs">Caricamento anteprima allegato...</span>
          </div>
        ) : kind === 'image' && blobUrl ? (
          <img
            src={blobUrl}
            alt={item.filename}
            className="max-h-full max-w-full rounded-lg object-contain shadow-sm transition-transform duration-150"
            style={{
              transform: `scale(${zoom}) rotate(${rotation}deg)`,
            }}
          />
        ) : kind === 'pdf' && blobUrl ? (
          <iframe
            src={blobUrl}
            title={item.filename}
            className="h-full w-full rounded-lg border border-slate-200 bg-white dark:border-slate-700"
          />
        ) : kind === 'text' && textContent !== null ? (
          <pre
            data-email-paper="1"
            className="zeno-scroll h-full w-full overflow-auto rounded-lg border border-slate-200 bg-white p-4 font-mono text-xs leading-relaxed text-slate-900 dark:border-slate-700"
          >
            {textContent}
          </pre>
        ) : (
          <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 text-center text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            Anteprima non disponibile per questo formato. Usa <strong>Scarica</strong> per aprirlo.
          </div>
        )}
      </div>
    </div>
  );
};
