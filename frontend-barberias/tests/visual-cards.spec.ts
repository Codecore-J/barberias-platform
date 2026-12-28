import { expect, test, type Page } from '@playwright/test';

// Cuentas demo que siembra `npm run seed` (también en CI). Se pueden
// sobrescribir con variables de entorno para probar contra otra base local.
const CLIENTE_EMAIL = process.env.E2E_VISUAL_CLIENTE_EMAIL ?? 'cliente@demo.com';
const DUAL_EMAIL = process.env.E2E_VISUAL_DUAL_EMAIL ?? 'admin@demo.com';
const ADMIN_EMAIL = process.env.E2E_VISUAL_ADMIN_EMAIL ?? 'admin@demo.com';
const PASSWORD = process.env.E2E_VISUAL_PASSWORD ?? 'Password123!';

const VIEWPORTS = [
  { width: 360, height: 900 },
  { width: 390, height: 900 },
  { width: 768, height: 900 },
  { width: 1280, height: 900 },
];

const RUTAS_POR_ROL: Record<string, string[]> = {
  cliente: ['/', '/barberias'],
  dual: ['/', '/barberias', '/admin/agenda', '/admin/servicios', '/admin/horarios', '/admin/tickets', '/catalogo'],
  admin: ['/', '/barberias', '/admin/usuarios', '/admin/vinculaciones', '/admin/analiticas'],
};

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/auth/login');
  await page.locator('#correo').fill(email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth/login'), { timeout: 45_000 });
}

async function revisarTarjetas(page: Page, ruta: string, ancho: number): Promise<void> {
  await page.goto(ruta, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);

  const tarjetas = page.locator('.card:visible');
  const total = await tarjetas.count();
  for (let i = 0; i < total; i++) {
    const tarjeta = tarjetas.nth(i);
    const box = await tarjeta.boundingBox();
    if (!box) continue;

    // Padding simétrico (efectivo).
    const paddings = await tarjeta.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { left: parseFloat(cs.paddingLeft), right: parseFloat(cs.paddingRight) };
    });
    expect(
      Math.abs(paddings.left - paddings.right),
      `padding asimétrico en ${ruta}: ${paddings.left} vs ${paddings.right}`,
    ).toBeLessThanOrEqual(2);

    // Botones con texto que se quedan solo icono a partir de 640px (solo destructivos).
    if (ancho >= 640) {
      const botonesTextoOculto = await tarjeta.evaluate((el) => {
        const botones = Array.from(el.querySelectorAll('button, a'));
        const malos: string[] = [];
        for (const btn of botones) {
          const span = btn.querySelector('.btn-icono__texto');
          if (!span) continue;
          const texto = (span.textContent || '').trim();
          if (!texto) continue;
          const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
          const esDestructivo = /desvinc|elimin|salir|suspend|cancel|rechaz|borrar/.test(aria) || /desvinc|elimin|salir|suspend|cancel|rechaz|borrar/.test(texto.toLowerCase());
          if (!esDestructivo) continue;
          const display = getComputedStyle(span).display;
          if (display === 'none') {
            malos.push(`${texto} (aria: ${aria})`);
          }
        }
        return malos;
      });
      expect(botonesTextoOculto, `botón con texto oculto en ${ruta}: ${botonesTextoOculto.join(' | ')}`).toEqual([]);
    }

    // Ningún icono/sello/avatar/título/botón se sale del rectángulo de la tarjeta.
    const desbordes = await tarjeta.evaluate((el) => {
      const cardRect = el.getBoundingClientRect();
      const nodos = Array.from(
        el.querySelectorAll('i, img, button, h1, h2, h3, h4, h5, h6, .badge, .chip, svg'),
      );
      const malos: string[] = [];
      const enScrollHorizontal = (nodo: HTMLElement): boolean => {
        let padre = nodo.parentElement;
        while (padre && padre !== el.parentElement) {
          const cs = getComputedStyle(padre);
          const desplaza = cs.overflowX === 'auto' || cs.overflowX === 'scroll';
          if (desplaza && padre.scrollWidth > padre.clientWidth + 1) return true;
          padre = padre.parentElement;
        }
        return false;
      };
      for (const nodo of nodos) {
        if ((nodo as HTMLElement).closest('.fondo-rotativo')) continue;
        // Lo que vive dentro de una tabla con desplazamiento horizontal es
        // alcanzable deslizando; no es un desborde oculto de la tarjeta.
        if (enScrollHorizontal(nodo as HTMLElement)) continue;
        const r = (nodo as HTMLElement).getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const esAvatar = (nodo as HTMLElement).classList.contains('rounded-full') ||
          (nodo as HTMLElement).className.includes('avatar');
        const toleranciaY = esAvatar ? 40 : 1;
        const saleX = r.left < cardRect.left - 1 || r.right > cardRect.right + 1;
        const saleY = r.top < cardRect.top - toleranciaY || r.bottom > cardRect.bottom + toleranciaY;
        if (saleX || saleY) {
          malos.push(`${nodo.tagName}.${(nodo as HTMLElement).className} -> ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} (card ${Math.round(cardRect.left)},${Math.round(cardRect.top)} ${Math.round(cardRect.width)}x${Math.round(cardRect.height)})`);
        }
      }
      return malos;
    });
    expect(desbordes, `elementos fuera de la tarjeta en ${ruta}: ${desbordes.join(' | ')}`).toEqual([]);
  }

  // Ningún botón con texto en el DOM debe quedar sin texto visible (oculto o desbordado).
  if (ancho >= 640) {
    const botonesMalos = await page.evaluate(() => {
      const out: string[] = [];
      for (const btn of Array.from(document.querySelectorAll('button, a'))) {
        const text = (btn.textContent || '').trim();
        if (!text) continue;
        const el = btn as HTMLElement;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.width < 40) continue;
        const cs = getComputedStyle(el);
        // Omitir truncado intencional con elipsis.
        if (cs.textOverflow === 'ellipsis' || cs.overflow === 'hidden') continue;
        // Texto oculto en un span hijo (display:none) con texto en el DOM.
        for (const child of Array.from(el.querySelectorAll('span, i, a'))) {
          const childText = (child.textContent || '').trim();
          if (!childText) continue;
          if (getComputedStyle(child as HTMLElement).display === 'none') {
            out.push(`texto oculto: "${childText.slice(0, 24)}" (display:none)`);
          }
        }
        if (el.scrollWidth > el.clientWidth + 1) {
          out.push(`desbordado: "${text.slice(0, 24)}" (scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth})`);
          continue;
        }
        // Solo comparamos ancho de texto en botones de una sola línea.
        if (el.scrollHeight <= el.clientHeight + 2 && cs.whiteSpace === 'nowrap') {
          const span = document.createElement('span');
          span.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${cs.font};letter-spacing:${cs.letterSpacing};`;
          span.textContent = text;
          document.body.appendChild(span);
          const textWidth = span.getBoundingClientRect().width;
          span.remove();
          if (rect.width + 8 < textWidth) {
            out.push(`texto oculto: "${text.slice(0, 24)}" (botón ${Math.round(rect.width)}px < texto ${Math.round(textWidth)}px)`);
          }
        }
      }
      return out;
    });
    expect(botonesMalos, `botón con texto oculto o desbordado en ${ruta}: ${botonesMalos.join(' | ')}`).toEqual([]);
  }
}

test.describe('tarjetas visuales por rol y ancho', () => {
  // Un solo recorrido con sesiones reutilizadas: el login tiene límite de
  // 5 intentos por minuto y el recorrido anterior hacía 12 logins seguidos.
  test('roles en los cuatro anchos', async ({ page }) => {
    test.setTimeout(300_000);

    const revisarRol = async (rutas: string[]) => {
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport);
        for (const ruta of rutas) {
          await revisarTarjetas(page, ruta, viewport.width);
        }
      }
    };

    // Cliente
    await login(page, CLIENTE_EMAIL, PASSWORD);
    await revisarRol(RUTAS_POR_ROL.cliente);

    // Dual (admin de barbería + barbero)
    await login(page, DUAL_EMAIL, PASSWORD);
    await revisarRol(RUTAS_POR_ROL.dual);

    // Administrador global (si comparte cuenta con el dual, la sesión ya sirve)
    if (ADMIN_EMAIL !== DUAL_EMAIL) {
      await login(page, ADMIN_EMAIL, PASSWORD);
    }
    await revisarRol(RUTAS_POR_ROL.admin);
  });
});

test('botón de inicio de sesión habilitado y con acento dorado', async ({ page }) => {
  await page.goto('/auth/login');
  await page.waitForTimeout(500);
  await page.locator('#correo').fill(CLIENTE_EMAIL);
  await page.locator('#password').fill(PASSWORD);
  const boton = page.locator('#login-form button[type="submit"]');
  const isDisabled = await boton.isDisabled();
  expect(isDisabled, 'el botón no debe quedar deshabilitado tras autocompletar').toBe(false);
  const estilo = await boton.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundImage, color: cs.color };
  });
  expect(estilo.bg, 'el botón de acceso debe conservar el degradado dorado').toContain('gradient');
  expect(estilo.color, 'el texto del botón usa el dorado de marca').toBe('rgb(241, 216, 154)');
});

test('botón Vincular con Código en cabecera de Tus Barberías', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page, CLIENTE_EMAIL, PASSWORD);
  await page.goto('/barberias', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);

  const btn = page.getByRole('button', { name: 'Vincular con código' }).first();
  const box = await btn.boundingBox();
  expect(box, 'botón Vincular con Código debe existir').not.toBeNull();
  // Dentro de los primeros 200 px de alto.
  expect(box!.y + box!.height, 'el botón debe estar en la cabecera (primeros 200px)').toBeLessThanOrEqual(200);
  // Borde derecho a menos de 40 px del borde derecho del contenedor de contenido.
  const contenedor = page.locator('.max-w-6xl').first();
  const cbox = await contenedor.boundingBox();
  expect(cbox).not.toBeNull();
  const distancia = cbox!.x + cbox!.width - (box!.x + box!.width);
  expect(distancia, 'el botón debe estar alineado a la derecha del contenedor').toBeLessThan(40);

  // Ningún botón de acción suelto por debajo de la rejilla de tarjetas.
  const botonesSueltos = await page.evaluate(() => {
    const tarjetas = Array.from(document.querySelectorAll('app-sede-card'));
    if (tarjetas.length === 0) return [];
    const lastCard = tarjetas[tarjetas.length - 1];
    const cardBottom = lastCard.getBoundingClientRect().bottom;
    const malos: string[] = [];
    for (const btn of Array.from(document.querySelectorAll('button'))) {
      const text = (btn.textContent || '').trim();
      if (!/vincular|crear mi barber/i.test(text)) continue;
      const r = btn.getBoundingClientRect();
      if (r.top > cardBottom + 8) {
        malos.push(`${text} @ top ${Math.round(r.top)} (debajo de la rejilla)`);
      }
    }
    return malos;
  });
  expect(botonesSueltos, 'no debe haber botón de acción suelto debajo de la rejilla').toEqual([]);
});
