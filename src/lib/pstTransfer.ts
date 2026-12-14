import { isAttachmentReferencedInline, replaceCidUrlsInHtml, resolveMissingCidImages } from './emailImages';
import {
  createLabel,
  downloadAttachment,
  getSingleMessageAsThread,
  getThread,
  GmailLabel,
  importEmailToGmail,
  listLabels,
  OutgoingAttachment,
  WorkspaceAuthError,
} from './gmailApi';
import { PstEmailItem, PstFolderNode } from './pstReader';
import {
  removeEmailsFromPstArchive,
  StoredPstAttachment,
  StoredPstEmail,
} from './pstStorage';

export interface FlatPstFolderEntry {
  node: PstFolderNode;
  depth: number;
}

export function flattenPstFolderTree(
  node: PstFolderNode,
  depth = 0
): FlatPstFolderEntry[] {
  const result: FlatPstFolderEntry[] = [];
  if (depth > 0 || node.emailCount > 0 || node.subfolders.length === 0) {
    result.push({ node, depth });
  }
  for (const sub of node.subfolders) {
    result.push(...flattenPstFolderTree(sub, depth + 1));
  }
  return result;
}

export function findPstFolderById(node: PstFolderNode, targetId: string): PstFolderNode | null {
  if (node.id === targetId) return node;
  for (const sub of node.subfolders) {
    const found = findPstFolderById(sub, targetId);
    if (found) return found;
  }
  return null;
}

export function formatPstSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const idx = str.indexOf(',');
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.onerror = () => reject(new Error('Lettura allegato non riuscita.'));
    reader.readAsDataURL(blob);
  });
}

export async function extractGmailItemsToStoredPstEmails(
  token: string,
  itemIds: string[],
  isConversationView: boolean,
  options?: {
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, subject: string) => void;
  }
): Promise<StoredPstEmail[]> {
  const collected: StoredPstEmail[] = [];
  const total = itemIds.length;

  for (let i = 0; i < total; i++) {
    if (options?.signal?.aborted) break;
    const itemId = itemIds[i];
    const full = isConversationView
      ? await getThread(token, itemId)
      : await getSingleMessageAsThread(token, itemId);

    const msgs = full.messages || [];
    const lastSubj = full.lastMessage?.subject || msgs[0]?.subject || '(Nessun oggetto)';
    options?.onProgress?.(i, total, lastSubj);

    for (const msg of msgs) {
      if (options?.signal?.aborted) break;
      let htmlBody = msg.htmlBody || '';
      if (htmlBody) {
        try {
          const cidMap = await resolveMissingCidImages(token, msg);
          htmlBody = replaceCidUrlsInHtml(htmlBody, cidMap, false);
        } catch {
          // keep original html if cid resolution fails
        }
      }

      const storedAtts: StoredPstAttachment[] = [];
      for (const att of msg.attachments || []) {
        if (isAttachmentReferencedInline(att, msg.htmlBody || '')) continue;
        if (att.size > 20 * 1024 * 1024) continue;
        try {
          const blob = await downloadAttachment(token, msg.id, att);
          const data = await blob.arrayBuffer();
          storedAtts.push({
            filename: att.filename || 'allegato',
            mimeType: att.mimeType || blob.type || 'application/octet-stream',
            data,
          });
        } catch (err) {
          if (err instanceof WorkspaceAuthError) throw err;
          // skip unreadable attachment
        }
      }

      collected.push({
        id: `zmail_${msg.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        subject: msg.subject || '(Nessun oggetto)',
        senderName: msg.fromName || msg.fromEmail || 'Mittente',
        senderEmail: msg.fromEmail || '',
        displayTo: msg.to || '',
        displayCc: msg.cc || '',
        deliveryTime: msg.internalDate || Date.now(),
        bodyText: msg.textBody || '',
        bodyHtml: htmlBody,
        hasAttachments: storedAtts.length > 0,
        isRead: !msg.isUnread,
        attachments: storedAtts,
        sourceThreadId: full.id,
        sourceMessageId: msg.id,
      });
    }

    options?.onProgress?.(i + 1, total, lastSubj);
  }

  return collected;
}

export interface PstToGmailBatchOptions {
  archiveId: string;
  emails: PstEmailItem[];
  targetMode: 'inbox' | 'archive' | 'existing_label' | 'new_label';
  existingLabelId?: string;
  newLabelName?: string;
  alsoKeepInInbox?: boolean;
  includeAttachments: boolean;
  preserveUnreadStatus: boolean;
  removeFromPstAfterSuccess: boolean;
  signal?: AbortSignal;
  onProgress?: (p: {
    done: number;
    total: number;
    succeeded: number;
    failed: number;
    currentSubject: string;
  }) => void;
}

export interface PstToGmailBatchResult {
  succeeded: number;
  failed: number;
  aborted: boolean;
  targetLabelDisplay: string;
  targetLabelIds: string[];
  transferredEmailIds: string[];
}

export async function importPstEmailsToGmailBatch(
  token: string,
  options: PstToGmailBatchOptions
): Promise<PstToGmailBatchResult> {
  const {
    archiveId,
    emails,
    targetMode,
    existingLabelId,
    newLabelName,
    alsoKeepInInbox,
    includeAttachments,
    preserveUnreadStatus,
    removeFromPstAfterSuccess,
    signal,
    onProgress,
  } = options;

  let targetLabelIds: string[] = [];
  let targetLabelDisplay = 'Archivio';

  if (targetMode === 'inbox') {
    targetLabelIds = ['INBOX'];
    targetLabelDisplay = 'Posta in arrivo';
  } else if (targetMode === 'archive') {
    targetLabelIds = [];
    targetLabelDisplay = 'Archivio (Tutte le email)';
  } else if (targetMode === 'existing_label') {
    if (!existingLabelId) throw new Error('Seleziona una cartella o etichetta di destinazione.');
    const labels: GmailLabel[] = await listLabels(token, false).catch(() => []);
    const matched = labels.find((l) => l.id === existingLabelId);
    targetLabelDisplay = matched?.name || 'Cartella Gmail';
    targetLabelIds = alsoKeepInInbox ? [existingLabelId, 'INBOX'] : [existingLabelId];
  } else if (targetMode === 'new_label') {
    const cleanName = (newLabelName || '').trim();
    if (!cleanName) throw new Error('Inserisci il nome della nuova cartella o etichetta.');
    const labels: GmailLabel[] = await listLabels(token, false).catch(() => []);
    const existingMatch = labels.find(
      (l) => l.name.toLowerCase() === cleanName.toLowerCase()
    );
    const label = existingMatch || (await createLabel(token, cleanName));
    targetLabelDisplay = label.name;
    targetLabelIds = alsoKeepInInbox ? [label.id, 'INBOX'] : [label.id];
  }

  let succeeded = 0;
  let failed = 0;
  let aborted = false;
  const transferredEmailIds: string[] = [];
  const total = emails.length;

  onProgress?.({
    done: 0,
    total,
    succeeded: 0,
    failed: 0,
    currentSubject: '',
  });

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) {
      aborted = true;
      break;
    }
    const msg = emails[i];
    onProgress?.({
      done: i,
      total,
      succeeded,
      failed,
      currentSubject: msg.subject,
    });

    try {
      const outgoingAtts: OutgoingAttachment[] = [];
      if (includeAttachments && msg.attachments.length > 0) {
        let totalAttBytes = 0;
        for (const att of msg.attachments) {
          if (att.size > 8 * 1024 * 1024 || totalAttBytes + att.size > 12 * 1024 * 1024) {
            continue;
          }
          const blob = att.readBlob();
          if (!blob || blob.size > 8 * 1024 * 1024) continue;
          const b64 = await blobToBase64(blob);
          totalAttBytes += blob.size;
          outgoingAtts.push({
            filename: att.filename,
            mimeType: blob.type || 'application/octet-stream',
            base64Content: b64,
          });
        }
      }

      await importEmailToGmail(
        token,
        {
          fromName: msg.senderName,
          fromEmail: msg.senderEmail,
          to: msg.displayTo,
          cc: msg.displayCc,
          subject: msg.subject,
          deliveryTime: msg.deliveryTime,
          htmlBody: msg.bodyHtml,
          textBody: msg.bodyText,
          attachments: outgoingAtts,
          labelIds: targetLabelIds,
          markAsUnread: preserveUnreadStatus ? !msg.isRead : false,
        },
        {
          signal,
          onRateLimitWait: (waitMs) => {
            const sec = Math.max(1, Math.ceil(waitMs / 1000));
            onProgress?.({
              done: i,
              total,
              succeeded,
              failed,
              currentSubject: `Pausa automatica limiti Gmail (${sec}s) per "${msg.subject}"…`,
            });
          },
        }
      );
      succeeded++;
      transferredEmailIds.push(msg.id);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        if (removeFromPstAfterSuccess && transferredEmailIds.length > 0) {
          await removeEmailsFromPstArchive(archiveId, transferredEmailIds).catch(() => {});
        }
        throw err;
      }
      if ((err as { name?: string })?.name === 'AbortError' || signal?.aborted) {
        aborted = true;
        break;
      }
      failed++;
    }

    onProgress?.({
      done: i + 1,
      total,
      succeeded,
      failed,
      currentSubject: msg.subject,
    });

    if (i < total - 1 && !signal?.aborted) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 450);
        signal?.addEventListener(
          'abort',
          () => {
            window.clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      });
    }
  }

  if (removeFromPstAfterSuccess && transferredEmailIds.length > 0) {
    await removeEmailsFromPstArchive(archiveId, transferredEmailIds);
  }

  return {
    succeeded,
    failed,
    aborted,
    targetLabelDisplay,
    targetLabelIds,
    transferredEmailIds,
  };
}
