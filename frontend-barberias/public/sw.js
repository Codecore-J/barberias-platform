/* Service worker de avisos:
 * - muestra notificaciones del sistema en móvil (Chrome Android no admite
 *   `new Notification()` desde la página),
 * - recibe push real (VAPID) aunque la app esté cerrada o el móvil bloqueado,
 * - abre/enfoca la pantalla correspondiente al tocar la notificación. */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let datos = {};
  try {
    datos = event.data ? event.data.json() : {};
  } catch {
    datos = { cuerpo: event.data ? event.data.text() : '' };
  }

  const titulo = datos.titulo || 'Imperial Barbers';
  const opciones = {
    body: datos.cuerpo || datos.body || 'Tienes un aviso nuevo.',
    icon: datos.icon || '/img/brand/icon-192.png',
    badge: datos.badge || '/img/brand/favicon-32.png',
    tag: datos.tipo ? `aviso-${datos.tipo}` : 'aviso-reserva',
    renotify: true,
    vibrate: [120, 60, 120],
    data: {
      url: datos.url || '/',
      tipo: datos.tipo || null,
    },
  };

  event.waitUntil(self.registration.showNotification(titulo, opciones));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destino = (event.notification.data && event.notification.data.url) || '/';
  const url = new URL(destino, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const ventana of ventanas) {
        if ('focus' in ventana) {
          if ('navigate' in ventana && ventana.url !== url) {
            try {
              await ventana.navigate(url);
            } catch {
              // Si no se puede navegar, al menos se enfoca la ventana abierta.
            }
          }
          return ventana.focus();
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
