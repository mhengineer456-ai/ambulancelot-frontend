let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

const SOUND_PREF_KEY = 'ambulance_lot_sound_enabled';

export function isSoundEnabled(): boolean {
  try {
    const val = localStorage.getItem(SOUND_PREF_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_PREF_KEY, String(enabled));
  } catch {
    // Ignore storage errors
  }
}

export function unlockAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function playGroupNotificationSound(): void {
  if (!isSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;

    // Two-tone WhatsApp-style chime (A5 -> D6)
    const notes = [
      { freq: 880, start: 0, duration: 0.14 },
      { freq: 1174.66, start: 0.13, duration: 0.24 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.22, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + note.start + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }

    if (
      typeof navigator !== 'undefined' &&
      'vibrate' in navigator &&
      (!('userActivation' in navigator) || navigator.userActivation?.hasBeenActive)
    ) {
      navigator.vibrate([120, 60, 120]);
    }
  } catch {
    // Ignore audio errors when blocked by browser autoplay policy.
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  return Notification.requestPermission();
}

export function registerNotificationServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

export function showBrowserNotification(
  title: string,
  body: string,
  options?: { tag?: string; conversationId?: number; onClick?: () => void }
): void {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (reg && 'showNotification' in reg) {
            return reg.showNotification(title, {
              body,
              icon: '/icon-192.png',
              badge: '/badge-96.png',
              tag: options?.tag,
              data: { conversationId: options?.conversationId },
            });
          }
          const notif = new Notification(title, {
            body,
            icon: '/icon-192.png',
            tag: options?.tag,
          });
          notif.onclick = () => {
            try {
              window.focus();
              options?.onClick?.();
              notif.close();
            } catch {
              // Ignore focus errors
            }
          };
          return undefined;
        })
        .catch(() => {});
      return;
    }

    const notif = new Notification(title, {
      body,
      icon: '/icon-192.png',
      tag: options?.tag,
    });
    notif.onclick = () => {
      try {
        window.focus();
        options?.onClick?.();
        notif.close();
      } catch {
        // Ignore focus errors
      }
    };
  } catch {
    // Ignore notification errors
  }
}
