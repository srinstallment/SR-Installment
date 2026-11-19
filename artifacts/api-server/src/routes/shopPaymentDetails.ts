import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import {
  GetShopPaymentDetailsResponse,
  UpdateShopPaymentDetailsBody,
} from "@workspace/api-zod";
import { db, shopPaymentSettingsTable } from "@workspace/db";

const router: IRouter = Router();
const settingsId = 1;

function toResponse(row?: typeof shopPaymentSettingsTable.$inferSelect) {
  return GetShopPaymentDetailsResponse.parse({
    shopName: row?.shopName ?? "",
    supportPhone: row?.supportPhone ?? "",
    easypaisaAccountName: row?.easypaisaAccountName ?? "",
    easypaisaNumber: row?.easypaisaNumber ?? "",
    jazzcashAccountName: row?.jazzcashAccountName ?? "",
    jazzcashNumber: row?.jazzcashNumber ?? "",
    bankDetails: row?.bankDetails ?? "",
    paymentInstructions: row?.paymentInstructions ?? "",
  });
}

router.get("/shop-payment-details", async (_req, res): Promise<void> => {
  const [row] = await db
    .select()
    .from(shopPaymentSettingsTable)
    .where(eq(shopPaymentSettingsTable.id, settingsId))
    .limit(1);
  res.json(toResponse(row));
});

router.patch("/shop-payment-details", async (req, res): Promise<void> => {
  const body = UpdateShopPaymentDetailsBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const normalized = Object.fromEntries(
    Object.entries(body.data).map(([key, value]) => [key, value.trim()]),
  );
  const [row] = await db
    .insert(shopPaymentSettingsTable)
    .values({ id: settingsId, ...normalized })
    .onConflictDoUpdate({
      target: shopPaymentSettingsTable.id,
      set: { ...normalized, updatedAt: new Date() },
    })
    .returning();

  req.log.info({ settingsId }, "Shop payment details updated");
  res.json(toResponse(row));
});

export default router;
