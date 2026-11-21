import { Router, type IRouter } from "express";
import authRouter from "./auth";
import healthRouter from "./health";
import agentRouter from "./agent";
import customersRouter from "./customers";
import dashboardRouter from "./dashboard";
import devicesRouter from "./devices";
import emailRouter from "./email";
import installmentsRouter from "./installments";
import otherItemPlansRouter from "./otherItemPlans";
import paymentsRouter from "./payments";
import remindersRouter from "./reminders";
import reportsRouter from "./reports";
import shopPaymentDetailsRouter from "./shopPaymentDetails";
import workspaceSettingsRouter from "./workspaceSettings";
import { requireAdmin } from "../middlewares/requireAdmin";

const router: IRouter = Router();

router.use(authRouter);
router.use(healthRouter);
router.use(agentRouter);

// All shop-facing routes require the configured administrator session cookie.
router.use(requireAdmin);
router.use(dashboardRouter);
router.use(customersRouter);
router.use(devicesRouter);
router.use(installmentsRouter);
router.use(otherItemPlansRouter);
router.use(paymentsRouter);
router.use(remindersRouter);
router.use(reportsRouter);
router.use(workspaceSettingsRouter);
router.use(emailRouter);
router.use(shopPaymentDetailsRouter);

export default router;
