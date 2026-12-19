# Guía de licencia PrimeUI (T-95)

**Aviso que se ve en pantalla:** «Invalid PrimeUI License» / «PrimeUI license is not configured».
**Causa:** la variable `PRIMEUI_LICENSE` está vacía o no existe en el proyecto de Vercel.
**Responsable de configurarla:** el dueño de la cuenta de Vercel. El agente no puede entrar a Vercel.

---

## 1. Cómo se inyecta la clave en el código

1. `index.html` carga `assets/env.js` en el `<head>` antes de que arranque Angular.
2. `scripts/generate-runtime-env.mjs` genera `assets/env.js` en cada build de Vercel a partir de las variables de entorno `API_URL` y `PRIMEUI_LICENSE`. La clave se escribe como global:
   ```js
   window.__PRIMEUI_LICENSE__ = "<clave>";
   ```
3. `src/app/app.config.ts` lee `window.__PRIMEUI_LICENSE__` una vez, descarta el texto vacío y pasa la clave a `providePrimeNG`:
   ```ts
   providePrimeNG({ theme: ..., ...(CLAVE_PRIMEUI ? { license: CLAVE_PRIMEUI } : {}) })
   ```
4. Si la clave está vacía, el proyecto no envía la propiedad `license` y PrimeNG 22 muestra el aviso de licencia. Si se escribe una clave mal formada (por ejemplo `MIT`), el aviso cambia a «license is malformed».

La clave **no** está en el repositorio y no debe commitearse.

---

## 2. Qué valor poner y dónde (Vercel)

1. Obtén la clave en https://primeui.dev/pricing (registro de Community o compra de Commercial).
2. En Vercel abre el proyecto del **frontend** (`frontend-barberias` / `barberias-platform`).
3. Entra a **Settings → Environment Variables**.
4. Crea la variable:
   - **Key:** `PRIMEUI_LICENSE`
   - **Value:** la clave completa que te dio PrimeUI (sin comillas ni espacios extra).
   - **Environment:** marca **Production** (y también **Preview** si quieres que las vistas previas no muestren el aviso).
5. Guarda y **vuelve a desplegar** (Redeploy). El archivo `assets/env.js` se genera en el build; cambiar la variable no actualiza un despliegue ya publicado.
6. Comprueba en el sitio publicado:
   - Ver el código fuente de `/assets/env.js`: debe tener `window.__PRIMEUI_LICENSE__ = "..."` con la clave no vacía.
   - La consola del navegador ya no debe mostrar el aviso de licencia.
   - El badge «Invalid PrimeUI License» debe desaparecer.

Opcional en local o Docker: definir `PRIMEUI_LICENSE=<clave>` antes de `npm run build` (Vercel) o al arrancar el contenedor (`entrypoint.sh` también escribe `window.__PRIMEUI_LICENSE__`).

---

## 3. ¿Califica el proyecto para la licencia Community?

La licencia Community es gratuita para **individuos** (desarrolladores y estudiantes trabajando en proyectos propios) y para **organizaciones pequeñas**, siempre que cumplan **todos** estos criterios (fuente: https://primeui.dev/licenses/community y https://primeui.dev/pricing):

- Menos de **5 desarrolladores** en toda la organización (máximo 4, contando todos los desarrolladores, no solo los que usan PrimeUI).
- Menos de **10 empleados** en total.
- Menos de **1 millón de USD** en ingresos brutos anuales (o presupuesto anual en organizaciones sin fines de lucro).
- Nunca haber recibido más de **3 millones de USD** de capital externo (private equity, venture capital, etc.).
- No ser un organismo del sector público, entidad gubernamental, organización financiada por el gobierno, universidad u otra institución educativa.

Las organizaciones sin fines de lucro también deben cumplir todos los criterios. Si la organización controla a otra, la controladora también debe cumplirlos.

La licencia Community:
- es gratuita y cubre las librerías principales (PrimeNG, PrimeVue, PrimeReact), no los componentes Pro;
- se registra en línea en https://primeui.dev/pricing con una confirmación de elegibilidad;
- dura **12 meses** y se renueva gratis reconfirmando elegibilidad, con **30 días de gracia** después del vencimiento.

Si la organización **no** cumple algún criterio, la alternativa es la licencia Commercial (por desarrollador) de https://primeui.dev/pricing. Elige la que corresponda y coloca la clave en `PRIMEUI_LICENSE` como se explica arriba.

---

## 4. Pendiente del dueño

- Confirmar si la organización cumple los criterios de Community.
- Registrarse o comprar la licencia y copiar la clave.
- Crear `PRIMEUI_LICENSE` en Vercel y redeploy.
