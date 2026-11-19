import { Router, type IRouter } from "express";
import { GetNotificationStatusResponse } from "@workspace/api-zod";
import { getEmailDeliveryStatus } from "../lib/emailDelivery";

const router: IRouter = Router();

router.get("/notifications/status", (_req, res): void => {
  res.json(GetNotificationStatusResponse.parse(getEmailDeliveryStatus()));
});

export default router;
