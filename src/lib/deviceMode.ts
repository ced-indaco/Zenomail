import { useCallback, useEffect, useState } from 'react';

export type DeviceModePreference = 'auto' | 'mobile' | 'desktop';
export type DetectedDeviceType = 'mobile' | 'desktop';

const DEVICE_PREF_STORAGE_KEY = 'zeno_device_mode_pref';
const DEVICE_SYNC_EVENT = 'zeno-device-mode-sync';

export function getSavedDeviceModePreference(): DeviceModePreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = localStorage.getItem(DEVICE_PREF_STORAGE_KEY);
    if (raw === 'mobile' || raw === 'desktop' || raw === 'auto') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

export function saveDeviceModePreference(pref: DeviceModePreference): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DEVICE_PREF_STORAGE_KEY, pref);
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(DEVICE_SYNC_EVENT, { detail: pref }));
}

export function detectDeviceType(): DetectedDeviceType {
  if (typeof window === 'undefined') return 'desktop';

  const width = window.innerWidth;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const uaDataMobile =
    typeof navigator !== 'undefined' &&
    'userAgentData' in navigator &&
    Boolean((navigator as unknown as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile);

  const isPhoneUserAgent =
    uaDataMobile ||
    /iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|Opera Mini|IEMobile|Mobile Safari/i.test(
      ua
    );

  const isCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const hasTouch = typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0;

  // Smartphone detection:
  // 1) Explicit phone UA & width under tablet/laptop landscape threshold (< 920px)
  // 2) Any narrow viewport < 768px (phones in portrait/landscape or narrow split mobile)
  // 3) Coarse touch device below 860px
  if (width < 768) return 'mobile';
  if (isPhoneUserAgent && width < 920) return 'mobile';
  if (isCoarsePointer && hasTouch && width < 860) return 'mobile';

  return 'desktop';
}

export function useDeviceMode(): {
  preference: DeviceModePreference;
  setPreference: (next: DeviceModePreference) => void;
  detectedType: DetectedDeviceType;
  effectiveMode: DetectedDeviceType;
  isMobile: boolean;
} {
  const [preference, setPreferenceState] = useState<DeviceModePreference>(() =>
    getSavedDeviceModePreference()
  );
  const [detectedType, setDetectedType] = useState<DetectedDeviceType>(() => detectDeviceType());

  useEffect(() => {
    const refreshDetection = () => {
      setDetectedType(detectDeviceType());
    };

    refreshDetection();
    window.addEventListener('resize', refreshDetection);
    window.addEventListener('orientationchange', refreshDetection);

    const mqWidth =
      typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 767px)') : null;
    const mqPointer =
      typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;

    mqWidth?.addEventListener?.('change', refreshDetection);
    mqPointer?.addEventListener?.('change', refreshDetection);

    const onCustomSync = (ev: Event) => {
      const custom = ev as CustomEvent<DeviceModePreference>;
      if (custom.detail === 'auto' || custom.detail === 'mobile' || custom.detail === 'desktop') {
        setPreferenceState(custom.detail);
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === DEVICE_PREF_STORAGE_KEY) {
        setPreferenceState(getSavedDeviceModePreference());
      }
    };

    window.addEventListener(DEVICE_SYNC_EVENT, onCustomSync);
    window.addEventListener('storage', onStorage);

    return () => {
      window.removeEventListener('resize', refreshDetection);
      window.removeEventListener('orientationchange', refreshDetection);
      mqWidth?.removeEventListener?.('change', refreshDetection);
      mqPointer?.removeEventListener?.('change', refreshDetection);
      window.removeEventListener(DEVICE_SYNC_EVENT, onCustomSync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setPreference = useCallback((next: DeviceModePreference) => {
    setPreferenceState(next);
    saveDeviceModePreference(next);
  }, []);

  const effectiveMode: DetectedDeviceType =
    preference === 'auto' ? detectedType : preference;
  const isMobile = effectiveMode === 'mobile';

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.device = effectiveMode;
    }
  }, [effectiveMode]);

  return {
    preference,
    setPreference,
    detectedType,
    effectiveMode,
    isMobile,
  };
}
