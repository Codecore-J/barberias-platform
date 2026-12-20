import {
  TwilioSmsProvider,
  TIMEOUT_SMS_MS,
  normalizarTelefonoSms,
} from './twilio-sms.provider.js';

describe('TwilioSmsProvider', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const CONFIG = {
    accountSid: 'AC1234567890',
    authToken: 'token-privado',
    from: '+14155550100',
  };

  function respuesta(ok: boolean, status = 201, texto = '') {
    return { ok, status, text: vi.fn().mockResolvedValue(texto) };
  }

  it('normaliza el teléfono dominicano de 10 dígitos con +1', () => {
    expect(normalizarTelefonoSms('8095550000')).toBe('+18095550000');
    expect(normalizarTelefonoSms('+18095550000')).toBe('+18095550000');
    expect(normalizarTelefonoSms('18095550000')).toBe('+18095550000');
    expect(normalizarTelefonoSms('809-555-0000')).toBe('+18095550000');
  });

  it('hace POST a la API de Twilio con Basic Auth, remitente y cuerpo codificado', async () => {
    fetchMock.mockResolvedValue(respuesta(true));

    await new TwilioSmsProvider(CONFIG).enviar({
      telefono: '8095550000',
      texto: 'Tu código de verificación para Imperial Barbers es: 123456. Expira en 10 minutos.',
    });

    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      {
        method: string;
        headers: Record<string, string>;
        body: string;
        signal: unknown;
      },
    ];

    expect(url).toBe(
      'https://api.twilio.com/2010-04-01/Accounts/AC1234567890/Messages.json',
    );
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(init.headers.Authorization).toBe(
      `Basic ${Buffer.from('AC1234567890:token-privado').toString('base64')}`,
    );
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(TIMEOUT_SMS_MS).toBe(5000);

    const body = new URLSearchParams(init.body);
    expect(body.get('To')).toBe('+18095550000');
    expect(body.get('From')).toBe('+14155550100');
    expect(body.get('Body')).toBe(
      'Tu código de verificación para Imperial Barbers es: 123456. Expira en 10 minutos.',
    );
  });

  it('convierte un rechazo del proveedor en un error con el estado', async () => {
    fetchMock.mockResolvedValue(respuesta(false, 401, 'Authenticate'));

    await expect(
      new TwilioSmsProvider(CONFIG).enviar({ telefono: '+18095550000', texto: 'x' }),
    ).rejects.toThrow(/\(401\).*Authenticate/);
  });

  it('propaga el fallo de red o el timeout', async () => {
    fetchMock.mockRejectedValue(new Error('El tiempo de espera ha expirado'));

    await expect(
      new TwilioSmsProvider(CONFIG).enviar({ telefono: '+18095550000', texto: 'x' }),
    ).rejects.toThrow(/espera/);
  });

  it('sin credenciales completas NO hace la llamada', async () => {
    await expect(
      new TwilioSmsProvider({ ...CONFIG, authToken: '' }).enviar({
        telefono: '+18095550000',
        texto: 'x',
      }),
    ).rejects.toThrow(/TWILIO_AUTH_TOKEN/);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
