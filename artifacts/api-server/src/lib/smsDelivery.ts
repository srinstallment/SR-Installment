export class SmsDeliveryError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly outcomeUnknown = false,
  ) {
    super(message);
    this.name = "SmsDeliveryError";
  }
}

export function getSmsDeliveryStatus() {
  const configured = Boolean(
    process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_FROM_NUMBER,
  );
  return {
    configured,
    provider: "Twilio",
    sender: process.env.TWILIO_FROM_NUMBER ?? null,
  };
}

export async function sendReminderSms(
  to: string,
  body: string,
): Promise<{ providerId: string }> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;
  if (!accountSid || !authToken || !from) {
    throw new SmsDeliveryError(
      "SMS delivery requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER.",
      503,
    );
  }

  let response: Response;
  try {
    response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ To: to, From: from, Body: body }),
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch {
    throw new SmsDeliveryError(
      "Twilio’s response could not be confirmed. Check the provider before retrying to avoid a duplicate message.",
      504,
      true,
    );
  }

  const result = (await response.json().catch(() => ({}))) as {
    sid?: string;
  };
  if (!response.ok || !result.sid) {
    throw new SmsDeliveryError(
      "Twilio did not accept this SMS. Check the sender, destination, and account status.",
      response.status || 502,
    );
  }
  return { providerId: result.sid };
}
