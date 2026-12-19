import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  Archive,
  CheckSquare,
  Copy,
  Database,
  Download,
  Eye,
  Filter,
  Folder,
  FolderOpen,
  FolderPlus,
  Forward,
  GripVertical,
  HardDriveUpload,
  Laptop,
  Loader2,
  Mail,
  MailCheck,
  Monitor,
  Paperclip,
  Plus,
  Search,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  parsePstArchive,
  PstAttachmentItem,
  PstEmailItem,
  PstFolderNode,
} from '../lib/pstReader';
import {
  createFolderInPstArchive,
  createZenoPstArchive,
  deleteSavedPstArchive,
  listSavedPstArchives,
  loadHydratedPstArchive,
  SavedPstMeta,
  savePstArchive,
  subscribePstArchivesChanged,
} from '../lib/pstStorage';
import {
  findPstFolderById,
  flattenPstFolderTree,
  formatPstSize,
} from '../lib/pstTransfer';
import { auth } from '../lib/workspaceAuth';
import {
  deletePstRegistryEntryByFilename,
  deletePstRegistryEntryById,
  getCurrentZenoInterfaceLabel,
  getOrCreatePstDeviceId,
  subscribePstRegistry,
  upsertPstRegistryEntry,
  ZenoPstRegistryEntry,
} from '../lib/pstRegistryService';
import { uploadFileToDrive, WorkspaceContact } from '../lib/workspaceApis';
import {
  createLabel,
  GmailLabel,
  importEmailToGmail,
  listLabels,
  OutgoingAttachment,
  WorkspaceAuthError,
} from '../lib/gmailApi';
import { buildMsgBlob, parseMsgFile, sanitizeMsgFilename } from '../lib/msgFormat';
import { buildEmlBlob, parseEmlFile, sanitizeEmlFilename } from '../lib/emlFormat';
import {
  AttachmentPreviewModal,
  isPreviewableAttachment,
  PreviewAttachmentItem,
} from './AttachmentPreviewModal';
import { ComposeInitialState } from './ComposeModal';
import { UserAvatar } from './UserAvatar';
import { EmailContactInput } from './EmailContactInput';
import { PstTransferModal } from './PstTransferModal';

interface PstViewerProps {
  token: string;
  contacts?: WorkspaceContact[];
  onForwardViaGmail: (initial: ComposeInitialState) => void;
  onWorkspaceMutated?: () => void;
  onAuthExpired: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface SearchableEmailEntry {
  email: PstEmailItem;
  folderName: string;
  folderId: string;
}

async function blobToBase64(blob: Blob): Promise<string> {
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

export const PstViewer: React.FC<PstViewerProps> = ({
  token,
  contacts = [],
  onForwardViaGmail,
  onWorkspaceMutated,
  onAuthExpired,
  onNotify,
}) => {
  const [savedArchives, setSavedArchives] = useState<SavedPstMeta[]>([]);
  const [activeSavedId, setActiveSavedId] = useState<string | null>(null);
  const activeSavedIdRef = useRef<string | null>(null);
  activeSavedIdRef.current = activeSavedId;
  const [archiveInfo, setArchiveInfo] = useState<{
    filename: string;
    sizeBytes: number;
    rootFolder: PstFolderNode;
    totalMessages: number;
    kind?: 'imported' | 'zeno';
  } | null>(null);
  const [parsing, setParsing] = useState(false);
  const [restoringSaved, setRestoringSaved] = useState(true);
  const [selectedFolder, setSelectedFolder] = useState<PstFolderNode | null>(null);
  const selectedFolderRef = useRef<PstFolderNode | null>(null);
  selectedFolderRef.current = selectedFolder;
  const [selectedEmail, setSelectedEmail] = useState<PstEmailItem | null>(null);
  const [checkedEmailIds, setCheckedEmailIds] = useState<string[]>([]);

  // Cross-device PST registry (metadata only: filename + which PWA/browser/PC holds it)
  const [firebaseUid, setFirebaseUid] = useState<string | null>(() => auth.currentUser?.uid || null);
  const [registryEntries, setRegistryEntries] = useState<ZenoPstRegistryEntry[]>([]);
  const [registryReady, setRegistryReady] = useState(false);
  const currentDeviceId = useMemo(() => getOrCreatePstDeviceId(), []);
  const currentInterfaceLabel = useMemo(() => getCurrentZenoInterfaceLabel(), []);
  const localBackfilledRef = useRef<Set<string>>(new Set());

  // Create new Zeno .PST & new folder inside .PST
  const [showCreatePstBar, setShowCreatePstBar] = useState(false);
  const [newPstName, setNewPstName] = useState('');
  const [creatingPst, setCreatingPst] = useState(false);
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  // Copy / Transfer selected PST emails to Zeno Gmail
  const [pstTransferModal, setPstTransferModal] = useState<{
    emails: PstEmailItem[];
    defaultAction: 'copy' | 'transfer';
  } | null>(null);

  // Basic + Advanced Search state
  const [search, setSearch] = useState('');
  const [showAdvancedSearch, setShowAdvancedSearch] = useState(false);
  const [searchScope, setSearchScope] = useState<'folder' | 'archive'>('folder');
  const [filterSender, setFilterSender] = useState('');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [filterOnlyAttachments, setFilterOnlyAttachments] = useState(false);

  // Bulk Gmail Import modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [gmailLabels, setGmailLabels] = useState<GmailLabel[]>([]);
  const [loadingLabels, setLoadingLabels] = useState(false);
  const [selectedImportFolderIds, setSelectedImportFolderIds] = useState<string[]>([]);
  const [labelMode, setLabelMode] = useState<'existing' | 'new'>('new');
  const [targetExistingLabelId, setTargetExistingLabelId] = useState('');
  const [newGmailLabelName, setNewGmailLabelName] = useState('Archivio PST');
  const [preserveUnreadStatus, setPreserveUnreadStatus] = useState(false);
  const [includeImportAttachments, setIncludeImportAttachments] = useState(true);
  const [importingBulk, setImportingBulk] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    done: number;
    total: number;
    succeeded: number;
    failed: number;
    currentSubject: string;
  } | null>(null);
  const cancelImportRef = useRef(false);

  const [uploadingDrive, setUploadingDrive] = useState(false);
  const [previewState, setPreviewState] = useState<{
    items: PreviewAttachmentItem[];
    initialIndex: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragExportUrlsRef = useRef<string[]>([]);
  const dragExportCacheRef = useRef<
    Map<
      string,
      {
        emlUrl: string;
        emlName: string;
        msgUrl: string;
        msgName: string;
        withAttachments: boolean;
      }
    >
  >(new Map());
  const preferredDragFormatRef = useRef<'eml' | 'msg'>('eml');

  const applyParsedArchive = useCallback(
    (
      parsed: {
        filename: string;
        sizeBytes: number;
        rootFolder: PstFolderNode;
        totalMessages: number;
        kind?: 'imported' | 'zeno';
      },
      preferredFolderId?: string
    ) => {
      setArchiveInfo(parsed);
      setCheckedEmailIds([]);
      const flat = flattenPstFolderTree(parsed.rootFolder);
      const preferred = preferredFolderId
        ? findPstFolderById(parsed.rootFolder, preferredFolderId)
        : null;
      const firstFolder =
        preferred ||
        flat.find((f) => f.node.emailCount > 0)?.node ||
        flat[0]?.node ||
        parsed.rootFolder;
      setSelectedFolder(firstFolder);
      setSelectedEmail(firstFolder.emails[0] || null);
    },
    []
  );

  const openSavedById = useCallback(
    async (id: string, preserveFolderId?: string) => {
      setParsing(true);
      try {
        const hydrated = await loadHydratedPstArchive(id);
        if (!hydrated) return;
        applyParsedArchive(hydrated, preserveFolderId);
        setActiveSavedId(hydrated.id);
      } catch (err) {
        onNotify(
          err instanceof Error
            ? `Errore apertura archivio salvato: ${err.message}`
            : 'Impossibile aprire archivio salvato.',
          'error'
        );
      } finally {
        setParsing(false);
      }
    },
    [applyParsedArchive, onNotify]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await listSavedPstArchives();
        if (!active) return;
        setSavedArchives(list);
        if (list.length > 0) {
          const hydrated = await loadHydratedPstArchive(list[0].id);
          if (hydrated && active) {
            applyParsedArchive(hydrated);
            setActiveSavedId(hydrated.id);
          }
        }
      } catch {
        // ignore startup restore error
      } finally {
        if (active) setRestoringSaved(false);
      }
    })();

    const unsub = subscribePstArchivesChanged(() => {
      void (async () => {
        const list = await listSavedPstArchives();
        if (!active) return;
        setSavedArchives(list);
        const currId = activeSavedIdRef.current;
        if (currId && list.some((item) => item.id === currId)) {
          const hydrated = await loadHydratedPstArchive(currId).catch(() => null);
          if (hydrated && active) {
            applyParsedArchive(hydrated, selectedFolderRef.current?.id);
          }
        }
      })();
    });

    return () => {
      active = false;
      unsub();
    };
  }, [applyParsedArchive]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUid(user?.uid || null);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!firebaseUid) {
      setRegistryEntries([]);
      setRegistryReady(false);
      return;
    }
    setRegistryReady(false);
    const unsub = subscribePstRegistry({
      userUid: firebaseUid,
      onUpdate: (entries) => {
        setRegistryEntries(entries);
        setRegistryReady(true);
      },
      onError: () => {
        setRegistryReady(true);
      },
    });
    return unsub;
  }, [firebaseUid]);

  // One-time per session backfill for local .PST archives imported before registry sync existed
  useEffect(() => {
    if (!firebaseUid || !registryReady || savedArchives.length === 0) return;
    const myEntriesByName = new Map<string, ZenoPstRegistryEntry>();
    for (const entry of registryEntries) {
      if (entry.deviceId === currentDeviceId) {
        myEntriesByName.set(entry.filename.trim().toLowerCase(), entry);
      }
    }

    for (const meta of savedArchives) {
      const key = `${meta.id}:${meta.sizeBytes}:${meta.savedAt}`;
      if (localBackfilledRef.current.has(key)) continue;

      const normName = meta.filename.trim().toLowerCase();
      const existing = myEntriesByName.get(normName);
      const activeMatches =
        activeSavedId === meta.id && archiveInfo?.filename === meta.filename;
      const desiredMsgCount = activeMatches ? archiveInfo.totalMessages : existing?.totalMessages || 0;

      const alreadySynced =
        existing &&
        existing.sizeBytes === meta.sizeBytes &&
        existing.deviceLabel === currentInterfaceLabel &&
        existing.kind === (meta.kind === 'zeno' ? 'zeno' : 'imported') &&
        (desiredMsgCount === 0 || existing.totalMessages === desiredMsgCount);

      localBackfilledRef.current.add(key);
      if (alreadySynced) continue;

      void upsertPstRegistryEntry({
        filename: meta.filename,
        kind: meta.kind === 'zeno' ? 'zeno' : 'imported',
        sizeBytes: meta.sizeBytes,
        totalMessages: desiredMsgCount,
        savedAtMs: meta.savedAt,
      }).catch(() => {
        localBackfilledRef.current.delete(key);
      });
    }
  }, [
    firebaseUid,
    registryReady,
    savedArchives,
    registryEntries,
    currentDeviceId,
    currentInterfaceLabel,
    activeSavedId,
    archiveInfo,
  ]);

  useEffect(() => {
    const urls = dragExportUrlsRef.current;
    const cache = dragExportCacheRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.length = 0;
      cache.clear();
    };
  }, []);

  const ensurePstDragExport = useCallback(
    (email: PstEmailItem, attPayload: { filename: string; mimeType?: string; bytes: Uint8Array }[] = []) => {
      const emlBlob = buildEmlBlob({
        subject: email.subject,
        senderName: email.senderName,
        senderEmail: email.senderEmail,
        to: email.displayTo,
        cc: email.displayCc,
        deliveryTime: email.deliveryTime,
        htmlBody: email.bodyHtml,
        textBody: email.bodyText,
        attachments: attPayload,
      });
      const msgBlob = buildMsgBlob({
        subject: email.subject,
        senderName: email.senderName,
        senderEmail: email.senderEmail,
        to: email.displayTo,
        cc: email.displayCc,
        deliveryTime: email.deliveryTime,
        htmlBody: email.bodyHtml,
        textBody: email.bodyText,
        attachments: attPayload,
      });
      const emlUrl = URL.createObjectURL(emlBlob);
      const msgUrl = URL.createObjectURL(msgBlob);
      dragExportUrlsRef.current.push(emlUrl, msgUrl);
      const entry = {
        emlUrl,
        emlName: sanitizeEmlFilename(email.subject),
        msgUrl,
        msgName: sanitizeMsgFilename(email.subject),
        withAttachments: attPayload.length > 0 || email.attachments.length === 0,
      };
      dragExportCacheRef.current.set(email.id, entry);
      return entry;
    },
    []
  );

  useEffect(() => {
    if (!selectedEmail) return;
    const existing = dragExportCacheRef.current.get(selectedEmail.id);
    if (!existing) {
      ensurePstDragExport(selectedEmail, []);
    }
    if (selectedEmail.attachments.length === 0 || existing?.withAttachments) return;

    let cancelled = false;
    (async () => {
      try {
        const attPayload: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
        for (const att of selectedEmail.attachments) {
          const blob = att.readBlob();
          if (!blob) continue;
          const ab = await blob.arrayBuffer();
          if (cancelled) return;
          attPayload.push({
            filename: att.filename,
            mimeType: blob.type || 'application/octet-stream',
            bytes: new Uint8Array(ab),
          });
        }
        if (!cancelled) {
          ensurePstDragExport(selectedEmail, attPayload);
        }
      } catch {
        // keep fast no-attachment export if attachment extraction fails
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedEmail, ensurePstDragExport]);

  const handleDragOutPstEmail = useCallback(
    (e: React.DragEvent, email: PstEmailItem, formatOverride?: 'eml' | 'msg') => {
      const fmt = formatOverride || preferredDragFormatRef.current;
      const entry =
        dragExportCacheRef.current.get(email.id) || ensurePstDragExport(email, []);
      const url = fmt === 'msg' ? entry.msgUrl : entry.emlUrl;
      const filename = fmt === 'msg' ? entry.msgName : entry.emlName;
      const mime = fmt === 'msg' ? 'application/vnd.ms-outlook' : 'message/rfc822';
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('DownloadURL', `${mime}:${filename}:${url}`);
      e.dataTransfer.setData('text/plain', `${email.subject} — ${email.senderName}`);
    },
    [ensurePstDragExport]
  );

  const handleFiles = async (fileList: File[]) => {
    if (fileList.length === 0) return;
    const localEmailFiles = fileList.filter((f) => {
      const lower = f.name.toLowerCase();
      return lower.endsWith('.msg') || lower.endsWith('.eml');
    });
    const pstFile = fileList.find((f) => f.name.toLowerCase().endsWith('.pst'));

    if (localEmailFiles.length > 0) {
      setParsing(true);
      try {
        const msgEmails: PstEmailItem[] = [];
        for (const mf of localEmailFiles) {
          const isEml = mf.name.toLowerCase().endsWith('.eml');
          const parsed = isEml ? await parseEmlFile(mf) : await parseMsgFile(mf);
          msgEmails.push({
            id: parsed.id,
            subject: parsed.subject,
            senderName: parsed.senderName,
            senderEmail: parsed.senderEmail,
            displayTo: parsed.displayTo,
            displayCc: parsed.displayCc,
            deliveryTime: parsed.deliveryTime,
            bodyText: parsed.bodyText,
            bodyHtml: parsed.bodyHtml,
            hasAttachments: parsed.hasAttachments,
            isRead: parsed.isRead,
            attachments: parsed.attachments.map((a) => ({
              index: a.index,
              filename: a.filename,
              size: a.size,
              readBlob: a.readBlob,
            })),
          });
        }

        const hasEml = localEmailFiles.some((f) => f.name.toLowerCase().endsWith('.eml'));
        const hasMsg = localEmailFiles.some((f) => f.name.toLowerCase().endsWith('.msg'));
        const formatTag = hasEml && hasMsg ? '.MSG / .EML' : hasEml ? '.EML' : '.MSG';

        const msgFolder: PstFolderNode = {
          id: `msg-virtual-${Date.now()}`,
          name:
            localEmailFiles.length === 1
              ? localEmailFiles[0].name
              : `Messaggi ${formatTag} (${msgEmails.length})`,
          emailCount: msgEmails.length,
          unreadCount: msgEmails.filter((e) => !e.isRead).length,
          emails: msgEmails,
          subfolders: [],
        };
        const totalSize = localEmailFiles.reduce((sum, f) => sum + f.size, 0);
        setActiveSavedId(null);
        applyParsedArchive({
          filename:
            localEmailFiles.length === 1
              ? localEmailFiles[0].name
              : `${localEmailFiles.length} file ${formatTag}`,
          sizeBytes: totalSize,
          rootFolder: msgFolder,
          totalMessages: msgEmails.length,
        });
        onNotify(`${msgEmails.length} messaggio/i ${formatTag} aperto/i.`, 'success');
      } catch (err) {
        onNotify(
          err instanceof Error
            ? `Errore lettura file email: ${err.message}`
            : 'Impossibile aprire il file .MSG o .EML.',
          'error'
        );
      } finally {
        setParsing(false);
      }
      return;
    }

    if (!pstFile) {
      onNotify('Seleziona un file email valido (.pst, .msg oppure .eml).', 'error');
      return;
    }

    setParsing(true);
    try {
      const parsed = await parsePstArchive(pstFile);
      applyParsedArchive(parsed);

      try {
        const savedMeta = await savePstArchive(pstFile.name, pstFile.size, parsed.arrayBuffer);
        const list = await listSavedPstArchives();
        setSavedArchives(list);
        setActiveSavedId(savedMeta.id);
        localBackfilledRef.current.add(`${savedMeta.id}:${savedMeta.sizeBytes}:${savedMeta.savedAt}`);
        void upsertPstRegistryEntry({
          filename: pstFile.name,
          kind: 'imported',
          sizeBytes: pstFile.size,
          totalMessages: parsed.totalMessages,
          savedAtMs: savedMeta.savedAt,
        }).catch(() => {});
        onNotify(
          `Archivio "${pstFile.name}" salvato in locale (${parsed.totalMessages} email).`,
          'success'
        );
      } catch {
        onNotify(
          `Archivio "${pstFile.name}" letto (${parsed.totalMessages} email), ma spazio browser insufficiente per il salvataggio locale.`,
          'success'
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `Errore lettura PST: ${err.message}`
          : 'Impossibile leggere questo file .PST.',
        'error'
      );
    } finally {
      setParsing(false);
    }
  };

  const handleSaveAsMsg = async (email: PstEmailItem) => {
    try {
      const attPayload: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
      for (const att of email.attachments) {
        const blob = att.readBlob();
        if (!blob) continue;
        const ab = await blob.arrayBuffer();
        attPayload.push({
          filename: att.filename,
          mimeType: blob.type || 'application/octet-stream',
          bytes: new Uint8Array(ab),
        });
      }
      const msgBlob = buildMsgBlob({
        subject: email.subject,
        senderName: email.senderName,
        senderEmail: email.senderEmail,
        to: email.displayTo,
        cc: email.displayCc,
        deliveryTime: email.deliveryTime,
        htmlBody: email.bodyHtml,
        textBody: email.bodyText,
        attachments: attPayload,
      });
      const url = URL.createObjectURL(msgBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = sanitizeMsgFilename(email.subject);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('Messaggio salvato in formato .MSG.', 'success');
    } catch {
      onNotify('Impossibile salvare il messaggio in formato .MSG.', 'error');
    }
  };

  const handleSaveAsEml = async (email: PstEmailItem) => {
    try {
      const attPayload: { filename: string; mimeType?: string; bytes: Uint8Array }[] = [];
      for (const att of email.attachments) {
        const blob = att.readBlob();
        if (!blob) continue;
        const ab = await blob.arrayBuffer();
        attPayload.push({
          filename: att.filename,
          mimeType: blob.type || 'application/octet-stream',
          bytes: new Uint8Array(ab),
        });
      }
      const emlBlob = buildEmlBlob({
        subject: email.subject,
        senderName: email.senderName,
        senderEmail: email.senderEmail,
        to: email.displayTo,
        cc: email.displayCc,
        deliveryTime: email.deliveryTime,
        htmlBody: email.bodyHtml,
        textBody: email.bodyText,
        attachments: attPayload,
      });
      const url = URL.createObjectURL(emlBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = sanitizeEmlFilename(email.subject);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('Messaggio salvato in formato .EML.', 'success');
    } catch {
      onNotify('Impossibile salvare il messaggio in formato .EML.', 'error');
    }
  };

  const handleDeleteSavedArchive = async (meta: SavedPstMeta) => {
    try {
      await deleteSavedPstArchive(meta.id);
      void deletePstRegistryEntryByFilename(meta.filename).catch(() => {});
      for (const k of Array.from(localBackfilledRef.current)) {
        if (k.startsWith(`${meta.id}:`)) localBackfilledRef.current.delete(k);
      }
      const updated = await listSavedPstArchives();
      setSavedArchives(updated);
      if (activeSavedId === meta.id) {
        if (updated.length > 0) {
          await openSavedById(updated[0].id);
        } else {
          setActiveSavedId(null);
          setArchiveInfo(null);
          setSelectedFolder(null);
          setSelectedEmail(null);
        }
      }
      onNotify(`Archivio "${meta.filename}" rimosso dalla cache locale.`, 'success');
    } catch {
      onNotify('Impossibile rimuovere l’archivio salvato.', 'error');
    }
  };

  const handleDismissRemoteRegistryEntry = async (entry: ZenoPstRegistryEntry) => {
    try {
      await deletePstRegistryEntryById(entry.id);
      onNotify(`Avviso per "${entry.filename}" rimosso.`, 'success');
    } catch {
      onNotify('Impossibile rimuovere l’avviso per questo archivio.', 'error');
    }
  };

  const handleCreateNewPstArchive = async () => {
    const clean = newPstName.trim();
    if (!clean || creatingPst) return;
    setCreatingPst(true);
    try {
      const meta = await createZenoPstArchive(clean);
      setNewPstName('');
      setShowCreatePstBar(false);
      localBackfilledRef.current.add(`${meta.id}:${meta.sizeBytes}:${meta.savedAt}`);
      void upsertPstRegistryEntry({
        filename: meta.filename,
        kind: 'zeno',
        sizeBytes: meta.sizeBytes,
        totalMessages: 0,
        savedAtMs: meta.savedAt,
      }).catch(() => {});
      const updated = await listSavedPstArchives();
      setSavedArchives(updated);
      await openSavedById(meta.id);
      onNotify(`Archivio "${meta.filename}" creato e memorizzato in locale.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile creare il nuovo archivio .PST.',
        'error'
      );
    } finally {
      setCreatingPst(false);
    }
  };

  const handleCreateFolderInActivePst = async () => {
    const clean = newFolderName.trim();
    if (!clean || !activeSavedId || !archiveInfo || creatingFolder) return;
    setCreatingFolder(true);
    try {
      const created = await createFolderInPstArchive(
        activeSavedId,
        archiveInfo.rootFolder.id,
        clean
      );
      setNewFolderName('');
      setShowNewFolderInput(false);
      await openSavedById(activeSavedId, created.id);
      onNotify(`Cartella "${created.name}" creata nel .PST.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile creare la cartella nel .PST.',
        'error'
      );
    } finally {
      setCreatingFolder(false);
    }
  };

  const folderEntries = useMemo(() => {
    if (!archiveInfo) return [];
    return flattenPstFolderTree(archiveInfo.rootFolder);
  }, [archiveInfo]);

  const nonEmptyFolders = useMemo(
    () => folderEntries.filter((f) => f.node.emailCount > 0),
    [folderEntries]
  );

  const hasAdvancedFilters =
    searchScope === 'archive' ||
    filterSender.trim().length > 0 ||
    filterDateFrom.length > 0 ||
    filterDateTo.length > 0 ||
    filterOnlyAttachments;

  const filteredEntries = useMemo<SearchableEmailEntry[]>(() => {
    if (!archiveInfo) return [];
    const pool: SearchableEmailEntry[] =
      searchScope === 'archive'
        ? nonEmptyFolders.flatMap(({ node }) =>
            node.emails.map((email) => ({
              email,
              folderName: node.name,
              folderId: node.id,
            }))
          )
        : (selectedFolder?.emails || []).map((email) => ({
            email,
            folderName: selectedFolder?.name || '',
            folderId: selectedFolder?.id || '',
          }));

    const q = search.trim().toLowerCase();
    const senderQ = filterSender.trim().toLowerCase();
    const fromMs = filterDateFrom ? new Date(`${filterDateFrom}T00:00:00`).getTime() : null;
    const toMs = filterDateTo ? new Date(`${filterDateTo}T23:59:59`).getTime() : null;

    return pool
      .filter(({ email }) => {
        if (filterOnlyAttachments && !email.hasAttachments) return false;
        if (fromMs !== null && email.deliveryTime < fromMs) return false;
        if (toMs !== null && email.deliveryTime > toMs) return false;
        if (senderQ) {
          const senderMatch =
            email.senderName.toLowerCase().includes(senderQ) ||
            email.senderEmail.toLowerCase().includes(senderQ) ||
            email.displayTo.toLowerCase().includes(senderQ);
          if (!senderMatch) return false;
        }
        if (q) {
          const textMatch =
            email.subject.toLowerCase().includes(q) ||
            email.senderName.toLowerCase().includes(q) ||
            email.senderEmail.toLowerCase().includes(q) ||
            email.bodyText.toLowerCase().includes(q) ||
            (email.bodyHtml &&
              email.bodyHtml.replace(/<[^>]+>/g, ' ').toLowerCase().includes(q));
          if (!textMatch) return false;
        }
        return true;
      })
      .sort((a, b) => b.email.deliveryTime - a.email.deliveryTime);
  }, [
    archiveInfo,
    nonEmptyFolders,
    selectedFolder,
    searchScope,
    search,
    filterSender,
    filterDateFrom,
    filterDateTo,
    filterOnlyAttachments,
  ]);

  const resetSearchFilters = () => {
    setSearch('');
    setSearchScope('folder');
    setFilterSender('');
    setFilterDateFrom('');
    setFilterDateTo('');
    setFilterOnlyAttachments(false);
  };

  const openBulkImportModal = async () => {
    if (!archiveInfo) return;
    setImportModalOpen(true);
    setImportProgress(null);
    cancelImportRef.current = false;
    setSelectedImportFolderIds(
      selectedFolder && selectedFolder.emailCount > 0
        ? [selectedFolder.id]
        : nonEmptyFolders.slice(0, 1).map((f) => f.node.id)
    );
    setLoadingLabels(true);
    try {
      const list = await listLabels(token, false);
      const userOnly = list
        .filter((l) => l.type === 'user')
        .sort((a, b) => a.name.localeCompare(b.name));
      setGmailLabels(userOnly);
      if (userOnly.length > 0 && !targetExistingLabelId) {
        setTargetExistingLabelId(userOnly[0].id);
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setImportModalOpen(false);
        onAuthExpired();
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Impossibile caricare le etichette Gmail.',
          'error'
        );
      }
    } finally {
      setLoadingLabels(false);
    }
  };

  const selectedImportEmails = useMemo(() => {
    const idSet = new Set(selectedImportFolderIds);
    return nonEmptyFolders
      .filter(({ node }) => idSet.has(node.id))
      .flatMap(({ node }) => node.emails);
  }, [nonEmptyFolders, selectedImportFolderIds]);

  const runBulkImportToGmail = async () => {
    if (importingBulk || selectedImportEmails.length === 0) return;

    setImportingBulk(true);
    cancelImportRef.current = false;
    let succeeded = 0;
    let failed = 0;

    try {
      let targetLabelId = targetExistingLabelId;
      let targetLabelDisplay =
        gmailLabels.find((l) => l.id === targetExistingLabelId)?.name || 'Etichetta';

      if (labelMode === 'new') {
        const cleanName = newGmailLabelName.trim();
        if (!cleanName) throw new Error('Inserisci il nome della nuova etichetta Gmail.');
        const existingMatch = gmailLabels.find(
          (l) => l.name.toLowerCase() === cleanName.toLowerCase()
        );
        if (existingMatch) {
          targetLabelId = existingMatch.id;
          targetLabelDisplay = existingMatch.name;
        } else {
          const created = await createLabel(token, cleanName);
          targetLabelId = created.id;
          targetLabelDisplay = created.name;
        }
      }

      if (!targetLabelId) throw new Error('Seleziona un’etichetta Gmail valida.');

      const total = selectedImportEmails.length;
      setImportProgress({
        done: 0,
        total,
        succeeded: 0,
        failed: 0,
        currentSubject: '',
      });

      const importController = new AbortController();
      const stopWatchTimer = window.setInterval(() => {
        if (cancelImportRef.current && !importController.signal.aborted) {
          importController.abort();
        }
      }, 150);

      try {
        for (let i = 0; i < total; i++) {
          if (cancelImportRef.current) break;
          const msg = selectedImportEmails[i];
          setImportProgress({
            done: i,
            total,
            succeeded,
            failed,
            currentSubject: msg.subject,
          });

          try {
            const outgoingAtts: OutgoingAttachment[] = [];
            if (includeImportAttachments && msg.attachments.length > 0) {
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
                labelIds: [targetLabelId],
                markAsUnread: preserveUnreadStatus ? !msg.isRead : false,
              },
              {
                signal: importController.signal,
                onRateLimitWait: (waitMs) => {
                  const sec = Math.max(1, Math.ceil(waitMs / 1000));
                  setImportProgress({
                    done: i,
                    total,
                    succeeded,
                    failed,
                    currentSubject: `Limite temporaneo Gmail raggiunto: pausa automatica ${sec}s per "${msg.subject}"…`,
                  });
                },
              }
            );
            succeeded++;
          } catch (err) {
            if (err instanceof WorkspaceAuthError) {
              throw err;
            }
            if ((err as { name?: string })?.name === 'AbortError' || cancelImportRef.current) {
              break;
            }
            failed++;
          }

          setImportProgress({
            done: i + 1,
            total,
            succeeded,
            failed,
            currentSubject: msg.subject,
          });

          // Pace at ~450ms between imports (~130 emails/min = 13,000 quota units/min, safely under Gmail's 15,000/min cap)
          if (i < total - 1 && !cancelImportRef.current) {
            await new Promise<void>((resolve) => {
              const t = window.setTimeout(resolve, 450);
              importController.signal.addEventListener(
                'abort',
                () => {
                  window.clearTimeout(t);
                  resolve();
                },
                { once: true }
              );
            });
          }
        }
      } finally {
        window.clearInterval(stopWatchTimer);
      }

      if (cancelImportRef.current) {
        onNotify(
          `Importazione interrotta: ${succeeded} email importate in "${targetLabelDisplay}".`,
          'success'
        );
      } else {
        onNotify(
          `Importate ${succeeded} email in Gmail (etichetta "${targetLabelDisplay}")${
            failed > 0 ? ` · ${failed} non riuscite` : ''
          }.`,
          succeeded > 0 ? 'success' : 'error'
        );
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setImportModalOpen(false);
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Importazione PST fallita.', 'error');
      }
    } finally {
      setImportingBulk(false);
    }
  };

  const handleDownloadPstAttachment = (att: PstAttachmentItem) => {
    const blob = att.readBlob();
    if (!blob) {
      onNotify('Impossibile estrarre questo allegato dal file PST.', 'error');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = att.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleOpenPstAttachmentPreview = (email: PstEmailItem, clickedAttIndex: number) => {
    const previewable = email.attachments.filter((att) => isPreviewableAttachment(att.filename));
    if (previewable.length === 0) return;
    const items: PreviewAttachmentItem[] = previewable.map((att) => ({
      id: `${email.id}-${att.index}-${att.filename}`,
      filename: att.filename,
      mimeType: '',
      size: att.size,
      loadBlob: async () => {
        const blob = att.readBlob();
        if (!blob) {
          throw new Error('Impossibile estrarre questo allegato per l’anteprima.');
        }
        return blob;
      },
    }));
    const idx = Math.max(
      0,
      previewable.findIndex((att) => att.index === clickedAttIndex)
    );
    setPreviewState({ items, initialIndex: idx });
  };

  const handleUploadAttachmentToDrive = async (att: PstAttachmentItem) => {
    if (uploadingDrive) return;
    setUploadingDrive(true);
    try {
      const blob = att.readBlob();
      if (!blob) throw new Error('Impossibile leggere i dati dell’allegato PST.');
      await uploadFileToDrive(
        token,
        att.filename,
        blob.type || 'application/octet-stream',
        blob
      );
      onNotify(`"${att.filename}" salvato su Google Drive.`, 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
      } else {
        onNotify(err instanceof Error ? err.message : 'Upload su Drive fallito.', 'error');
      }
    } finally {
      setUploadingDrive(false);
    }
  };

  const handleForwardEmail = (email: PstEmailItem) => {
    const body = email.bodyHtml
      ? email.bodyHtml
      : `<pre>${email.bodyText.replace(/</g, '&lt;')}</pre>`;
    onForwardViaGmail({
      mode: 'forward',
      to: '',
      subject: `I: ${email.subject}`,
      quotedHtml: `<div style="border-left:2px solid #cbd5e1;padding-left:12px;color:#475569;font-size:13px;">
        <p><strong>Da archivio Outlook (.PST)</strong><br>
        <strong>Mittente:</strong> ${email.senderName} &lt;${email.senderEmail}&gt;<br>
        <strong>Data:</strong> ${new Date(email.deliveryTime).toLocaleString('it-IT')}<br>
        <strong>Oggetto:</strong> ${email.subject}</p>
        ${body}
      </div>`,
    });
  };

  const checkedEmails = useMemo(() => {
    const idSet = new Set(checkedEmailIds);
    return filteredEntries.map((item) => item.email).filter((email) => idSet.has(email.id));
  }, [filteredEntries, checkedEmailIds]);

  const allFilteredChecked =
    filteredEntries.length > 0 && checkedEmailIds.length === filteredEntries.length;

  const activeArchiveMeta = savedArchives.find((a) => a.id === activeSavedId) || null;
  const remoteOnlyEntries = useMemo(
    () => registryEntries.filter((entry) => entry.deviceId !== currentDeviceId),
    [registryEntries, currentDeviceId]
  );

  const renderDeviceIcon = (label: string) => {
    if (/iPhone/i.test(label) || (/Android/i.test(label) && !/Tablet/i.test(label))) {
      return <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />;
    }
    if (/PWA/i.test(label)) {
      return <Laptop className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />;
    }
    return <Monitor className="h-3.5 w-3.5 shrink-0 text-[#0F6CBD] dark:text-[#479EF5]" />;
  };

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA] dark:bg-[#0B1120]">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2.5">
          <Archive className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
          <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Archivi & Messaggi Email (.PST / .MSG / .EML)
          </span>
          {archiveInfo && (
            <span className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
              · {archiveInfo.filename} ({archiveInfo.totalMessages} email ·{' '}
              {formatPstSize(archiveInfo.sizeBytes)})
            </span>
          )}
          {activeSavedId && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              <Database className="h-3 w-3" />
              Memorizzato in locale ({currentInterfaceLabel})
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {archiveInfo && nonEmptyFolders.length > 0 && (
            <button
              type="button"
              onClick={openBulkImportModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
            >
              <MailCheck className="h-3.5 w-3.5" />
              Importa in Gmail
            </button>
          )}

          {savedArchives.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select
                value={activeSavedId || ''}
                onChange={(e) => {
                  if (e.target.value) void openSavedById(e.target.value);
                }}
                aria-label="Seleziona archivio PST salvato"
                className="max-w-[220px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {savedArchives.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.filename} ({item.kind === 'zeno' ? 'Zeno' : 'Importato'} ·{' '}
                    {formatPstSize(item.sizeBytes)})
                  </option>
                ))}
              </select>
              {activeArchiveMeta && (
                <button
                  type="button"
                  onClick={() => void handleDeleteSavedArchive(activeArchiveMeta)}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-red-300 hover:text-red-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  title="Rimuovi questo archivio dalla memoria locale"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowCreatePstBar((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
            Nuovo .PST
          </button>

          <button
            type="button"
            disabled={parsing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            {parsing ? 'Lettura in corso...' : archiveInfo ? 'Apri .PST/.MSG/.EML' : 'Carica .PST/.MSG/.EML'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pst,.msg,.eml"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              if (files.length > 0) handleFiles(files);
              if (fileInputRef.current) fileInputRef.current.value = '';
            }}
          />
        </div>
      </div>

      {showCreatePstBar && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-sky-50/70 px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
          <Database className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
          <span className="font-semibold text-slate-700 dark:text-slate-200">
            Crea nuovo archivio .PST in Zeno:
          </span>
          <input
            type="text"
            value={newPstName}
            onChange={(e) => setNewPstName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleCreateNewPstArchive();
              }
            }}
            placeholder="Es. Archivio Clienti 2025..."
            className="w-64 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="button"
            disabled={!newPstName.trim() || creatingPst}
            onClick={() => void handleCreateNewPstArchive()}
            className="rounded-lg bg-[#0F6CBD] px-3 py-1 font-semibold text-white disabled:opacity-50"
          >
            {creatingPst ? 'Creazione...' : 'Crea archivio'}
          </button>
          <button
            type="button"
            onClick={() => setShowCreatePstBar(false)}
            className="rounded p-1 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {restoringSaved ? (
        <div className="flex flex-1 items-center justify-center p-6 text-xs text-slate-500">
          Ripristino archivi .PST salvati localmente...
        </div>
      ) : !archiveInfo ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 overflow-y-auto p-6">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const files = Array.from(e.dataTransfer.files || []);
              if (files.length > 0) handleFiles(files);
            }}
            className="w-full max-w-xl rounded-2xl border-2 border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]">
              <Archive className="h-7 w-7" />
            </div>
            <h2 className="mt-4 font-display text-lg font-bold text-slate-900 dark:text-white">
              Apri o crea archivi .PST e messaggi .MSG / .EML
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Trascina qui un file <strong>.pst</strong>, uno o più file <strong>.msg</strong> /{' '}
              <strong>.eml</strong> dal tuo computer, oppure crea un nuovo archivio <strong>.PST</strong> direttamente in Zeno per organizzare e spostare le email.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={parsing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F6CBD] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-50"
              >
                <Upload className="h-4 w-4" />
                {parsing ? 'Analisi file in corso...' : 'Seleziona .PST, .MSG o .EML dal PC'}
              </button>
              <button
                type="button"
                onClick={() => setShowCreatePstBar(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Plus className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                Crea nuovo .PST in Zeno
              </button>
            </div>
          </div>

          {remoteOnlyEntries.length > 0 && (
            <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Archivi .PST presenti su altre interfacce / dispositivi
              </p>
              <ul className="mt-2.5 divide-y divide-slate-100 dark:divide-slate-800">
                {remoteOnlyEntries.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {renderDeviceIcon(entry.deviceLabel)}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {entry.filename}{' '}
                          <span className="font-normal text-slate-500 dark:text-slate-400">
                            inserito in{' '}
                          </span>
                          <span className="font-medium text-[#0F6CBD] dark:text-[#479EF5]">
                            {entry.deviceLabel}
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                          {entry.totalMessages > 0 ? `${entry.totalMessages} email · ` : ''}
                          {formatPstSize(entry.sizeBytes)}
                          {entry.savedAtMs
                            ? ` · ${new Date(entry.savedAtMs).toLocaleDateString('it-IT')}`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDismissRemoteRegistryEntry(entry)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-red-600 dark:hover:bg-slate-800 dark:hover:text-red-400"
                      title="Rimuovi questo avviso (es. archivio già eliminato su quel dispositivo)"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                I file .PST restano memorizzati localmente nel dispositivo dove li hai caricati: aprili lì per consultarne le email.
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {remoteOnlyEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-sky-200/80 bg-sky-50/80 px-4 py-2 text-xs text-slate-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-slate-200">
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                Altri .PST:
              </span>
              {remoteOnlyEntries.map((entry) => (
                <span
                  key={entry.id}
                  className="inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-0.5 text-[11px] shadow-xs ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700"
                >
                  {renderDeviceIcon(entry.deviceLabel)}
                  <strong className="font-semibold text-slate-900 dark:text-white">
                    {entry.filename}
                  </strong>
                  <span className="text-slate-500 dark:text-slate-400">
                    inserito in{' '}
                    <span className="font-medium text-[#0F6CBD] dark:text-[#479EF5]">
                      {entry.deviceLabel}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDismissRemoteRegistryEntry(entry)}
                    className="ml-0.5 rounded p-0.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                    title="Rimuovi questo avviso"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* PST Folder Tree */}
          <aside className="zeno-scroll w-56 shrink-0 overflow-y-auto border-r border-slate-200 bg-[#F8FAFC] p-2.5 dark:border-slate-800 dark:bg-slate-900/80">
            <div className="flex items-center justify-between px-2 py-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Cartelle PST
              </p>
              {activeSavedId && (
                <button
                  type="button"
                  onClick={() => setShowNewFolderInput((v) => !v)}
                  className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  title="Crea una nuova cartella in questo .PST"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {showNewFolderInput && activeSavedId && (
              <div className="mb-2 mt-1 flex items-center gap-1 px-1">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleCreateFolderInActivePst();
                    }
                  }}
                  placeholder="Nome cartella..."
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={!newFolderName.trim() || creatingFolder}
                  onClick={() => void handleCreateFolderInActivePst()}
                  className="rounded bg-[#0F6CBD] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                >
                  Ok
                </button>
              </div>
            )}

            <div className="mt-1 space-y-0.5">
              {folderEntries.map(({ node, depth }) => {
                const active = searchScope === 'folder' && selectedFolder?.id === node.id;
                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => {
                      setSearchScope('folder');
                      setSelectedFolder(node);
                      setSelectedEmail(node.emails[0] || null);
                      setCheckedEmailIds([]);
                    }}
                    style={{ paddingLeft: `${Math.min(depth, 4) * 10 + 10}px` }}
                    className={`flex w-full items-center justify-between rounded-lg py-1.5 pr-2.5 text-left text-xs transition-colors ${
                      active
                        ? 'bg-sky-100/80 font-semibold text-[#0F6CBD] dark:bg-sky-950/70 dark:text-[#479EF5]'
                        : 'font-medium text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      {active ? (
                        <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      )}
                      <span className="truncate">{node.name}</span>
                    </span>
                    {node.emailCount > 0 && (
                      <span className="ml-2 font-mono text-[11px] text-slate-400 tabular-nums">
                        {node.emailCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </aside>

          {/* PST Message List + Advanced Search */}
          <section className="flex w-80 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 sm:w-96">
            <div className="border-b border-slate-200 p-2.5 dark:border-slate-800">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={
                      searchScope === 'archive'
                        ? "Cerca in tutto il .PST..."
                        : 'Cerca oggetto o testo...'
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowAdvancedSearch((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    showAdvancedSearch || hasAdvancedFilters
                      ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                  title="Filtri di ricerca avanzata nel .PST"
                >
                  <Filter className="h-3.5 w-3.5" />
                  Filtri
                </button>
              </div>

              {showAdvancedSearch && (
                <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-950">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">Ambito:</span>
                    <div className="flex rounded-md bg-slate-200/70 p-0.5 dark:bg-slate-800">
                      <button
                        type="button"
                        onClick={() => setSearchScope('folder')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          searchScope === 'folder'
                            ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Cartella
                      </button>
                      <button
                        type="button"
                        onClick={() => setSearchScope('archive')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          searchScope === 'archive'
                            ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Tutto il .PST
                      </button>
                    </div>
                  </div>

                  <EmailContactInput
                    openOnFocus={false}
                    value={filterSender}
                    onChange={setFilterSender}
                    contacts={contacts}
                    placeholder="Mittente o destinatario (nome / email)..."
                    inputClassName="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500">Da data</label>
                      <input
                        type="date"
                        value={filterDateFrom}
                        onChange={(e) => setFilterDateFrom(e.target.value)}
                        className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500">A data</label>
                      <input
                        type="date"
                        value={filterDateTo}
                        onChange={(e) => setFilterDateTo(e.target.value)}
                        className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-0.5">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={filterOnlyAttachments}
                        onChange={(e) => setFilterOnlyAttachments(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                      />
                      Solo con allegati
                    </label>
                    <button
                      type="button"
                      onClick={resetSearchFilters}
                      className="text-[11px] font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                    >
                      Azzera filtri
                    </button>
                  </div>
                </div>
              )}

              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={allFilteredChecked}
                    onChange={(e) =>
                      setCheckedEmailIds(
                        e.target.checked ? filteredEntries.map((item) => item.email.id) : []
                      )
                    }
                    className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                  />
                  <span>
                    {checkedEmails.length > 0
                      ? `${checkedEmails.length} selezionate`
                      : searchScope === 'archive'
                      ? 'Ricerca globale archivio'
                      : selectedFolder?.name}
                  </span>
                </label>
                <span className="font-mono tabular-nums">{filteredEntries.length} risultati</span>
              </div>

              {activeSavedId && checkedEmails.length > 0 && (
                <div className="mt-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setPstTransferModal({ emails: checkedEmails, defaultAction: 'copy' })
                    }
                    className="inline-flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                  >
                    <Copy className="h-3.5 w-3.5 shrink-0" />
                    Copia in Zeno
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPstTransferModal({ emails: checkedEmails, defaultAction: 'transfer' })
                    }
                    className="inline-flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-[#0F6CBD] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0c5aa0]"
                  >
                    <MailCheck className="h-3.5 w-3.5 shrink-0" />
                    Trasferisci in Zeno
                  </button>
                </div>
              )}
            </div>

            <div className="zeno-scroll flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {filteredEntries.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Nessuna email trovata con i filtri attuali.
                </div>
              ) : (
                filteredEntries.map(({ email: m, folderName }) => {
                  const active = selectedEmail?.id === m.id;
                  const checked = checkedEmailIds.includes(m.id);
                  return (
                    <div
                      key={m.id}
                      draggable
                      onDragStart={(e) => handleDragOutPstEmail(e, m)}
                      onClick={() => setSelectedEmail(m)}
                      title="Fai clic per leggere · Trascina fuori sul Desktop per esportare"
                      className={`group flex cursor-pointer items-start gap-2 px-3 py-3 text-left transition-colors ${
                        active
                          ? 'bg-sky-50/90 dark:bg-sky-950/50'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      {activeSavedId && (
                        <input
                          type="checkbox"
                          checked={checked}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            setCheckedEmailIds((prev) =>
                              e.target.checked
                                ? [...prev, m.id]
                                : prev.filter((id) => id !== m.id)
                            );
                          }}
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-[#0F6CBD]"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold text-slate-900 dark:text-white">
                            <GripVertical className="h-3 w-3 shrink-0 text-slate-300 opacity-0 transition-opacity group-hover:opacity-100 dark:text-slate-600" />
                            <span className="truncate">{m.senderName}</span>
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                            {new Date(m.deliveryTime).toLocaleDateString('it-IT', {
                              day: '2-digit',
                              month: '2-digit',
                              year: '2-digit',
                            })}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-slate-700 dark:text-slate-300">
                          {m.subject}
                        </p>
                        <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[11px] text-slate-400">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {m.hasAttachments && <Paperclip className="h-3 w-3 shrink-0" />}
                            <span className="truncate">{m.bodyText.slice(0, 60)}</span>
                          </div>
                          {searchScope === 'archive' && folderName && (
                            <span className="shrink-0 text-[10px] font-medium text-[#0F6CBD] dark:text-[#479EF5]">
                              {folderName}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* PST Reading Pane */}
          <section className="zeno-scroll flex-1 overflow-y-auto p-6">
            {!selectedEmail ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-slate-400">
                <Mail className="h-10 w-10 text-slate-300 dark:text-slate-700" />
                <p className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">
                  Seleziona un messaggio dall’archivio PST
                </p>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
                  <div className="flex min-w-0 items-start gap-3">
                    <UserAvatar
                      name={selectedEmail.senderName}
                      email={selectedEmail.senderEmail}
                      contacts={contacts}
                      size="lg"
                    />
                    <div className="min-w-0">
                      <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                        {selectedEmail.subject}
                      </h2>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                        <strong>{selectedEmail.senderName}</strong>{' '}
                        {selectedEmail.senderEmail ? `<${selectedEmail.senderEmail}>` : ''}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        A: {selectedEmail.displayTo || '—'} ·{' '}
                        {new Date(selectedEmail.deliveryTime).toLocaleString('it-IT')}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeSavedId && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setPstTransferModal({
                              emails: [selectedEmail],
                              defaultAction: 'copy',
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-[#0F6CBD] hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-[#479EF5]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copia in Zeno
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPstTransferModal({
                              emails: [selectedEmail],
                              defaultAction: 'transfer',
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0]"
                        >
                          <MailCheck className="h-3.5 w-3.5" />
                          Trasferisci in Zeno
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        preferredDragFormatRef.current = 'msg';
                        handleDragOutPstEmail(e, selectedEmail, 'msg');
                      }}
                      onClick={() => {
                        preferredDragFormatRef.current = 'msg';
                        void handleSaveAsMsg(selectedEmail);
                      }}
                      title="Clicca o trascina fuori dall'app per salvare come .MSG"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Download className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      Salva .MSG
                    </button>
                    <button
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        preferredDragFormatRef.current = 'eml';
                        handleDragOutPstEmail(e, selectedEmail, 'eml');
                      }}
                      onClick={() => {
                        preferredDragFormatRef.current = 'eml';
                        void handleSaveAsEml(selectedEmail);
                      }}
                      title="Clicca o trascina fuori dall'app per salvare come .EML"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Download className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      Salva .EML
                    </button>
                    <button
                      type="button"
                      onClick={() => handleForwardEmail(selectedEmail)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Forward className="h-3.5 w-3.5 text-[#0F6CBD] dark:text-[#479EF5]" />
                      Inoltra via Gmail
                    </button>
                  </div>
                </div>

                {selectedEmail.attachments.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {selectedEmail.attachments.map((att) => {
                      const canPreview = isPreviewableAttachment(att.filename);
                      return (
                        <div
                          key={att.index}
                          className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                        >
                          <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                          {canPreview ? (
                            <button
                              type="button"
                              onClick={() => handleOpenPstAttachmentPreview(selectedEmail, att.index)}
                              className="max-w-[180px] truncate text-left font-medium text-slate-700 hover:text-[#0F6CBD] hover:underline dark:text-slate-200 dark:hover:text-[#479EF5]"
                              title="Anteprima diretta allegato"
                            >
                              {att.filename}
                            </button>
                          ) : (
                            <span className="max-w-[180px] truncate font-medium text-slate-700 dark:text-slate-200">
                              {att.filename}
                            </span>
                          )}
                          {canPreview && (
                            <button
                              type="button"
                              onClick={() => handleOpenPstAttachmentPreview(selectedEmail, att.index)}
                              className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5] dark:hover:bg-slate-800"
                              title="Anteprima diretta"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDownloadPstAttachment(att)}
                            className="rounded p-1 text-[#0F6CBD] hover:bg-sky-50 dark:text-[#479EF5]"
                            title="Scarica allegato"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={uploadingDrive}
                            onClick={() => void handleUploadAttachmentToDrive(att)}
                            className="rounded p-1 text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 dark:text-emerald-400"
                            title="Salva su Google Drive"
                          >
                            <HardDriveUpload className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div data-email-paper="1" className="mt-5 rounded-lg bg-white p-3 text-slate-900">
                  {selectedEmail.bodyHtml ? (
                    <div
                      className="email-html-body"
                      dangerouslySetInnerHTML={{
                        __html: DOMPurify.sanitize(selectedEmail.bodyHtml, {
                          USE_PROFILES: { html: true },
                          FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
                        }),
                      }}
                    />
                  ) : (
                    <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
                      {selectedEmail.bodyText || '(Messaggio senza contenuto testuale)'}
                    </pre>
                  )}
                </div>
              </div>
            )}
          </section>
          </div>
        </div>
      )}

      {/* Bulk Import PST to Gmail Label Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <MailCheck className="h-4 w-4 text-[#0F6CBD] dark:text-[#479EF5]" />
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Importa cartelle .PST in un’etichetta Gmail
                </h3>
              </div>
              <button
                type="button"
                disabled={importingBulk}
                onClick={() => setImportModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="zeno-scroll flex-1 space-y-5 overflow-y-auto p-5 text-xs">
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    1. Seleziona le cartelle .PST da importare
                  </span>
                  <button
                    type="button"
                    disabled={importingBulk}
                    onClick={() => {
                      if (selectedImportFolderIds.length === nonEmptyFolders.length) {
                        setSelectedImportFolderIds([]);
                      } else {
                        setSelectedImportFolderIds(nonEmptyFolders.map((f) => f.node.id));
                      }
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-[#0F6CBD] hover:underline dark:text-[#479EF5]"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    {selectedImportFolderIds.length === nonEmptyFolders.length
                      ? 'Deseleziona tutte'
                      : 'Seleziona tutte'}
                  </button>
                </div>

                <div className="zeno-scroll mt-2 max-h-44 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
                  {nonEmptyFolders.map(({ node }) => {
                    const checked = selectedImportFolderIds.includes(node.id);
                    return (
                      <label
                        key={node.id}
                        className="flex cursor-pointer items-center justify-between px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/60"
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <input
                            type="checkbox"
                            disabled={importingBulk}
                            checked={checked}
                            onChange={(e) => {
                              setSelectedImportFolderIds((prev) =>
                                e.target.checked
                                  ? [...prev, node.id]
                                  : prev.filter((id) => id !== node.id)
                              );
                            }}
                            className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                          />
                          <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                            {node.name}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {node.emailCount} email
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="font-semibold text-slate-800 dark:text-slate-100">
                  2. Etichetta Gmail di destinazione
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={importingBulk}
                    onClick={() => setLabelMode('new')}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      labelMode === 'new'
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Crea nuova etichetta
                  </button>
                  <button
                    type="button"
                    disabled={importingBulk || gmailLabels.length === 0}
                    onClick={() => setLabelMode('existing')}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-45 ${
                      labelMode === 'existing'
                        ? 'border-[#0F6CBD] bg-sky-50 text-[#0F6CBD] dark:border-[#479EF5] dark:bg-sky-950/60 dark:text-[#479EF5]'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Usa etichetta esistente ({gmailLabels.length})
                  </button>
                </div>

                {labelMode === 'new' ? (
                  <input
                    type="text"
                    disabled={importingBulk}
                    value={newGmailLabelName}
                    onChange={(e) => setNewGmailLabelName(e.target.value)}
                    placeholder="Es. Archivio Outlook 2024"
                    className="mt-2.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                ) : (
                  <select
                    disabled={importingBulk || loadingLabels}
                    value={targetExistingLabelId}
                    onChange={(e) => setTargetExistingLabelId(e.target.value)}
                    className="mt-2.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0F6CBD] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {gmailLabels.map((lbl) => (
                      <option key={lbl.id} value={lbl.id}>
                        {lbl.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    disabled={importingBulk}
                    checked={includeImportAttachments}
                    onChange={(e) => setIncludeImportAttachments(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                  />
                  Includi gli allegati originali (fino a 8 MB per singolo file)
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    disabled={importingBulk}
                    checked={preserveUnreadStatus}
                    onChange={(e) => setPreserveUnreadStatus(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[#0F6CBD]"
                  />
                  Mantieni lo stato originale “Da leggere” (altrimenti importa come già lette)
                </label>
              </div>

              {importProgress && (
                <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3 dark:border-sky-900/60 dark:bg-sky-950/30">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-100">
                    <span className="flex items-center gap-1.5">
                      {importingBulk && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0F6CBD]" />}
                      Avanzamento importazione: {importProgress.done} / {importProgress.total}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums">
                      {importProgress.succeeded} ok · {importProgress.failed} errori
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className="h-full bg-[#0F6CBD] transition-all"
                      style={{
                        width: `${Math.round(
                          (importProgress.done / Math.max(1, importProgress.total)) * 100
                        )}%`,
                      }}
                    />
                  </div>
                  {importProgress.currentSubject && (
                    <p className="mt-1.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {importProgress.currentSubject}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <span className="text-xs font-medium text-slate-500 tabular-nums">
                {selectedImportEmails.length} email selezionate
              </span>
              <div className="flex items-center gap-2">
                {importingBulk ? (
                  <button
                    type="button"
                    onClick={() => {
                      cancelImportRef.current = true;
                    }}
                    className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    Interrompi
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setImportModalOpen(false)}
                      className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      Chiudi
                    </button>
                    <button
                      type="button"
                      disabled={
                        selectedImportEmails.length === 0 ||
                        (labelMode === 'new' && !newGmailLabelName.trim()) ||
                        (labelMode === 'existing' && !targetExistingLabelId)
                      }
                      onClick={() => void runBulkImportToGmail()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F6CBD] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c5aa0] disabled:opacity-45"
                    >
                      <MailCheck className="h-3.5 w-3.5" />
                      Avvia importazione
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {pstTransferModal && activeSavedId && archiveInfo && (
        <PstTransferModal
          mode="pst_to_gmail"
          token={token}
          sourceArchiveId={activeSavedId}
          sourceArchiveName={archiveInfo.filename}
          pstEmails={pstTransferModal.emails}
          defaultAction={pstTransferModal.defaultAction}
          onPstTransferred={(transferredIds, removedFromPst) => {
            if (removedFromPst) {
              setCheckedEmailIds((prev) => prev.filter((id) => !transferredIds.includes(id)));
              void openSavedById(activeSavedId, selectedFolderRef.current?.id);
            }
            onWorkspaceMutated?.();
          }}
          onClose={() => setPstTransferModal(null)}
          onAuthExpired={onAuthExpired}
          onNotify={onNotify}
        />
      )}

      {previewState && (
        <AttachmentPreviewModal
          items={previewState.items}
          initialIndex={previewState.initialIndex}
          onClose={() => setPreviewState(null)}
          onError={(msg) => onNotify(msg, 'error')}
        />
      )}
    </div>
  );
};
