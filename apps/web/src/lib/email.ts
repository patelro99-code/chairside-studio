import "server-only";

/**
 * Transactional email. Live: Brevo (EU-based) when BREVO_API_KEY and
 * EMAIL_FROM are set. Sandbox: nothing is sent; callers show the link
 * to the inviting user instead.
 */

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailResult {
  delivered: boolean;
  provider: "brevo" | "sandbox";
}

export function emailConfigured(): boolean {
  return Boolean(process.env.BREVO_API_KEY && process.env.EMAIL_FROM);
}

export async function sendEmail(message: EmailMessage): Promise<EmailResult> {
  if (!emailConfigured()) return { delivered: false, provider: "sandbox" };

  const from = process.env.EMAIL_FROM!;
  const match = /^(.*)<(.+)>$/.exec(from);
  const sender = match ? { name: match[1].trim(), email: match[2].trim() } : { email: from.trim() };

  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": process.env.BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender,
      to: [{ email: message.to }],
      subject: message.subject,
      htmlContent: message.html,
      textContent: message.text,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Email could not be sent (${res.status}). ${detail.slice(0, 200)}`);
  }
  return { delivered: true, provider: "brevo" };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function inviteEmail(opts: { practiceName: string; role: string; link: string; inviterName?: string | null }): Omit<EmailMessage, "to"> {
  const who = opts.inviterName ? `${opts.inviterName} has` : "You've been";
  const verb = opts.inviterName ? "invited you" : "invited";
  const subject = `You're invited to ${opts.practiceName} on Chairside Studio`;
  const text = `${who} ${verb} to join ${opts.practiceName} on Chairside Studio as ${opts.role}.\n\nSet up your account: ${opts.link}\n\nThis link works once. If you weren't expecting it, you can ignore this email.`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;color:#1b1b1b">
<h2 style="color:#0f4c5c">Join ${escapeHtml(opts.practiceName)}</h2>
<p>${escapeHtml(who)} ${verb} to join <strong>${escapeHtml(opts.practiceName)}</strong> on Chairside Studio as <strong>${escapeHtml(opts.role)}</strong>.</p>
<p><a href="${escapeHtml(opts.link)}" style="display:inline-block;background:#0f4c5c;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Set up my account</a></p>
<p style="font-size:13px;color:#555">This link works once. If you weren't expecting it, you can ignore this email.</p></div>`;
  return { subject, html, text };
}

export function resetEmail(link: string): Omit<EmailMessage, "to"> {
  return {
    subject: "Reset your Chairside Studio password",
    text: `Use this link to choose a new password: ${link}\n\nIf you didn't ask for this, ignore this email.`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto"><p>Use this link to choose a new password:</p><p><a href="${escapeHtml(link)}">Reset my password</a></p><p style="font-size:13px;color:#555">If you didn't ask for this, ignore this email.</p></div>`,
  };
}
