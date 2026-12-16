import React, { useEffect, useState } from 'react';
import {
  Download,
  Eye,
  FileText,
  Loader2,
  LogIn,
  MailOpen,
  Paperclip,
  Printer,
  X,
} from 'lucide-react';
import { parseEmlFile } from '../lib/emlFormat';
import { sanitizeEmailHtmlWithImages } from '../lib/emailImages';
import {
  exportEmailToPdf,
  PrintableEmailDocument,
  printEmailDocument,
} from '../lib/emailPrint';
import { ParsedMsgEmail, parseMsgFile } from '../lib/msgFormat';
import {
  AttachmentPreviewModal,
  isPreviewableAttachment,
  PreviewAttachmentItem,
} from './AttachmentPreviewModal';
import { InlineAttachmentViewer } from './InlineAttachmentViewer';

interface LocalEmailLaunchModalProps {
  file: File;
  isLoggingIn: boolean;
  savedAccountEmail?: string;
  onSignIn: () => void;
  onCloseToSignIn: () => void;
}

export const LocalEmailLaunchModal: React.FC<LocalEmailLaunchModalProps> = ({
  file,
  isLoggingIn,
  savedAccountEmail,
  onSignIn,
  onCloseToSignIn,
}) => {
  const [parsed, setParsed] = useState<ParsedMsgEmail | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [inlinePreview, setInlinePreview] = useState<{
    items: PreviewAttachmentItem[];
    index: number;
  } | null>(null);
  const [fullscreenPreview, setFullscreenPreview] = useState<{
    items: PreviewAttachmentItem[];
    initialIndex: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    setInlinePreview(null);
    setFullscreenPreview(null);

    const isEml =
      file.name.toLowerCase().endsWith('.eml') ||
      (file.type || '').toLowerCase() === 'message/rfc822';

    const parsePromise = isEml ? parseEmlFile(file) : parseMsgFile(file);
    void parsePromise
      .then((res) => {
        if (!active) return;
        setParsed(res);
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(
          err instanceof Error
            ? `Impossibile leggere il file email: ${err.message}`
            : 'Impossibile leggere il file email selezionato.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [file]);

  const buildPrintableDoc = (email: ParsedMsgEmail): PrintableEmailDocument => ({
    threadSubject: email.subject,
    messages: [
      {
        subject: email.subject,
        fromName: email.senderName,
        fromEmail: email.senderEmail,
        to: email.displayTo,
        cc: email.displayCc || undefined,
        dateMs: email.deliveryTime,
        htmlBody: email.bodyHtml ? sanitizeEmailHtmlWithImages(email.bodyHtml) : '',
        textBody: email.bodyText,
        attachments: email.attachments.map((a) => ({ filename: a.filename, size: a.size })),
      },
    ],
  });

  const openAttachmentPreview = (email: ParsedMsgEmail, targetIndex: number) => {
    const previewable = email.attachments.filter((a) =>
      isPreviewableAttachment(a.filename, a.mimeType)
    );
    if (previewable.length === 0) return;
    const items: PreviewAttachmentItem[] = previewable.map((a) => ({
      id: `${email.id}-att-${a.index}`,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
      loadBlob: async () => a.readBlob(),
    }));
    const idx = Math.max(
      0,
      previewable.findIndex((a) => a.index === targetIndex)
    );
    setInlinePreview({ items, index: idx });
  };

  const downloadAttachment = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="flex h-dvh-screen flex-col bg-[#F5F7FA] text-slate-900 dark:bg-[#0B1120] dark:text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <img
            src="/assets/aistudio/ZenoSfera_1b9d3111.png"
            alt="Zeno"
            className="h-7 w-7 shrink-0 rounded-full object-contain"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <MailOpen className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />
              <span className="truncate text-xs font-semibold text-[#0F6CBD] dark:text-[#479EF5]">
                {file.name.toLowerCase().endsWith('.eml')
                  ? 'Apertura rapida email (.EML)'
                  : 'Apertura rapida email Outlook (.MSG)'}
              </span>
            </div>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">{file.name}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isLoggingIn}
            onClick={onSignIn}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-60"
            title="Accedi per rispondere, inoltrare o aprire tutta la posta in Zeno"
          >
            {isLoggingIn ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <LogIn className="h-3.5 w-3.5" />
            )}
            {savedAccountEmail
              ? `Accedi (${savedAccountEmail}) e apri in Zeno`
              : 'Accedi a Zeno Mail'}
          </button>
          <button
            type="button"
            onClick={onCloseToSignIn}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <X className="h-3.5 w-3.5" />
            Chiudi anteprima
          </button>
        </div>
      </header>

      <main className="zeno-scroll flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto max-w-4xl">
          {loading ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-12 text-center dark:border-slate-800 dark:bg-slate-900">
              <Loader2 className="h-7 w-7 animate-spin text-[#0F6CBD]" />
              <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-200">
                Apertura del messaggio in corso...
              </p>
            </div>
          ) : errorMsg || !parsed ? (
            <div className="rounded-xl border border-red-200 bg-white p-6 dark:border-red-900/50 dark:bg-slate-900">
              <p className="text-sm font-semibold text-red-700 dark:text-red-300">
                {errorMsg || 'Impossibile aprire questo file email.'}
              </p>
              <button
                type="button"
                onClick={onCloseToSignIn}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
              >
                Torna al login di Zeno
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div className="min-w-0 flex-1">
                  <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    {parsed.subject}
                  </h1>
                  <div className="mt-1.5 space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                    <div>
                      <strong>{parsed.senderName}</strong>{' '}
                      {parsed.senderEmail &&
                      parsed.senderEmail.toLowerCase() !== parsed.senderName.toLowerCase()
                        ? `<${parsed.senderEmail}>`
                        : ''}
                    </div>
                    <div>
                      A: {parsed.displayTo || '—'}
                      {parsed.displayCc ? ` · Cc: ${parsed.displayCc}` : ''}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {new Date(parsed.deliveryTime).toLocaleString('it-IT')}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void printEmailDocument(buildPrintableDoc(parsed))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Printer className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                    Stampa
                  </button>
                  <button
                    type="button"
                    disabled={exportingPdf}
                    onClick={async () => {
                      setExportingPdf(true);
                      try {
                        await exportEmailToPdf(buildPrintableDoc(parsed));
                      } finally {
                        setExportingPdf(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {exportingPdf ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />
                    ) : (
                      <FileText className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                    )}
                    Stampa PDF
                  </button>
                </div>
              </div>

              {parsed.attachments.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {parsed.attachments.map((att) => {
                    const canPreview = isPreviewableAttachment(att.filename, att.mimeType);
                    return (
                      <div
                        key={att.index}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (canPreview) {
                              openAttachmentPreview(parsed, att.index);
                            } else {
                              downloadAttachment(att.readBlob(), att.filename);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 text-left hover:text-[#0F6CBD] dark:hover:text-[#479EF5]"
                        >
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="max-w-[200px] truncate">{att.filename}</span>
                        </button>
                        {canPreview && (
                          <button
                            type="button"
                            onClick={() => openAttachmentPreview(parsed, att.index)}
                            className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                            title="Anteprima in Zeno"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => downloadAttachment(att.readBlob(), att.filename)}
                          className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                          title="Scarica allegato"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {inlinePreview && (
                <div className="mt-4">
                  <InlineAttachmentViewer
                    items={inlinePreview.items}
                    index={inlinePreview.index}
                    onChangeIndex={(nextIdx) =>
                      setInlinePreview((prev) => (prev ? { ...prev, index: nextIdx } : prev))
                    }
                    onClose={() => setInlinePreview(null)}
                    onExpandFullscreen={() =>
                      setFullscreenPreview({
                        items: inlinePreview.items,
                        initialIndex: inlinePreview.index,
                      })
                    }
                    onError={(msg) => setErrorMsg(msg)}
                  />
                </div>
              )}

              <div
                data-email-paper="1"
                className="mt-4 rounded-lg border border-slate-100 bg-white p-4 text-slate-900"
              >
                {parsed.bodyHtml ? (
                  <div
                    className="email-html-body"
                    dangerouslySetInnerHTML={{
                      __html: sanitizeEmailHtmlWithImages(parsed.bodyHtml),
                    }}
                  />
                ) : (
                  <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
                    {parsed.bodyText || '(Messaggio senza contenuto)'}
                  </pre>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {fullscreenPreview && (
        <AttachmentPreviewModal
          items={fullscreenPreview.items}
          initialIndex={fullscreenPreview.initialIndex}
          onClose={() => setFullscreenPreview(null)}
          onError={(msg) => setErrorMsg(msg)}
        />
      )}
    </div>
  );
};
