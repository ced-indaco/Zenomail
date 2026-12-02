const DESKTOP_NOTIF_PREF_KEY = 'zeno_desktop_notifications';
const INAPP_ALERT_PREF_KEY = 'zeno_inapp_alerts';
const BASE_TITLE = 'Zeno — Workspace Mail Client';

export function isEmbeddedIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    return Notification.permission;
  } catch {
    return 'unsupported';
  }
}

export function getDesktopNotificationsEnabled(): boolean {
  try {
    return localStorage.getItem(DESKTOP_NOTIF_PREF_KEY) === '1';
  } catch {
    return false;
  }
}

export function setDesktopNotificationsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(DESKTOP_NOTIF_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function getInAppAlertsEnabled(): boolean {
  try {
    return localStorage.getItem(INAPP_ALERT_PREF_KEY) === '1';
  } catch {
    return false;
  }
}

export function setInAppAlertsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(INAPP_ALERT_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export async function requestDesktopNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (!isNotificationSupported()) return 'unsupported';

  try {
    if (Notification.permission === 'granted') {
      setDesktopNotificationsEnabled(true);
      return 'granted';
    }
  } catch {
    return 'unsupported';
  }

  const result = await new Promise<NotificationPermission>((resolve) => {
    let settled = false;
    const finish = (perm: NotificationPermission) => {
      if (!settled) {
        settled = true;
        resolve(perm);
      }
    };

    try {
      const maybePromise = Notification.requestPermission((cbPerm) => {
        finish(cbPerm);
      });
      if (
        maybePromise &&
        typeof (maybePromise as Promise<NotificationPermission>).then === 'function'
      ) {
        (maybePromise as Promise<NotificationPermission>)
          .then(finish)
          .catch(() => finish(Notification.permission));
      }
    } catch {
      try {
        finish(Notification.permission);
      } catch {
        finish('denied');
      }
    }

    // Safety timeout in case a browser swallows the permission prompt silently
    window.setTimeout(() => {
      try {
        finish(Notification.permission);
      } catch {
        finish('default');
      }
    }, 8000);
  });

  if (result === 'granted') {
    setDesktopNotificationsEnabled(true);
  }
  return result;
}

export function playNotificationChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(784, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1046.5, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.24);
    osc.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // ignore audio restrictions
  }
}

export function sendDesktopNotification(
  title: string,
  body: string,
  onClick?: () => void
): boolean {
  if (!isNotificationSupported()) return false;
  if (getNotificationPermission() !== 'granted') return false;
  if (!getDesktopNotificationsEnabled()) return false;

  const cleanBody = body.slice(0, 180);
  try {
    const notification = new Notification(title, {
      body: cleanBody,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: `zeno-${Date.now()}`,
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus error
      }
      if (onClick) onClick();
      notification.close();
    };
    return true;
  } catch {
    // Fallback for installed PWAs / mobile browsers requiring ServiceWorkerRegistration.showNotification
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) =>
          reg?.showNotification(title, {
            body: cleanBody,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: `zeno-${Date.now()}`,
          })
        )
        .catch(() => {});
      return true;
    }
    return false;
  }
}

export function updateAppBadge(unreadCount: number): void {
  if (typeof document !== 'undefined') {
    document.title = unreadCount > 0 ? `(${unreadCount}) ${BASE_TITLE}` : BASE_TITLE;
  }
  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    try {
      if (unreadCount > 0 && typeof nav.setAppBadge === 'function') {
        void nav.setAppBadge(unreadCount).catch(() => {});
      } else if (unreadCount <= 0 && typeof nav.clearAppBadge === 'function') {
        void nav.clearAppBadge().catch(() => {});
      }
    } catch {
      // ignore badge API errors on unsupported platforms
    }
  }
}
