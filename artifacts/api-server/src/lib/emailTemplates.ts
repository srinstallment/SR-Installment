import {
  getShopDisplayName,
  normalizeShopName,
  PRODUCT_BRAND_NAME,
} from "./brand";

export type TemplateAudience = "Customer" | "Admin";

export type TemplateDefinition = {
  key: string;
  audience: TemplateAudience;
  event: string;
  subject: string;
  preheader: string;
  headline: string;
  paragraphs: string[];
  details?: Array<{ label: string; valueKey: string }>;
  actionLabel?: string;
};

export const emailTemplates: TemplateDefinition[] = [
  {
    key: "admin_login_otp",
    audience: "Admin",
    event: "Administrator sign-in verification",
    subject: "Your SR Installment sign-in code",
    preheader: "A one-time code is required to finish signing in.",
    headline: "Confirm your sign-in",
    paragraphs: [
      "Use this one-time code to finish signing in to your SR Installment administrator account: {{otp_code}}.",
      "This code expires in 10 minutes. If you did not try to sign in, you can ignore this email.",
    ],
  },
  {
    key: "customer_payment_received",
    audience: "Customer",
    event: "Payment received",
    subject: "Payment received for {{device_model}}",
    preheader: "Your installment payment has been recorded.",
    headline: "Payment received",
    paragraphs: [
      "Hello {{customer_name}}, we have recorded your payment of {{amount}} for {{device_model}}.",
      "Here is your updated installment-plan summary for your records.",
    ],
    details: [
      { label: "Payment applied to", valueKey: "installment_label" },
      { label: "Payment method", valueKey: "payment_method" },
      { label: "Reference", valueKey: "payment_reference" },
      { label: "Plan progress", valueKey: "installment_progress" },
      { label: "Installments remaining", valueKey: "remaining_installments" },
      { label: "Balance remaining", valueKey: "remaining_balance" },
      { label: "Next installment", valueKey: "next_installment_amount" },
      { label: "Next due date", valueKey: "next_installment_due_date" },
      { label: "Upcoming installments", valueKey: "upcoming_installments" },
    ],
  },
  {
    key: "customer_installment_due",
    audience: "Customer",
    event: "Installment due",
    subject: "Installment due {{next_due_date}}",
    preheader: "A reminder about your device installment.",
    headline: "Installment reminder",
    paragraphs: [
      "Hello {{customer_name}}, your {{device_model}} installment of {{amount}} is due on {{next_due_date}}.",
      "Please contact {{shop_name}} if you need help or believe this notice is incorrect.",
    ],
    actionLabel: "Contact the shop",
  },
  {
    key: "customer_follow_up",
    audience: "Customer",
    event: "Scheduled customer follow-up",
    subject: "Reminder from {{shop_name}}",
    preheader: "A scheduled reminder about your account.",
    headline: "A reminder for you",
    paragraphs: [
      "Hello {{customer_name}}, this is a reminder about: {{reminder_subject}}.",
      "Reminder type: {{reminder_type}}. Due date: {{due_date}}. Please contact {{shop_name}} if you need help or believe this reminder is incorrect.",
    ],
    actionLabel: "Contact the shop",
  },
  {
    key: "customer_phone_locked",
    audience: "Customer",
    event: "Device locked",
    subject: "Important update about your {{device_model}}",
    preheader: "Your financed device status has changed.",
    headline: "Device status update",
    paragraphs: [
      "Hello {{customer_name}}, the financed {{device_model}} is currently restricted because: {{lock_reason}}.",
      "If you have already paid or believe this is an error, contact {{shop_name}} at {{shop_phone}}. We will review your account promptly.",
    ],
    actionLabel: "Contact the shop",
  },
  {
    key: "customer_phone_released",
    audience: "Customer",
    event: "Device released",
    subject: "Your {{device_model}} has been released",
    preheader: "Your financed device account is complete.",
    headline: "Device released",
    paragraphs: [
      "Hello {{customer_name}}, your {{device_model}} has been marked as released on {{release_date}}.",
      "Thank you for completing your installment agreement with {{shop_name}}.",
    ],
  },
  {
    key: "admin_new_device",
    audience: "Admin",
    event: "New financed device",
    subject: "New device added: {{device_model}}",
    preheader: "A financed device was added to the system.",
    headline: "New device record",
    paragraphs: [
      "{{customer_name}} ({{customer_phone}}) was added with {{device_model}}. IMEI: {{imei}}.",
      "Installments: {{installment_count}}. Review enrollment before relying on any device action.",
    ],
    actionLabel: "Review device",
  },
  {
    key: "admin_payment_received",
    audience: "Admin",
    event: "Payment recorded",
    subject: "Payment recorded for {{customer_name}}",
    preheader: "A customer installment payment was recorded.",
    headline: "Payment recorded",
    paragraphs: [
      "{{customer_name}} paid {{amount}} for {{device_model}}.",
      "The payment and remaining plan balance are summarized below.",
    ],
    details: [
      { label: "Payment applied to", valueKey: "installment_label" },
      { label: "Payment method", valueKey: "payment_method" },
      { label: "Reference", valueKey: "payment_reference" },
      { label: "Plan progress", valueKey: "installment_progress" },
      { label: "Installments remaining", valueKey: "remaining_installments" },
      { label: "Balance remaining", valueKey: "remaining_balance" },
      { label: "Next installment", valueKey: "next_installment_amount" },
      { label: "Next due date", valueKey: "next_installment_due_date" },
      { label: "Upcoming installments", valueKey: "upcoming_installments" },
    ],
  },
  {
    key: "admin_overdue_device",
    audience: "Admin",
    event: "Device action required",
    subject: "Overdue account needs review: {{customer_name}}",
    preheader: "A financed device passed its due date and grace period.",
    headline: "Overdue account",
    paragraphs: [
      "{{customer_name}}'s {{device_model}} has passed its due date and grace period.",
      "Confirm the payment ledger and customer contact details before any restriction is applied.",
    ],
    actionLabel: "Review account",
  },
  {
    key: "admin_phone_released",
    audience: "Admin",
    event: "Device released",
    subject: "Device release confirmed: {{device_model}}",
    preheader: "The enrolled agent confirmed a release action.",
    headline: "Release confirmed",
    paragraphs: [
      "The agent confirmed release for {{customer_name}}'s {{device_model}}.",
      "Release date: {{release_date}}. The device record and audit history have been updated.",
    ],
  },
];

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });

export function fillTemplate(
  value: string,
  data: Record<string, string> = {},
): string {
  return value.replace(/\{\{([a-z_]+)\}\}/g, (_match, key: string) =>
    escapeHtml(data[key] ?? `{{${key}}}`),
  );
}

export function renderEmail(
  template: TemplateDefinition,
  values: Record<string, string> = {},
): { subject: string; preheader: string; html: string; text: string } {
  const mergedValues = {
    shop_name: getShopDisplayName(),
    shop_email: process.env.SHOP_EMAIL ?? "",
    shop_phone: process.env.SHOP_PHONE ?? "",
    ...values,
  };
  mergedValues.shop_name = normalizeShopName(mergedValues.shop_name);
  const subject = fillTemplate(template.subject, mergedValues);
  const preheader = fillTemplate(template.preheader, mergedValues);
  const headline = fillTemplate(template.headline, mergedValues);
  const paragraphs = template.paragraphs.map((paragraph) =>
    fillTemplate(paragraph, mergedValues),
  );
  const details = (template.details ?? []).map((row) => ({
    label: row.label,
    value: fillTemplate(`{{${row.valueKey}}}`, mergedValues),
  }));
  const detailsHtml = details.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:24px 0;border:1px solid #dfe7f3;border-radius:12px;border-collapse:separate;border-spacing:0;overflow:hidden"><tr><td colspan="2" style="padding:13px 16px;background:#eef3ff;color:#2449b8;font-size:13px;font-weight:700">INSTALLMENT SUMMARY</td></tr>${details.map((row) => `<tr><td style="width:42%;padding:11px 16px;border-top:1px solid #e8edf5;color:#69768a;font-size:13px">${escapeHtml(row.label)}</td><td style="padding:11px 16px;border-top:1px solid #e8edf5;color:#172238;font-size:13px;font-weight:700;white-space:pre-line">${row.value}</td></tr>`).join("")}</table>`
    : "";
  const detailsText = details.length
    ? `\n\nInstallment summary\n${details.map((row) => `${row.label}: ${row.value}`).join("\n")}`
    : "";
  const action = template.actionLabel && mergedValues.shop_email
    ? `<p style="margin:28px 0"><a href="${fillTemplate("mailto:{{shop_email}}", mergedValues)}" style="background:#315eea;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:700">${escapeHtml(template.actionLabel)}</a></p>`
    : "";
  const html = `<!doctype html><html><body style="margin:0;background:#f3f6fb;font-family:Arial,sans-serif;color:#172238"><div style="display:none;max-height:0;overflow:hidden">${preheader}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 12px;background:#f3f6fb"><tr><td align="center"><table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#fff;border-radius:18px;overflow:hidden;border:1px solid #e4eaf3"><tr><td style="background:#0c1730;padding:22px 28px;color:#fff"><span style="display:inline-block;background:#3867f4;color:#fff;border-radius:10px;padding:8px 13px;font-size:20px;font-weight:800">SR</span><span style="margin-left:10px;font-size:17px;font-weight:700;vertical-align:middle">${PRODUCT_BRAND_NAME}</span></td></tr><tr><td style="padding:32px 28px"><h1 style="margin:0 0 18px;color:#172238;font-size:24px">${headline}</h1>${paragraphs.map((p) => `<p style="font-size:15px;line-height:1.65;color:#49566b;margin:0 0 15px">${p}</p>`).join("")}${detailsHtml}${action}<p style="margin-top:30px;font-size:13px;line-height:1.6;color:#69768a">If this message does not look right, contact the shop using your usual contact details. Do not share one-time codes or device credentials by email.</p></td></tr><tr><td style="padding:18px 28px;background:#f7f9fc;color:#7d8798;font-size:12px">${PRODUCT_BRAND_NAME} · Account and device notices</td></tr></table></td></tr></table></body></html>`;
  const text = `${headline}\n\n${paragraphs.join("\n\n")}${detailsText}\n\n${PRODUCT_BRAND_NAME}`;
  return { subject, preheader, html, text };
}

export function findEmailTemplate(key: string): TemplateDefinition | undefined {
  return emailTemplates.find((template) => template.key === key);
}
