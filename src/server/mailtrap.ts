export type MailtrapMode = 'live' | 'sandbox' | 'disabled';

export interface MailtrapConfig {
  configured: boolean;
  mode: MailtrapMode;
  apiToken: string;
  inboxId: string;
  inboxStatus: 'empty' | 'numeric-id' | 'ignored-non-numeric' | 'overridden-live';
  fromEmail: string;
  fromName: string;
}

export interface MailtrapLastStatus {
  ts: number;
  mode: MailtrapMode;
  ok: boolean;
  httpStatus: number | null;
  error: string | null;
  fromEmail: string;
}

let lastMailtrapStatus: MailtrapLastStatus | null = null;

export function getLastMailtrapStatus(): MailtrapLastStatus | null {
  return lastMailtrapStatus;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function cleanEnvValue(raw: string | undefined): string {
  const trimmed = raw?.trim() || '';
  return trimmed.replace(/^['"]+|['"]+$/g, '').trim();
}

export function getMailtrapConfig(): MailtrapConfig {
  const apiToken = cleanEnvValue(process.env.MAILTRAP_API_TOKEN);
  const rawInboxId = cleanEnvValue(process.env.MAILTRAP_INBOX_ID);
  const modeOverride = cleanEnvValue(process.env.MAILTRAP_MODE).toLowerCase();
  const fromEmail = cleanEnvValue(process.env.MAILTRAP_FROM_EMAIL) || 'hello@demomailtrap.co';
  const fromName = cleanEnvValue(process.env.MAILTRAP_FROM_NAME) || 'sub';

  const isNumericInbox = /^[1-9]\d*$/.test(rawInboxId);
  let inboxId = '';
  let inboxStatus: MailtrapConfig['inboxStatus'] = 'empty';
  if (modeOverride === 'live') {
    inboxStatus = 'overridden-live';
  } else if (isNumericInbox) {
    inboxId = rawInboxId;
    inboxStatus = 'numeric-id';
  } else if (rawInboxId.length > 0) {
    inboxStatus = 'ignored-non-numeric';
  }

  if (!apiToken) {
    return {
      configured: false,
      mode: 'disabled',
      apiToken: '',
      inboxId,
      inboxStatus,
      fromEmail,
      fromName,
    };
  }

  return {
    configured: true,
    mode: inboxId ? 'sandbox' : 'live',
    apiToken,
    inboxId,
    inboxStatus,
    fromEmail,
    fromName,
  };
}

export async function sendVerificationCodeEmail(params: {
  toEmail: string;
  toName: string;
  code: string;
  expiresMinutes: number;
}): Promise<
  | { ok: true; mode: MailtrapMode; fromEmail: string; messageIds: string[] }
  | { ok: false; error: string }
> {
  const cfg = getMailtrapConfig();
  if (!cfg.configured) {
    const error = 'MAILTRAP_API_TOKEN is not configured.';
    lastMailtrapStatus = {
      ts: Date.now(),
      mode: 'disabled',
      ok: false,
      httpStatus: null,
      error,
      fromEmail: cfg.fromEmail,
    };
    return { ok: false, error };
  }

  const endpoint =
    cfg.mode === 'sandbox'
      ? `https://sandbox.api.mailtrap.io/api/send/${encodeURIComponent(cfg.inboxId)}`
      : 'https://send.api.mailtrap.io/api/send';

  const safeName = escapeHtml(params.toName || 'User');
  const safeCode = escapeHtml(params.code);
  const safeEmail = escapeHtml(params.toEmail);

  const subject = `Your sub verification code: ${params.code}`;
  const text = [
    `Hello ${params.toName || 'User'},`,
    '',
    `Your verification code for sub (${params.toEmail}) is: ${params.code}`,
    '',
    `This code expires in ${params.expiresMinutes} minutes.`,
    'If you did not create an account, you can safely ignore this email.',
  ].join('\n');

  const html = `
<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#050814;color:#e4e4e7;font-family:IBM Plex Sans,Segoe UI,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;border:1px solid #38bdf8;background:#0a192f;padding:24px;">
      <div style="font-family:monospace;font-size:15px;font-weight:700;color:#ffffff;letter-spacing:0.5px;margin-bottom:14px;">
        &raquo; sub — email verification
      </div>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#e4e4e7;">
        Hello ${safeName},
      </p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#cbd5e1;">
        Enter this 6-digit code to verify <strong>${safeEmail}</strong> and activate your Cloud Relay account:
      </p>
      <div style="margin:0 0 18px;padding:14px 18px;background:#000000;border:1px solid #0284c7;text-align:center;font-family:monospace;font-size:28px;font-weight:700;letter-spacing:6px;color:#7dd3fc;">
        ${safeCode}
      </div>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#94a3b8;">
        This code expires in ${params.expiresMinutes} minutes. If you did not request it, ignore this email.
      </p>
    </div>
  </body>
</html>`.trim();

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: {
          email: cfg.fromEmail,
          name: cfg.fromName,
        },
        to: [
          {
            email: params.toEmail,
            name: params.toName || params.toEmail,
          },
        ],
        subject,
        text,
        html,
        category: 'Email Verification',
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      let detail = `Mailtrap HTTP ${response.status}`;
      try {
        const bodyText = await response.text();
        if (bodyText) {
          const parsed = JSON.parse(bodyText) as { errors?: string[] | string; message?: string };
          if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
            detail = parsed.errors.join('; ');
          } else if (typeof parsed.errors === 'string') {
            detail = parsed.errors;
          } else if (typeof parsed.message === 'string') {
            detail = parsed.message;
          }
        }
      } catch {
        // Keep HTTP status fallback
      }
      lastMailtrapStatus = {
        ts: Date.now(),
        mode: cfg.mode,
        ok: false,
        httpStatus: response.status,
        error: detail,
        fromEmail: cfg.fromEmail,
      };
      return { ok: false, error: detail };
    }

    let messageIds: string[] = [];
    try {
      const okJson = (await response.json()) as { message_ids?: unknown };
      if (Array.isArray(okJson.message_ids)) {
        messageIds = okJson.message_ids.filter((id): id is string => typeof id === 'string');
      }
    } catch {
      // Ignore optional body parse
    }

    lastMailtrapStatus = {
      ts: Date.now(),
      mode: cfg.mode,
      ok: true,
      httpStatus: response.status,
      error: null,
      fromEmail: cfg.fromEmail,
    };
    return { ok: true, mode: cfg.mode, fromEmail: cfg.fromEmail, messageIds };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Network error reaching Mailtrap.';
    lastMailtrapStatus = {
      ts: Date.now(),
      mode: cfg.mode,
      ok: false,
      httpStatus: null,
      error,
      fromEmail: cfg.fromEmail,
    };
    return { ok: false, error };
  }
}
