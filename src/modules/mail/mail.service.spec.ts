import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service';

const KEY = 're_test';
const FROM = 'Orange Social <noreply@example.test>';
const INPUT = {
  to: 'test@example.test',
  resetUrl: 'https://frontend.example.test/reset-password?token=example',
  requestId: 'test-request-id',
};

function createService(apiKey = KEY) {
  return new MailService(
    new ConfigService({ RESEND_API_KEY: apiKey, MAIL_FROM: FROM }),
  );
}

describe('Resend mail adapter', () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('sends the verification link in HTML and plain text only', async () => {
    fetchMock.mockResolvedValue(Response.json({ id: 'message-2' }));
    await createService().sendVerificationLink({
      to: INPUT.to,
      verificationUrl:
        'https://frontend.example.test/verify-email/confirm#token=sample',
      requestId: INPUT.requestId,
      expiresInMinutes: 10,
    });
    const [, request] = fetchMock.mock.calls[0];
    expect(request?.headers).toMatchObject({
      'Idempotency-Key': 'verify-email/test-request-id',
    });
    if (typeof request?.body !== 'string') throw new Error('Missing body');
    expect(JSON.parse(request.body)).toMatchObject({
      to: INPUT.to,
      subject: 'Orange Social - Xác minh địa chỉ email',
      text: expect.stringMatching(/#token=sample.*10 phút/s) as unknown,
      html: expect.stringMatching(
        /#token=sample".*Xác minh email.*10 phút/s,
      ) as unknown,
    });
  });

  it('sends the same reset link in HTML and text with a stable idempotency key', async () => {
    fetchMock.mockResolvedValue(Response.json({ id: 'message-1' }));
    await expect(createService().sendPasswordReset(INPUT)).resolves.toEqual({
      providerMessageId: 'message-1',
    });
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(request?.method).toBe('POST');
    expect(request?.redirect).toBe('error');
    expect(request?.signal).toBeInstanceOf(AbortSignal);
    expect(request?.headers).toEqual({
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'password-reset/test-request-id',
    });
    if (typeof request?.body !== 'string')
      throw new Error('Missing email body');
    const body: unknown = JSON.parse(request.body);
    expect(body).toMatchObject({
      from: FROM,
      to: INPUT.to,
      subject: 'Orange Social - Đặt lại mật khẩu',
      text: expect.stringContaining(INPUT.resetUrl) as unknown,
      html: expect.stringContaining(`href="${INPUT.resetUrl}"`) as unknown,
    });
  });

  it('escapes HTML in the button and the copyable fallback link', async () => {
    fetchMock.mockResolvedValue(Response.json({ id: 'message-3' }));
    await createService().sendPasswordReset({
      ...INPUT,
      resetUrl: `${INPUT.resetUrl}&note="<img>"`,
    });
    const request = fetchMock.mock.calls[0][1];
    if (typeof request?.body !== 'string') throw new Error('Missing body');
    const { html } = JSON.parse(request.body) as { html: string };
    const link = `${INPUT.resetUrl}&amp;note=&quot;&lt;img&gt;&quot;`;
    expect(html.split(`href="${link}"`)).toHaveLength(3);
    expect(html).toContain(`>${link}</a>`);
    expect(html).toContain('15 phút');
    expect(html).not.toContain('<img>');
  });

  it('fails gracefully without making a request when configuration is absent', async () => {
    const service = createService('');
    expect(() => service.assertConfigured()).toThrow(
      ServiceUnavailableException,
    );
    await expect(service.sendPasswordReset(INPUT)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([403, 429, 500])(
    'handles HTTP %s without surfacing provider data',
    async (status) => {
      fetchMock.mockResolvedValue(
        Response.json({ message: 'private provider error' }, { status }),
      );
      await expect(createService().sendPasswordReset(INPUT)).rejects.toThrow(
        'Không gửi được email.',
      );
    },
  );

  it('handles timeouts and malformed success responses', async () => {
    fetchMock.mockRejectedValueOnce(
      new DOMException('Timeout', 'TimeoutError'),
    );
    fetchMock.mockResolvedValueOnce(Response.json({ id: null }));
    const service = createService();
    await expect(service.sendPasswordReset(INPUT)).rejects.toThrow(
      ServiceUnavailableException,
    );
    await expect(service.sendPasswordReset(INPUT)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
