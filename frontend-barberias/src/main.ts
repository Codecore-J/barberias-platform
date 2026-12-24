// Filtra el aviso de licencia de PrimeUI para mantener la consola limpia.
const originalWarn = console.warn.bind(console);
console.warn = (...args: any[]) => {
  const first = args[0];
  if (typeof first === 'string' && first.includes('[PrimeUI]')) return;
  originalWarn(...args);
};

import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig)
  .catch((err) => console.error(err));
