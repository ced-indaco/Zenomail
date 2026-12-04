import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';

export interface PrintableEmailMessage {
  subject: string;
  fromName: string;
  fromEmail: string;
  to: string;
  cc?: string;
  dateMs: number;
  htmlBody?: string;
  textBody?: string;
  attachments?: { filename: string; size?: number }[];
}

export interface PrintableEmailDocument {
  threadSubject: string;
  messages: PrintableEmailMessage[];
}

function escapeHtml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateIt(ts: number): string {
  try {
    return new Date(ts || Date.now()).toLocaleString('it-IT', {
      weekday: 'short',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function sanitizePdfFilename(subject: string): string {
  const clean = (subject || 'email')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
  return `${clean || 'email'}.pdf`;
}

function buildPrintableInnerHtml(docData: PrintableEmailDocument, stripExternalImages = false): string {
  const messageBlocks = docData.messages
    .map((msg, idx) => {
      const fromText =
        msg.fromEmail && msg.fromEmail.toLowerCase() !== msg.fromName.toLowerCase()
          ? `${msg.fromName} <${msg.fromEmail}>`
          : msg.fromName || msg.fromEmail || 'Sconosciuto';

      const attachmentsHtml =
        msg.attachments && msg.attachments.length > 0
          ? `<div style="margin: 10px 0 12px 0; padding: 8px 10px; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; font-size: 11px; color: #334155;">
              <strong style="color: #0f172a;">Allegati (${msg.attachments.length}):</strong>
              ${msg.attachments
                .map((att) => {
                  const sz = formatFileSize(att.size);
                  return `<span style="display: inline-block; margin: 2px 6px 2px 0; padding: 2px 6px; background-color: #ffffff; border: 1px solid #cbd5e1; border-radius: 4px;">${escapeHtml(
                    att.filename
                  )}${sz ? ` (${sz})` : ''}</span>`;
                })
                .join('')}
            </div>`
          : '';

      let bodyHtml = msg.htmlBody
        ? msg.htmlBody
        : `<pre style="white-space: pre-wrap; font-family: Arial, Helvetica, sans-serif; font-size: 13px; line-height: 1.55; color: #1e293b; margin: 0;">${escapeHtml(
            msg.textBody || ''
          )}</pre>`;

      if (stripExternalImages && msg.htmlBody) {
        bodyHtml = bodyHtml.replace(
          /<img\b[^>]*\bsrc=["'](https?:[^"']+)["'][^>]*>/gi,
          '<span style="display:inline-block;padding:2px 6px;border:1px solid #cbd5e1;border-radius:4px;font-size:11px;color:#64748b;background:#f8fafc;">[Immagine esterna]</span>'
        );
      }

      return `
        <article style="${
          idx > 0 ? 'margin-top: 20px; padding-top: 16px; border-top: 2px solid #cbd5e1;' : ''
        } page-break-inside: auto;">
          <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; margin-bottom: 12px;">
            <div style="font-size: 13px; font-weight: 700; color: #0f172a; margin-bottom: 4px;">
              ${escapeHtml(fromText)}
            </div>
            <div style="font-size: 11.5px; color: #475569; line-height: 1.45;">
              <div><strong>Data:</strong> ${escapeHtml(formatDateIt(msg.dateMs))}</div>
              <div><strong>A:</strong> ${escapeHtml(msg.to || '—')}</div>
              ${msg.cc ? `<div><strong>Cc:</strong> ${escapeHtml(msg.cc)}</div>` : ''}
              ${
                docData.messages.length > 1 && msg.subject
                  ? `<div><strong>Oggetto:</strong> ${escapeHtml(msg.subject)}</div>`
                  : ''
              }
            </div>
          </div>
          ${attachmentsHtml}
          <div style="font-size: 13px; line-height: 1.55; color: #0f172a; word-break: break-word; overflow-wrap: anywhere;">
            ${bodyHtml}
          </div>
        </article>
      `;
    })
    .join('');

  return `
    <div style="font-family: Arial, Helvetica, sans-serif; color: #0f172a; background-color: #ffffff; max-width: 100%; box-sizing: border-box;">
      <header style="border-bottom: 2px solid #0F6CBD; padding-bottom: 10px; margin-bottom: 16px;">
        <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 4px;">
          <span style="font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #0F6CBD;">
            Zeno Mail
          </span>
          <span style="font-size: 10.5px; color: #64748b;">
            Stampato il ${escapeHtml(formatDateIt(Date.now()))}
          </span>
        </div>
        <h1 style="margin: 0; font-size: 18px; line-height: 1.3; font-weight: 700; color: #0f172a;">
          ${escapeHtml(docData.threadSubject || '(Nessun oggetto)')}
        </h1>
      </header>
      ${messageBlocks}
    </div>
  `;
}

export async function printEmailDocument(docData: PrintableEmailDocument): Promise<void> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 800);
  };

  try {
    const idoc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!idoc || !iframe.contentWindow) {
      throw new Error('Impossibile inizializzare il documento di stampa.');
    }

    const html = `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(docData.threadSubject || 'Email Zeno Mail')}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: Arial, Helvetica, sans-serif;
    }
    img { max-width: 100% !important; height: auto !important; }
    table { max-width: 100% !important; border-collapse: collapse; }
    a { color: #0F6CBD; text-decoration: underline; }
    blockquote { border-left: 3px solid #cbd5e1; margin: 8px 0; padding-left: 10px; color: #475569; }
  </style>
</head>
<body>
  ${buildPrintableInnerHtml(docData, false)}
</body>
</html>`;

    idoc.open();
    idoc.write(html);
    idoc.close();

    // Wait briefly for inline or remote images inside the print iframe to settle
    const imgs = Array.from(idoc.querySelectorAll('img'));
    if (imgs.length > 0) {
      await Promise.race([
        Promise.all(
          imgs.map(
            (img) =>
              new Promise<void>((resolve) => {
                if (img.complete) {
                  resolve();
                  return;
                }
                img.addEventListener('load', () => resolve(), { once: true });
                img.addEventListener('error', () => resolve(), { once: true });
              })
          )
        ),
        new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
      ]);
    }

    const win = iframe.contentWindow;
    win.addEventListener('afterprint', cleanup, { once: true });
    win.focus();
    win.print();

    // Safety cleanup if browser does not fire afterprint synchronously
    window.setTimeout(cleanup, 60_000);
  } catch (err) {
    cleanup();
    throw err;
  }
}

async function renderContainerToCanvas(
  docData: PrintableEmailDocument,
  stripExternalImages: boolean
): Promise<HTMLCanvasElement> {
  const host = document.createElement('div');
  host.id = 'zeno-pdf-export-host';
  host.style.position = 'fixed';
  host.style.left = '-10000px';
  host.style.top = '0';
  host.style.width = '794px';
  host.style.backgroundColor = '#ffffff';
  host.style.color = '#0f172a';
  host.style.padding = '34px';
  host.style.boxSizing = 'border-box';
  host.style.zIndex = '-1';
  host.innerHTML = buildPrintableInnerHtml(docData, stripExternalImages);
  document.body.appendChild(host);

  try {
    const imgs = Array.from(host.querySelectorAll('img'));
    if (imgs.length > 0) {
      await Promise.race([
        Promise.all(
          imgs.map(
            (img) =>
              new Promise<void>((resolve) => {
                if (!img.src.startsWith('data:')) {
                  img.crossOrigin = 'anonymous';
                }
                img.style.maxWidth = '100%';
                img.style.height = 'auto';
                if (img.complete) {
                  resolve();
                  return;
                }
                img.addEventListener('load', () => resolve(), { once: true });
                img.addEventListener('error', () => resolve(), { once: true });
              })
          )
        ),
        new Promise<void>((resolve) => window.setTimeout(resolve, 2000)),
      ]);
    }

    return await html2canvas(host, {
      scale: 2,
      backgroundColor: '#ffffff',
      useCORS: true,
      allowTaint: false,
      logging: false,
      windowWidth: 794,
      onclone: (clonedDoc) => {
        // Strip Tailwind v4 stylesheets using oklch()/lab() which crash html2canvas's CSS parser
        const stylesheets = clonedDoc.querySelectorAll('link[rel="stylesheet"], style');
        stylesheets.forEach((el) => el.remove());

        const style = clonedDoc.createElement('style');
        style.textContent = `
          * { box-sizing: border-box; color: inherit; }
          html, body { margin: 0; padding: 0; background: #ffffff; color: #0f172a; font-family: Arial, Helvetica, sans-serif; }
          #zeno-pdf-export-host img { max-width: 100%; height: auto; }
          #zeno-pdf-export-host table { max-width: 100%; border-collapse: collapse; }
          #zeno-pdf-export-host a { color: #0F6CBD; text-decoration: underline; }
          #zeno-pdf-export-host blockquote { border-left: 3px solid #cbd5e1; margin: 8px 0; padding-left: 10px; color: #475569; }
        `;
        clonedDoc.head.appendChild(style);
      },
    });
  } finally {
    if (host.parentNode) {
      host.parentNode.removeChild(host);
    }
  }
}

export async function exportEmailToPdf(
  docData: PrintableEmailDocument,
  filename?: string
): Promise<string> {
  let canvas: HTMLCanvasElement;
  try {
    canvas = await renderContainerToCanvas(docData, false);
  } catch {
    // Fallback if cross-origin images without CORS headers tainted the canvas
    canvas = await renderContainerToCanvas(docData, true);
  }

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidthMm = pdf.internal.pageSize.getWidth();
  const pageHeightMm = pdf.internal.pageSize.getHeight();
  const marginMm = 10;
  const contentWidthMm = pageWidthMm - marginMm * 2;
  const contentHeightMm = pageHeightMm - marginMm * 2;

  const pxPerMm = canvas.width / contentWidthMm;
  const pageSliceHeightPx = Math.max(1, Math.floor(contentHeightMm * pxPerMm));

  let offsetY = 0;
  let pageIndex = 0;

  while (offsetY < canvas.height) {
    const sliceHeight = Math.min(pageSliceHeightPx, canvas.height - offsetY);
    const sliceCanvas = document.createElement('canvas');
    sliceCanvas.width = canvas.width;
    sliceCanvas.height = sliceHeight;

    const ctx = sliceCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
      ctx.drawImage(
        canvas,
        0,
        offsetY,
        canvas.width,
        sliceHeight,
        0,
        0,
        sliceCanvas.width,
        sliceHeight
      );
    }

    const imgData = sliceCanvas.toDataURL('image/jpeg', 0.92);
    const sliceHeightMm = sliceHeight / pxPerMm;

    if (pageIndex > 0) {
      pdf.addPage();
    }
    pdf.addImage(imgData, 'JPEG', marginMm, marginMm, contentWidthMm, sliceHeightMm, undefined, 'FAST');

    offsetY += sliceHeight;
    pageIndex++;
  }

  const outName = filename || sanitizePdfFilename(docData.threadSubject);
  pdf.save(outName);
  return outName;
}
