import { and, asc, eq, lte, sql } from "drizzle-orm";
import {
  db,
  reminderDeliveriesTable,
  remindersTable,
} from "@workspace/db";
import { EmailDeliveryError, sendTemplateEmail } from "./emailDelivery";
import { getTodayCalendarDate } from "./security";
import { logger } from "./logger";
import { getShopDisplayName } from "./brand";
import { sendReminderSms, SmsDeliveryError } from "./smsDelivery";

export type ReminderChannel = "email" | "sms";

export type ReminderDeliveryRecord =
  typeof reminderDeliveriesTable.$inferSelect;

type RetryResult =
  | { ok: true; delivery: ReminderDeliveryRecord }
  | { ok: false; statusCode: number; error: string };

function channelEnabled(
  reminder: typeof remindersTable.$inferSelect,
  channel: ReminderChannel,
): boolean {
  return channel === "email" ? reminder.emailOptIn : reminder.smsOptIn;
}

function recipientFor(
  reminder: typeof remindersTable.$inferSelect,
  channel: ReminderChannel,
): string {
  return channel === "email" ? reminder.email?.trim() ?? "" : reminder.phone.trim();
}

async function queueDueReminders(): Promise<void> {
  const today = getTodayCalendarDate();
  const due = await db
    .select()
    .from(remindersTable)
    .where(
      and(
        eq(remindersTable.status, "Upcoming"),
        lte(remindersTable.dueDate, today),
      ),
    )
    .orderBy(asc(remindersTable.dueDate), asc(remindersTable.createdAt))
    .limit(100);

  for (const reminder of due) {
    for (const channel of ["email", "sms"] as const) {
      if (!channelEnabled(reminder, channel)) continue;
      const recipient = recipientFor(reminder, channel);
      if (!recipient) continue;
      await db
        .insert(reminderDeliveriesTable)
        .values({ reminderId: reminder.id, channel, recipient, status: "queued" })
        .onConflictDoNothing({
          target: [
            reminderDeliveriesTable.reminderId,
            reminderDeliveriesTable.channel,
          ],
        });
    }
  }
}

async function getDelivery(id: string): Promise<ReminderDeliveryRecord | undefined> {
  const [delivery] = await db
    .select()
    .from(reminderDeliveriesTable)
    .where(eq(reminderDeliveriesTable.id, id))
    .limit(1);
  return delivery;
}

async function processQueuedDelivery(
  deliveryId: string,
): Promise<ReminderDeliveryRecord | undefined> {
  const [claimed] = await db
    .update(reminderDeliveriesTable)
    .set({
      status: "sending",
      attemptCount: sql`${reminderDeliveriesTable.attemptCount} + 1`,
      lastAttemptAt: new Date(),
      lastError: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(reminderDeliveriesTable.id, deliveryId),
        eq(reminderDeliveriesTable.status, "queued"),
      ),
    )
    .returning();
  if (!claimed) return getDelivery(deliveryId);

  const [reminder] = await db
    .select()
    .from(remindersTable)
    .where(eq(remindersTable.id, claimed.reminderId))
    .limit(1);
  if (
    !reminder ||
    reminder.status === "Completed" ||
    reminder.dueDate > getTodayCalendarDate() ||
    !channelEnabled(reminder, claimed.channel as ReminderChannel)
  ) {
    await db
      .update(reminderDeliveriesTable)
      .set({
        status: "cancelled",
        lastError: "Reminder is complete, not yet due, or no longer authorized for this channel.",
        updatedAt: new Date(),
      })
      .where(eq(reminderDeliveriesTable.id, claimed.id));
    return getDelivery(claimed.id);
  }

  try {
    let providerId: string;
    if (claimed.channel === "email") {
      const result = await sendTemplateEmail("customer_follow_up", claimed.recipient, {
        customer_name: reminder.customerName,
        reminder_subject: reminder.subject,
        reminder_type: reminder.reminderType,
        due_date: reminder.dueDate,
      });
      providerId = result.providerId;
    } else {
      const contact = process.env.SHOP_PHONE
        ? ` Contact the shop at ${process.env.SHOP_PHONE}.`
        : "";
      const message =
        `${getShopDisplayName()}: Reminder for ${reminder.subject} is due ${reminder.dueDate}.${contact}`.slice(
          0,
          1500,
        );
      const result = await sendReminderSms(claimed.recipient, message);
      providerId = result.providerId;
    }
    await db
      .update(reminderDeliveriesTable)
      .set({
        status: "sent",
        providerId,
        lastError: null,
        sentAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(reminderDeliveriesTable.id, claimed.id));
  } catch (error) {
    const outcomeUnknown =
      (error instanceof SmsDeliveryError && error.outcomeUnknown) ||
      (!(error instanceof SmsDeliveryError) &&
        !(error instanceof EmailDeliveryError));
    const errorMessage =
      error instanceof SmsDeliveryError || error instanceof EmailDeliveryError
        ? error.message
        : "The provider response could not be confirmed. Check the provider before retrying.";
    await db
      .update(reminderDeliveriesTable)
      .set({
        status: outcomeUnknown ? "needs_review" : "failed",
        lastError: errorMessage,
        updatedAt: new Date(),
      })
      .where(eq(reminderDeliveriesTable.id, claimed.id));
    logger.warn(
      { reminderId: claimed.reminderId, channel: claimed.channel, outcomeUnknown },
      "Reminder delivery was not confirmed",
    );
  }
  return getDelivery(claimed.id);
}

export async function runReminderDeliverySweep(): Promise<void> {
  const staleCutoff = new Date(Date.now() - 10 * 60_000);
  const stale = await db
    .update(reminderDeliveriesTable)
    .set({
      status: "needs_review",
      lastError:
        "The delivery worker stopped before confirming the provider outcome. Check the provider before retrying.",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(reminderDeliveriesTable.status, "sending"),
        lte(reminderDeliveriesTable.lastAttemptAt, staleCutoff),
      ),
    )
    .returning({ id: reminderDeliveriesTable.id });
  if (stale.length) {
    logger.warn({ deliveryCount: stale.length }, "Stale reminder deliveries need review");
  }
  await queueDueReminders();
  const queued = await db
    .select({ id: reminderDeliveriesTable.id })
    .from(reminderDeliveriesTable)
    .where(eq(reminderDeliveriesTable.status, "queued"))
    .orderBy(asc(reminderDeliveriesTable.createdAt))
    .limit(25);
  for (const delivery of queued) {
    await processQueuedDelivery(delivery.id);
  }
}

export async function retryReminderDelivery(
  reminderId: string,
  channel: ReminderChannel,
): Promise<RetryResult> {
  const [reminder] = await db
    .select()
    .from(remindersTable)
    .where(eq(remindersTable.id, reminderId))
    .limit(1);
  if (!reminder) {
    return { ok: false, statusCode: 404, error: "Reminder not found." };
  }
  if (
    reminder.status === "Completed" ||
    reminder.dueDate > getTodayCalendarDate()
  ) {
    return {
      ok: false,
      statusCode: 409,
      error: "Only an active, due reminder can be retried.",
    };
  }
  if (!channelEnabled(reminder, channel)) {
    return {
      ok: false,
      statusCode: 409,
      error: "This channel is not currently enabled with customer consent.",
    };
  }

  const [existing] = await db
    .select()
    .from(reminderDeliveriesTable)
    .where(
      and(
        eq(reminderDeliveriesTable.reminderId, reminderId),
        eq(reminderDeliveriesTable.channel, channel),
      ),
    )
    .limit(1);
  if (!existing) {
    return {
      ok: false,
      statusCode: 404,
      error: "No failed delivery exists for this channel.",
    };
  }
  if (existing.status === "needs_review") {
    return {
      ok: false,
      statusCode: 409,
      error:
        "The provider may have accepted this message. Check its delivery records before attempting another send.",
    };
  }
  if (existing.status !== "failed") {
    return {
      ok: false,
      statusCode: 409,
      error: "Only a confirmed failed delivery can be retried.",
    };
  }

  const recipient = recipientFor(reminder, channel);
  if (!recipient) {
    return {
      ok: false,
      statusCode: 400,
      error: "A valid customer contact is required before retrying.",
    };
  }
  const [queued] = await db
    .update(reminderDeliveriesTable)
    .set({
      status: "queued",
      recipient,
      lastError: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(reminderDeliveriesTable.id, existing.id),
        eq(reminderDeliveriesTable.status, "failed"),
      ),
    )
    .returning();
  if (!queued) {
    return {
      ok: false,
      statusCode: 409,
      error: "This delivery changed before it could be retried.",
    };
  }

  const delivery = await processQueuedDelivery(queued.id);
  if (!delivery) {
    return {
      ok: false,
      statusCode: 500,
      error: "The retry result could not be loaded.",
    };
  }
  return { ok: true, delivery };
}

export function startReminderDeliveryScheduler(): void {
  const run = () => {
    void runReminderDeliverySweep().catch((error) => {
      logger.error({ err: error }, "Reminder delivery sweep failed");
    });
  };
  run();
  const timer = setInterval(run, 60_000);
  timer.unref();
}
