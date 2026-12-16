import {
  isValidNotificationSoundId,
  NotificationSoundId,
  playNotificationSoundPreset,
} from './notificationSounds';

const DESKTOP_NOTIF_PREF_KEY = 'zeno_desktop_notifications';
const INAPP_ALERT_PREF_KEY = 'zeno_inapp_alerts';
const SOUND_PREF_KEY = 'zeno_notification_sound_v1';
const CHAT_SOUND_PREF_KEY = 'zeno_chat_notification_sound_v1';
const CUSTOM_MAIL_SOUND_KEY = 'zeno_custom_sound_mail_v1';
const CUSTOM_CHAT_SOUND_KEY = 'zeno_custom_sound_chat_v1';
const BASE_TITLE = 'Zeno';

export interface CustomNotificationSound {
  name: string;
  dataUrl: string;
}

export function getCustomNotificationSound(
  channel: 'mail' | 'chat'
): CustomNotificationSound | null {
  try {
    const key = channel === 'chat' ? CUSTOM_CHAT_SOUND_KEY : CUSTOM_MAIL_SOUND_KEY;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomNotificationSound>;
    if (typeof parsed?.dataUrl === 'string' && parsed.dataUrl.startsWith('data:')) {
      return {
        name: typeof parsed.name === 'string' && parsed.name ? parsed.name : 'Suoneria personalizzata',
        dataUrl: parsed.dataUrl,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function setCustomNotificationSound(
  channel: 'mail' | 'chat',
  sound: CustomNotificationSound | null
): void {
  try {
    const key = channel === 'chat' ? CUSTOM_CHAT_SOUND_KEY : CUSTOM_MAIL_SOUND_KEY;
    if (!sound) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(sound));
    }
  } catch {
    // ignore storage quota errors
  }
}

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
    return localStorage.getItem(INAPP_ALERT_PREF_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setInAppAlertsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(INAPP_ALERT_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function getNotificationSoundId(): NotificationSoundId {
  try {
    const val = localStorage.getItem(SOUND_PREF_KEY);
    return isValidNotificationSoundId(val) ? val : 'zeno-chime';
  } catch {
    return 'zeno-chime';
  }
}

export function getChatNotificationSoundId(): NotificationSoundId | 'same' {
  try {
    const val = localStorage.getItem(CHAT_SOUND_PREF_KEY);
    if (!val || val === 'same') return 'same';
    return isValidNotificationSoundId(val) ? val : 'same';
  } catch {
    return 'same';
  }
}

export function setStoredNotificationSounds(
  mailSound: NotificationSoundId,
  chatSound: NotificationSoundId | 'same' = 'same'
): void {
  try {
    localStorage.setItem(SOUND_PREF_KEY, mailSound);
    localStorage.setItem(CHAT_SOUND_PREF_KEY, chatSound);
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

export function previewNotificationSound(
  soundId: NotificationSoundId,
  channel: 'mail' | 'chat' = 'mail'
): void {
  const custom =
    soundId === 'custom-file'
      ? getCustomNotificationSound(channel) || getCustomNotificationSound('mail')
      : null;
  playNotificationSoundPreset(soundId, custom?.dataUrl);
}

export function playNotificationChime(channel: 'mail' | 'chat' | 'general' = 'general'): void {
  let target: NotificationSoundId = getNotificationSoundId();
  let customUrl: string | undefined;
  if (channel === 'chat') {
    const chatPref = getChatNotificationSoundId();
    if (chatPref !== 'same') {
      target = chatPref;
      if (target === 'custom-file') {
        customUrl = getCustomNotificationSound('chat')?.dataUrl;
      }
    } else if (target === 'custom-file') {
      customUrl = getCustomNotificationSound('mail')?.dataUrl;
    }
  } else if (target === 'custom-file') {
    customUrl = getCustomNotificationSound('mail')?.dataUrl;
  }
  playNotificationSoundPreset(target, customUrl);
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
