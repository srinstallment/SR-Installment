import type { Device } from "@workspace/api-zod";
import type { DeviceStatus } from "@workspace/db";

type DeviceRow = {
  id: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  model: string;
  imei: string;
  serialNumber: string | null;
  principal: number;
  profitPercent: number | null;
  planNotes: string | null;
  installmentCount: number;
  startDate: string;
  nextDueDate: string;
  graceDays: number;
  status: DeviceStatus;
  agentEnrolled: boolean;
  lastSeenAt: Date | null;
  createdAt: Date;
};

export function toDeviceView(row: DeviceRow): Device {
  return {
    id: row.id,
    customerId: row.customerId,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    model: row.model,
    imei: row.imei,
    serialNumber: row.serialNumber,
    principal: row.principal,
    profitPercent: row.profitPercent,
    planNotes: row.planNotes,
    installmentCount: row.installmentCount,
    startDate: new Date(`${row.startDate}T00:00:00.000Z`),
    nextDueDate: new Date(`${row.nextDueDate}T00:00:00.000Z`),
    graceDays: row.graceDays,
    status: row.status,
    agentEnrolled: row.agentEnrolled,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
  };
}
