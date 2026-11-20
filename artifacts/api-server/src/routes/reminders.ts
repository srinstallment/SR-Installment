import { Router, type IRouter } from "express";
import { and, asc, eq, gte, ilike, inArray, lt, or } from "drizzle-orm";
import {
  CreateReminderBody,
  CreateReminderResponse,
  DeleteReminderParams,
  ListRemindersQueryParams,
  ListRemindersResponse,
  RetryReminderDeliveryParams,
  RetryReminderDeliveryResponse,
  UpdateReminderBody,
  UpdateReminderParams,
  UpdateReminderResponse,
} from "@workspace/api-zod";
import {
  activityTable,
  customersTable,
  db,
  reminderDeliveriesTable,
  remindersTable,
} from "@workspace/db";
import { getTodayCalendarDate } from "../lib/security";
import { retryReminderDelivery } from "../lib/reminderDelivery";

const router: IRouter = Router();
const toCalendarDate = (date: Date): string => date.toISOString().slice(0, 10);
const e164Phone = /^\+[1-9]\d{7,14}$/;

function validateReminderChannels(data: {
  email?: string | null;
  phone?: string;
  emailOptIn?: boolean;
  smsOptIn?: boolean;
}): string | null {
  if (data.emailOptIn && (!data.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))) {
    return "A valid email address is required when email reminders are enabled.";
  }
  if (data.smsOptIn && (!data.phone || !e164Phone.test(data.phone.trim()))) {
    return "Use an international phone number such as +923001234567 when SMS reminders are enabled.";
  }
  return null;
}

async function addDeliveryStatus(
  rows: (typeof remindersTable.$inferSelect)[],
) {
  if (!rows.length) return [];
  const deliveries = await db
    .select()
    .from(reminderDeliveriesTable)
    .where(inArray(reminderDeliveriesTable.reminderId, rows.map((row) => row.id)));
  const byKey = new Map(
    deliveries.map((delivery) => [
      `${delivery.reminderId}:${delivery.channel}`,
      delivery,
    ]),
  );
  return rows.map((row) => ({
    ...row,
    status:
      row.status === "Completed"
        ? "Completed"
        : row.dueDate < getTodayCalendarDate()
          ? "Overdue"
          : "Upcoming",
    emailDelivery: byKey.get(`${row.id}:email`) ?? null,
    smsDelivery: byKey.get(`${row.id}:sms`) ?? null,
  }));
}

router.get("/reminders", async (req, res): Promise<void> => {
  const query = ListRemindersQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const search = query.data.search?.trim();
  const today = getTodayCalendarDate();
  const rows = await db
    .select()
    .from(remindersTable)
    .where(
      and(
        search
          ? or(
              ilike(remindersTable.customerName, `%${search}%`),
              ilike(remindersTable.phone, `%${search}%`),
              ilike(remindersTable.email, `%${search}%`),
              ilike(remindersTable.subject, `%${search}%`),
            )
          : undefined,
        query.data.status === "Completed"
          ? eq(remindersTable.status, "Completed")
          : undefined,
        query.data.status === "Upcoming"
          ? and(
              eq(remindersTable.status, "Upcoming"),
              gte(remindersTable.dueDate, today),
            )
          : undefined,
        query.data.status === "Overdue"
          ? and(
              eq(remindersTable.status, "Upcoming"),
              lt(remindersTable.dueDate, today),
            )
          : undefined,
      ),
    )
    .orderBy(asc(remindersTable.dueDate), asc(remindersTable.createdAt));
  const response = rows.map((row) => ({
    ...row,
    status:
      row.status === "Completed"
        ? "Completed"
        : row.dueDate < today
          ? "Overdue"
          : "Upcoming",
  }));
  res.json(ListRemindersResponse.parse(await addDeliveryStatus(response)));
});

router.post("/reminders", async (req, res): Promise<void> => {
  const body = CreateReminderBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const consentError = validateReminderChannels(body.data);
  if (consentError) {
    res.status(400).json({ error: consentError });
    return;
  }
  if (body.data.customerId) {
    const [customer] = await db
      .select({ id: customersTable.id })
      .from(customersTable)
      .where(eq(customersTable.id, body.data.customerId))
      .limit(1);
    if (!customer) {
      res.status(404).json({ error: "Selected customer was not found." });
      return;
    }
  }
  const [reminder] = await db
    .insert(remindersTable)
    .values({
      customerId: body.data.customerId ?? null,
      customerName: body.data.customerName.trim(),
      phone: body.data.phone.trim(),
      email: body.data.email?.trim() || null,
      emailOptIn: body.data.emailOptIn ?? false,
      smsOptIn: body.data.smsOptIn ?? false,
      reminderType: body.data.reminderType,
      dueDate: toCalendarDate(body.data.dueDate),
      priority: body.data.priority,
      status: body.data.status,
      subject: body.data.subject.trim(),
      notes: body.data.notes.trim(),
    })
    .returning();
  await db.insert(activityTable).values({
    eventType: "reminder.created",
    message: `Follow-up reminder created for ${reminder.customerName}.`,
  });
  req.log.info({ reminderId: reminder.id }, "Reminder created");
  res.status(201).json(
    CreateReminderResponse.parse((await addDeliveryStatus([reminder]))[0]),
  );
});

router.patch("/reminders/:reminderId", async (req, res): Promise<void> => {
  const params = UpdateReminderParams.safeParse(req.params);
  const body = UpdateReminderBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({
      error: params.error?.message ?? body.error?.message ?? "Invalid request.",
    });
    return;
  }
  const [current] = await db
    .select()
    .from(remindersTable)
    .where(eq(remindersTable.id, params.data.reminderId))
    .limit(1);
  if (!current) {
    res.status(404).json({ error: "Reminder not found." });
    return;
  }
  const consentError = validateReminderChannels({
    email: body.data.email === undefined ? current.email : body.data.email,
    phone: body.data.phone ?? current.phone,
    emailOptIn: body.data.emailOptIn ?? current.emailOptIn,
    smsOptIn: body.data.smsOptIn ?? current.smsOptIn,
  });
  if (consentError) {
    res.status(400).json({ error: consentError });
    return;
  }
  if (body.data.customerId) {
    const [customer] = await db
      .select({ id: customersTable.id })
      .from(customersTable)
      .where(eq(customersTable.id, body.data.customerId))
      .limit(1);
    if (!customer) {
      res.status(404).json({ error: "Selected customer was not found." });
      return;
    }
  }
  const values = {
    ...(body.data.customerId !== undefined
      ? { customerId: body.data.customerId }
      : {}),
    ...(body.data.customerName !== undefined
      ? { customerName: body.data.customerName.trim() }
      : {}),
    ...(body.data.phone !== undefined ? { phone: body.data.phone.trim() } : {}),
    ...(body.data.email !== undefined
      ? { email: body.data.email?.trim() || null }
      : {}),
    ...(body.data.emailOptIn !== undefined
      ? { emailOptIn: body.data.emailOptIn }
      : {}),
    ...(body.data.smsOptIn !== undefined
      ? { smsOptIn: body.data.smsOptIn }
      : {}),
    ...(body.data.reminderType !== undefined
      ? { reminderType: body.data.reminderType }
      : {}),
    ...(body.data.dueDate !== undefined
      ? { dueDate: toCalendarDate(body.data.dueDate) }
      : {}),
    ...(body.data.priority !== undefined
      ? { priority: body.data.priority }
      : {}),
    ...(body.data.status !== undefined ? { status: body.data.status } : {}),
    ...(body.data.subject !== undefined
      ? { subject: body.data.subject.trim() }
      : {}),
    ...(body.data.notes !== undefined ? { notes: body.data.notes.trim() } : {}),
    updatedAt: new Date(),
  };
  const [reminder] = await db
    .update(remindersTable)
    .set(values)
    .where(eq(remindersTable.id, params.data.reminderId))
    .returning();
  if (!reminder) {
    res.status(404).json({ error: "Reminder not found." });
    return;
  }
  await db.insert(activityTable).values({
    eventType: "reminder.updated",
    message: `Follow-up reminder updated for ${reminder.customerName}.`,
  });
  if (
    reminder.status === "Completed" ||
    body.data.emailOptIn === false ||
    body.data.smsOptIn === false
  ) {
    const disabledChannels = [
      ...(reminder.status === "Completed" ? ["email", "sms"] : []),
      ...(body.data.emailOptIn === false ? ["email"] : []),
      ...(body.data.smsOptIn === false ? ["sms"] : []),
    ];
    for (const channel of new Set(disabledChannels)) {
      await db
        .update(reminderDeliveriesTable)
        .set({
          status: "cancelled",
          lastError: "Delivery was cancelled because the reminder was completed or consent was withdrawn.",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(reminderDeliveriesTable.reminderId, reminder.id),
            eq(reminderDeliveriesTable.channel, channel),
            eq(reminderDeliveriesTable.status, "queued"),
          ),
        );
    }
  }
  req.log.info({ reminderId: reminder.id }, "Reminder updated");
  res.json(UpdateReminderResponse.parse((await addDeliveryStatus([reminder]))[0]));
});

router.delete("/reminders/:reminderId", async (req, res): Promise<void> => {
  const params = DeleteReminderParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [reminder] = await db
    .delete(remindersTable)
    .where(eq(remindersTable.id, params.data.reminderId))
    .returning({ id: remindersTable.id });
  if (!reminder) {
    res.status(404).json({ error: "Reminder not found." });
    return;
  }
  req.log.info({ reminderId: reminder.id }, "Reminder deleted");
  res.sendStatus(204);
});

router.post(
  "/reminders/:reminderId/deliveries/:channel/retry",
  async (req, res): Promise<void> => {
    const params = RetryReminderDeliveryParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const result = await retryReminderDelivery(
      params.data.reminderId,
      params.data.channel,
    );
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.json(RetryReminderDeliveryResponse.parse(result.delivery));
  },
);

export default router;
