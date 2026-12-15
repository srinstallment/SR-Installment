import type { Device } from "@workspace/api-zod";
import type { DeviceStatus } from "@workspace/db";

type DeviceRow = {
  id: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  guarantorName?: string | null;
  guarantorFatherName?: string | null;
  guarantorCnic?: string | null;
  model: string;
  imei: string;
  serialNumber: string | null;
  principal: number;
  originalPrice?: number;
  advanceAmount?: number;
  profitPercent: number | null;
  planNotes: string | null;
  installmentCount: number;
  startDate: string;
  nextDueDate: string;
  graceDays: number;
  status: DeviceStatus;
  agentEnrolled: boolean;
  isReprovisioning?: boolean;
  lastSeenAt: Date | null;
  locationSharingEnabled?: boolean;
  locationConsentAt?: Date | null;
  lastLatitude?: number | null;
  lastLongitude?: number | null;
  lastLocationAccuracy?: number | null;
  lastLocationAt?: Date | null;
  createdAt: Date;
};

export function toDeviceView(row: DeviceRow): Device {
  return {
    id: row.id,
    customerId: row.customerId,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    guarantorName: row.guarantorName ?? null,
    guarantorFatherName: row.guarantorFatherName ?? null,
    guarantorCnic: row.guarantorCnic ?? null,
    model: row.model,
    imei: row.imei,
    serialNumber: row.serialNumber,
    principal: row.principal,
    originalPrice: row.originalPrice ?? row.principal,
    advanceAmount: row.advanceAmount ?? 0,
    profitPercent: row.profitPercent,
    planNotes: row.planNotes,
    installmentCount: row.installmentCount,
    startDate: new Date(`${row.startDate}T00:00:00.000Z`),
    nextDueDate: new Date(`${row.nextDueDate}T00:00:00.000Z`),
    graceDays: row.graceDays,
    status: row.status,
    agentEnrolled: row.agentEnrolled,
    isReprovisioning: row.isReprovisioning ?? false,
    lastSeenAt: row.lastSeenAt,
    locationSharingEnabled: row.locationSharingEnabled ?? false,
    locationConsentAt: row.locationConsentAt ?? null,
    lastLatitude: row.lastLatitude ?? null,
    lastLongitude: row.lastLongitude ?? null,
    lastLocationAccuracy: row.lastLocationAccuracy ?? null,
    lastLocationAt: row.lastLocationAt ?? null,
    createdAt: row.createdAt,
  };
}
