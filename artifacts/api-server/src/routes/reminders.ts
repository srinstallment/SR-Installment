import { Router, type IRouter } from "express";
import { and, asc, eq, gte, ilike, lt, or } from "drizzle-orm";
import {
  CreateReminderBody,
  CreateReminderResponse,
  DeleteReminderParams,
  ListRemindersQueryParams,
  ListRemindersResponse,
  UpdateReminderBody,
  UpdateReminderParams,
  UpdateReminderResponse,
} from "@workspace/api-zod";
import { activityTable, db, remindersTable } from "@workspace/db";
import { getTodayCalendarDate } from "../lib/security";

const router: IRouter = Router();
const toCalendarDate = (date: Date): string => date.toISOString().slice(0, 10);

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
  res.json(ListRemindersResponse.parse(response));
});

router.post("/reminders", async (req, res): Promise<void> => {
  const body = CreateReminderBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const [reminder] = await db
    .insert(remindersTable)
    .values({
      customerName: body.data.customerName.trim(),
      phone: body.data.phone.trim(),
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
    CreateReminderResponse.parse({
      ...reminder,
      status:
        reminder.status === "Completed"
          ? "Completed"
          : reminder.dueDate < getTodayCalendarDate()
            ? "Overdue"
            : "Upcoming",
    }),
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
  const values = {
    ...(body.data.customerName !== undefined
      ? { customerName: body.data.customerName.trim() }
      : {}),
    ...(body.data.phone !== undefined ? { phone: body.data.phone.trim() } : {}),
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
  req.log.info({ reminderId: reminder.id }, "Reminder updated");
  res.json(
    UpdateReminderResponse.parse({
      ...reminder,
      status:
        reminder.status === "Completed"
          ? "Completed"
          : reminder.dueDate < getTodayCalendarDate()
            ? "Overdue"
            : "Upcoming",
    }),
  );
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

export default router;
