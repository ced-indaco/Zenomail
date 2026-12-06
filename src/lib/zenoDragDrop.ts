export const ZENO_MAIL_MIME = 'application/x-zeno-mail';
export const ZENO_DRIVE_MIME = 'application/x-zeno-drive-file';

export interface ZenoDraggedMail {
  threadIds: string[];
  threadId: string;
  subject: string;
  fromName: string;
  fromEmail: string;
  snippet: string;
}

export interface ZenoDraggedDriveFile {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  size?: string;
}

export function parseDraggedMail(dt: DataTransfer | null | undefined): ZenoDraggedMail | null {
  if (!dt) return null;
  try {
    const raw = dt.getData(ZENO_MAIL_MIME);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ZenoDraggedMail>;
    if (!parsed || typeof parsed.threadId !== 'string') return null;
    return {
      threadIds: Array.isArray(parsed.threadIds) ? parsed.threadIds : [parsed.threadId],
      threadId: parsed.threadId,
      subject: parsed.subject || '(Nessun oggetto)',
      fromName: parsed.fromName || '',
      fromEmail: parsed.fromEmail || '',
      snippet: parsed.snippet || '',
    };
  } catch {
    return null;
  }
}

export function parseDraggedDriveFile(
  dt: DataTransfer | null | undefined
): ZenoDraggedDriveFile | null {
  if (!dt) return null;
  try {
    const raw = dt.getData(ZENO_DRIVE_MIME);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ZenoDraggedDriveFile>;
    if (!parsed || typeof parsed.id !== 'string' || typeof parsed.name !== 'string') return null;
    return {
      id: parsed.id,
      name: parsed.name,
      mimeType: parsed.mimeType || 'application/octet-stream',
      webViewLink: parsed.webViewLink,
      size: parsed.size,
    };
  } catch {
    return null;
  }
}
