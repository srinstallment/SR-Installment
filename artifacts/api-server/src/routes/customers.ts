import { Router, type IRouter } from "express";
import { asc, ilike, or } from "drizzle-orm";
import {
  CreateCustomerBody,
  CreateCustomerResponse,
  ListCustomersQueryParams,
  ListCustomersResponse,
} from "@workspace/api-zod";
import { activityTable, customersTable, db } from "@workspace/db";

const router: IRouter = Router();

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

  const [customer] = await db
    .insert(customersTable)
    .values({
      name: body.data.name.trim(),
      phone: body.data.phone.trim(),
      email: body.data.email?.trim() || null,
    })
    .returning();

  await db.insert(activityTable).values({
    eventType: "customer.created",
    message: `Customer record created for ${customer.name}.`,
    customerId: customer.id,
  });

  req.log.info({ customerId: customer.id }, "Customer created");
  res.status(201).json(CreateCustomerResponse.parse(customer));
});

export default router;
