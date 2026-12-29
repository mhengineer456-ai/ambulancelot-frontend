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
  onForegroundMessage?: (payload: { title: string; body: string; conversationId?: number }) => void,
  forceRetry = false
): Promise<{ ok: boolean; reason?: string }> {
  try {
    if (!isWebFcmConfigured()) {
      return { ok: false, reason: 'Firebase env vars missing (check VITE_FIREBASE_*)' };
    }
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return { ok: false, reason: 'Notifications unsupported in this browser' };
    }
    if (Notification.permission !== 'granted') {
      return { ok: false, reason: `Permission is ${Notification.permission}` };
    }
    if (!forceRetry && fcmRegisteredForUserId === userId) {
      return { ok: true };
    }

    const supported = await isSupported().catch(() => false);
    if (!supported || !('serviceWorker' in navigator)) {
      return { ok: false, reason: 'FCM / ServiceWorker not supported here' };
    }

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

    if (!token) {
      return { ok: false, reason: 'Firebase getToken() returned empty token' };
    }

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

    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || 'Unknown FCM error');
    console.warn('Web FCM init/register failed:', err);
    return { ok: false, reason: msg };
  }
}
