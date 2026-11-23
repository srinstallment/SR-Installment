import { Router, type IRouter } from "express";
import { and, asc, eq, ilike, ne, or, sql } from "drizzle-orm";
import {
  CreateCustomerBody,
  CreateCustomerResponse,
  DeleteCustomerParams,
  ListCustomersQueryParams,
  ListCustomersResponse,
  UpdateCustomerBody,
  UpdateCustomerParams,
  UpdateCustomerResponse,
} from "@workspace/api-zod";
import {
  activityTable,
  customersTable,
  db,
  devicesTable,
  otherItemPlansTable,
} from "@workspace/db";

const router: IRouter = Router();
const dateOnly = (value: Date | string | null | undefined) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : value ?? null;
const cleanCustomerName = (value: string) => value.trim().replace(/\s+/g, " ");
const normalizeCustomerName = (value: string) =>
  cleanCustomerName(value).toLowerCase();
const duplicateCustomerName = (normalizedName: string) =>
  sql`regexp_replace(lower(trim(${customersTable.name})), '[[:space:]]+', ' ', 'g') = ${normalizedName}`;

router.get("/customers", async (req, res): Promise<void> => {
  const query = ListCustomersQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }

  const term = query.data.search?.trim();
  const rows = await db
    .select()
    .from(customersTable)
    .where(
      term
        ? or(
            ilike(customersTable.name, `%${term}%`),
            ilike(customersTable.phone, `%${term}%`),
            ilike(customersTable.email, `%${term}%`),
            ilike(customersTable.nationalId, `%${term}%`),
            ilike(customersTable.city, `%${term}%`),
          )
        : undefined,
    )
    .orderBy(asc(customersTable.createdAt));
  res.json(ListCustomersResponse.parse(rows));
});

router.post("/customers", async (req, res): Promise<void> => {
  const body = CreateCustomerBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const name = cleanCustomerName(body.data.name);
  const normalizedName = normalizeCustomerName(name);
  const outcome = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${normalizedName}))`,
    );
    const [duplicate] = await tx
      .select({ id: customersTable.id })
      .from(customersTable)
      .where(duplicateCustomerName(normalizedName))
      .limit(1);
    if (duplicate) {
      return {
        error: "A customer with this name spelling already exists.",
      } as const;
    }

    const [customer] = await tx
      .insert(customersTable)
      .values({
        name,
        phone: body.data.phone.trim(),
        email: body.data.email?.trim() || null,
        nationalId: body.data.nationalId?.trim() || null,
        city: body.data.city?.trim() || null,
        joinedDate: dateOnly(body.data.joinedDate),
        address: body.data.address?.trim() || null,
        notes: body.data.notes?.trim() || null,
      })
      .returning();

    await tx.insert(activityTable).values({
      eventType: "customer.created",
      message: `Customer record created for ${customer.name}.`,
      customerId: customer.id,
    });
    return { customer } as const;
  });

  if ("error" in outcome) {
    res.status(409).json({ error: outcome.error });
    return;
  }
  const { customer } = outcome;
  req.log.info({ customerId: customer.id }, "Customer created");
  res.status(201).json(CreateCustomerResponse.parse(customer));
});

router.patch("/customers/:customerId", async (req, res): Promise<void> => {
  const params = UpdateCustomerParams.safeParse(req.params);
  const body = UpdateCustomerBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({
      error: params.error?.message ?? body.error?.message ?? "Invalid request.",
    });
    return;
  }

  const name = cleanCustomerName(body.data.name);
  const normalizedName = normalizeCustomerName(name);
  const outcome = await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(customersTable)
      .where(eq(customersTable.id, params.data.customerId))
      .for("update")
      .limit(1);
    if (!current) return { notFound: true } as const;

    if (normalizeCustomerName(current.name) !== normalizedName) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${normalizedName}))`,
      );
      const [duplicate] = await tx
        .select({ id: customersTable.id })
        .from(customersTable)
        .where(
          and(
            ne(customersTable.id, current.id),
            duplicateCustomerName(normalizedName),
          ),
        )
        .limit(1);
      if (duplicate) {
        return {
          error: "A customer with this name spelling already exists.",
        } as const;
      }
    }

    const [customer] = await tx
      .update(customersTable)
      .set({
        name,
        phone: body.data.phone.trim(),
        email: body.data.email?.trim() || null,
        nationalId:
          body.data.nationalId === undefined
            ? undefined
            : body.data.nationalId?.trim() || null,
        city:
          body.data.city === undefined ? undefined : body.data.city?.trim() || null,
        joinedDate:
          body.data.joinedDate === undefined
            ? undefined
            : dateOnly(body.data.joinedDate),
        address:
          body.data.address === undefined
            ? undefined
            : body.data.address?.trim() || null,
        notes:
          body.data.notes === undefined ? undefined : body.data.notes?.trim() || null,
      })
      .where(eq(customersTable.id, params.data.customerId))
      .returning();

    await tx.insert(activityTable).values({
      eventType: "customer.updated",
      message: `Customer contact details updated for ${customer.name}.`,
      customerId: customer.id,
    });
    return { customer } as const;
  });
  if ("notFound" in outcome) {
    res.status(404).json({ error: "Customer not found." });
    return;
  }
  if ("error" in outcome) {
    res.status(409).json({ error: outcome.error });
    return;
  }
  const { customer } = outcome;
  req.log.info({ customerId: customer.id }, "Customer updated");
  res.json(UpdateCustomerResponse.parse(customer));
});

router.delete("/customers/:customerId", async (req, res): Promise<void> => {
  const params = DeleteCustomerParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [device] = await db
    .select({ id: devicesTable.id })
    .from(devicesTable)
    .where(eq(devicesTable.customerId, params.data.customerId))
    .limit(1);
  if (device) {
    res.status(409).json({
      error: "This customer has linked device and finance records. Keep the record to preserve its history.",
    });
    return;
  }
  const [otherItemPlan] = await db
    .select({ id: otherItemPlansTable.id })
    .from(otherItemPlansTable)
    .where(eq(otherItemPlansTable.customerId, params.data.customerId))
    .limit(1);
  if (otherItemPlan) {
    res.status(409).json({
      error: "This customer has linked installment records. Keep the profile to preserve its payment history.",
    });
    return;
  }

  const [customer] = await db
    .delete(customersTable)
    .where(eq(customersTable.id, params.data.customerId))
    .returning({ id: customersTable.id, name: customersTable.name });
  if (!customer) {
    res.status(404).json({ error: "Customer not found." });
    return;
  }
  req.log.info({ customerId: customer.id }, "Customer deleted");
  res.sendStatus(204);
});

export default router;
