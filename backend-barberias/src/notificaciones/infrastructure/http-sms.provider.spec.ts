import { HttpSmsProvider } from './http-sms.provider.js';

describe('HttpSmsProvider (gateway genérico)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const CONFIG = {
    apiUrl: 'https://sms.gateway.test/send',
    token: 'sms-token',
    from: 'ImperialBarbers',
  };

  function respuesta(ok: boolean, status = 200, texto = '') {
    return { ok, status, text: vi.fn().mockResolvedValue(texto) };
  }

  it('envía JSON con Bearer y el teléfono normalizado', async () => {
    fetchMock.mockResolvedValue(respuesta(true));

    await new HttpSmsProvider(CONFIG).enviar({
      telefono: '8295551234',
      texto: 'Tu código es 123456',
    });

    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      { method: string; headers: Record<string, string>; body: string; signal: unknown },
    ];
    expect(url).toBe(CONFIG.apiUrl);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer sms-token');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body)).toEqual({
      to: '+18295551234',
      from: 'ImperialBarbers',
      text: 'Tu código es 123456',
    });
  });

  it('un rechazo del gateway lanza error con el estado', async () => {
    fetchMock.mockResolvedValue(respuesta(false, 500, 'caído'));

    await expect(
      new HttpSmsProvider(CONFIG).enviar({ telefono: '8295551234', texto: 'x' }),
    ).rejects.toThrow(/\(500\).*caído/);
  });

  it('sin URL o token no llama al gateway', async () => {
    await expect(
      new HttpSmsProvider({ apiUrl: '', token: 't' }).enviar({
        telefono: '8295551234',
        texto: 'x',
      }),
    ).rejects.toThrow(/SMS_API_URL/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
