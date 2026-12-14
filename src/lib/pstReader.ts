import { Buffer } from 'buffer';
import type { PSTFile, PSTFolder, PSTMessage } from 'pst-extractor';

export interface PstAttachmentItem {
  index: number;
  filename: string;
  size: number;
  readBlob: () => Blob | null;
}

export interface PstEmailItem {
  id: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  displayTo: string;
  displayCc: string;
  deliveryTime: number;
  bodyText: string;
  bodyHtml: string;
  hasAttachments: boolean;
  isRead: boolean;
  attachments: PstAttachmentItem[];
}

export interface PstFolderNode {
  id: string;
  name: string;
  emailCount: number;
  unreadCount: number;
  emails: PstEmailItem[];
  subfolders: PstFolderNode[];
}

function ensureGlobalBuffer() {
  if (typeof globalThis !== 'undefined' && !(globalThis as unknown as { Buffer?: typeof Buffer }).Buffer) {
    (globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
  }
}

function readPstAttachmentBlob(msg: PSTMessage, idx: number, filename: string): Blob | null {
  try {
    const att = msg.getAttachment(idx);
    const stream = att?.fileInputStream;
    if (!stream) return null;
    const chunks: Uint8Array[] = [];
    const block = Buffer.alloc(8176);
    let read = stream.readBlock(block);
    while (read > 0) {
      chunks.push(new Uint8Array(block.subarray(0, read)));
      read = stream.readBlock(block);
    }
    const ext = filename.split('.').pop()?.toLowerCase() || '';
    const mime =
      ext === 'pdf'
        ? 'application/pdf'
        : ext === 'png'
        ? 'image/png'
        : ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'txt'
        ? 'text/plain'
        : 'application/octet-stream';
    return new Blob(chunks as BlobPart[], { type: mime });
  } catch {
    return null;
  }
}

function walkPstFolder(folder: PSTFolder, pathPrefix: string, maxEmailsPerFolder = 2000): PstFolderNode {
  const folderName = folder.displayName || 'Cartella';
  const nodeId = `${pathPrefix}/${folderName}`;
  const emails: PstEmailItem[] = [];

  if (folder.contentCount > 0) {
    try {
      let child = folder.getNextChild();
      let count = 0;
      while (child !== null && count < maxEmailsPerFolder) {
        if (child && typeof child.subject === 'string') {
          const msg = child as PSTMessage;
          const attachments: PstAttachmentItem[] = [];
          const attCount = msg.numberOfAttachments || 0;
          for (let i = 0; i < attCount; i++) {
            try {
              const att = msg.getAttachment(i);
              const fname = att?.longFilename || att?.filename || `allegato-${i + 1}`;
              attachments.push({
                index: i,
                filename: fname,
                size: att?.filesize || att?.size || 0,
                readBlob: () => readPstAttachmentBlob(msg, i, fname),
              });
            } catch {
              // skip unreadable attachment metadata
            }
          }

          emails.push({
            id: `${nodeId}-${msg.descriptorNodeId?.toString() || count}`,
            subject: msg.subject || '(Nessun oggetto)',
            senderName: msg.senderName || msg.sentRepresentingName || 'Mittente sconosciuto',
            senderEmail: msg.senderEmailAddress || msg.sentRepresentingEmailAddress || '',
            displayTo: msg.displayTo || '',
            displayCc: msg.displayCC || '',
            deliveryTime: msg.messageDeliveryTime ? msg.messageDeliveryTime.getTime() : Date.now(),
            bodyText: msg.body || '',
            bodyHtml: msg.bodyHTML || '',
            hasAttachments: msg.hasAttachments || attachments.length > 0,
            isRead: msg.isRead ?? true,
            attachments,
          });
          count++;
        }
        child = folder.getNextChild();
      }
      emails.sort((a, b) => b.deliveryTime - a.deliveryTime);
    } catch {
      // ignore folder read error
    }
  }

  const subfolders: PstFolderNode[] = [];
  if (folder.hasSubfolders) {
    try {
      const subs = folder.getSubFolders();
      for (const sub of subs) {
        subfolders.push(walkPstFolder(sub, nodeId, maxEmailsPerFolder));
      }
    } catch {
      // ignore subfolder error
    }
  }

  return {
    id: nodeId,
    name: folderName,
    emailCount: emails.length,
    unreadCount: folder.unreadCount || 0,
    emails,
    subfolders,
  };
}

export function countFolderMessages(node: PstFolderNode): number {
  return node.emails.length + node.subfolders.reduce((acc, s) => acc + countFolderMessages(s), 0);
}

export async function parsePstBuffer(
  arrayBuf: ArrayBuffer,
  filename: string,
  sizeBytes: number
): Promise<{
  filename: string;
  sizeBytes: number;
  rootFolder: PstFolderNode;
  totalMessages: number;
}> {
  ensureGlobalBuffer();
  const buf = Buffer.from(arrayBuf);
  const { PSTFile: PSTFileCtor } = await import('pst-extractor');
  const pstFile: PSTFile = new PSTFileCtor(buf);
  const root = pstFile.getRootFolder();
  const rootFolder = walkPstFolder(root, 'root');

  return {
    filename,
    sizeBytes,
    rootFolder,
    totalMessages: countFolderMessages(rootFolder),
  };
}

export async function parsePstArchive(file: File): Promise<{
  filename: string;
  sizeBytes: number;
  rootFolder: PstFolderNode;
  totalMessages: number;
  arrayBuffer: ArrayBuffer;
}> {
  const arrayBuffer = await file.arrayBuffer();
  const parsed = await parsePstBuffer(arrayBuffer, file.name, file.size);
  return {
    ...parsed,
    arrayBuffer,
  };
}

