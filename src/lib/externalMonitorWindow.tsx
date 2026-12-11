import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface DocumentPictureInPictureApi {
  requestWindow: (options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
  }) => Promise<Window>;
  window: Window | null;
}

function getDocumentPipApi(): DocumentPictureInPictureApi | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { documentPictureInPicture?: DocumentPictureInPictureApi })
    .documentPictureInPicture;
  if (candidate && typeof candidate.requestWindow === 'function') {
    return candidate;
  }
  return null;
}

export function isExternalMonitorWindowSupported(): boolean {
  return getDocumentPipApi() !== null;
}

function syncStylesAndTheme(sourceDoc: Document, targetDoc: Document) {
  // Mirror root classes (e.g. .dark), data-theme, and CSS variables
  targetDoc.documentElement.className = sourceDoc.documentElement.className;
  const dataTheme = sourceDoc.documentElement.getAttribute('data-theme');
  if (dataTheme) {
    targetDoc.documentElement.setAttribute('data-theme', dataTheme);
  } else {
    targetDoc.documentElement.removeAttribute('data-theme');
  }
  targetDoc.documentElement.style.cssText = sourceDoc.documentElement.style.cssText;

  targetDoc.body.className = sourceDoc.body.className;
  targetDoc.body.style.margin = '0';
  targetDoc.body.style.padding = '0';
  targetDoc.body.style.height = '100vh';
  targetDoc.body.style.width = '100vw';
  targetDoc.body.style.overflow = 'hidden';

  // Copy stylesheets and style tags only once (or refresh if missing)
  const existingMarked = targetDoc.head.querySelectorAll('[data-zeno-cloned-style="1"]');
  existingMarked.forEach((node) => node.remove());

  const styleNodes = sourceDoc.head.querySelectorAll('style, link[rel="stylesheet"]');
  styleNodes.forEach((node) => {
    if (node.tagName === 'LINK') {
      const linkEl = node as HTMLLinkElement;
      if (!linkEl.href) return;
      const cloned = targetDoc.createElement('link');
      cloned.rel = 'stylesheet';
      cloned.href = linkEl.href;
      cloned.setAttribute('data-zeno-cloned-style', '1');
      targetDoc.head.appendChild(cloned);
    } else {
      const cloned = targetDoc.createElement('style');
      cloned.textContent = node.textContent || '';
      cloned.setAttribute('data-zeno-cloned-style', '1');
      targetDoc.head.appendChild(cloned);
    }
  });
}

export async function openExternalMonitorWindow(options: {
  title: string;
  width?: number;
  height?: number;
  onError?: (message: string) => void;
}): Promise<Window | null> {
  const api = getDocumentPipApi();
  if (!api) {
    options.onError?.(
      'Il tuo browser non supporta le finestre su secondo monitor da questa scheda. Usa Google Chrome o Microsoft Edge aggiornati.'
    );
    return null;
  }

  try {
    const pipWin = await api.requestWindow({
      width: Math.max(520, Math.min(1400, options.width ?? 860)),
      height: Math.max(420, Math.min(1000, options.height ?? 680)),
    });
    pipWin.document.title = options.title || 'Zeno Mail';
    syncStylesAndTheme(document, pipWin.document);
    return pipWin;
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    const msg = err instanceof Error ? err.message : '';
    if (name === 'SecurityError' || /iframe|frame|permissions|not allowed/i.test(msg)) {
      options.onError?.(
        'Per spostare la finestra su un altro monitor apri Zeno Mail direttamente nel browser (o come app desktop installata), fuori dal riquadro di anteprima.'
      );
    } else if (name === 'NotAllowedError') {
      options.onError?.(
        'Impossibile aprire la finestra esterna in questo momento. Riprova cliccando direttamente sul pulsante.'
      );
    } else {
      options.onError?.(
        'Impossibile aprire la finestra esterna su un altro monitor da questo contesto.'
      );
    }
    return null;
  }
}

interface ExternalMonitorPortalProps {
  pipWindow: Window | null;
  title?: string;
  onClosed: () => void;
  children: React.ReactNode;
}

export const ExternalMonitorPortal: React.FC<ExternalMonitorPortalProps> = ({
  pipWindow,
  title,
  onClosed,
  children,
}) => {
  const [mountNode, setMountNode] = useState<HTMLElement | null>(null);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  useEffect(() => {
    if (!pipWindow || pipWindow.closed) {
      setMountNode(null);
      return;
    }

    const targetDoc = pipWindow.document;
    if (title) {
      targetDoc.title = title;
    }
    syncStylesAndTheme(document, targetDoc);

    let root = targetDoc.getElementById('zeno-external-root');
    if (!root) {
      root = targetDoc.createElement('div');
      root.id = 'zeno-external-root';
      root.className = 'h-screen w-screen overflow-hidden flex flex-col';
      targetDoc.body.appendChild(root);
    }
    setMountNode(root);

    const observer = new MutationObserver(() => {
      if (pipWindow.closed) return;
      targetDoc.documentElement.className = document.documentElement.className;
      const dt = document.documentElement.getAttribute('data-theme');
      if (dt) targetDoc.documentElement.setAttribute('data-theme', dt);
      else targetDoc.documentElement.removeAttribute('data-theme');
      targetDoc.documentElement.style.cssText = document.documentElement.style.cssText;
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'style'],
    });

    const handlePageHide = () => {
      onClosedRef.current();
    };
    pipWindow.addEventListener('pagehide', handlePageHide);

    return () => {
      observer.disconnect();
      pipWindow.removeEventListener('pagehide', handlePageHide);
      if (root && root.parentNode) {
        root.parentNode.removeChild(root);
      }
      setMountNode(null);
    };
  }, [pipWindow]);

  useEffect(() => {
    if (pipWindow && !pipWindow.closed && title) {
      pipWindow.document.title = title;
    }
  }, [pipWindow, title]);

  if (pipWindow && !pipWindow.closed && mountNode) {
    return createPortal(children, mountNode);
  }
  return <>{children}</>;
};
