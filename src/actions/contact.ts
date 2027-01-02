import { defineAction, ActionError } from 'astro:actions';
import { z } from 'astro/zod';
import { env } from 'cloudflare:workers';
import { NOT_SENT, TOPICS } from '../utils/contact';
import type { Topic } from '../utils/contact';

const SENDER = 'submissions@mail.superbenefit.org';

const TURNSTILE_VERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export const contact = defineAction({
  accept: 'form',
  input: z.object({
    // null (an empty form field, see the Turnstile field below) becomes ''
    // so "Enter your name" is the message, not Zod's default.
    name: z.preprocess(
      (v) => (v == null ? '' : v),
      z
        .string()
        .trim()
        .min(1, 'Enter your name')
        .max(120, 'Name must be 120 characters or fewer')
        .refine(hasNoLineBreak, 'Enter your name on one line'),
    ),
    email: z
      .email({ error: ({ input }) => (input ? 'Enter an email address like name@example.com' : 'Enter your email address') })
      .trim()
      .toLowerCase()
      .max(200, 'Email address must be 200 characters or fewer'),
    topic: z.enum(Object.keys(TOPICS) as [Topic, ...Topic[]], { error: 'Choose what your message is about' }),
    message: z
      .string({ error: 'Enter your message' })
      .trim()
      .min(10, 'Message must be 10 characters or more')
      .max(5000, 'Message must be 5000 characters or fewer'),
    // Populated by the Turnstile widget on successful challenge.
    // Preprocess converts Astro's `null` (from formDataToObject when the
    // widget hasn't completed) to '' so Zod's .min(1) check fires with
    // the message below
    // instead of the stock "Invalid input: expected string, received null".
    // Verified against node_modules/astro/dist/actions/runtime/server.js
    // (function handleFormDataGet, ~line 245): for missing FormData fields
    // where the base validator is not $ZodOptional, it returns `null`.
    'cf-turnstile-response': z.preprocess(
      (v) => (v == null ? '' : v),
      z.string().min(1, 'Complete the security check, then send your message again'),
    ),
  }),
  handler: async (input, context) => {
    // ── Resolve runtime bindings ────────────────────────────────────
    // `Astro.locals.runtime.env` no longer exists. Use `env` from
    // `cloudflare:workers` (shimmed in dev by the Cloudflare adapter).
    // The shape is declared in `src/env.d.ts`.

    // Production fail-fast: silently falling back to a default recipient
    // or test secret is a footgun (form appears to work, but mail goes to
    // the wrong place and siteverify rejects real tokens). Failing here
    // surfaces the misconfiguration at request time. The detail goes to the
    // Worker log; the visitor sees only NOT_SENT.
    const recipient = env.CONTACT_EMAIL;
    if (!recipient) {
      throw serverFault(
        'CONTACT_EMAIL is not set. Run `wrangler secret put CONTACT_EMAIL`.',
      );
    }

    const turnstileSecret = env.TURNSTILE_SECRET_KEY;
    if (!turnstileSecret) {
      throw serverFault(
        'TURNSTILE_SECRET_KEY is not set. Run `wrangler secret put TURNSTILE_SECRET_KEY`.',
      );
    }

    const clientIp =
      context.request.headers.get('CF-Connecting-IP') ??
      context.request.headers.get('x-forwarded-for') ??
      undefined;

    // ── Rate limit per client IP ────────────────────────────────────
    // `ratelimits` binding, configured in wrangler.jsonc (top level and
    // `previews`). Counts are per Cloudflare location and approximate:
    // https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
    if (!env.CONTACT_RATE_LIMITER) {
      throw serverFault('CONTACT_RATE_LIMITER binding is missing.');
    }
    const { success: underLimit } = await env.CONTACT_RATE_LIMITER.limit({
      key: clientIp ?? 'unknown-ip',
    });
    if (!underLimit) {
      throw new ActionError({
        code: 'TOO_MANY_REQUESTS',
        message:
          'Too many messages were sent from your network. Wait a minute, then try again.',
      });
    }

    // ── Turnstile verification ──────────────────────────────────────
    const verifyBody = new URLSearchParams();
    verifyBody.set('secret', turnstileSecret);
    verifyBody.set('response', input['cf-turnstile-response']);
    if (clientIp) verifyBody.set('remoteip', clientIp);

    let verifyResult: { success: boolean; 'error-codes'?: string[] };
    try {
      const resp = await fetch(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        body: verifyBody,
      });
      verifyResult = (await resp.json()) as {
        success: boolean;
        'error-codes'?: string[];
      };
    } catch (err) {
      console.error(
        '[contact action] turnstile verify fetch failed:',
        err instanceof Error ? err.message : String(err),
      );
      throw new ActionError({
        code: 'INTERNAL_SERVER_ERROR',
        message: NOT_SENT,
      });
    }

    if (!verifyResult.success) {
      console.warn(
        '[contact action] turnstile rejected:',
        verifyResult['error-codes'],
      );
      throw new ActionError({
        code: 'BAD_REQUEST',
        message: 'The security check did not pass. Complete it again, then send your message.',
      });
    }

    // ── Email send via Cloudflare Email Service ─────────────────────
    if (!env.EMAIL) {
      throw serverFault('EMAIL send_email binding is missing.');
    }

    const text = [
      `From: ${input.name} <${input.email}>`,
      '',
      input.message,
    ].join('\n');

    const html = `
      <p><strong>From:</strong> ${escapeHtml(input.name)} &lt;${escapeHtml(input.email)}&gt;</p>
      <p>${escapeHtml(input.message).replace(/\n/g, '<br>')}</p>
    `;

    try {
      const result = await env.EMAIL.send({
        to: recipient,
        from: SENDER,
        replyTo: { email: input.email, name: input.name },
        // `name` has no line breaks (schema), so the subject is one line.
        subject: `${TOPICS[input.topic]}: message from ${input.name}`,
        text,
        html,
      });
      return { ok: true as const, messageId: result.messageId };
    } catch (err) {
      const e = err as Error & { code?: string };
      const code = e.code ?? 'E_DELIVERY_FAILED';
      console.error('[contact action] send failed:', code, e.message);
      const actionCode =
        code === 'E_RATE_LIMIT_EXCEEDED' || code === 'E_DAILY_LIMIT_EXCEEDED'
          ? 'TOO_MANY_REQUESTS'
          : 'INTERNAL_SERVER_ERROR';
      throw new ActionError({
        code: actionCode,
        message: NOT_SENT,
      });
    }
  },
});

/** Logs a server fault and returns the error the visitor sees. */
function serverFault(detail: string): ActionError {
  console.error('[contact action] server fault:', detail);
  return new ActionError({ code: 'INTERNAL_SERVER_ERROR', message: NOT_SENT });
}

/** CR or LF are not allowed in the name, which goes in the email's subject. */
function hasNoLineBreak(s: string): boolean {
  return !/[\r\n]/.test(s);
}

/** Minimal HTML escape for trusted internal interpolation. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
