import { initializeApp, getApps } from 'firebase/app';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { registerUserDevice } from '../api/client';

let fcmRegisteredForUserId: number | null = null;

function stripProtoAndSlash(val: string): string {
  return val.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

function getFirebaseConfig() {
  return {
    apiKey: String(import.meta.env.VITE_FIREBASE_API_KEY || '').trim(),
    authDomain: stripProtoAndSlash(String(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '')),
    projectId: String(import.meta.env.VITE_FIREBASE_PROJECT_ID || '').trim(),
    storageBucket: stripProtoAndSlash(String(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '')),
    messagingSenderId: String(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '').trim(),
    appId: String(import.meta.env.VITE_FIREBASE_APP_ID || '').trim(),
    vapidKey: String(import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim(),
  };
}

export function isWebFcmConfigured(): boolean {
  const cfg = getFirebaseConfig();
  return Boolean(cfg.apiKey && cfg.projectId && cfg.messagingSenderId && cfg.appId && cfg.vapidKey);
}

export async function initWebFcmAndRegister(
  userId: number,
  onForegroundMessage?: (payload: { title: string; body: string; conversationId?: number }) => void
): Promise<boolean> {
  try {
    if (!isWebFcmConfigured()) return false;
    if (typeof window === 'undefined' || !('Notification' in window)) return false;
    if (Notification.permission !== 'granted') return false;
    if (fcmRegisteredForUserId === userId) return true;

    const supported = await isSupported().catch(() => false);
    if (!supported || !('serviceWorker' in navigator)) return false;

    const cfg = getFirebaseConfig();
    const app = getApps().length
      ? getApps()[0]
      : initializeApp({
          apiKey: cfg.apiKey,
          authDomain: cfg.authDomain || undefined,
          projectId: cfg.projectId,
          storageBucket: cfg.storageBucket || undefined,
          messagingSenderId: cfg.messagingSenderId,
          appId: cfg.appId,
        });

    const swReg = await navigator.serviceWorker.ready;
    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey: cfg.vapidKey,
      serviceWorkerRegistration: swReg,
    });

    if (!token) return false;

    await registerUserDevice({
      platform: 'web',
      deviceType: navigator.userAgent.slice(0, 75),
      pushToken: token,
    });

    fcmRegisteredForUserId = userId;

    onMessage(messaging, (payload) => {
      const title = payload.notification?.title || payload.data?.groupTitle || 'Ambulance Lot';
      const body = payload.notification?.body || 'New update';
      const convId = payload.data?.conversationId ? Number(payload.data.conversationId) : undefined;
      onForegroundMessage?.({ title, body, conversationId: convId });
    });

    return true;
  } catch (err) {
    console.warn('Web FCM init/register failed:', err);
    return false;
  }
}
