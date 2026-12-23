import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {AppErrorBoundary} from './components/AppErrorBoundary';
import './index.css';
import {initLocalLaunchCapture} from './lib/localLaunchQueue';

initLocalLaunchCapture();

if (import.meta.env.PROD) {
  registerSW({
    immediate: true,
    onRegisterError() {
      // Ignore service worker registration errors inside restricted preview iframes
    },
  });
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  // Purge any leftover dev-mode service workers so config/code updates take effect immediately
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())))
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
