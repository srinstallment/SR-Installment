import { db, emailLogsTable } from "@workspace/db";
import { logger } from "./logger";
import { findEmailTemplate, renderEmail } from "./emailTemplates";

export class EmailDeliveryError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

export function getEmailDeliveryStatus() {
  const configured = Boolean(
    process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL,
  );
  const smsConfigured = Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_FROM_NUMBER,
  );
  return {
    configured,
    provider: "Resend",
    senderEmail: process.env.RESEND_FROM_EMAIL || null,
    smsConfigured,
    smsProvider: "Twilio",
    smsSender: process.env.TWILIO_FROM_NUMBER || null,
  };
}

export async function sendTemplateEmail(
  key: string,
  to: string,
  values: Record<string, string> = {},
): Promise<{ providerId: string; subject: string }> {
  const template = findEmailTemplate(key);
  if (!template) {
    throw new EmailDeliveryError("Email template was not found.", 404);
  }
  const status = getEmailDeliveryStatus();
  if (!status.configured) {
    throw new EmailDeliveryError(
      "Email delivery requires RESEND_API_KEY and a verified RESEND_FROM_EMAIL.",
      503,
    );
  }

  const rendered = renderEmail(template, values);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL,
      to: [to],
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    }),
  });

  const result = (await response.json().catch(() => ({}))) as {
    id?: string;
    message?: string;
  };

  if (!response.ok || !result.id) {
    await db.insert(emailLogsTable).values({
      templateKey: key,
      recipient: to,
      subject: rendered.subject,
      status: "failed",
    });
    logger.warn(
      { statusCode: response.status, templateKey: key },
      "Email provider rejected a notification",
    );
    throw new EmailDeliveryError(
      "Resend did not accept this email. Check the verified sender domain and recipient.",
      502,
    );
  }

  await db.insert(emailLogsTable).values({
    templateKey: key,
    recipient: to,
    subject: rendered.subject,
    status: "accepted",
    providerId: result.id,
  });
  return { providerId: result.id, subject: rendered.subject };
}

export async function sendIfConfigured(
  key: string,
  to: string | null | undefined,
  values: Record<string, string>,
): Promise<void> {
  if (!to || !getEmailDeliveryStatus().configured) return;
  try {
    await sendTemplateEmail(key, to, values);
  } catch (error) {
    logger.warn(
      { err: error, templateKey: key },
      "Automatic email notification could not be sent",
    );
  }
}
