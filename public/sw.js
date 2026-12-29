self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Handle background / closed-app FCM push notifications
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { notification: { title: 'Ambulance Lot', body: event.data.text() } };
  }

  const notif = payload.notification || {};
  const data = payload.data || {};
  const title = notif.title || data.groupTitle || 'Ambulance Lot';
  const body = notif.body || 'New real-time update';
  const convId = data.conversationId ? Number(data.conversationId) : undefined;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/badge-96.png',
      tag: convId ? `conv-${convId}` : data.callId ? `call-${data.callId}` : undefined,
      vibrate: [140, 70, 140],
      data: { conversationId: convId, callId: data.callId },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const convId = event.notification.data?.conversationId;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
      for (const client of clientsArr) {
        if ('focus' in client) {
          client.focus();
          if (convId) {
            client.postMessage({ type: 'OPEN_CONVERSATION', conversationId: convId });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(convId ? `/?conv=${convId}` : '/');
      }
    })
  );
});
