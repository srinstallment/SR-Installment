import { useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { WebUsbProvisioner } from '@/components/WebUsbProvisioner';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { QRCodeSVG } from 'qrcode.react';
import './app.css';
import {
  Activity, ArrowDownLeft, ArrowRight, ArrowUpRight, Bell, ChevronDown,
  CircleAlert, Clock3, CreditCard, LayoutDashboard, LockKeyhole,
  Download, Eye, EyeOff, LogOut, Mail, Menu, MoreHorizontal, Plus, QrCode, RefreshCw, Search, Settings2, ShieldCheck,
  Smartphone, Users, X, KeyRound, ReceiptText, ChartNoAxesCombined, UserRound,
  CalendarDays, CircleDollarSign, FileText, History, Pencil, Percent, Printer,
  Phone, MessageCircle, CheckCircle2, AlertTriangle, Copy, LogIn,
} from 'lucide-react';
import {
  getGetDashboardQueryKey,
  getGetOfflineReleasePasswordQueryKey,
  getGetReportSummaryQueryKey,
  getGetAdminSessionQueryKey,
  getGenerateOfflineUnlockPinQueryKey,
  getGetShopPaymentDetailsQueryKey, getGetWorkspaceSettingsQueryKey,
  getListActivityQueryKey, getListCustomersQueryKey, getListDevicesQueryKey,
  getListInstallmentsQueryKey, getListOtherItemPlansQueryKey, getListPaymentsQueryKey, getListRemindersQueryKey,
  useAdminLogin, useAdminLogout, useCreateCustomer, useCreateReminder, useDeleteReminder,
  useCreateDevice, useCreateOtherItemPlan, useGenerateDeviceSetupQr, useGetDashboard, useGetNotificationStatus, useHealthCheck,
  useReprovisionDevice,
  useGenerateOfflineUnlockPin, useGetOfflineReleasePassword, useGetAdminSession, useGetReportSummary, useGetShopPaymentDetails, useGetWorkspaceSettings,
  useListActivity, useListCustomers, useListDevices, useListOtherItemPlans, useListPayments, useListReminders,
  useListInstallments, useQueueDeviceAction, useRecordPayment, useRetryReminderDelivery,
  useUpdateCustomer, useUpdateDeviceSchedule, useUpdatePayment, useUpdateReminder,
  useUpdateAndroidAgentSettings, useUpdateShopPaymentDetails, useUpdateWorkspaceSettings, useVoidPayment,
} from '@workspace/api-client-react';
import type { Customer, Device, DeviceProvisioningPayload, Installment, OfflineUnlockPin, OtherItemPlan, PaymentInputMethod, PaymentRecord, PaymentUpdateMethod, Reminder, ShopPaymentDetails, WorkspaceSettings } from '@workspace/api-client-react';
import { Link, Redirect, Route, Router as WouterRouter, Switch, useLocation } from 'wouter';

const queryClient = new QueryClient();
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
const emptyShopPaymentDetails: ShopPaymentDetails = {
  shopName: '', supportPhone: '', easypaisaAccountName: '', easypaisaNumber: '',
  jazzcashAccountName: '', jazzcashNumber: '', bankDetails: '', paymentInstructions: '',
};
function useAdminSession() {
  return useGetAdminSession({ query: { queryKey: getGetAdminSessionQueryKey(), refetchInterval: 60_000, refetchOnWindowFocus: true } });
}

type NavItem = { href: string; label: string; icon: typeof LayoutDashboard };
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};
const navItems: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/customers', label: 'Customers', icon: Users },
  { href: '/installments', label: 'Installments', icon: CreditCard },
  { href: '/devices', label: 'Devices', icon: Smartphone },
  { href: '/payments', label: 'Payments', icon: ReceiptText },
  { href: '/reports', label: 'Reports', icon: ChartNoAxesCombined },
  { href: '/reminders', label: 'Reminders', icon: Bell },
  { href: '/settings', label: 'Settings', icon: Settings2 },
  { href: '/profile', label: 'Profile', icon: UserRound },
];
const money = (value: number) => {
  const currency = document.documentElement.dataset.currency || 'PKR';
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value || 0);
  } catch {
    return `Rs ${new Intl.NumberFormat('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value || 0)}`;
  }
};
const dateLabel = (value?: string | null) => {
  if (!value) return '—';
  const format = document.documentElement.dataset.dateFormat || 'DD/MM/YYYY';
  const calendar = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = calendar
    ? { year: calendar[1], month: calendar[2], day: calendar[3] }
    : (() => {
        const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: document.documentElement.dataset.timezone || 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' });
        const parts = Object.fromEntries(formatter.formatToParts(new Date(value)).map((part) => [part.type, part.value]));
        return { year: parts.year || '', month: parts.month || '', day: parts.day || '' };
      })();
  if (format === 'YYYY-MM-DD') return `${date.year}-${date.month}-${date.day}`;
  if (format === 'MM/DD/YYYY') return `${date.month}/${date.day}/${date.year}`;
  return `${date.day}/${date.month}/${date.year}`;
};
const parseWorkspaceDateInput = (value: string, format: string): string | null => {
  const input = value.trim();
  if (!input) return '';
  let year: number;
  let month: number;
  let day: number;
  if (format === 'YYYY-MM-DD') {
    const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(input);
    if (!match) return null;
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(input);
    if (!match) return null;
    year = Number(match[3]);
    month = Number(format === 'MM/DD/YYYY' ? match[1] : match[2]);
    day = Number(format === 'MM/DD/YYYY' ? match[2] : match[1]);
  }
  const calendarDate = new Date(0);
  calendarDate.setUTCFullYear(year, month - 1, day);
  calendarDate.setUTCHours(0, 0, 0, 0);
  if (year < 1 || year > 9999 || calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) return null;
  return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
};
function WorkspaceDateInput({ value, onChange, required = false, disabled = false, dataTestId }: {
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  dataTestId?: string;
}) {
  const format = document.documentElement.dataset.dateFormat || 'DD/MM/YYYY';
  const [displayValue, setDisplayValue] = useState(() => value ? dateLabel(value) : '');
  const [validationError, setValidationError] = useState('');
  const datePickerRef = useRef<HTMLInputElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setDisplayValue(value ? dateLabel(value) : '');
    setValidationError('');
    textInputRef.current?.setCustomValidity('');
  }, [value, format]);
  return <div className="workspace-date-input">
    <input ref={textInputRef} type="text" inputMode="numeric" autoComplete="off" maxLength={10} required={required} disabled={disabled} value={displayValue} placeholder={format} aria-invalid={Boolean(validationError)} data-testid={dataTestId} onChange={(event) => {
      const next = event.currentTarget.value;
      const parsed = parseWorkspaceDateInput(next, format);
      const error = parsed === null ? 'Enter a valid date in ' + format + '.' : '';
      event.currentTarget.setCustomValidity(error);
      setDisplayValue(next);
      setValidationError(error);
      if (parsed !== null) onChange(parsed);
    }} />
    <button className="workspace-date-picker-button" type="button" disabled={disabled} aria-label="Choose date" onClick={(event) => {
      event.preventDefault();
      event.stopPropagation();
      const picker = datePickerRef.current as (HTMLInputElement & { showPicker?: () => void }) | null;
      try {
        if (picker?.showPicker) picker.showPicker();
        else picker?.click();
      } catch {
        picker?.click();
      }
    }}><CalendarDays size={15} /></button>
    <input ref={datePickerRef} className="workspace-date-picker-native" type="date" value={value || ''} tabIndex={-1} aria-hidden="true" onChange={(event) => {
      const next = event.currentTarget.value;
      setDisplayValue(next ? dateLabel(next) : '');
      setValidationError('');
      textInputRef.current?.setCustomValidity('');
      onChange(next);
    }} />
    {validationError ? <small className="workspace-date-error" role="alert">{validationError}</small> : <small className="workspace-date-format">Format: {format}</small>}
  </div>;
}
const dateTimeLabel = (value?: string | null) => {
  if (!value) return '—';
  const timezone = document.documentElement.dataset.timezone || 'Asia/Karachi';
  const timestamp = new Date(value);
  try {
    const time = new Intl.DateTimeFormat('en', { timeZone: timezone, hour: 'numeric', minute: '2-digit' }).format(timestamp);
    return dateLabel(value) + ' · ' + time;
  } catch {
    const time = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(timestamp);
    return dateLabel(value) + ' · ' + time;
  }
};
const relativeTimeLabel = (value?: string | null) => {
  if (!value) return '—';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return dateTimeLabel(value);
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
};
const todayForWorkspace = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: document.documentElement.dataset.timezone || 'Asia/Karachi',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());
const monthForWorkspace = (value: string | Date) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: document.documentElement.dataset.timezone || 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date(value)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}`;
};
const apiErrorMessage = (error: unknown, fallback: string) => {
  if (!error || typeof error !== 'object' || !('data' in error)) return fallback;
  const data = (error as { data?: unknown }).data;
  if (!data || typeof data !== 'object' || !('error' in data)) return fallback;
  const message = (data as { error?: unknown }).error;
  return typeof message === 'string' && message.trim() ? message : fallback;
};
const normalizeCustomerName = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
const normalizeCustomerPhone = (value: string) => value.replace(/\D/g, '');
const normalizeCustomerEmail = (value: string) => value.trim().toLowerCase();
const normalizeCustomerNationalId = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const calendarDateInWorkspace = (value: string) => {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: document.documentElement.dataset.timezone || 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};
const paymentMethods: PaymentInputMethod[] = ['Cash', 'Bank Transfer', 'JazzCash', 'Easypaisa', 'Card', 'Mobile Wallet', 'Other'];
const nextCalendarMonth = (date: string) => {
  const [year, month, day] = date.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1, 1));
  target.setUTCMonth(target.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
};
const addCalendarDays = (date: string, days: number) => {
  const [year, month, day] = date.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1, day));
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const calendarDaysBetween = (from: string, to: string) =>
  Math.ceil((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>) {
  const escape = (value: string | number | null | undefined) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const content = [headers, ...rows].map((row) => row.map(escape).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
function downloadJson(filename: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
const statusClass = (value: string) => {
  if (/paid|active|released|applied/i.test(value)) return 'badge badge-green';
  if (/overdue|locked|failed/i.test(value)) return 'badge badge-red';
  if (/queued|due|grace|pending/i.test(value)) return 'badge badge-amber';
  return 'badge';
};

function Button({ children, className = '', variant = 'primary', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'quiet' | 'outline' | 'danger' }) {
  return <button className={`button button-${variant} ${className}`} {...props}>{children}</button>;
}
function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
function Panel({ children, className = '', testId }: { children: ReactNode; className?: string; testId?: string }) {
  return <section className={`panel ${className}`} data-testid={testId}>{children}</section>;
}
function LoadingPanel() {
  return <div className="skeleton-stack" aria-label="Loading"><div className="skeleton wide" /><div className="skeleton" /><div className="skeleton" /></div>;
}
function QueryMessage({ error, retry }: { error?: boolean; retry: () => void }) {
  return <div className="empty-state" role={error ? 'alert' : 'status'}>
    <span className={`empty-icon ${error ? 'error-icon' : ''}`}>{error ? <CircleAlert size={21} /> : <Search size={20} />}</span>
    <strong>{error ? 'We couldn’t load this yet' : 'Nothing here just yet'}</strong>
    <p>{error ? 'Check your connection and try again.' : 'New records will appear here when they are added.'}</p>
    {error && <Button variant="outline" onClick={retry} data-testid="button-retry-load">Try again</Button>}
  </div>;
}
function PageControls({ page, pageCount, onChange, numbered = false }: { page: number; pageCount: number; onChange: (page: number) => void; numbered?: boolean }) {
  if (pageCount <= 1 && !numbered) return null;
  const pageWindow: Array<number | 'gap-start' | 'gap-end'> = pageCount <= 7
    ? Array.from({ length: pageCount }, (_, index) => index + 1)
    : page <= 3
      ? [1, 2, 3, 4, 'gap-end', pageCount]
      : page >= pageCount - 2
        ? [1, 'gap-start', pageCount - 3, pageCount - 2, pageCount - 1, pageCount]
        : [1, 'gap-start', page - 1, page, page + 1, 'gap-end', pageCount];
  return <div className="page-controls" aria-label="Page navigation">
    <span>Page {page} of {pageCount}</span>
    <div className="page-control-actions">
      <Button variant="outline" type="button" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</Button>
      {numbered && <nav className="page-number-list" aria-label="Numbered pages">
        {pageWindow.map((item) => typeof item === 'number'
          ? <button key={item} type="button" className={`page-number ${page === item ? 'is-current' : ''}`} aria-current={page === item ? 'page' : undefined} aria-label={`Go to page ${item}`} onClick={() => onChange(item)}>{item}</button>
          : <span key={item} className="page-number-gap" aria-hidden="true">…</span>)}
      </nav>}
      <Button variant="outline" type="button" disabled={page >= pageCount} onClick={() => onChange(page + 1)}>Next</Button>
    </div>
  </div>;
}
function PageTitle({ eyebrow, title, detail, action }: { eyebrow: string; title: string; detail: string; action?: ReactNode }) {
  return <div className="page-title enter"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{detail}</p></div>{action}</div>;
}
function Dialog({ title, description, onClose, children, testId = 'dialog-form' }: { title: string; description: string; onClose: () => void; children: ReactNode; testId?: string }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="dialog" role="dialog" aria-modal="true" aria-labelledby={`${testId}-title`} data-testid={testId}>
      <header><div><h2 id={`${testId}-title`}>{title}</h2><p>{description}</p></div><button className="icon-button" onClick={onClose} aria-label="Close dialog" data-testid="button-close-dialog"><X size={19} /></button></header>
      {children}
    </section>
  </div>;
}
function PaymentReceiptDialog({ payment, onClose }: { payment: PaymentRecord; onClose: () => void }) {
  return <Dialog title="Payment receipt" description={`Receipt details for ${payment.customerName}.`} onClose={onClose} testId="dialog-payment-receipt">
    <div className="receipt-card">
      <div className="receipt-brand">SR Installment</div>
      <div className="receipt-rule" />
      <div className="receipt-line"><span>Customer</span><strong>{payment.customerName} · {payment.customerPhone}</strong></div>
      <div className="receipt-line"><span>{payment.paymentType === 'Advance' ? 'Device / plan' : 'Device / installment'}</span><strong>{payment.paymentType === 'Advance' ? payment.model : `${payment.model} · #${payment.installmentNumber}`}</strong></div>
      <div className="receipt-line"><span>{payment.paymentType === 'Advance' ? 'Payment type' : 'Installment due'}</span><strong>{payment.paymentType === 'Advance' ? 'Advance received' : dateLabel(payment.dueDate)}</strong></div>
      <div className="receipt-line"><span>Payment date</span><strong>{dateTimeLabel(payment.paidAt)}</strong></div>
      <div className="receipt-line"><span>Payment method</span><strong>{payment.method}</strong></div>
      <div className="receipt-line"><span>Reference</span><strong>{payment.reference || '—'}</strong></div>
      <div className="receipt-line"><span>Amount</span><strong>{money(payment.amount)}</strong></div>
      <div className="receipt-line"><span>Record status</span><strong>{payment.voidedAt ? `Voided · ${dateTimeLabel(payment.voidedAt)}` : 'Recorded'}</strong></div>
      <div className="receipt-line"><span>Recorded by</span><strong>{payment.recordedBy}</strong></div>
      <p>{payment.notes || 'No payment notes.'}</p>
      <div className="dialog-actions"><Button type="button" variant="outline" onClick={() => window.print()}><Printer size={15} /> Print receipt</Button><Button type="button" onClick={onClose}>Close</Button></div>
    </div>
  </Dialog>;
}
function Shell({ children }: { children: ReactNode }) {
  const [path, setLocation] = useLocation();
  const [mobileNav, setMobileNav] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const [appInstalled, setAppInstalled] = useState(() =>
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true),
  );
  const session = useAdminSession();
  const settings = useGetWorkspaceSettings();
  const logout = useAdminLogout();
  const [signOutError, setSignOutError] = useState(false);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const current = navItems.find((item) => path === item.href) ?? navItems[0];
  useEffect(() => {
    if (!settings.data) return;
    document.documentElement.dataset.currency = settings.data.currency;
    document.documentElement.dataset.dateFormat = settings.data.dateFormat;
    document.documentElement.dataset.timezone = settings.data.timezone;
    document.documentElement.dataset.rowsPerPage = String(settings.data.rowsPerPage);
  }, [settings.data]);
  useEffect(() => {
    const standaloneMode = window.matchMedia('(display-mode: standalone)');
    const syncInstalledState = () => {
      const standalone = standaloneMode.matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true;
      setAppInstalled(standalone);
      if (standalone) {
        setInstallPrompt(null);
        setInstallHelpOpen(false);
      }
    };
    const captureInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const markInstalled = () => {
      setAppInstalled(true);
      setInstallPrompt(null);
      setInstallHelpOpen(false);
    };
    syncInstalledState();
    window.addEventListener('beforeinstallprompt', captureInstallPrompt);
    window.addEventListener('appinstalled', markInstalled);
    standaloneMode.addEventListener('change', syncInstalledState);
    return () => {
      window.removeEventListener('beforeinstallprompt', captureInstallPrompt);
      window.removeEventListener('appinstalled', markInstalled);
      standaloneMode.removeEventListener('change', syncInstalledState);
    };
  }, []);
  const installApp = async () => {
    if (!installPrompt) {
      setInstallHelpOpen(true);
      return;
    }
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') setAppInstalled(true);
    } catch {
      setInstallHelpOpen(true);
    } finally {
      setInstallPrompt(null);
    }
  };
  const signOut = () => {
    setSignOutError(false);
    logout.mutate(undefined, {
      onSuccess: () => { setSignOutOpen(false); queryClient.clear(); setLocation('/sign-in'); },
      onError: () => setSignOutError(true),
    });
  };
  return <div className="app-frame">
    {mobileNav && <button className="mobile-scrim" onClick={() => setMobileNav(false)} aria-label="Close navigation" data-testid="button-close-navigation" />}
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''} overflow-y-auto max-h-screen`}>
      <Link className="brand" href="/" data-testid="link-brand-home"><img src={`${basePath}/logo.svg`} alt="" /><span>SR Installment</span></Link>
      <div className="workspace-tag"><span className="workspace-dot" /> SHOP FINANCE</div>
      <nav aria-label="Main navigation">{navItems.map(({ href, label, icon: Icon }) => <Link key={href} href={href} onClick={() => setMobileNav(false)} className={`nav-link ${path === href ? 'nav-active' : ''}`} data-testid={`nav-${label.toLowerCase().replaceAll(' ', '-')}`}><Icon size={18} strokeWidth={1.8} /><span>{label}</span></Link>)}</nav>
      <div className="sidebar-bottom">
        <div className="sidebar-note"><ShieldCheck size={17} /><span>Device actions are confirmed by the enrolled agent.</span></div>
         <div className="profile-row"><div className="profile-avatar">{(session.data?.email?.[0] || 'A').toUpperCase()}</div><div className="profile-copy"><strong>{session.data?.email?.split('@')[0] || 'Administrator'}</strong><span>Shop administrator</span></div></div>
         <button type="button" className="sidebar-signout" onClick={() => { setSignOutError(false); setSignOutOpen(true); }} data-testid="button-sign-out"><LogOut size={16} /><span>Sign out</span></button>
      </div>
    </aside>
    <main className="main-column">
      <header className="topbar">
        <button className="icon-button mobile-menu" onClick={() => setMobileNav(true)} aria-label="Open navigation" data-testid="button-open-navigation"><Menu size={20} /></button>
        <div className="breadcrumbs"><span>SR Installment</span><span className="crumb-slash">/</span><strong>{current.label}</strong></div>
        <div className="topbar-right">
          {!appInstalled && <Button type="button" variant="outline" className="install-app-button" onClick={installApp} aria-label="Install SR Installment" data-testid="button-install-app"><Download size={15} /><span>Install app</span></Button>}
          <span className="live-label"><span /> Live records</span>
        </div>
      </header>
      <div className="content-wrap">{children}</div>
      <footer className="app-footer"><span>SR Installment</span><span>Private shop workspace · no public sign-up</span></footer>
    </main>
    {signOutOpen && <Dialog title="Sign out of SR Installment?" description="Your current administrator session will end. Your customer, payment, and device records will remain unchanged." onClose={() => setSignOutOpen(false)} testId="dialog-sign-out">
      {signOutError && <p className="profile-form-message error" role="alert" data-testid="status-sign-out-error">Sign out could not be completed. Check your connection and try again.</p>}
      <div className="dialog-actions"><Button type="button" variant="outline" onClick={() => setSignOutOpen(false)} data-testid="button-cancel-sign-out">Stay signed in</Button><Button type="button" variant="danger" onClick={signOut} disabled={logout.isPending} data-testid="button-confirm-sign-out">{logout.isPending ? 'Signing out…' : 'Sign out'}</Button></div>
    </Dialog>}
    {installHelpOpen && <Dialog title="Install SR Installment" description="Add this private workspace to your device for quicker access." onClose={() => setInstallHelpOpen(false)} testId="dialog-install-app">
      <div className="install-help">
        <p><strong>Chrome</strong>: open the browser menu <span aria-label="three dots">⋮</span> and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
        <p><strong>Safari on iPhone/iPad</strong>: open Share, then choose <strong>Add to Home Screen</strong>.</p>
        <p><strong>Desktop</strong>: use the install icon by the address bar or the browser menu’s <strong>Install SR Installment</strong> option.</p>
      </div>
      <div className="dialog-actions"><Button type="button" onClick={() => setInstallHelpOpen(false)} data-testid="button-close-install-help">Got it</Button></div>
    </Dialog>}
  </div>;
}

function SignInPage() {
  const session = useAdminSession();
  const [, setLocation] = useLocation();
  const login = useAdminLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [otpStep, setOtpStep] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [signinMessage, setSigninMessage] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSigninMessage('');
    login.mutate({ data: { email: email.trim(), password, ...(otpStep && otpCode ? { otpCode } : {}) } }, {
      onSuccess: async (result) => {
        if (result.otpRequired && !result.authenticated) {
          setOtpStep(true);
          setOtpCode('');
          setError('');
          setSigninMessage(result.message || 'A one-time code was sent to your administrator email.');
          return;
        }
        if (!result.authenticated) {
          setError('Sign in could not be completed. Try again.');
          return;
        }
        await queryClient.invalidateQueries({ queryKey: getGetAdminSessionQueryKey() });
        setPassword('');
        setOtpCode('');
        setOtpStep(false);
        setSigninMessage('');
        setLocation('/dashboard');
      },
      onError: () => setError('Sign in failed. Check your details and try again.'),
    });
  };
  const resendOtp = () => {
    setError('');
    setSigninMessage('');
    login.mutate({ data: { email: email.trim(), password } }, {
      onSuccess: (result) => {
        if (result.otpRequired) setSigninMessage('A new verification code was sent to your administrator email.');
        else if (result.authenticated) {
          void queryClient.invalidateQueries({ queryKey: getGetAdminSessionQueryKey() });
          setOtpStep(false);
          setLocation('/dashboard');
        }
      },
      onError: () => setError('A new code could not be sent. Check your email configuration and try again.'),
    });
  };
  if (session.data?.authenticated) return <Redirect to="/dashboard" />;
  return <div className="sign-in-page">
    <div className="signin-form-wrap">
      <Link className="signin-brand" href="/" data-testid="link-signin-brand" aria-label="SR Installment home">
        <span className="signin-logo-mark" aria-hidden="true">SR</span>
        <span className="signin-brand-copy"><strong>SR Installment</strong><small>INSTALLMENT MANAGEMENT</small></span>
      </Link>
      <section className="admin-signin-card" aria-labelledby="admin-signin-title">
      <h2 id="admin-signin-title">Welcome back</h2><p>Sign in to your business workspace to manage customers, installments, payments, reminders, and reports.</p>
      <form className="admin-signin-form" onSubmit={submit}>
        <Field label="Email address"><input required type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" disabled={otpStep} data-testid="input-admin-email" /></Field>
        <Field label="Password"><div className="password-input-wrap"><input required type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter password" disabled={otpStep} data-testid="input-admin-password" /><button type="button" className="password-visibility" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'} data-testid="button-toggle-password">{showPassword ? 'Hide' : 'Show'}</button></div></Field>
        {otpStep && <Field label="Email verification code" hint="The code expires after 10 minutes."><input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={otpCode} onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="Enter 6-digit code" data-testid="input-admin-otp" /></Field>}
        {signinMessage && <p className="admin-signin-message" role="status" data-testid="status-admin-signin-message">{signinMessage}</p>}
        {error && <p className="admin-signin-error" role="alert" data-testid="status-admin-signin-error">{error}</p>}
        {!otpStep && <div className="signin-recovery"><button type="button" className="signin-text-button" onClick={() => setRecoveryOpen(true)}>Forgot password?</button></div>}
        <Button type="submit" disabled={login.isPending || !email.trim() || !password || (otpStep && otpCode.length !== 6)} className="admin-signin-submit" data-testid="button-admin-signin">{login.isPending ? 'Signing in…' : otpStep ? 'Verify and sign in' : <><LogIn size={16} />Sign in</>}</Button>
        {otpStep && <div className="signin-otp-actions"><button type="button" className="signin-text-button" onClick={resendOtp} disabled={login.isPending}>Send a new code</button><button type="button" className="signin-text-button" onClick={() => { setOtpStep(false); setOtpCode(''); setError(''); setSigninMessage(''); }}>Use different credentials</button></div>}
      </form>
      </section>
      <footer className="signin-footer">© 2026 SR Installment</footer>
    </div>
    {recoveryOpen && <Dialog title="Reset administrator password" description="Your sign-in credentials are protected in Railway variables." onClose={() => setRecoveryOpen(false)} testId="dialog-password-recovery"><p className="profile-help">Update the ADMIN_LOGIN_PASSWORD variable for the SR Installment service in Railway, then sign in with the new value. Login credentials are not stored or changed in this page.</p><div className="dialog-actions"><Button type="button" onClick={() => setRecoveryOpen(false)} data-testid="button-close-password-recovery">Back to sign in</Button></div></Dialog>}
  </div>;
}
function HomeRedirect() {
  const session = useAdminSession();
  if (session.isLoading) return <LoadingPanel />;
  return <Redirect to={session.data?.authenticated ? '/dashboard' : '/sign-in'} />;
}
function Protected({ children }: { children: ReactNode }) {
  const session = useAdminSession();
  if (session.isLoading) return <LoadingPanel />;
  return session.data?.authenticated ? <>{children}</> : <Redirect to="/sign-in" />;
}
function ProtectedShell({ children }: { children: ReactNode }) { return <Protected><Shell>{children}</Shell></Protected>; }

function DashboardPage() {
  const dashboard = useGetDashboard({
    query: {
      queryKey: getGetDashboardQueryKey(),
      refetchInterval: 60_000,
      refetchOnWindowFocus: true,
    },
  });
  const activity = useListActivity();
  const health = useHealthCheck();
  const installments = useListInstallments();
  const reminders = useListReminders();
  const payments = useListPayments();
  const retry = () => {
    void dashboard.refetch();
    void activity.refetch();
    void health.refetch();
    void installments.refetch();
    void reminders.refetch();
    void payments.refetch();
  };
  if (dashboard.isLoading) return <LoadingPanel />;
  if (dashboard.isError || !dashboard.data) return <QueryMessage error retry={retry} />;
  const d = dashboard.data;
  const metrics = [
    { label: 'Customers', value: d.customerCount, icon: Users, note: 'Customer records', tone: 'teal' },
    { label: 'Financed devices', value: d.deviceCount, icon: Smartphone, note: 'Across all schedules', tone: 'blue' },
    { label: 'In grace period', value: d.graceCount, icon: Clock3, note: 'Within the grace window', tone: 'amber' },
    { label: 'Currently locked', value: d.lockedCount, icon: LockKeyhole, note: 'Confirmed device state', tone: 'coral' },
  ];
  const today = todayForWorkspace();
  const unpaidInstallments = (installments.data ?? []).filter(
    (installment) => installment.amount - installment.paidAmount > 0.005,
  );
  const unpaidInstallmentBalance = unpaidInstallments.reduce(
    (total, installment) =>
      total + Math.max(0, installment.amount - installment.paidAmount),
    0,
  );
  const currentMonth = today.slice(0, 7);
  const recordedPayments = (payments.data ?? []).filter((payment) => !payment.voidedAt);
  const advanceCollected = recordedPayments
    .filter((payment) => payment.paymentType === 'Advance')
    .reduce((total, payment) => total + Number(payment.amount || 0), 0);
  const installmentCollected = recordedPayments
    .filter((payment) => payment.paymentType === 'Installment')
    .reduce((total, payment) => total + Number(payment.amount || 0), 0);
  const thisMonthInstallmentCollected = recordedPayments
    .filter((payment) => payment.paymentType === 'Installment' && monthForWorkspace(payment.paidAt) === currentMonth)
    .reduce((total, payment) => total + Number(payment.amount || 0), 0);
  const unpaidInstallmentsThisMonth = unpaidInstallments.filter(
    (installment) => String(installment.dueDate).slice(0, 7) === currentMonth,
  );
  const unpaidInstallmentBalanceThisMonth = unpaidInstallmentsThisMonth.reduce(
    (total, installment) =>
      total + Math.max(0, installment.amount - installment.paidAmount),
    0,
  );
  const dueReminderCount = (reminders.data ?? []).filter(
    (reminder) =>
      reminder.status !== 'Completed' && reminder.dueDate <= today,
  ).length;
  return <div className="enter">
     <PageTitle eyebrow="YOUR SHOP, AT A GLANCE" title="Good morning." detail="A live view of your customer finance portfolio." action={<div className="toolbar-controls"><Button variant="outline" onClick={retry} disabled={dashboard.isFetching || activity.isFetching || health.isFetching || installments.isFetching || reminders.isFetching || payments.isFetching}><RefreshCw size={15} />Refresh</Button><span className={`connection-pill ${health.isError ? 'connection-offline' : ''}`} data-testid="status-api-connection"><span />{health.isLoading ? 'Checking connection' : health.isError ? 'Connection issue' : 'System connected'}</span></div>} />
    <div className="metric-grid">{metrics.map(({ label, value, icon: Icon, note, tone }) => <Panel className={`metric-card metric-${tone}`} key={label}><div className="metric-top"><span>{label}</span><span className="metric-icon"><Icon size={17} /></span></div><strong data-testid={`metric-${label.toLowerCase().replaceAll(' ', '-')}`}>{value}</strong><small>{note}</small></Panel>)}
      <Link href="/devices?offline=72h" className="dashboard-offline-link" data-testid="link-offline-devices">
        <Panel className="metric-card metric-offline">
          <div className="metric-top"><span>Offline Devices</span><span className="metric-icon"><Smartphone size={17} /></span></div>
          <strong data-testid="metric-offline-devices">{d.offlineDeviceCount}</strong>
          <small>Active financed phones without check-in for 72+ hours</small>
        </Panel>
      </Link>
    </div>
    <div className="dashboard-finance-grid" aria-label="Collection and follow-up summary">
      <Panel className="metric-card metric-blue" testId="dashboard-card-total-collected">
        <div className="metric-top"><span>Total collected</span><span className="metric-icon"><CircleDollarSign size={17} /></span></div>
        <strong data-testid="dashboard-total-collected">{money(d.collectedAmount)}</strong>
        <small data-testid="dashboard-total-collected-breakdown">
          {payments.isError
            ? 'Payment breakdown could not be loaded'
            : payments.isLoading
              ? 'Loading payment breakdown'
              : `Advance: ${money(advanceCollected)} · Installments: ${money(installmentCollected)}`}
        </small>
      </Panel>
      <Panel className="metric-card metric-amber" testId="dashboard-card-pending-installments">
        <div className="metric-top"><span>Pending installments</span><span className="metric-icon"><CreditCard size={17} /></span></div>
        <strong data-testid="dashboard-pending-installment-count">
          {installments.isLoading || installments.isError ? '—' : unpaidInstallments.length}
        </strong>
        <small>
          {installments.isError
            ? 'Installment records could not be loaded'
            : installments.isLoading
              ? 'Loading installment records'
              : `${money(unpaidInstallmentBalance)} remaining across unpaid plans`}
        </small>
      </Panel>
      <Panel className="metric-card metric-coral" testId="dashboard-card-reminders-due">
        <div className="metric-top"><span>Reminder Due</span><span className="metric-icon"><Bell size={17} /></span></div>
        <strong data-testid="dashboard-reminders-due-count">
          {reminders.isLoading || reminders.isError ? '—' : dueReminderCount}
        </strong>
        <small>
          {reminders.isError
            ? 'Reminder records could not be loaded'
            : reminders.isLoading
              ? 'Loading reminders'
              : 'Due today or overdue'}
        </small>
      </Panel>
      <Panel className="metric-card metric-teal" testId="dashboard-card-pending-installments-month">
        <div className="metric-top"><span>Pending installments this month</span><span className="metric-icon"><CalendarDays size={17} /></span></div>
        <strong data-testid="dashboard-pending-installments-month-count">
          {installments.isLoading || installments.isError ? '—' : unpaidInstallmentsThisMonth.length}
        </strong>
        <small>
          {installments.isError
            ? 'Installment records could not be loaded'
            : installments.isLoading
              ? 'Loading installment records'
              : `${money(unpaidInstallmentBalanceThisMonth)} remaining due this month`}
        </small>
      </Panel>
      <Panel className="metric-card metric-blue" testId="dashboard-card-installments-collected-month">
        <div className="metric-top"><span>This month installments collected</span><span className="metric-icon"><CircleDollarSign size={17} /></span></div>
        <strong data-testid="dashboard-installments-collected-month">
          {payments.isLoading || payments.isError ? '—' : money(thisMonthInstallmentCollected)}
        </strong>
        <small>Monthly installments paid this month</small>
      </Panel>
    </div>
    <div className="summary-grid">
      <Panel className="balance-panel"><div className="section-head"><div><div className="eyebrow">PORTFOLIO POSITION</div><h2>Money in motion</h2></div><span className="mini-mark"><ArrowUpRight size={17} /></span></div><div className="balance-main"><span>Outstanding balance</span><strong data-testid="amount-outstanding">{money(d.outstandingAmount)}</strong></div><div className="balance-divider" /><div className="balance-pair"><div><span><ArrowDownLeft size={14} /> Collected</span><b data-testid="amount-collected">{money(d.collectedAmount)}</b></div><div><span><CircleAlert size={14} /> Overdue</span><b data-testid="amount-overdue">{money(d.overdueAmount)}</b></div></div></Panel>
      <Panel className="status-panel"><div className="section-head"><div><div className="eyebrow">DEVICE STATUS</div><h2>Where things stand</h2></div><Link href="/devices" className="subtle-link" data-testid="link-dashboard-devices">All devices <ArrowRight size={14} /></Link></div><div className="status-line"><span className="status-label"><i className="state-dot state-active" />Active</span><b data-testid="metric-active-devices">{d.activeCount}</b></div><div className="status-line"><span className="status-label"><i className="state-dot state-locked" />Locked</span><b data-testid="metric-locked-devices">{d.lockedCount}</b></div><div className="status-line"><span className="status-label"><i className="state-dot state-released" />Released</span><b data-testid="metric-released-devices">{d.releasedCount}</b></div><div className="status-note"><ShieldCheck size={15} /> Queued actions are not applied until the device confirms.</div></Panel>
    </div>
    <Panel className="activity-panel"><div className="section-head"><div><div className="eyebrow">LATEST UPDATES</div><h2>Recent activity</h2></div><span className="activity-live"><Activity size={15} /> Live activity</span></div>
      {activity.isLoading ? <div className="skeleton wide" /> : activity.isError ? <QueryMessage error retry={() => void activity.refetch()} /> : activity.data?.length ? <div className="activity-list">{activity.data.slice(0, 6).map((item) => <div className="activity-row" key={item.id} data-testid={`activity-item-${item.id}`}><span className="activity-marker"><Activity size={14} /></span><div className="activity-message"><strong>{item.eventType}</strong><p>{item.message}</p></div><span className="activity-time">{dateTimeLabel(item.createdAt)}</span></div>)}</div> : <QueryMessage retry={retry} />}</Panel>
  </div>;
}

function FinancePlanDialog({ customers, selectedCustomerId, onClose, onDeviceCreated }: {
  customers: Customer[];
  selectedCustomerId?: string;
  onClose: () => void;
  onDeviceCreated?: (result: {
    device: Device;
    enrollmentToken: string;
    enrollmentEndpoint: string;
    provisioningPayload: DeviceProvisioningPayload | null;
  }) => void;
}) {
  const create = useCreateDevice();
  const createOther = useCreateOtherItemPlan();
  const qc = useQueryClient();
  const today = todayForWorkspace();
  const [form, setForm] = useState({
    category: 'Mobile Phone' as 'Mobile Phone' | 'Other Item',
    customerId: selectedCustomerId || '',
    guarantorName: '',
    guarantorFatherName: '',
    guarantorCnic: '',
    model: '',
    itemDescription: '',
    imei: '',
    serialNumber: '',
    originalPrice: '',
    advanceAmount: '0',
    advancePaymentMethod: 'Cash',
    monthlyAmount: '',
    installmentCount: '12',
    startDate: today,
    firstDueDate: nextCalendarMonth(today),
    graceDays: '3',
    profitPercent: '',
    planNotes: '',
  });
  const originalPriceCents = Math.round(Number(form.originalPrice || 0) * 100);
  const advanceAmountCents = Math.round(Number(form.advanceAmount || 0) * 100);
  const remainingAfterAdvanceCents = Math.max(0, originalPriceCents - advanceAmountCents);
  const profitCents = Math.round(
    remainingAfterAdvanceCents * Number(form.profitPercent || 0) / 100,
  );
  const financedAmountCents = remainingAfterAdvanceCents + profitCents;
  const remainingAfterAdvance = remainingAfterAdvanceCents / 100;
  const profitOnRemaining = profitCents / 100;
  const financedAmount = financedAmountCents / 100;
  const invalidAdvance = originalPriceCents > 0 && advanceAmountCents >= originalPriceCents;
  const suggestedMonthlyAmount = financedAmount > 0 && Number(form.installmentCount) > 0
    ? (financedAmount / Number(form.installmentCount)).toFixed(2)
    : '';
  const [created, setCreated] = useState<
    | { category: 'Mobile Phone'; token: string; endpoint: string; model: string }
    | { category: 'Other Item'; itemDescription: string }
    | null
  >(null);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (form.category === 'Other Item') {
      createOther.mutate({
        data: {
          customerId: form.customerId,
          guarantorName: form.guarantorName.trim(),
          guarantorFatherName: form.guarantorFatherName.trim(),
          guarantorCnic: form.guarantorCnic.trim(),
          itemDescription: form.itemDescription.trim(),
          serialNumber: form.serialNumber.trim() || null,
          principal: financedAmount,
          originalPrice: Number(form.originalPrice),
          advanceAmount: Number(form.advanceAmount || 0),
          advancePaymentMethod: Number(form.advanceAmount || 0) > 0 ? form.advancePaymentMethod as PaymentInputMethod : undefined,
          monthlyAmount: Number(form.monthlyAmount || suggestedMonthlyAmount),
          installmentCount: Number(form.installmentCount),
          startDate: form.startDate,
          firstDueDate: form.firstDueDate,
          graceDays: Number(form.graceDays),
          profitPercent: form.profitPercent.trim() ? Number(form.profitPercent) : null,
          planNotes: form.planNotes.trim() || null,
        },
      }, {
        onSuccess: async (result) => {
          await Promise.all([
            qc.invalidateQueries({ queryKey: getListCustomersQueryKey() }),
            qc.invalidateQueries({ queryKey: getListOtherItemPlansQueryKey() }),
            qc.invalidateQueries({ queryKey: getListInstallmentsQueryKey() }),
            qc.invalidateQueries({ queryKey: getListPaymentsQueryKey() }),
            qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
            qc.invalidateQueries({ queryKey: getGetReportSummaryQueryKey() }),
            qc.invalidateQueries({ queryKey: getListActivityQueryKey() }),
          ]);
          setCreated({ category: 'Other Item', itemDescription: result.itemDescription });
        },
      });
      return;
    }
    create.mutate({
      data: {
        customerId: form.customerId,
        guarantorName: form.guarantorName.trim(),
        guarantorFatherName: form.guarantorFatherName.trim(),
        guarantorCnic: form.guarantorCnic.trim(),
        model: form.model.trim(),
        imei: form.imei.trim(),
        serialNumber: form.serialNumber.trim() || null,
        principal: financedAmount,
        originalPrice: Number(form.originalPrice),
        advanceAmount: Number(form.advanceAmount || 0),
        advancePaymentMethod: Number(form.advanceAmount || 0) > 0 ? form.advancePaymentMethod as PaymentInputMethod : undefined,
        monthlyAmount: Number(form.monthlyAmount || suggestedMonthlyAmount),
        installmentCount: Number(form.installmentCount),
        startDate: form.startDate,
        firstDueDate: form.firstDueDate,
        graceDays: Number(form.graceDays),
        profitPercent: form.profitPercent.trim() ? Number(form.profitPercent) : null,
        planNotes: form.planNotes.trim() || null,
      },
    }, {
      onSuccess: async (result) => {
        await Promise.all([
          qc.invalidateQueries({ queryKey: getListCustomersQueryKey() }),
          qc.invalidateQueries({ queryKey: getListDevicesQueryKey() }),
          qc.invalidateQueries({ queryKey: getListInstallmentsQueryKey() }),
          qc.invalidateQueries({ queryKey: getListPaymentsQueryKey() }),
          qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
          qc.invalidateQueries({ queryKey: getGetReportSummaryQueryKey() }),
          qc.invalidateQueries({ queryKey: getListActivityQueryKey() }),
        ]);
        if (onDeviceCreated) {
          onDeviceCreated(result);
          onClose();
          return;
        }
        setCreated({ category: 'Mobile Phone', token: result.enrollmentToken, endpoint: result.enrollmentEndpoint, model: result.device.model });
      },
    });
  };
  if (created?.category === 'Mobile Phone') return <Dialog title="Phone installment plan created" description="The phone and repayment schedule are saved in Devices and the Installments ledger." onClose={onClose} testId="dialog-plan-created">
    <div className="token-panel"><span>ENROLLMENT TOKEN</span><code>{created.token}</code><span>ENROLLMENT ENDPOINT</span><code>{created.endpoint}</code><p>{created.model} remains pending until an enrolled agent completes setup.</p></div>
    <div className="dialog-actions"><Button type="button" variant="outline" onClick={() => { void navigator.clipboard?.writeText(created.token); }}>Copy token</Button><Button type="button" onClick={onClose}>Done</Button></div>
  </Dialog>;
  if (created?.category === 'Other Item') return <Dialog title="Other-item installment plan created" description="This plan is saved to the Installments ledger and does not create a device record." onClose={onClose} testId="dialog-other-item-plan-created">
    <div className="token-panel"><span>ITEM</span><code>{created.itemDescription}</code><p>The repayment schedule is ready in the Installments section. No phone lock or setup QR was created.</p></div>
    <div className="dialog-actions"><Button type="button" onClick={onClose}>Done</Button></div>
  </Dialog>;
  return <Dialog title="Create installment plan" description="Choose a phone plan with device enrollment or a general item plan without device tracking." onClose={onClose} testId="dialog-create-finance-plan">
    <form onSubmit={save} className="form-stack form-grid">
      <Field label="Product category"><select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value as 'Mobile Phone' | 'Other Item' })} data-testid="select-plan-category"><option>Mobile Phone</option><option>Other Item</option></select></Field>
      <Field label="Customer"><select required value={form.customerId} onChange={(event) => setForm({ ...form, customerId: event.target.value })} disabled={Boolean(selectedCustomerId)} data-testid="select-plan-customer"><option value="">Choose a customer</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name} · {customer.phone}</option>)}</select></Field>
      {form.category === 'Mobile Phone' ? <>
        <Field label="Mobile brand / model"><input required minLength={2} maxLength={100} value={form.model} onChange={(event) => setForm({ ...form, model: event.target.value })} data-testid="input-plan-model" /></Field>
        <Field label="IMEI"><input required minLength={8} maxLength={32} inputMode="numeric" value={form.imei} onChange={(event) => setForm({ ...form, imei: event.target.value })} data-testid="input-plan-imei" /></Field>
        <Field label="Serial number"><input maxLength={80} value={form.serialNumber} onChange={(event) => setForm({ ...form, serialNumber: event.target.value })} /></Field>
      </> : <>
        <Field label="Item description"><input required minLength={2} maxLength={160} placeholder="Appliance, bike, electronics, etc." value={form.itemDescription} onChange={(event) => setForm({ ...form, itemDescription: event.target.value })} data-testid="input-plan-item-description" /></Field>
        <Field label="Item serial / reference (optional)"><input maxLength={120} value={form.serialNumber} onChange={(event) => setForm({ ...form, serialNumber: event.target.value })} data-testid="input-plan-item-serial" /></Field>
      </>}
      <Field label="Original price (Rs)" hint="Recorded as the full cash price before any upfront payment."><input required type="number" min="0.01" step="0.01" value={form.originalPrice} onChange={(event) => setForm({ ...form, originalPrice: event.target.value, monthlyAmount: '' })} data-testid="input-plan-original-price" /></Field>
      <Field label="Advance received (Rs)" hint="Paid immediately; it is excluded from the installment balance."><input required type="number" min="0" max={form.originalPrice || undefined} step="0.01" value={form.advanceAmount} onChange={(event) => setForm({ ...form, advanceAmount: event.target.value, monthlyAmount: '' })} data-testid="input-plan-advance-amount" /></Field>
      {Number(form.advanceAmount || 0) > 0 && <Field label="Advance payment method"><select value={form.advancePaymentMethod} onChange={(event) => setForm({ ...form, advancePaymentMethod: event.target.value })} data-testid="select-plan-advance-method"><option>Cash</option><option>Bank Transfer</option><option>Mobile Wallet</option><option>JazzCash</option><option>Easypaisa</option><option>Card</option><option>Other</option></select></Field>}
      <Field label="Number of installments"><input required type="number" min="1" max="60" step="1" value={form.installmentCount} onChange={(event) => setForm({ ...form, installmentCount: event.target.value })} data-testid="input-plan-count" /></Field>
      <Field label="Monthly installment amount" hint="The final installment is adjusted to match the financed balance."><input required type="number" min="0.01" step="0.01" value={form.monthlyAmount || suggestedMonthlyAmount} onChange={(event) => setForm({ ...form, monthlyAmount: event.target.value })} data-testid="input-plan-monthly-amount" /></Field>
      <Field label="Plan start date"><WorkspaceDateInput required value={form.startDate} onChange={(value) => setForm({ ...form, startDate: value })} dataTestId="input-plan-start-date" /></Field>
      <Field label="First installment due"><WorkspaceDateInput required value={form.firstDueDate} onChange={(value) => setForm({ ...form, firstDueDate: value })} dataTestId="input-plan-first-due" /></Field>
       <Field label="Grace period per installment (days)" hint="Each installment gets its own grace window, counted from that installment’s due date."><input required type="number" min="0" max="30" step="1" value={form.graceDays} onChange={(event) => setForm({ ...form, graceDays: event.target.value })} /></Field>
      <Field label="Profit ratio on remaining amount (%)" hint="Applied to the amount left after the advance; the profit is added to the installment balance."><input type="number" min="0" max="1000" step="0.01" value={form.profitPercent} onChange={(event) => setForm({ ...form, profitPercent: event.target.value })} data-testid="input-plan-profit-markup" /></Field>
      <Field label="Remaining amount after advance (Rs)"><input type="number" readOnly value={remainingAfterAdvance.toFixed(2)} data-testid="input-plan-remaining-after-advance" /></Field>
      <Field label="Profit on remaining amount (Rs)"><input type="number" readOnly value={profitOnRemaining.toFixed(2)} data-testid="input-plan-profit-amount" /></Field>
      <Field label="Amount financed after advance (Rs)"><input type="number" readOnly value={financedAmount.toFixed(2)} data-testid="input-plan-financed-amount" /></Field>
      <div className="form-full form-grid">
        <Field label="Guarantor full name"><input required minLength={2} maxLength={120} value={form.guarantorName} onChange={(event) => setForm({ ...form, guarantorName: event.target.value })} data-testid="input-plan-guarantor-name" /></Field>
        <Field label="Guarantor father name"><input required minLength={2} maxLength={120} value={form.guarantorFatherName} onChange={(event) => setForm({ ...form, guarantorFatherName: event.target.value })} data-testid="input-plan-guarantor-father-name" /></Field>
        <Field label="Guarantor CNIC" hint="Enter 13 digits; hyphens are optional."><input required inputMode="numeric" maxLength={15} pattern="[0-9]{5}-?[0-9]{7}-?[0-9]" placeholder="12345-1234567-1" value={form.guarantorCnic} onChange={(event) => setForm({ ...form, guarantorCnic: event.target.value })} data-testid="input-plan-guarantor-cnic" /></Field>
      </div>
      <Field label="Plan notes"><textarea rows={3} maxLength={2000} value={form.planNotes} onChange={(event) => setForm({ ...form, planNotes: event.target.value })} /></Field>
      {invalidAdvance && <p className="form-error form-full" role="alert" data-testid="status-plan-advance-error">The advance must be less than the original price.</p>}
       {(create.isError || createOther.isError) && <p className="form-error form-full" role="alert">{create.isError ? apiErrorMessage(create.error, 'The plan could not be saved. Check the customer and schedule.') : apiErrorMessage(createOther.error, 'The plan could not be saved. Check the customer and schedule.')}</p>}
      <div className="form-full dialog-actions"><Button type="button" variant="quiet" onClick={onClose}>Cancel</Button><Button type="submit" disabled={create.isPending || createOther.isPending || !customers.length || invalidAdvance || financedAmount <= 0} data-testid="button-submit-finance-plan">{create.isPending || createOther.isPending ? 'Saving plan…' : 'Create plan'}</Button></div>
    </form>
  </Dialog>;
}

function CustomersPage() {
  const [location, setLocation] = useLocation();
  const customers = useListCustomers();
  const devices = useListDevices();
  const otherItemPlans = useListOtherItemPlans();
  const installments = useListInstallments(undefined);
  const payments = useListPayments();
  const create = useCreateCustomer();
  const update = useUpdateCustomer();
  const record = useRecordPayment();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [profile, setProfile] = useState<Customer | null>(null);
  const [planCustomerId, setPlanCustomerId] = useState('');
  const [selectedInstallment, setSelectedInstallment] = useState<Installment | null>(null);
  const [paymentForm, setPaymentForm] = useState({ amount: '', method: 'Cash', reference: '', notes: '' });
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');
  const emptyForm = () => ({ name: '', fatherName: '', phone: '', email: '', nationalId: '', city: '', joinedDate: todayForWorkspace(), address: '', notes: '' });
  const [form, setForm] = useState(emptyForm);
  const customerRouteId = location.startsWith('/customers/') ? decodeURIComponent(location.slice('/customers/'.length).split(/[/?#]/)[0]) : '';
  const routedProfile = profile?.id === customerRouteId ? profile : null;
  const routeCustomerExists = (customers.data || []).some((customer) => customer.id === customerRouteId);
  const rows = useMemo(() => (customers.data || []).filter((customer) =>
    `${customer.name} ${customer.fatherName || ''} ${customer.phone} ${customer.email || ''} ${customer.nationalId || ''} ${customer.city || ''}`.toLowerCase().includes(search.toLowerCase())
  ), [customers.data, search]);
  const pageSize = Math.min(20, Number(document.documentElement.dataset.rowsPerPage || 20));
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  useEffect(() => {
    setPage((currentPage) => Math.min(currentPage, pageCount));
  }, [pageCount]);
  useEffect(() => {
    if (!customerRouteId) { setProfile(null); return; }
    if (!customers.data) return;
    setProfile(customers.data.find((customer) => customer.id === customerRouteId) || null);
  }, [customerRouteId, customers.data]);
  useEffect(() => {
    if (!routedProfile) return;
    const frame = window.requestAnimationFrame(() => document.getElementById('customer-profile-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    return () => window.cancelAnimationFrame(frame);
  }, [routedProfile?.id]);
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
  const financeInstallments = (installments.data || []).filter((item) => item.deviceId || item.otherItemPlanId);
  const linkedDevices = (customerId: string) => (devices.data || []).filter((device) => device.customerId === customerId);
  const linkedOtherItemPlans = (customerId: string) => (otherItemPlans.data || []).filter((plan) => plan.customerId === customerId);
  const scheduleFor = (deviceId: string) => (installments.data || []).filter((item) => item.deviceId === deviceId);
  const scheduleForOtherItemPlan = (planId: string) => (installments.data || []).filter((item) => item.otherItemPlanId === planId);
  const financialsFor = (customer: Customer) => {
    const accounts = linkedDevices(customer.id);
    const otherAccounts = linkedOtherItemPlans(customer.id);
    const plans = accounts.map((device) => scheduleFor(device.id));
    const otherPlans = otherAccounts.map((plan) => scheduleForOtherItemPlan(plan.id));
    const allInstallments = [...plans.flat(), ...otherPlans.flat()];
    const planCount = accounts.length + otherAccounts.length;
    const paid = accounts.reduce((sum, device) => sum + device.advanceAmount, 0)
      + otherAccounts.reduce((sum, plan) => sum + plan.advanceAmount, 0)
      + allInstallments.reduce((sum, item) => sum + item.paidAmount, 0);
    const outstanding = allInstallments.reduce((sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0);
    const financed = accounts.reduce((sum, device) => sum + device.principal, 0)
      + otherAccounts.reduce((sum, plan) => sum + plan.principal, 0);
    const status = !planCount ? 'No plans'
      : outstanding <= 0 ? 'Completed'
        : allInstallments.some((item) => item.status === 'Overdue' && item.paidAmount + 0.005 < item.amount) ? 'Overdue'
          : accounts.some((device) => device.status === 'Pending') ? 'Pending'
            : accounts.some((device) => device.status === 'Grace Period') ? 'Grace Period'
              : accounts.some((device) => /locked/i.test(device.status)) ? 'Locked'
                : 'Active';
    return { accounts, otherAccounts, planCount, financed, paid, outstanding, status };
  };
  const dismiss = () => { setOpen(false); setEditing(null); setForm(emptyForm()); setFormError(''); };
  const invalidateFinance = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: getListCustomersQueryKey() }),
      qc.invalidateQueries({ queryKey: getListDevicesQueryKey() }),
      qc.invalidateQueries({ queryKey: getListOtherItemPlansQueryKey() }),
      qc.invalidateQueries({ queryKey: getListInstallmentsQueryKey() }),
      qc.invalidateQueries({ queryKey: getListPaymentsQueryKey() }),
      qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
      qc.invalidateQueries({ queryKey: getGetReportSummaryQueryKey() }),
      qc.invalidateQueries({ queryKey: getListActivityQueryKey() }),
    ]);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const data = {
      name: form.name.trim(),
      fatherName: form.fatherName.trim(),
      phone: form.phone.trim(),
      email: form.email.trim() || null,
      nationalId: form.nationalId.trim() || null,
      city: form.city.trim() || null,
      joinedDate: form.joinedDate || null,
      address: form.address.trim() || null,
      notes: form.notes.trim() || null,
    };
    const duplicate = (customers.data || []).some((customer) =>
      customer.id !== editing?.id &&
      normalizeCustomerName(customer.name) === normalizeCustomerName(data.name)
    );
    if (duplicate) {
      setFormError('This customer name already exists. Enter a different name.');
      return;
    }
    const duplicatePhone = (customers.data || []).some((customer) =>
      customer.id !== editing?.id &&
      normalizeCustomerPhone(customer.phone) === normalizeCustomerPhone(data.phone)
    );
    if (duplicatePhone) {
      setFormError('This mobile / WhatsApp number is already used by another customer.');
      return;
    }
    const duplicateEmail = data.email && (customers.data || []).some((customer) =>
      customer.id !== editing?.id &&
      customer.email &&
      normalizeCustomerEmail(customer.email) === normalizeCustomerEmail(data.email || '')
    );
    if (duplicateEmail) {
      setFormError('This email address is already used by another customer.');
      return;
    }
    const duplicateNationalId = data.nationalId && (customers.data || []).some((customer) =>
      customer.id !== editing?.id &&
      customer.nationalId &&
      normalizeCustomerNationalId(customer.nationalId) === normalizeCustomerNationalId(data.nationalId || '')
    );
    if (duplicateNationalId) {
      setFormError('This National ID / CNIC is already used by another customer.');
      return;
    }
    setFormError('');
    const onSuccess = async () => {
      await invalidateFinance();
      dismiss();
      setNotice(editing ? 'Customer record updated.' : 'Customer record created.');
    };
    if (editing) update.mutate({ customerId: editing.id, data }, { onSuccess, onError: (error) => setFormError(apiErrorMessage(error, 'Customer could not be updated. Review the details and try again.')) });
    else create.mutate({ data }, { onSuccess, onError: (error) => setFormError(apiErrorMessage(error, 'Customer could not be saved. Review the details and try again.')) });
  };
  const editCustomer = (customer: Customer) => {
    setEditing(customer);
    setFormError('');
    setForm({
      name: customer.name,
      fatherName: customer.fatherName || '',
      phone: customer.phone,
      email: customer.email || '',
      nationalId: customer.nationalId || '',
      city: customer.city || '',
      joinedDate: customer.joinedDate ? String(customer.joinedDate).slice(0, 10) : '',
      address: customer.address || '',
      notes: customer.notes || '',
    });
    setOpen(true);
  };
  const startPayment = (installment: Installment) => {
    setSelectedInstallment(installment);
    setPaymentForm({ amount: String(Math.max(0, installment.amount - installment.paidAmount)), method: 'Cash', reference: '', notes: '' });
  };
  const renderCustomerSchedule = (schedule: Installment[]) => <div className="customer-installment-list">
    {schedule.map((item) => <div className="customer-installment-row" key={item.id} data-testid={'customer-installment-' + item.id}>
      <strong>#{String(item.installmentNumber).padStart(2, '0')}</strong>
      <span><small>Due date</small>{dateLabel(item.dueDate)}</span>
      <span><small>Amount</small>{money(item.amount)}</span>
      <span><small>Paid</small>{money(item.paidAmount)}</span>
      <span><small>Remaining</small>{money(Math.max(0, item.amount - item.paidAmount))}</span>
      <span><small>Status</small><span className={statusClass(item.status)}>{item.status}</span></span>
      {item.paidAmount + 0.005 < item.amount ? <button className="text-action" type="button" onClick={() => startPayment(item)}><CircleDollarSign size={14} /> Record payment</button> : <span className="customer-installment-settled">Paid in full</span>}
    </div>)}
  </div>;
  const submitPayment = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedInstallment) return;
    record.mutate({
      installmentId: selectedInstallment.id,
      data: {
        amount: Number(paymentForm.amount),
        method: paymentForm.method as 'Cash' | 'Bank Transfer' | 'Mobile Wallet' | 'Other',
        reference: paymentForm.reference.trim() || null,
        notes: paymentForm.notes.trim(),
      },
    }, {
      onSuccess: async (result) => {
        await invalidateFinance();
        setSelectedInstallment(null);
        setNotice(result.releaseQueued ? 'Final payment recorded. Device release is queued for agent confirmation.' : result.unlockQueued ? 'Payment recorded. An unlock request is queued for agent confirmation.' : 'Payment recorded.');
      },
      onError: () => setNotice('Payment could not be recorded. No payment was added.'),
    });
  };
  const exportCustomer = (customer: Customer) => {
    const accounts = linkedDevices(customer.id);
    const deviceIds = accounts.map((device) => device.id);
    downloadJson(`sr-installment-customer-${customer.id}.json`, {
      customer,
      financePlans: accounts,
      installments: (installments.data || []).filter((item) => item.deviceId && deviceIds.includes(item.deviceId)),
      payments: (payments.data || []).filter((payment) => payment.deviceId && deviceIds.includes(payment.deviceId)),
    });
  };
  return <div className="enter">
    {customerRouteId ? <PageTitle eyebrow="CUSTOMER ACCOUNT" title={routedProfile?.name || 'Customer details'} detail={routedProfile ? 'Customer details, plans, and repayment history.' : 'Loading customer account.'} action={<Button type="button" variant="outline" onClick={() => setLocation('/customers')}>Back to customers</Button>} /> : <>
    <PageTitle eyebrow="PEOPLE & ACCOUNTS" title="Customers" detail="Customer profiles, financed plans, balances, and payment history." action={<Button onClick={() => { setNotice(''); setFormError(''); setEditing(null); setForm(emptyForm()); setOpen(true); }} data-testid="button-add-customer"><Plus size={17} /> Add customer</Button>} />
    {notice && <div className="inline-notice" role="status" data-testid="status-customer-feedback">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss" data-testid="button-dismiss-customer-feedback"><X size={15} /></button></div>}
    <div className="finance-summary-grid customer-summary-grid">
      <Panel className="finance-summary-card"><span>All customer profiles</span><strong>{customers.data?.length ?? '—'}</strong><small>Ordered with first-added customers at the top</small></Panel>
      <Panel className="finance-summary-card"><span>Finance plans</span><strong>{(devices.data?.length ?? 0) + (otherItemPlans.data?.length ?? 0)}</strong><small>Mobile and other-item plans</small></Panel>
      <Panel className="finance-summary-card"><span>Outstanding balance</span><strong>{money(financeInstallments.reduce((sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0))}</strong><small>Remaining balance across all plans</small></Panel>
      <Panel className="finance-summary-card"><span>Overdue plans</span><strong>{new Set(financeInstallments.filter((item) => item.status === 'Overdue').map((item) => item.deviceId ?? item.otherItemPlanId).filter((id): id is string => Boolean(id))).size}</strong><small>Plans with unpaid past-due installments</small></Panel>
    </div>
       <Panel className="data-panel"><div className="table-toolbar"><div className="table-heading"><h2>Customer directory</h2><span className="count-chip">{rows.length}</span></div><div className="toolbar-controls"><label className="searchbox"><Search size={16} /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search name, father, phone, email, ID or city" aria-label="Search customers" data-testid="input-search-customers" /></label><Button variant="outline" type="button" onClick={() => downloadCsv('sr-installment-customers.csv', ['No.', 'Name', 'Father name', 'Phone', 'Email', 'National ID', 'City', 'Joined', 'Plans', 'Financed', 'Paid', 'Outstanding', 'Status'], rows.map((customer, index) => { const summary = financialsFor(customer); return [index + 1, customer.name, customer.fatherName, customer.phone, customer.email, customer.nationalId, customer.city, customer.joinedDate || customer.createdAt, summary.planCount, summary.financed, summary.paid, summary.outstanding, summary.status]; }))}><Download size={15} /> Export CSV</Button></div></div>
      {customers.isLoading ? <LoadingPanel /> : customers.isError ? <QueryMessage error retry={() => void customers.refetch()} /> : rows.length ? <>
        <div className="table-scroll"><table><thead><tr><th>No.</th><th>Customer</th><th>Contact</th><th>Plans</th><th>Financed</th><th>Outstanding</th><th>Status</th><th>Actions</th></tr></thead><tbody>{pageRows.map((customer, index) => {
          const summary = financialsFor(customer);
          return <tr key={customer.id} data-testid={`row-customer-${customer.id}`}>
            <td>{(page - 1) * pageSize + index + 1}</td>
            <td><div className="person-cell"><span className="person-initials">{customer.name.trim().slice(0, 1).toUpperCase()}</span><div><strong>{customer.name}</strong><span className="table-subline">Father: {customer.fatherName || 'Not provided'} · {customer.city || 'City not provided'}</span></div></div></td>
            <td>{customer.phone}<span className="table-subline">{customer.email || 'Email not provided'}</span></td>
            <td>{summary.planCount}</td><td>{money(summary.financed)}</td><td>{money(summary.outstanding)}</td>
            <td><span className={statusClass(summary.status)}>{summary.status}</span></td>
            <td><div className="row-actions"><button className="text-action" type="button" data-testid={'button-view-customer-' + customer.id} onClick={() => { setProfile(customer); setLocation('/customers/' + encodeURIComponent(customer.id)); }}><Eye size={14} /> View</button><button className="text-action" type="button" onClick={() => editCustomer(customer)}><Pencil size={14} /> Edit</button><button className="text-action" type="button" onClick={() => setPlanCustomerId(customer.id)}><Plus size={14} /> Plan</button></div></td>
          </tr>;
        })}</tbody></table></div>
        <PageControls page={page} pageCount={pageCount} onChange={setPage} numbered />
      </> : <QueryMessage retry={() => void customers.refetch()} />}
    </Panel>
    </>}
    {customerRouteId && customers.isLoading && <LoadingPanel />}
    {customerRouteId && customers.isError && <QueryMessage error retry={() => void customers.refetch()} />}
    {customerRouteId && customers.data && routeCustomerExists && !routedProfile && <LoadingPanel />}
    {customerRouteId && !customers.isError && customers.data && !routeCustomerExists && <div className="empty-state compact-empty"><strong>Customer not found</strong><p>This customer record may have been removed.</p></div>}
    {open && <Dialog title={editing ? 'Edit customer details' : 'Add a customer'} description={editing ? 'Update the saved legal, contact, and address information.' : 'Create a customer profile before adding a finance plan.'} onClose={dismiss} testId="dialog-create-customer">
      <form onSubmit={submit} className="form-stack form-grid">
        <Field label="Full legal name"><input autoFocus required minLength={2} maxLength={120} value={form.name} onChange={(event) => { setForm({ ...form, name: event.target.value }); setFormError(''); }} data-testid="input-customer-name" /></Field>
        <Field label="Father name"><input required minLength={2} maxLength={120} value={form.fatherName} onChange={(event) => { setForm({ ...form, fatherName: event.target.value }); setFormError(''); }} data-testid="input-customer-father-name" /></Field>
        {formError && <p className="form-error form-full" role="alert" data-testid="status-customer-form-error">{formError}</p>}
        <Field label="Mobile / WhatsApp"><input required type="tel" inputMode="tel" minLength={5} maxLength={40} value={form.phone} onChange={(event) => { setForm({ ...form, phone: event.target.value }); setFormError(''); }} data-testid="input-customer-phone" /></Field>
        <Field label="Email address"><input type="email" maxLength={254} value={form.email} onChange={(event) => { setForm({ ...form, email: event.target.value }); setFormError(''); }} data-testid="input-customer-email" /></Field>
        <Field label="National ID / CNIC"><input maxLength={80} value={form.nationalId} onChange={(event) => { setForm({ ...form, nationalId: event.target.value }); setFormError(''); }} data-testid="input-customer-national-id" /></Field>
        <Field label="City"><input maxLength={120} value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} data-testid="input-customer-city" /></Field>
        <Field label="Date joined"><WorkspaceDateInput value={form.joinedDate} onChange={(value) => setForm({ ...form, joinedDate: value })} dataTestId="input-customer-joined-date" /></Field>
        <Field label="Full residential address"><input maxLength={500} value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} className="field-wide" data-testid="input-customer-address" /></Field>
        <Field label="Internal notes"><textarea rows={3} maxLength={2000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} data-testid="input-customer-notes" /></Field>
        <div className="form-full dialog-actions"><Button type="button" variant="quiet" onClick={dismiss} data-testid="button-cancel-customer">Cancel</Button><Button type="submit" disabled={create.isPending || update.isPending} data-testid="button-submit-customer">{create.isPending || update.isPending ? 'Saving…' : editing ? 'Save changes' : 'Create customer'}</Button></div>
      </form>
    </Dialog>}
    {customerRouteId && routedProfile && (() => {
      const profile = routedProfile;
      const summary = financialsFor(profile);
      const accountIds = summary.accounts.map((device) => device.id);
      const otherPlanIds = summary.otherAccounts.map((plan) => plan.id);
      const customerPayments = (payments.data || []).filter((payment) =>
        (payment.deviceId && accountIds.includes(payment.deviceId)) ||
        (payment.otherItemPlanId && otherPlanIds.includes(payment.otherItemPlanId))
      );
      return <section id="customer-profile-panel" className="panel customer-profile-panel" data-testid="panel-customer-profile">
        <div className="customer-profile-heading">
          <div><div className="eyebrow">CUSTOMER DETAILS</div><h2>Account overview</h2><p>{profile.phone} · {profile.id}</p></div>
          <div className="customer-profile-actions"><Button type="button" variant="outline" onClick={() => exportCustomer(profile)}><Download size={15} /> Export account</Button><Button type="button" variant="outline" onClick={() => editCustomer(profile)}><Pencil size={15} /> Edit details</Button></div>
        </div>
        <div className="customer-profile-grid">
          {[['Mobile / WhatsApp', profile.phone], ['Father name', profile.fatherName || 'Not provided'], ['Email', profile.email || 'Not provided'], ['National ID / CNIC', profile.nationalId || 'Not provided'], ['City', profile.city || 'Not provided'], ['Date joined', dateLabel(profile.joinedDate || profile.createdAt)], ['Address', profile.address || 'Not provided'], ['Internal notes', profile.notes || 'No notes'], ['Account status', summary.status], ['Total financed', money(summary.financed)], ['Received including advance', money(summary.paid)], ['Outstanding', money(summary.outstanding)]].map(([label, value]) => <div className="customer-detail-tile" key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </div>
        <div className="profile-section-head"><div><h3>Plans and repayments</h3><p>Each financed item and its installment progress appear directly below the customer details.</p></div><Button type="button" onClick={() => setPlanCustomerId(profile.id)}><Plus size={15} /> Create plan</Button></div>
        {devices.isLoading || otherItemPlans.isLoading || installments.isLoading ? <div className="skeleton-stack"><div className="skeleton wide" /><div className="skeleton" /></div> : summary.planCount ? <div className="customer-plan-list">{summary.accounts.map((device) => {
          const schedule = scheduleFor(device.id);
          const devicePayments = customerPayments.filter((payment) => payment.deviceId === device.id);
          const due = schedule.filter((item) => item.paidAmount + 0.005 < item.amount).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))[0];
          const paid = schedule.reduce((sum, item) => sum + item.paidAmount, 0);
          const outstanding = schedule.reduce((sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0);
          return <section className="customer-plan-card" key={device.id}>
            <div className="customer-plan-title"><div><strong>{device.model}</strong><span>{device.imei} · Started {dateLabel(device.startDate)}</span></div><span className={statusClass(device.status)}>{device.status}</span></div>
            <div className="customer-plan-metrics"><span>Original price <b>{money(device.originalPrice)}</b></span><span>Advance <b>{money(device.advanceAmount)}</b></span><span>Financed <b>{money(device.principal)}</b></span><span>Installments paid <b>{money(paid)}</b></span><span>Balance <b>{money(outstanding)}</b></span><span>Next due <b>{due ? dateLabel(due.dueDate) : 'Complete'}</b></span><span>Markup on financed <b>{device.profitPercent == null ? 'Not set · 0% assumed' : `${device.profitPercent}%`}</b></span><span>Guarantor <b>{device.guarantorName || 'Not recorded'}</b></span><span>Guarantor father <b>{device.guarantorFatherName || 'Not recorded'}</b></span><span>Guarantor CNIC <b>{device.guarantorCnic || 'Not recorded'}</b></span></div>
            {device.planNotes && <p className="customer-plan-notes">{device.planNotes}</p>}
            {renderCustomerSchedule(schedule)}
            <div className="customer-payment-history"><strong><History size={14} /> Payment history</strong>{devicePayments.length ? devicePayments.slice(0, 10).map((payment) => <div key={payment.id}><span>{payment.paymentType === 'Advance' ? 'Advance received · ' : ''}{dateTimeLabel(payment.paidAt)} · {payment.method}{payment.reference ? ` · ${payment.reference}` : ''}</span><b>{money(payment.amount)}</b><em className={payment.voidedAt ? 'payment-voided' : ''}>{payment.voidedAt ? 'Voided' : 'Recorded'}</em></div>) : <small>No payment records for this plan yet.</small>}</div>
          </section>;
        })}
        {summary.otherAccounts.map((plan) => {
          const schedule = scheduleForOtherItemPlan(plan.id);
          const itemPayments = customerPayments.filter((payment) => payment.otherItemPlanId === plan.id);
          const due = schedule.filter((item) => item.paidAmount + 0.005 < item.amount).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))[0];
          const paid = schedule.reduce((sum, item) => sum + item.paidAmount, 0);
          const outstanding = schedule.reduce((sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0);
          const status = schedule.length && outstanding <= 0 ? 'Completed' : schedule.some((item) => item.status === 'Overdue' && item.paidAmount + 0.005 < item.amount) ? 'Overdue' : 'Active';
          return <section className="customer-plan-card" key={plan.id} data-testid={`customer-other-item-plan-${plan.id}`}>
            <div className="customer-plan-title"><div><strong>{plan.itemDescription}</strong><span>Other item{plan.serialNumber ? ` · Serial ${plan.serialNumber}` : ''} · Started {dateLabel(plan.startDate)}</span></div><span className={statusClass(status)}>{status}</span></div>
            <div className="customer-plan-metrics"><span>Original price <b>{money(plan.originalPrice)}</b></span><span>Advance <b>{money(plan.advanceAmount)}</b></span><span>Financed <b>{money(plan.principal)}</b></span><span>Installments paid <b>{money(paid)}</b></span><span>Balance <b>{money(outstanding)}</b></span><span>Next due <b>{due ? dateLabel(due.dueDate) : 'Complete'}</b></span><span>Markup on financed <b>{plan.profitPercent == null ? 'Not set · 0% assumed' : `${plan.profitPercent}%`}</b></span><span>Guarantor <b>{plan.guarantorName || 'Not recorded'}</b></span><span>Guarantor father <b>{plan.guarantorFatherName || 'Not recorded'}</b></span><span>Guarantor CNIC <b>{plan.guarantorCnic || 'Not recorded'}</b></span></div>
            {plan.planNotes && <p className="customer-plan-notes">{plan.planNotes}</p>}
            {renderCustomerSchedule(schedule)}
            <div className="customer-payment-history"><strong><History size={14} /> Payment history</strong>{itemPayments.length ? itemPayments.slice(0, 10).map((payment) => <div key={payment.id}><span>{payment.paymentType === 'Advance' ? 'Advance received · ' : ''}{dateTimeLabel(payment.paidAt)} · {payment.method}{payment.reference ? ` · ${payment.reference}` : ''}</span><b>{money(payment.amount)}</b><em className={payment.voidedAt ? 'payment-voided' : ''}>{payment.voidedAt ? 'Voided' : 'Recorded'}</em></div>) : <small>No payment records for this plan yet.</small>}</div>
          </section>;
        })}</div> : <div className="empty-state compact-empty"><strong>No finance plans yet</strong><p>Create a plan to add the first device or item and repayment schedule.</p></div>}
        {payments.isError && <p className="form-error" role="alert">Payment history could not be loaded. Try again after closing this profile.</p>}
      </section>;
    })()}
    {planCustomerId && <FinancePlanDialog customers={customers.data || []} selectedCustomerId={planCustomerId} onClose={() => setPlanCustomerId('')} />}
    {selectedInstallment && <Dialog title="Record customer payment" description={`${selectedInstallment.customerName} · installment ${selectedInstallment.installmentNumber} · remaining ${money(Math.max(0, selectedInstallment.amount - selectedInstallment.paidAmount))}`} onClose={() => setSelectedInstallment(null)} testId="dialog-customer-record-payment">
      <form onSubmit={submitPayment} className="form-stack">
        <Field label="Payment amount"><input required type="number" min="0.01" max={Math.max(0, selectedInstallment.amount - selectedInstallment.paidAmount)} step="0.01" value={paymentForm.amount} onChange={(event) => setPaymentForm({ ...paymentForm, amount: event.target.value })} /></Field>
        <Field label="Payment method"><select value={paymentForm.method} onChange={(event) => setPaymentForm({ ...paymentForm, method: event.target.value })}><option>Cash</option><option>Bank Transfer</option><option>Mobile Wallet</option><option>Other</option></select></Field>
        <Field label="Reference"><input maxLength={120} value={paymentForm.reference} onChange={(event) => setPaymentForm({ ...paymentForm, reference: event.target.value })} /></Field>
        <Field label="Payment notes"><textarea rows={3} maxLength={1000} value={paymentForm.notes} onChange={(event) => setPaymentForm({ ...paymentForm, notes: event.target.value })} /></Field>
        {record.isError && <p className="form-error" role="alert">Payment could not be recorded.</p>}
        <div className="dialog-actions"><Button type="button" variant="quiet" onClick={() => setSelectedInstallment(null)}>Cancel</Button><Button type="submit" disabled={record.isPending}>{record.isPending ? 'Recording…' : 'Record payment'}</Button></div>
      </form>
    </Dialog>}
  </div>;
}

function DevicesPage() {
  const [, setLocation] = useLocation();
  const devices = useListDevices(undefined, {
    query: {
      queryKey: getListDevicesQueryKey(),
      refetchInterval: 60_000,
      refetchOnWindowFocus: true,
    },
  });
  const offlineOnly = new URLSearchParams(window.location.search).get('offline') === '72h';
  const installments = useListInstallments(undefined);
  const customers = useListCustomers();
  const workspace = useGetWorkspaceSettings();
  const generateSetupQr = useGenerateDeviceSetupQr();
  const reprovisionDevice = useReprovisionDevice();
  const queue = useQueueDeviceAction();
  const recordQuickPayment = useRecordPayment();
  const update = useUpdateDeviceSchedule();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [open, setOpen] = useState(false);
  const [scheduleDevice, setScheduleDevice] = useState<Device | null>(null);
  const [scheduleValues, setScheduleValues] = useState({ nextDueDate: '', graceDays: '3' });
  const [setupQrDialog, setSetupQrDialog] = useState<{
    device: Device;
    deviceToken: string;
    payload: DeviceProvisioningPayload | null;
    enrollmentEndpoint: string;
    loading: boolean;
    error: string;
  } | null>(null);
  const [reprovisionDialog, setReprovisionDialog] = useState<Device | null>(null);
  const [offlinePin, setOfflinePin] = useState<{ device: Device; result: OfflineUnlockPin } | null>(null);
  const [pinLoadingDeviceId, setPinLoadingDeviceId] = useState('');
  const [releasePasswordLoadingDeviceId, setReleasePasswordLoadingDeviceId] = useState('');
  const [releasePasswordDialog, setReleasePasswordDialog] = useState<{ device: Device; password: string } | null>(null);
  const [showReleasePassword, setShowReleasePassword] = useState(false);
  const [actionDialog, setActionDialog] = useState<{ device: Device; action: 'lock' | 'unlock' | 'grace_unlock' | 'release' | 'siren'; message: string; durationHours?: string } | null>(null);
  const [quickPayment, setQuickPayment] = useState<{ device: Device; installment: Installment; method: PaymentInputMethod; reference: string } | null>(null);
  const [notice, setNotice] = useState('');
  const pinQuery = useGenerateOfflineUnlockPin(pinLoadingDeviceId, { query: { enabled: Boolean(pinLoadingDeviceId), queryKey: getGenerateOfflineUnlockPinQueryKey(pinLoadingDeviceId), staleTime: 0, gcTime: 0, refetchOnMount: 'always' } });
  const releasePasswordQuery = useGetOfflineReleasePassword(releasePasswordLoadingDeviceId, {
    query: {
      enabled: Boolean(releasePasswordLoadingDeviceId),
      queryKey: getGetOfflineReleasePasswordQueryKey(releasePasswordLoadingDeviceId),
      staleTime: 0,
      gcTime: 0,
      refetchOnMount: 'always',
    },
  });
  useEffect(() => {
    if (!pinLoadingDeviceId) return;
    const device = devices.data?.find((item) => item.id === pinLoadingDeviceId);
    if (pinQuery.isFetchedAfterMount && pinQuery.data && device) {
      setOfflinePin({ device, result: pinQuery.data });
      setPinLoadingDeviceId('');
    } else if (pinQuery.isError) {
      setNotice('Could not generate the offline recovery PIN. Try again.');
      setPinLoadingDeviceId('');
    }
  }, [pinLoadingDeviceId, pinQuery.data, pinQuery.isError, pinQuery.isFetchedAfterMount, devices.data]);
  useEffect(() => {
    if (!releasePasswordLoadingDeviceId) return;
    const device = devices.data?.find((item) => item.id === releasePasswordLoadingDeviceId);
    if (releasePasswordQuery.isFetchedAfterMount && releasePasswordQuery.data && device) {
      setReleasePasswordDialog({
        device,
        password: releasePasswordQuery.data.offlineReleasePassword,
      });
      setShowReleasePassword(false);
      setReleasePasswordLoadingDeviceId('');
    } else if (releasePasswordQuery.isError) {
      setNotice('Could not retrieve the device-specific offline release password.');
      setReleasePasswordLoadingDeviceId('');
    }
  }, [
    releasePasswordLoadingDeviceId,
    releasePasswordQuery.data,
    releasePasswordQuery.isError,
    releasePasswordQuery.isFetchedAfterMount,
    devices.data,
  ]);
  const rows = useMemo(() => (devices.data || []).filter((d) =>
    `${d.customerName} ${d.customerPhone} ${d.model} ${d.imei}`.toLowerCase().includes(search.toLowerCase()) &&
    (statusFilter === 'all' || d.status === statusFilter) &&
    (!offlineOnly || d.offlineAlertLevel === 'critical')
  ), [devices.data, search, statusFilter, offlineOnly]);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);
  useEffect(() => {
    setPage(1);
  }, [offlineOnly]);
  const deviceCounts = useMemo(() => {
    const records = devices.data || [];
    return {
      enrolled: records.filter((device) => device.agentEnrolled).length,
      active: records.filter((device) => device.status === 'Active').length,
      grace: records.filter((device) => device.status === 'Grace Period').length,
      lockedQueued: records.filter((device) => ['Locked', 'Lock Queued'].includes(device.status)).length,
      released: records.filter((device) => device.status === 'Released').length,
    };
  }, [devices.data]);
  const installmentsFullyPaid = (deviceId: string) => {
    const schedule = installments.data?.filter((item) => item.deviceId === deviceId);
    return Boolean(schedule?.length && schedule.every((item) => item.status === 'Paid' && item.paidAmount + 0.005 >= item.amount));
  };
  const planHasOutstandingBalance = (deviceId: string) => Boolean(
    installments.data?.some((item) =>
      item.deviceId === deviceId &&
      item.amount - item.paidAmount > 0.005,
    ),
  );
  const planIsPaidOff = (deviceId: string) => {
    const schedule = installments.data?.filter((item) => item.deviceId === deviceId);
    return Boolean(
      schedule?.length &&
      schedule.every((item) => item.amount - item.paidAmount <= 0.005),
    );
  };
  const nextOverdueInstallment = (deviceId: string) => installments.data
    ?.filter((item) => item.deviceId === deviceId && item.status === 'Overdue' && item.paidAmount + 0.005 < item.amount)
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))[0];
  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: getListDevicesQueryKey() }),
      qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
      qc.invalidateQueries({ queryKey: getListActivityQueryKey() }),
      qc.invalidateQueries({ queryKey: getListInstallmentsQueryKey() }),
      qc.invalidateQueries({ queryKey: getListPaymentsQueryKey() }),
      qc.invalidateQueries({ queryKey: getGetReportSummaryQueryKey() }),
    ]);
  };
  const setupQrErrorMessage = (error: unknown) => {
    const responseError = (error as { data?: { error?: unknown } } | null)?.data?.error;
    if (typeof responseError === 'string') return responseError;
    return error instanceof Error ? error.message : 'A setup QR could not be generated.';
  };
  const openSetupQr = (device: Device) => {
    if (device.agentEnrolled || device.status === 'Released') {
      setSetupQrDialog({
        device, deviceToken: '', payload: null,
        enrollmentEndpoint: '', loading: false,
        error: device.agentEnrolled || device.status === 'Active'
          ? 'This phone is already enrolled. Its single-use setup token has been consumed.'
          : 'Released devices cannot be enrolled again.',
      });
      return;
    }
    if (workspace.isError || workspace.isLoading || !workspace.data) {
      setSetupQrDialog({ device, deviceToken: '', payload: null, enrollmentEndpoint: '', loading: false, error: 'Android Agent settings could not be loaded. Refresh and try again.' });
      return;
    }
    if (!workspace.data.androidAgentApkUrl || !workspace.data.androidAgentSignatureChecksum) {
      setSetupQrDialog({ device, deviceToken: '', payload: null, enrollmentEndpoint: '', loading: false, error: 'Save the APK download URL and signing-certificate checksum in Settings before generating a QR.' });
      return;
    }
    setSetupQrDialog({ device, deviceToken: '', payload: null, enrollmentEndpoint: '', loading: true, error: '' });
    generateSetupQr.mutate({ deviceId: device.id }, {
      onSuccess: (result) => setSetupQrDialog({
        device,
        deviceToken: result.deviceToken,
        payload: result.provisioningPayload,
        enrollmentEndpoint: `${result.provisioningPayload['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'].server_url}/api/agent/enroll`,
        loading: false,
        error: '',
      }),
      onError: (error) => setSetupQrDialog({
        device, deviceToken: '', payload: null, enrollmentEndpoint: '', loading: false,
        error: setupQrErrorMessage(error),
      }),
    });
  };
  const confirmReprovision = () => {
    if (!reprovisionDialog) return;
    const device = reprovisionDialog;
    setNotice('');
    reprovisionDevice.mutate({ deviceId: device.id }, {
      onSuccess: async (result) => {
        await invalidate();
        setReprovisionDialog(null);
        setSetupQrDialog({
          device: { ...device, status: 'Pending', agentEnrolled: false },
          deviceToken: result.deviceToken,
          payload: result.provisioningPayload,
          enrollmentEndpoint: `${result.provisioningPayload['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'].server_url}/api/agent/enroll`,
          loading: false,
          error: '',
        });
      },
      onError: (error) => {
        const responseError = (error as { data?: { error?: unknown } } | null)?.data?.error;
        setNotice(typeof responseError === 'string' ? responseError : 'The device could not be re-provisioned. No plan or payment data was changed.');
        setReprovisionDialog(null);
      },
    });
  };
  const submitDeviceAction = () => {
    if (!actionDialog) return;
    const { device, action, message, durationHours } = actionDialog;
    if (
      action === 'grace_unlock' &&
      (!Number.isInteger(Number(durationHours)) || Number(durationHours) < 1 || Number(durationHours) > 72)
    ) {
      setNotice('Choose a temporary unlock duration from 1 to 72 whole hours.');
      return;
    }
    const data = action === 'grace_unlock'
      ? { action, durationMinutes: Number(durationHours) * 60 }
      : { action, message: message.trim() || null };
    queue.mutate({ deviceId: device.id, data }, {
      onSuccess: async () => {
        await invalidate();
        setNotice(action === 'grace_unlock'
          ? `Temporary unlock queued for ${durationHours} hour${durationHours === '1' ? '' : 's'}. It starts when the phone checks in and does not record a payment.`
          : `${action[0].toUpperCase()}${action.slice(1)} request queued. Waiting for device acknowledgment.`);
        setActionDialog(null);
      },
      onError: () => setNotice('The action could not be queued. No device state was changed.'),
    });
  };
  const submitQuickPayment = () => {
    if (!quickPayment) return;
    const { device, installment, method, reference } = quickPayment;
    const amount = Math.max(0, Number((installment.amount - installment.paidAmount).toFixed(2)));
    if (amount <= 0) {
      setNotice('This installment has no remaining balance.');
      setQuickPayment(null);
      return;
    }
    recordQuickPayment.mutate({
      installmentId: installment.id,
      data: {
        amount,
        method,
        paidAt: todayForWorkspace(),
        reference: reference.trim() || null,
        notes: `Recorded from Devices for ${device.model}.`,
      },
    }, {
      onSuccess: async (result) => {
        await invalidate();
        setQuickPayment(null);
        setNotice(result.releaseQueued
          ? 'Final payoff recorded. Device release is queued for agent confirmation.'
          : result.unlockQueued
            ? 'Payment recorded. Unlock is queued for agent confirmation.'
            : result.fullyPaid
              ? 'Final payoff recorded. The device has no enrolled agent to unlock.'
              : 'Payment recorded. If another installment remains overdue, the device stays locked.');
      },
      onError: () => setNotice('Payment could not be recorded. No payment was added.'),
    });
  };
  const saveSchedule = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!scheduleDevice) return;
    update.mutate({ deviceId: scheduleDevice.id, data: { nextDueDate: scheduleValues.nextDueDate, graceDays: Number(scheduleValues.graceDays) } }, { onSuccess: async () => { await invalidate(); setScheduleDevice(null); setNotice('Repayment schedule updated.'); }, onError: () => setNotice('Schedule could not be updated.') });
  };
  const generateOfflinePin = (device: Device) => {
    setPinLoadingDeviceId(device.id);
    setNotice('');
  };
  const revealOfflineReleasePassword = (device: Device) => {
    setReleasePasswordDialog(null);
    setShowReleasePassword(false);
    setReleasePasswordLoadingDeviceId(device.id);
    setNotice('');
  };
  const closeOfflineReleasePassword = () => {
    if (releasePasswordDialog) {
      qc.removeQueries({
        queryKey: getGetOfflineReleasePasswordQueryKey(releasePasswordDialog.device.id),
        exact: true,
      });
    }
    setReleasePasswordDialog(null);
    setReleasePasswordLoadingDeviceId('');
    setShowReleasePassword(false);
  };
  const setupQrJson = setupQrDialog?.payload
    ? JSON.stringify(setupQrDialog.payload, null, 2)
    : '';
  const copySetupValue = (value: string, label: string) => {
    if (!value) return;
    if (!navigator.clipboard) {
      setNotice('Clipboard access is unavailable in this browser.');
      return;
    }
    void navigator.clipboard.writeText(value)
      .then(() => setNotice(`${label} copied.`))
      .catch(() => setNotice(`${label} could not be copied.`));
  };
  return <div className="enter">
    <PageTitle eyebrow="HARDWARE & ENROLLMENT" title="Devices" detail="Manage financed Android phones, schedules and agent-confirmed status." action={<Button onClick={() => { setNotice(''); setOpen(true); }} disabled={!customers.data?.length} data-testid="button-add-device"><Plus size={17} /> Finance a device</Button>} />
    {notice && <div className="inline-notice" role="status" data-testid="status-device-feedback">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss" data-testid="button-dismiss-device-feedback"><X size={15} /></button></div>}
     <div className="device-summary-grid">{[
       { key: 'enrolled', label: 'Enrolled devices', value: deviceCounts.enrolled, icon: ShieldCheck },
       { key: 'active', label: 'Active / unlocked', value: deviceCounts.active, icon: Smartphone },
       { key: 'grace', label: 'In grace period', value: deviceCounts.grace, icon: Clock3 },
       { key: 'locked-queued', label: 'Locked / lock queued', value: deviceCounts.lockedQueued, icon: LockKeyhole },
       { key: 'released', label: 'Released', value: deviceCounts.released, icon: ArrowRight },
    ].map(({ key, label, value, icon: Icon }) => <Panel className="device-summary-card" key={key} testId={`device-summary-${key}`}><span className="device-summary-icon"><Icon size={16} /></span><span className="device-summary-label">{label}</span><strong>{devices.isLoading || devices.isError ? '—' : value}</strong></Panel>)}</div>
      {offlineOnly && <div className="inline-notice" role="status" data-testid="status-device-offline-filter">Showing active financed phones that have not checked in for 72+ hours.<button type="button" onClick={() => setLocation('/devices')} data-testid="button-clear-offline-filter">Show all</button></div>}
      <Panel className="data-panel"><div className="table-toolbar"><div className="table-heading"><h2>Financed devices</h2><span className="count-chip">{offlineOnly ? rows.length : devices.data?.length ?? '—'}</span></div><div className="device-filters"><label className="searchbox"><Search size={16} /><input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search customer, phone, model or IMEI" aria-label="Search devices" data-testid="input-search-devices" /></label><label className="select-filter"><span className="sr-only">Filter devices by status</span><select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} data-testid="select-device-status-filter"><option value="all">All statuses</option><option value="Pending">Pending</option><option value="Active">Active</option><option value="Grace Period">Grace period</option><option value="Lock Queued">Lock queued</option><option value="Locked">Locked</option><option value="Unlock Queued">Unlock queued</option><option value="Release Queued">Release queued</option><option value="Released">Released</option></select><ChevronDown size={14} /></label></div></div>
        {devices.isLoading ? <LoadingPanel /> : devices.isError ? <QueryMessage error retry={() => void devices.refetch()} /> : rows.length ? <><div className="table-scroll"><table><thead><tr><th>Customer</th><th>Device</th><th>Device status</th><th>Next due / grace</th><th>Last synced</th><th aria-label="Actions" /></tr></thead><tbody>{pageRows.map((d) => {
         const graceUntil = addCalendarDays(d.nextDueDate.slice(0, 10), d.graceDays);
         const graceLeft = d.status === 'Grace Period' ? Math.max(0, calendarDaysBetween(todayForWorkspace(), graceUntil)) : null;
          const overdueInstallment = nextOverdueInstallment(d.id);
          const commandPending = ['Lock Queued', 'Unlock Queued', 'Release Queued'].includes(d.status);
           const graceUnlockAvailable = d.agentEnrolled && d.status === 'Grace Period' && !commandPending && !installments.isLoading && !installments.isError && !installmentsFullyPaid(d.id);
           const releaseEligible = d.agentEnrolled && !commandPending && d.status !== 'Released';
          const lastCheckInMs = d.lastSeenAt ? new Date(d.lastSeenAt).getTime() : Number.NaN;
          const noCheckInFor48Hours = d.agentEnrolled &&
            Number.isFinite(lastCheckInMs) &&
            Date.now() - lastCheckInMs >= 48 * 60 * 60 * 1000;
           const hasUnpaidPlan = !installments.isLoading &&
            !installments.isError &&
             planHasOutstandingBalance(d.id);
           const reProvisionEligible = hasUnpaidPlan &&
             (d.status === 'Released' || (d.agentEnrolled && d.status !== 'Active' && noCheckInFor48Hours));
          return <tr key={d.id} data-testid={`row-device-${d.id}`}><td><strong>{d.customerName}</strong><span className="table-subline">{d.customerPhone}</span></td><td><strong>{d.model}</strong><span className="table-subline">IMEI · {d.imei}</span><span className="table-subline">Original {money(d.originalPrice)} · Advance {money(d.advanceAmount)} · Financed {money(d.principal)}</span></td><td><span className={statusClass(d.status)} data-testid={`status-device-${d.id}`}>{d.status}</span><span className="table-subline">{d.agentEnrolled ? 'Agent enrolled' : 'Agent not enrolled'}</span></td><td>{dateLabel(d.nextDueDate)}<span className="table-subline">Per-installment grace until {dateLabel(graceUntil)} · {graceLeft === null ? `${d.graceDays} grace days` : `${graceLeft} days left`}</span></td><td><div className="device-watchdog-line">{d.offlineAlertLevel === 'critical' ? <span className="offline-watchdog-badge offline-watchdog-critical" data-testid={`offline-alert-device-${d.id}`}>Mobile Offline (72h+)</span> : d.offlineAlertLevel === 'warning' ? <span className="offline-watchdog-badge offline-watchdog-warning" data-testid={`offline-alert-device-${d.id}`}>Mobile Offline (48h+)</span> : null}<span className="device-watchdog-synced" data-testid={`last-synced-device-${d.id}`}>Last synced: {d.lastSeenAt ? dateTimeLabel(d.lastSeenAt) : 'Never'}</span>{d.agentEnrolled && d.locationSharingEnabled && d.lastLatitude !== null && d.lastLongitude !== null ? <a className="text-action offline-watchdog-map" href={`https://www.google.com/maps?q=${encodeURIComponent(`${d.lastLatitude},${d.lastLongitude}`)}`} target="_blank" rel="noreferrer" data-testid={`device-location-map-${d.id}`}>Google Maps</a> : null}</div><span className="table-subline">{d.agentEnrolled ? 'Agent check-in' : 'Waiting for enrollment'}</span>{d.agentEnrolled && d.locationSharingEnabled && d.lastLatitude !== null && d.lastLongitude !== null ? <span className="table-subline" data-testid={`device-location-${d.id}`}>Location: {d.lastLatitude.toFixed(4)}, {d.lastLongitude.toFixed(4)} · {relativeTimeLabel(d.lastLocationAt)}{d.lastLocationAccuracy !== null ? ` · ±${Math.round(d.lastLocationAccuracy)} m` : ''}</span> : <span className="table-subline">{d.locationSharingEnabled ? 'Location sharing on · waiting for a fix' : 'Location sharing off'}</span>}</td><td><div className="row-actions device-row-actions">
           <button className="text-action" onClick={() => setActionDialog({ device: d, action: 'lock', message: '' })} disabled={!d.agentEnrolled || !['Active', 'Grace Period', 'Unlock Queued'].includes(d.status) || queue.isPending} title={!d.agentEnrolled ? 'Enroll the device agent first.' : d.status === 'Unlock Queued' ? 'Replace the waiting unlock request with a lock request.' : 'The command applies after the agent checks in.'} data-testid={`button-queue-lock-${d.id}`}><LockKeyhole size={14} /> Lock</button>
           {d.agentEnrolled && ['Locked', 'Lock Queued'].includes(d.status) ? <button className="text-action" onClick={() => setActionDialog({ device: d, action: 'unlock', message: '' })} disabled={queue.isPending} title={d.status === 'Lock Queued' ? 'Cancel the waiting lock request and queue an unlock.' : 'Queue an unlock for the enrolled agent.'} data-testid={`button-queue-unlock-${d.id}`}><LockKeyhole size={14} /> Unlock</button> : null}
          <button className="text-action" onClick={() => overdueInstallment && setQuickPayment({ device: d, installment: overdueInstallment, method: 'Cash', reference: '' })} disabled={!overdueInstallment || installments.isLoading || installments.isError || recordQuickPayment.isPending || d.status === 'Released'} title={!overdueInstallment ? 'There is no overdue installment balance.' : 'Record the full remaining overdue installment.'} data-testid={`button-pay-unlock-${d.id}`}><CircleDollarSign size={14} /> Pay Installment &amp; Unlock</button>
           {graceUnlockAvailable && <button className="text-action" onClick={() => setActionDialog({ device: d, action: 'grace_unlock', message: '', durationHours: '24' })} disabled={queue.isPending} title="Temporary unlock during the unpaid installment grace period; does not record a payment." data-testid={`button-grace-unlock-${d.id}`}><LockKeyhole size={14} /> Unlock (Grace)</button>}
          <button className="text-action" onClick={() => setActionDialog({ device: d, action: 'release', message: '' })} disabled={!releaseEligible || queue.isPending} title={!d.agentEnrolled ? 'Enroll the device agent first.' : planHasOutstandingBalance(d.id) ? 'Release device controls early; the installment plan remains due.' : 'Release after full payoff.'} data-testid={`button-queue-release-${d.id}`}><ArrowRight size={14} /> Release</button>
        {d.agentEnrolled && d.status !== 'Released' ? <button className="text-action" onClick={() => void generateOfflinePin(d)} disabled={pinLoadingDeviceId === d.id} data-testid={`button-offline-pin-${d.id}`}><KeyRound size={14} /> {pinLoadingDeviceId === d.id ? 'Generating…' : 'Offline PIN'}</button> : null}
         <button className="text-action" onClick={() => revealOfflineReleasePassword(d)} disabled={Boolean(releasePasswordLoadingDeviceId)} data-testid={`button-offline-release-password-${d.id}`}><KeyRound size={14} /> {releasePasswordLoadingDeviceId === d.id ? 'Loading…' : 'Release password'}</button>
         {d.agentEnrolled && !['Released', 'Release Queued', 'Lock Queued', 'Unlock Queued'].includes(d.status) ? <button className="text-action" onClick={() => setActionDialog({ device: d, action: 'siren', message: '' })} disabled={queue.isPending} data-testid={`button-queue-siren-${d.id}`}><Bell size={14} /> Alert</button> : null}
         {!d.agentEnrolled && !d.isReprovisioning && d.status !== 'Active' && d.status !== 'Released' && <button className="text-action" onClick={() => openSetupQr(d)} disabled={generateSetupQr.isPending} data-testid={`button-setup-qr-${d.id}`}><QrCode size={14} /> Setup QR</button>}
         {d.isReprovisioning && d.status === 'Pending' && <span className="device-reenroll-badge" data-testid={`badge-ready-to-re-enroll-${d.id}`}>Ready to Re-Enroll</span>}
         {d.isReprovisioning && d.status === 'Pending' && <button className="text-action" onClick={() => openSetupQr(d)} disabled={generateSetupQr.isPending} data-testid={`button-reprovision-setup-qr-${d.id}`}><QrCode size={14} /> Setup QR</button>}
         {reProvisionEligible && <button className="text-action" onClick={() => setReprovisionDialog(d)} disabled={reprovisionDevice.isPending} title="Create a fresh Setup QR for this existing unpaid plan." data-testid={`button-reprovision-device-${d.id}`}><RefreshCw size={14} /> Re-Provision</button>}
        {!['Released', 'Release Queued'].includes(d.status) && <span className="table-subline release-hint" data-testid={`text-release-eligibility-${d.id}`}>{!d.agentEnrolled ? 'Agent enrollment required' : installments.isLoading ? 'Checking repayment status' : installments.isError ? 'Repayment status unavailable' : planHasOutstandingBalance(d.id) ? 'Early release leaves the plan balance due' : ''}</span>}
         {d.status !== 'Released' && !planIsPaidOff(d.id) && <button className="icon-button" aria-label={`Edit schedule for ${d.model}`} onClick={() => { setScheduleValues({ nextDueDate: d.nextDueDate.slice(0, 10), graceDays: String(d.graceDays) }); setScheduleDevice(d); }} data-testid={`button-schedule-device-${d.id}`}><MoreHorizontal size={18} /></button>}
       </div></td></tr>;
       })}</tbody></table></div><PageControls page={page} pageCount={pageCount} onChange={setPage} numbered /></> : devices.data?.length ? <div className="empty-state"><span className="empty-icon"><Search size={20} /></span><strong>{offlineOnly ? 'No devices are offline for 72+ hours' : 'No matching devices'}</strong><p>{offlineOnly ? 'Devices will appear here when an active financed phone misses check-ins for 72 hours.' : 'Try a different search or status filter.'}</p><Button variant="outline" onClick={() => { setSearch(''); setStatusFilter('all'); setPage(1); if (offlineOnly) setLocation('/devices'); }} data-testid="button-clear-device-filters">Clear filters</Button></div> : <QueryMessage retry={() => void devices.refetch()} />}</Panel>
    {open && <FinancePlanDialog
      customers={customers.data || []}
      onClose={() => setOpen(false)}
      onDeviceCreated={(created) => {
        setSetupQrDialog({
          device: created.device,
          deviceToken: created.enrollmentToken,
          payload: created.provisioningPayload,
          enrollmentEndpoint: created.enrollmentEndpoint,
          loading: false,
          error: created.provisioningPayload ? '' : 'Device created. Save the APK download URL and signing-certificate checksum in Settings, then use Setup QR on this device row.',
        });
        void invalidate();
      }}
    />}
    {scheduleDevice && <Dialog title="Repayment schedule" description={`${scheduleDevice.model} · ${scheduleDevice.customerName}`} onClose={() => setScheduleDevice(null)} testId="dialog-device-schedule"><form onSubmit={saveSchedule} className="form-stack">
      {planIsPaidOff(scheduleDevice.id) && <p className="inline-notice" role="status" data-testid="notice-schedule-plan-paid">All installments are paid — repayment schedule cannot be modified.</p>}
      <Field label="Next due date"><WorkspaceDateInput required disabled={planIsPaidOff(scheduleDevice.id)} value={scheduleValues.nextDueDate} onChange={(value) => setScheduleValues({ ...scheduleValues, nextDueDate: value })} dataTestId="input-update-due-date" /></Field>
      <Field label="Grace days per installment"><input type="number" min="0" max="30" required disabled={planIsPaidOff(scheduleDevice.id)} value={scheduleValues.graceDays} onChange={(e) => setScheduleValues({ ...scheduleValues, graceDays: e.target.value })} data-testid="input-update-grace-days" /></Field>
      <div className="dialog-actions"><Button type="button" variant="quiet" onClick={() => setScheduleDevice(null)} data-testid="button-cancel-schedule">Cancel</Button><Button type="submit" disabled={update.isPending || planIsPaidOff(scheduleDevice.id)} data-testid="button-save-schedule">{update.isPending ? 'Saving…' : 'Save schedule'}</Button></div>
    </form></Dialog>}
    {setupQrDialog && <Dialog
      title="Android device setup QR"
      description={`${setupQrDialog.device.customerName} · ${setupQrDialog.device.model}`}
      onClose={() => setSetupQrDialog(null)}
      testId="dialog-device-setup-qr"
    >
      <div className="device-qr-content">
        <div className="device-qr-code" data-testid="device-setup-qr-code">
          {setupQrDialog.loading
            ? <div className="device-qr-placeholder"><RefreshCw size={20} className="spin" /><span>Preparing a secure setup token…</span></div>
            : setupQrJson
              ? <QRCodeSVG value={setupQrJson} size={360} level="H" includeMargin bgColor="#ffffff" fgColor="#071632" />
              : <div className="device-qr-placeholder"><QrCode size={24} /><span>QR is not available yet</span></div>}
        </div>
        <div className="device-qr-caption">
          <strong>{setupQrJson ? 'Scan during Android device provisioning' : setupQrDialog.loading ? 'Preparing setup information' : 'Setup is not ready'}</strong>
          <span>Use this only while provisioning an authorized shop-financed phone as a Device Owner device.</span>
        </div>
        {setupQrDialog.error && <div className="form-hint" role="alert" data-testid="status-device-setup-qr">{setupQrDialog.error}
          {!setupQrDialog.device.agentEnrolled && setupQrDialog.device.status !== 'Released' && (!workspace.data?.androidAgentApkUrl || !workspace.data?.androidAgentSignatureChecksum) && <div><Link className="device-qr-settings-link" href="/settings" onClick={() => setSetupQrDialog(null)}>Open Android Agent &amp; QR Settings</Link></div>}
        </div>}
        <div className="token-panel device-qr-token-panel">
          <span>SINGLE-USE DEVICE TOKEN</span>
          {setupQrDialog.deviceToken
            ? <code data-testid="text-device-setup-token">{setupQrDialog.deviceToken}</code>
            : <p className="device-qr-muted">A token will appear here when a setup QR is ready.</p>}
          {setupQrDialog.enrollmentEndpoint && <><span>ENROLLMENT ENDPOINT</span><code data-testid="text-device-setup-endpoint">{setupQrDialog.enrollmentEndpoint}</code></>}
          <span>MANUAL / USB PROVISIONING JSON</span>
          {setupQrJson
            ? <textarea className="device-qr-json" readOnly value={setupQrJson} aria-label="Android Enterprise provisioning JSON" data-testid="text-device-provisioning-json" />
            : <p className="device-qr-muted">Save the Android Agent URL and checksum in Settings to create the provisioning JSON.</p>}
        </div>
        {setupQrDialog.deviceToken && <p className="device-qr-expiry">This assigned token does not expire. It can enroll only one phone and is consumed after successful enrollment.</p>}
        <div className="pc-setup-help" data-testid="device-qr-pc-helper"><WebUsbProvisioner />
          
          <p><strong>Setting up from a Windows PC?</strong> Download and extract the helper, then double-click <code>Start-SR-Installment-PC-Helper.cmd</code>. It checks the files and ADB connection only; scan this QR during Android device setup to enroll.</p>
          <div className="pc-setup-actions">
            <a className="button button-outline" href="/SR-Installment-PC-Helper.zip" download>Download Windows PC helper</a>
            <a className="button button-quiet" href="/LockGuardAgent.apk" download>Download APK</a>
          </div>
        </div>
        <div className="dialog-actions device-qr-actions">
          <Button type="button" variant="outline" disabled={!setupQrDialog.deviceToken} onClick={() => copySetupValue(setupQrDialog.deviceToken, 'Device token')} data-testid="button-copy-device-setup-token">Copy device token</Button>
          <Button type="button" variant="outline" disabled={!setupQrJson} onClick={() => copySetupValue(setupQrJson, 'Provisioning JSON')} data-testid="button-copy-device-provisioning-json">Copy JSON</Button>
          <Button type="button" onClick={() => setSetupQrDialog(null)} data-testid="button-close-device-setup-qr">Done</Button>
        </div>
      </div>
    </Dialog>}
    {reprovisionDialog && <Dialog
      title="Re-Provision this device?"
      description={`${reprovisionDialog.customerName} · ${reprovisionDialog.model}`}
      onClose={() => { if (!reprovisionDevice.isPending) setReprovisionDialog(null); }}
      testId="dialog-device-reprovision"
    >
      <div className="form-stack">
        <p className="form-hint">
          {reprovisionDialog.status === 'Active'
            ? 'Reset this device connection and generate a fresh single-use Setup QR code for this existing installment plan?'
            : 'This will issue a fresh, permanent single-use Setup QR for this phone. The existing installment plan, payment history, IMEI, and serial number will remain unchanged. Scan the new QR while provisioning this same phone.'}
        </p>
        <div className="dialog-actions">
          <Button type="button" variant="outline" onClick={() => setReprovisionDialog(null)} disabled={reprovisionDevice.isPending} data-testid="button-cancel-device-reprovision">Cancel</Button>
          <Button type="button" onClick={confirmReprovision} disabled={reprovisionDevice.isPending} data-testid="button-confirm-device-reprovision">
            {reprovisionDevice.isPending ? 'Preparing…' : reprovisionDialog.status === 'Active' ? 'Reset' : 'Re-Provision'}
          </Button>
        </div>
      </div>
    </Dialog>}
    {offlinePin && <Dialog title="Offline recovery PIN" description={`${offlinePin.device.customerName} · ${offlinePin.device.model}`} onClose={() => setOfflinePin(null)} testId="dialog-offline-pin"><div className="token-panel"><span>DEVICE-SPECIFIC PIN</span><code className="offline-pin-code" data-testid="text-offline-pin">{offlinePin.result.pin}</code><p>Share this code privately with the customer. It can be used once on the enrolled phone before {dateTimeLabel(offlinePin.result.expiresAt)}. It only provides a temporary 30-minute offline unlock; the server’s payment status is unchanged.</p></div><div className="dialog-actions"><Button variant="outline" onClick={() => { void navigator.clipboard?.writeText(offlinePin.result.pin); setNotice('Offline recovery PIN copied.'); }} data-testid="button-copy-offline-pin">Copy PIN</Button><Button onClick={() => setOfflinePin(null)} data-testid="button-close-offline-pin">Done</Button></div></Dialog>}
     {releasePasswordDialog && <Dialog
       title="Offline device release password"
       description={`${releasePasswordDialog.device.customerName} · ${releasePasswordDialog.device.model}`}
       onClose={closeOfflineReleasePassword}
       testId="dialog-offline-release-password"
     >
       <div className="token-panel">
         <span>PERMANENT DEVICE-SPECIFIC CREDENTIAL</span>
         <code className="offline-pin-code" data-testid="text-offline-release-password">
           {showReleasePassword ? releasePasswordDialog.password : '•••••••••••'}
         </code>
        <p>This password permanently removes the agreed Device Owner controls on this phone, even without a server connection. If the plan has a remaining balance, that repayment obligation remains unchanged. Keep it separate from the temporary 6-digit Offline PIN.</p>
       </div>
       <div className="dialog-actions">
         <Button variant="outline" onClick={() => setShowReleasePassword((value) => !value)} data-testid="button-toggle-offline-release-password">
           {showReleasePassword ? <EyeOff size={15} /> : <Eye size={15} />}
           {showReleasePassword ? 'Hide' : 'Show'}
         </Button>
         <Button variant="outline" onClick={() => copySetupValue(releasePasswordDialog.password, 'Offline release password')} data-testid="button-copy-offline-release-password">
           <Copy size={15} /> Copy
         </Button>
         <Button onClick={closeOfflineReleasePassword} data-testid="button-close-offline-release-password">Done</Button>
       </div>
     </Dialog>}
    {quickPayment && <Dialog
      title="Pay installment and unlock"
      description={`${quickPayment.device.customerName} · ${quickPayment.device.model}`}
      onClose={() => setQuickPayment(null)}
      testId="dialog-device-quick-payment"
    >
      <div className="device-action-confirm">
        <div className="device-action-icon"><CircleDollarSign size={19} /></div>
        <p>This records the full remaining balance of overdue installment #{quickPayment.installment.installmentNumber} in the payment ledger. If other overdue balances remain, the phone stays locked. Full payoff queues a device release instead of an unlock.</p>
      </div>
      <div className="receipt-line"><span>Installment due</span><strong>{dateLabel(quickPayment.installment.dueDate)}</strong></div>
      <div className="receipt-line"><span>Remaining amount</span><strong>{money(Math.max(0, quickPayment.installment.amount - quickPayment.installment.paidAmount))}</strong></div>
      {!quickPayment.device.agentEnrolled && <p className="form-hint">The payment can be recorded, but this device has no enrolled agent to receive an unlock command.</p>}
      <Field label="Payment method"><select value={quickPayment.method} onChange={(event) => setQuickPayment({ ...quickPayment, method: event.target.value as PaymentInputMethod })} data-testid="select-device-quick-payment-method">{paymentMethods.map((method) => <option key={method} value={method}>{method}</option>)}</select></Field>
      <Field label="Payment reference (optional)"><input value={quickPayment.reference} onChange={(event) => setQuickPayment({ ...quickPayment, reference: event.target.value })} maxLength={120} data-testid="input-device-quick-payment-reference" /></Field>
      <div className="dialog-actions"><Button type="button" variant="outline" onClick={() => setQuickPayment(null)} data-testid="button-cancel-device-quick-payment">Cancel</Button><Button type="button" onClick={submitQuickPayment} disabled={recordQuickPayment.isPending} data-testid="button-confirm-device-quick-payment">{recordQuickPayment.isPending ? 'Recording…' : 'Confirm payment'}</Button></div>
    </Dialog>}
    {actionDialog && <Dialog
      title={actionDialog.action === 'siren'
        ? 'Send payment alert'
        : actionDialog.action === 'grace_unlock'
          ? 'Temporary grace unlock'
          : `${actionDialog.action[0].toUpperCase()}${actionDialog.action.slice(1)} device`}
      description={`${actionDialog.device.customerName} · ${actionDialog.device.model}`}
      onClose={() => setActionDialog(null)}
      testId="dialog-device-action"
    >
      <div className="device-action-confirm">
        <div className={`device-action-icon ${actionDialog.action === 'lock' || actionDialog.action === 'release' ? 'device-action-risk' : ''}`}>
          {actionDialog.action === 'siren' ? <Bell size={19} /> : actionDialog.action === 'release' ? <ArrowRight size={19} /> : <LockKeyhole size={19} />}
        </div>
        <p>{actionDialog.action === 'release'
          ? 'This releases the phone from Device Owner controls. Any unpaid installment balance and payment history remain due. The agent attempts removal after it checks in; some devices may require authorized manual release if Android refuses.'
          : actionDialog.action === 'lock'
            ? 'This queues a lock request. The device changes only after its enrolled agent checks in and confirms.'
            : actionDialog.action === 'unlock'
              ? 'This queues an unlock request. The device changes only after its enrolled agent checks in and confirms.'
              : actionDialog.action === 'grace_unlock'
                ? 'This temporary unlock does not record a payment. It begins when the agent receives the request and expires after the selected duration; if the balance is still overdue, the device locks again.'
                : 'This queues a payment alert for the enrolled agent. It does not change the device lock state.'}</p>
      </div>
      {(actionDialog.action === 'lock' || actionDialog.action === 'siren') && <Field label={actionDialog.action === 'lock' ? 'Optional lock-screen message' : 'Optional alert message'}><textarea rows={3} maxLength={500} value={actionDialog.message} onChange={(event) => setActionDialog({ ...actionDialog, message: event.target.value })} placeholder="Leave blank to use the standard shop message." data-testid="input-device-action-message" /></Field>}
      {actionDialog.action === 'grace_unlock' && <Field label="Temporary unlock duration (hours)" hint="Choose a duration each time, from 1 to 72 hours."><input type="number" min="1" max="72" step="1" required value={actionDialog.durationHours ?? '24'} onChange={(event) => setActionDialog({ ...actionDialog, durationHours: event.target.value })} data-testid="input-device-grace-unlock-hours" /></Field>}
      <div className="dialog-actions"><Button type="button" variant="outline" onClick={() => setActionDialog(null)} data-testid="button-cancel-device-action">Cancel</Button><Button type="button" variant={actionDialog.action === 'lock' || actionDialog.action === 'release' ? 'danger' : 'primary'} onClick={submitDeviceAction} disabled={queue.isPending || (actionDialog.action === 'grace_unlock' && (!Number.isInteger(Number(actionDialog.durationHours)) || Number(actionDialog.durationHours) < 1 || Number(actionDialog.durationHours) > 72))} data-testid="button-confirm-device-action">{queue.isPending ? 'Queueing…' : actionDialog.action === 'grace_unlock' ? 'Queue temporary unlock' : `Queue ${actionDialog.action === 'siren' ? 'alert' : actionDialog.action}`}</Button></div>
    </Dialog>}
  </div>;
}

function InstallmentsPage() {
  const devices = useListDevices();
  const otherPlans = useListOtherItemPlans();
  const installments = useListInstallments(undefined);
  const payments = useListPayments();
  const customers = useListCustomers();
  const record = useRecordPayment();
  const updateSchedule = useUpdateDeviceSchedule();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('active');
  const [sort, setSort] = useState('due');
  const [calendarPeriod, setCalendarPeriod] = useState<'next' | 'month' | 'overdue' | 'all'>('next');
  const [calendarCustomerId, setCalendarCustomerId] = useState('all');
  const [calendarPlanId, setCalendarPlanId] = useState('all');
  const [calendarPage, setCalendarPage] = useState(1);
  const [selectedInstallment, setSelectedInstallment] = useState<Installment | null>(null);
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [selectedOtherPlan, setSelectedOtherPlan] = useState<OtherItemPlan | null>(null);
  const [editingPlan, setEditingPlan] = useState<Device | null>(null);
  const [editingOtherPlan, setEditingOtherPlan] = useState<OtherItemPlan | null>(null);
  const [otherEditForm, setOtherEditForm] = useState({ principal: '', monthlyAmount: '', installmentCount: '', startDate: '', nextDueDate: '', graceDays: '', profitPercent: '', planNotes: '' });
  const [otherEditError, setOtherEditError] = useState('');
  const [otherPlanSaving, setOtherPlanSaving] = useState(false);
  const [editPlanForm, setEditPlanForm] = useState({ principal: '', monthlyAmount: '', installmentCount: '', startDate: '', nextDueDate: '', graceDays: '', profitPercent: '', planNotes: '' });
  const [selectedReceipt, setSelectedReceipt] = useState<PaymentRecord | null>(null);
  const [planDialog, setPlanDialog] = useState(false);
  const [form, setForm] = useState({ amount: '', method: 'Cash', paidAt: todayForWorkspace(), reference: '', notes: '' });
  const [notice, setNotice] = useState('');
  const planRows = useMemo(() => (devices.data || []).map((device) => {
    const schedule = (installments.data || []).filter((item) => item.deviceId === device.id).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
    const paid = schedule.reduce((sum, item) => sum + item.paidAmount, 0);
    const outstanding = schedule.reduce((sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0);
    const next = schedule.find((item) => item.paidAmount + 0.005 < item.amount) || null;
    const hasUnpaidInstallments = schedule.some((item) => item.paidAmount + 0.005 < item.amount);
    const hasOverdueInstallments = schedule.some((item) =>
      item.status === 'Overdue' && item.paidAmount + 0.005 < item.amount
    );
    const filterStatus = !hasUnpaidInstallments ? 'completed'
      : hasOverdueInstallments ? 'overdue'
        : 'active';
    const status = outstanding <= 0 ? (device.status === 'Released' ? 'Released' : 'Completed')
      : schedule.some((item) => item.status === 'Overdue') ? 'Overdue'
        : device.status === 'Pending' ? 'Pending'
          : device.status === 'Grace Period' ? 'Grace Period'
            : /locked/i.test(device.status) ? 'Locked'
              : device.status === 'Released' ? 'Released'
                : 'Active';
    return { device, schedule, paid, outstanding, next, status, filterStatus };
  }), [devices.data, installments.data]);
  const otherInstallmentRows = useMemo(() => {
    const plans = new Map((otherPlans.data || []).map((plan) => [plan.id, plan]));
    return (installments.data || [])
      .filter((item) => item.category === 'Other Item' && item.otherItemPlanId)
      .flatMap((installment) => {
        const plan = plans.get(installment.otherItemPlanId!);
        return plan ? [{ installment, plan }] : [];
      });
  }, [installments.data, otherPlans.data]);
  const otherPlanRows = useMemo(() => (otherPlans.data || []).map((plan) => {
    const schedule = otherInstallmentRows
      .filter((row) => row.plan.id === plan.id)
      .map(({ installment }) => installment)
      .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)) || a.installmentNumber - b.installmentNumber);
    const paid = schedule.reduce((sum, item) => sum + item.paidAmount, 0);
    const outstanding = schedule.reduce((sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0);
    const isUnpaid = (item: Installment) => item.paidAmount + 0.005 < item.amount;
    const next = schedule.find(isUnpaid) || null;
    const status = !schedule.length ? 'No schedule'
      : outstanding <= 0.005 ? 'Completed'
        : schedule.some((item) => item.status === 'Overdue' && isUnpaid(item)) ? 'Overdue'
          : 'Active';
    return { plan, schedule, paid, outstanding, next, status };
  }), [otherPlans.data, otherInstallmentRows]);
  const rows = useMemo(() => {
    const matching = planRows.filter(({ device, filterStatus }) =>
      `${device.customerName} ${device.customerPhone} ${device.model} ${device.imei}`.toLowerCase().includes(search.toLowerCase()) &&
      (filter === 'all' || filterStatus === filter)
    );
    return [...matching].sort((a, b) => sort === 'balance'
      ? b.outstanding - a.outstanding
      : sort === 'newest'
        ? String(b.device.createdAt).localeCompare(String(a.device.createdAt))
      : sort === 'customer'
        ? a.device.customerName.localeCompare(b.device.customerName)
        : String(a.next?.dueDate || '9999').localeCompare(String(b.next?.dueDate || '9999')));
  }, [planRows, search, filter, sort]);
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
  useEffect(() => {
    setPage((currentPage) => Math.min(currentPage, pageCount));
  }, [pageCount]);
  const invalidateFinance = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: getListInstallmentsQueryKey() }),
      qc.invalidateQueries({ queryKey: getListDevicesQueryKey() }),
      qc.invalidateQueries({ queryKey: getListOtherItemPlansQueryKey() }),
      qc.invalidateQueries({ queryKey: getListPaymentsQueryKey() }),
      qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
      qc.invalidateQueries({ queryKey: getGetReportSummaryQueryKey() }),
      qc.invalidateQueries({ queryKey: getListActivityQueryKey() }),
      qc.invalidateQueries({ queryKey: getListCustomersQueryKey() }),
    ]);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedInstallment) return;
    record.mutate({ installmentId: selectedInstallment.id, data: { amount: Number(form.amount), method: form.method as PaymentInputMethod, paidAt: form.paidAt, reference: form.reference.trim() || null, notes: form.notes.trim() } }, {
      onSuccess: async (result) => {
        await invalidateFinance();
        setSelectedInstallment(null); setForm({ amount: '', method: 'Cash', paidAt: todayForWorkspace(), reference: '', notes: '' });
        setNotice(result.releaseQueued ? 'Final payment recorded. A release request is queued for device-agent confirmation.' : result.unlockQueued ? 'Payment recorded. An unlock request is queued for device-agent confirmation.' : result.fullyPaid ? (selectedInstallment.category === 'Mobile Phone' ? 'Final payment recorded. This device is marked released because no agent is enrolled.' : 'Final installment recorded. The other-item plan is fully paid.') : 'Payment recorded.');
      },
      onError: () => setNotice('Payment could not be recorded. No payment was added.'),
    });
  };
  const inputDateValue = (value: string | Date | null | undefined) => value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === 'string' ? value.slice(0, 10) : '';
  const openEditOtherPlan = (plan: OtherItemPlan) => {
    const schedule = (installments.data || []).filter((item) => item.otherItemPlanId === plan.id).sort((a, b) => a.installmentNumber - b.installmentNumber);
    const firstUnpaid = schedule.find((item) => item.paidAmount + 0.005 < item.amount);
    setOtherEditForm({
      principal: String(plan.principal),
      monthlyAmount: String(schedule[0]?.amount ?? Number((plan.principal / Math.max(1, plan.installmentCount)).toFixed(2))),
      installmentCount: String(plan.installmentCount),
      startDate: inputDateValue(plan.startDate),
      nextDueDate: inputDateValue(firstUnpaid?.dueDate ?? plan.nextDueDate ?? plan.startDate),
      graceDays: String(plan.graceDays),
      profitPercent: plan.profitPercent == null ? '' : String(plan.profitPercent),
      planNotes: plan.planNotes || '',
    });
    setOtherEditError('');
    setSelectedOtherPlan(null);
    setEditingOtherPlan(plan);
  };
  const openEditPlan = (device: Device) => {
    const schedule = (installments.data || []).filter((item) => item.deviceId === device.id).sort((a, b) => a.installmentNumber - b.installmentNumber);
    setEditPlanForm({
      principal: String(device.principal),
      monthlyAmount: String(schedule[0]?.amount ?? Number((device.principal / Math.max(1, device.installmentCount)).toFixed(2))),
      installmentCount: String(device.installmentCount),
      startDate: device.startDate.slice(0, 10),
      nextDueDate: (schedule.find((item) => item.paidAmount + 0.005 < item.amount)?.dueDate || device.nextDueDate).slice(0, 10),
      graceDays: String(device.graceDays),
      profitPercent: device.profitPercent == null ? '' : String(device.profitPercent),
      planNotes: device.planNotes || '',
    });
    setEditingPlan(device);
  };
  const editingSchedule = editingPlan
    ? (installments.data || []).filter((item) => item.deviceId === editingPlan.id)
    : [];
  const editHasPaymentHistory = Boolean(editingPlan && (
    (payments.data || []).some((payment) => payment.deviceId === editingPlan.id) ||
    editingSchedule.some((item) => item.paidAmount > 0)
  ));
  const editTermsLocked = editHasPaymentHistory || Boolean(editingPlan && ['Released', 'Release Queued'].includes(editingPlan.status));
  const editingOtherSchedule = editingOtherPlan
    ? (installments.data || []).filter((item) => item.otherItemPlanId === editingOtherPlan.id)
    : [];
  const otherEditHasPaymentHistory = Boolean(editingOtherPlan && (
    (payments.data || []).some((payment) => payment.otherItemPlanId === editingOtherPlan.id && payment.paymentType !== 'Advance') ||
    editingOtherSchedule.some((item) => item.paidAmount > 0)
  ));
  const otherEditTermsLocked = otherEditHasPaymentHistory;
  const otherEditPlanPaidOff = editingOtherSchedule.length > 0 && editingOtherSchedule.every((item) => item.amount - item.paidAmount <= 0.005);
  const savePlanChanges = (event: FormEvent) => {
    event.preventDefault();
    if (!editingPlan) return;
    const monthlyAmount = Number(editPlanForm.monthlyAmount);
    const totalCents = Math.round(Number(editPlanForm.principal) * 100);
    const monthlyCents = Math.round(monthlyAmount * 100);
    const count = Number(editPlanForm.installmentCount);
    if (!editTermsLocked && (count === 1 ? monthlyCents !== totalCents : monthlyCents * (count - 1) >= totalCents)) {
      setNotice('The monthly amount must leave a positive final installment and match the total for a one-installment plan.');
      return;
    }
    const data = {
      nextDueDate: editPlanForm.nextDueDate,
      graceDays: Number(editPlanForm.graceDays),
      profitPercent: editPlanForm.profitPercent.trim() ? Number(editPlanForm.profitPercent) : null,
      planNotes: editPlanForm.planNotes.trim() || null,
      ...(!editTermsLocked ? {
        startDate: editPlanForm.startDate,
        principal: Number(editPlanForm.principal),
        installmentCount: count,
        monthlyAmount,
      } : {}),
    };
    updateSchedule.mutate({
      deviceId: editingPlan.id,
      data,
    }, {
      onSuccess: async () => { await invalidateFinance(); setEditingPlan(null); setNotice('Installment plan changes saved. Recorded payment history was preserved.'); },
      onError: () => setNotice('Plan changes could not be saved. Existing payments or released-device protections may prevent term changes.'),
    });
  };
  const saveOtherPlanChanges = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingOtherPlan) return;
    const principal = Number(otherEditForm.principal);
    const monthlyAmount = Number(otherEditForm.monthlyAmount);
    const totalCents = Math.round(principal * 100);
    const monthlyCents = Math.round(monthlyAmount * 100);
    const installmentCount = Number(otherEditForm.installmentCount);
    if (!otherEditTermsLocked && (!Number.isFinite(principal) || principal <= 0 || !Number.isInteger(installmentCount) || installmentCount < 1 || installmentCount > 60 || !Number.isFinite(monthlyAmount) || monthlyAmount <= 0 || (installmentCount === 1 ? monthlyCents !== totalCents : monthlyCents * (installmentCount - 1) >= totalCents))) {
      setOtherEditError('The monthly amount must leave a positive final installment and match the total for a one-installment plan.');
      return;
    }
    if (!otherEditTermsLocked && otherEditForm.startDate && otherEditForm.nextDueDate < otherEditForm.startDate) {
      setOtherEditError('The next due date must be on or after the plan start date.');
      return;
    }
    const profitPercent = otherEditForm.profitPercent.trim() ? Number(otherEditForm.profitPercent) : null;
    if (profitPercent !== null && (!Number.isFinite(profitPercent) || profitPercent < 0 || profitPercent > 1000)) {
      setOtherEditError('Enter a markup from 0 to 1000, or leave it blank to clear the markup.');
      return;
    }
    const data = {
      nextDueDate: otherEditForm.nextDueDate,
      graceDays: Number(otherEditForm.graceDays),
      profitPercent,
      planNotes: otherEditForm.planNotes.trim() || null,
      ...(!otherEditTermsLocked ? { startDate: otherEditForm.startDate, principal, installmentCount, monthlyAmount } : {}),
    };
    setOtherPlanSaving(true);
    setOtherEditError('');
    try {
      const response = await fetch('/api/other-item-plans/' + encodeURIComponent(editingOtherPlan.id), {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const errorBody = await response.json().catch(() => null) as { error?: unknown } | null;
        throw new Error(typeof errorBody?.error === 'string' ? errorBody.error : 'Other-item plan could not be saved. Refresh and try again.');
      }
      await invalidateFinance();
      setEditingOtherPlan(null);
      setNotice('Other-item plan changes saved. Recorded payment history was preserved.');
    } catch (error) {
      setOtherEditError(error instanceof Error ? error.message : 'Other-item plan could not be saved. Refresh and try again.');
    } finally {
      setOtherPlanSaving(false);
    }
  };
  const openPayment = (installment: Installment) => {
    setSelectedDevice(null);
    setSelectedOtherPlan(null);
    setSelectedInstallment(installment);
    setForm({ amount: String(Math.max(0, installment.amount - installment.paidAmount)), method: 'Cash', paidAt: todayForWorkspace(), reference: '', notes: '' });
  };
  const totalPlans = planRows.length;
  const otherPlanPaid = otherInstallmentRows.reduce((sum, row) => sum + row.installment.paidAmount, 0);
  const otherPlanOutstanding = otherInstallmentRows.reduce((sum, row) => sum + Math.max(0, row.installment.amount - row.installment.paidAmount), 0);
  const totalFinanced = planRows.reduce((sum, plan) => sum + plan.device.principal, 0) + (otherPlans.data || []).reduce((sum, plan) => sum + plan.principal, 0);
  const totalCollected = planRows.reduce((sum, plan) => sum + plan.paid, 0) + otherPlanPaid;
  const totalOutstanding = planRows.reduce((sum, plan) => sum + plan.outstanding, 0) + otherPlanOutstanding;
  const calendarRows = useMemo(() => {
    const deviceRows = planRows.flatMap(({ device, schedule, status }) => {
      if (status === 'Completed' || status === 'Released' || device.status === 'Released') return [];
      return schedule
        .filter((installment) => installment.paidAmount + 0.005 < installment.amount)
        .map((installment) => ({
          installment,
          planId: device.id,
          customerId: device.customerId,
          customerName: device.customerName,
          customerPhone: device.customerPhone,
          planLabel: device.model,
          category: 'Mobile Phone' as const,
        }));
    });
    const otherRows = otherInstallmentRows.map(({ installment, plan }) => ({
      installment,
      planId: plan.id,
      customerId: plan.customerId,
      customerName: plan.customerName,
      customerPhone: plan.customerPhone,
      planLabel: plan.itemDescription,
      category: 'Other Item' as const,
    })).filter(({ installment }) => installment.paidAmount + 0.005 < installment.amount);
    return [...deviceRows, ...otherRows].sort((a, b) =>
      String(a.installment.dueDate).localeCompare(String(b.installment.dueDate)) ||
      a.customerName.localeCompare(b.customerName) ||
      a.installment.installmentNumber - b.installment.installmentNumber
    );
  }, [planRows, otherInstallmentRows]);
  const calendarCustomers = useMemo(() => [...new Map(calendarRows.map((row) => [row.customerId, row.customerName])).entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name)), [calendarRows]);
  const calendarPlans = useMemo(() => [...new Map(calendarRows.map((row) => [row.planId, row])).values()]
    .sort((a, b) => a.customerName.localeCompare(b.customerName) || a.planLabel.localeCompare(b.planLabel)), [calendarRows]);
  const calendarFilteredRows = useMemo(() => {
    let matching = calendarRows;
    if (calendarPeriod === 'next') {
      const seenPlans = new Set<string>();
      matching = matching.filter((row) => {
        if (seenPlans.has(row.planId)) return false;
        seenPlans.add(row.planId);
        return true;
      });
    } else if (calendarPeriod === 'month') {
      const currentMonth = todayForWorkspace().slice(0, 7);
      matching = matching.filter((row) => row.installment.dueDate.slice(0, 7) === currentMonth);
    } else if (calendarPeriod === 'overdue') {
      const today = todayForWorkspace();
      matching = matching.filter((row) => row.installment.dueDate < today);
    }
    return matching.filter((row) =>
      (calendarCustomerId === 'all' || row.customerId === calendarCustomerId) &&
      (calendarPlanId === 'all' || row.planId === calendarPlanId)
    );
  }, [calendarRows, calendarPeriod, calendarCustomerId, calendarPlanId]);
  const calendarPageSize = 20;
  const calendarPageCount = Math.max(1, Math.ceil(calendarFilteredRows.length / calendarPageSize));
  const calendarPageRows = calendarFilteredRows.slice((calendarPage - 1) * calendarPageSize, calendarPage * calendarPageSize);
  useEffect(() => {
    setCalendarPage((currentPage) => Math.min(currentPage, calendarPageCount));
  }, [calendarPageCount]);
  return <div className="enter">
    <PageTitle eyebrow="REPAYMENT MANAGEMENT" title="Installment portfolio" detail="Search financed plans, track payment progress, and manage each repayment schedule." action={<Button onClick={() => setPlanDialog(true)} disabled={!customers.data?.length} data-testid="button-add-installment-plan"><Plus size={16} /> Create plan</Button>} />
    {notice && <div className="inline-notice" role="status" data-testid="status-payment-feedback">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss" data-testid="button-dismiss-payment-feedback"><X size={15} /></button></div>}
    <div className="finance-summary-grid">
      <Panel className="finance-summary-card"><span>Total installment plans</span><strong>{devices.isLoading || otherPlans.isLoading ? '—' : totalPlans + (otherPlans.data?.length || 0)}</strong><small>Phones and other financed items</small></Panel>
      <Panel className="finance-summary-card"><span>Total financed</span><strong>{money(totalFinanced)}</strong><small>Across all portfolio plans</small></Panel>
      <Panel className="finance-summary-card"><span>Collected Installments</span><strong>{money(totalCollected)}</strong><small>All-time installments collected (excludes Advance)</small></Panel>
      <Panel className="finance-summary-card"><span>Outstanding balance</span><strong>{money(totalOutstanding)}</strong><small>Still due from customers</small></Panel>
    </div>
    <Panel className="data-panel"><div className="table-toolbar"><div className="table-heading"><h2>Installment portfolio</h2><span className="count-chip">{rows.length} plans</span></div><div className="toolbar-controls portfolio-controls">
      <label className="searchbox"><Search size={16} /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search customer, product or IMEI" aria-label="Search installment plans" data-testid="input-search-installments" /></label>
      <label className="select-filter"><span className="sr-only">Filter plans by status</span><select value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1); }} data-testid="select-installment-filter"><option value="active">Active</option><option value="completed">Completed</option><option value="overdue">Overdue</option><option value="all">All statuses</option></select><ChevronDown size={14} /></label>
      <label className="select-filter"><span className="sr-only">Sort plans</span><select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }} data-testid="select-installment-sort"><option value="due">Sort: next due</option><option value="balance">Sort: highest balance</option><option value="newest">Sort: newest</option></select><ChevronDown size={14} /></label>
      <Button variant="outline" type="button" onClick={() => downloadCsv('sr-installment-installments.csv', ['No.', 'Customer', 'Phone', 'Product', 'IMEI', 'Original price', 'Advance received', 'Financed amount', 'Paid', 'Remaining', 'Installments', 'Next due', 'Markup on financed amount', 'Status'], rows.map(({ device, schedule, paid, outstanding, next, status }, index) => [index + 1, device.customerName, device.customerPhone, device.model, device.imei, device.originalPrice, device.advanceAmount, device.principal, paid, outstanding, schedule.length, next?.dueDate || '', device.profitPercent == null ? 'Not set · 0% assumed' : `${device.profitPercent}%`, status]))}><Download size={15} /> Export CSV</Button>
    </div></div>
      {devices.isLoading || installments.isLoading ? <LoadingPanel /> : devices.isError ? <QueryMessage error retry={() => void devices.refetch()} /> : installments.isError ? <QueryMessage error retry={() => void installments.refetch()} /> : rows.length ? <>
        <div className="table-scroll installment-table"><table><thead><tr><th>No.</th><th>Plan / customer</th><th>Plan value</th><th>Paid</th><th>Remaining</th><th>Monthly</th><th>Next due</th><th>Progress</th><th>Status</th><th>Actions</th></tr></thead><tbody>{pageRows.map(({ device, schedule, paid, outstanding, next, status }, index) => {
          const progress = device.principal > 0 ? Math.min(100, Math.round((paid / device.principal) * 100)) : 0;
          return <tr key={device.id} data-testid={`row-installment-plan-${device.id}`}>
            <td>{(page - 1) * pageSize + index + 1}</td>
            <td><div className="person-cell"><span className="person-initials">{device.customerName.slice(0, 1).toUpperCase()}</span><div><strong>{device.customerName}</strong><span className="table-subline">{device.customerPhone} · {device.id.slice(0, 8)}</span></div></div></td>
            <td><strong>{money(device.principal)}</strong><span className="table-subline">{device.model} · {schedule.length} installments</span><span className="table-subline">Original {money(device.originalPrice)} · Advance {money(device.advanceAmount)}</span></td><td>{money(paid)}</td><td><strong>{money(outstanding)}</strong></td><td>{schedule[0] ? money(schedule[0].amount) : '—'}</td><td>{next ? dateLabel(next.dueDate) : <span className="muted">Complete</span>}</td>
            <td><div className="progress-cell"><div className="progress-track"><span style={{ width: `${progress}%` }} /></div><small>{progress}%</small></div></td>
            <td><span className={statusClass(status)}>{status}</span></td>
            <td><div className="row-actions plan-actions"><button className="text-action" type="button" onClick={() => setSelectedDevice(device)}><Eye size={14} /> Details</button><button className="text-action" type="button" onClick={() => openEditPlan(device)}><Pencil size={14} /> Edit</button>{next && <button className="text-action" type="button" onClick={() => openPayment(next)}><CircleDollarSign size={14} /> Pay</button>}</div></td>
          </tr>;
        })}</tbody></table></div>
        <PageControls page={page} pageCount={pageCount} onChange={setPage} numbered />
      </> : <div className="empty-state"><span className="empty-icon"><Search size={20} /></span><strong>No matching installment plans</strong><p>Try another search or status filter, or create a finance plan.</p><Button variant="outline" onClick={() => { setSearch(''); setFilter('all'); }}>Clear filters</Button></div>}
    </Panel>
    <Panel className="data-panel other-item-ledger-panel">
      <div className="table-toolbar"><div className="table-heading"><h2>Other item plans</h2><span className="count-chip">{otherPlanRows.length}</span></div><span className="ledger-section-note">One row per financed item · not shown in Devices</span></div>
      {otherPlans.isLoading || installments.isLoading ? <LoadingPanel /> : otherPlans.isError ? <QueryMessage error retry={() => void otherPlans.refetch()} /> : installments.isError ? <QueryMessage error retry={() => void installments.refetch()} /> : otherPlanRows.length ? <div className="table-scroll installment-table"><table><thead><tr><th>No.</th><th>Plan / customer</th><th>Plan value</th><th>Paid</th><th>Remaining</th><th>Monthly</th><th>Next due</th><th>Progress</th><th>Status</th><th>Actions</th></tr></thead><tbody>{otherPlanRows.map(({ plan, schedule, paid, outstanding, next, status }, index) => {
        const progress = plan.principal > 0 ? Math.min(100, Math.round((paid / plan.principal) * 100)) : 0;
        return <tr key={plan.id} data-testid={`row-other-item-plan-${plan.id}`}>
          <td>{index + 1}</td>
          <td><div className="person-cell"><span className="person-initials">{plan.customerName.slice(0, 1).toUpperCase()}</span><div><strong>{plan.customerName}</strong><span className="table-subline">{plan.customerPhone} · {plan.id.slice(0, 8)}</span></div></div></td>
          <td><strong>{money(plan.principal)}</strong><span className="table-subline">{plan.itemDescription} · {plan.installmentCount} installments</span><span className="table-subline">Original {money(plan.originalPrice)} · Advance {money(plan.advanceAmount)}</span>{plan.serialNumber && <span className="table-subline">Serial {plan.serialNumber}</span>}</td>
          <td>{money(paid)}</td><td><strong>{money(outstanding)}</strong></td><td>{schedule[0] ? money(schedule[0].amount) : '—'}</td><td>{next ? dateLabel(next.dueDate) : <span className="muted">{schedule.length ? 'Complete' : '—'}</span>}</td>
          <td><div className="progress-cell"><div className="progress-track"><span style={{ width: `${progress}%` }} /></div><small>{progress}%</small></div></td>
          <td><span className={statusClass(status)}>{status}</span></td>
          <td><div className="row-actions plan-actions"><button className="text-action" type="button" onClick={() => setSelectedOtherPlan(plan)} data-testid={'button-details-other-item-plan-' + plan.id}><Eye size={14} /> Details</button><button className="text-action" type="button" onClick={() => openEditOtherPlan(plan)} data-testid={'button-edit-other-item-plan-' + plan.id}><Pencil size={14} /> Edit</button>{next && <button className="text-action" type="button" onClick={() => openPayment(next)} data-testid={'button-pay-other-item-plan-' + plan.id}><CircleDollarSign size={14} /> Pay</button>}</div></td>
        </tr>;
      })}</tbody></table></div> : <div className="empty-state compact-empty"><strong>No other-item plans yet</strong><p>Create a plan and choose Other Item to list it here.</p></div>}
    </Panel>
    <Panel className="installment-schedule-panel" testId="panel-upcoming-installments">
      <div className="section-head"><div><div className="eyebrow">REPAYMENT CALENDAR</div><h2>Upcoming &amp; overdue schedule</h2></div><span className="count-chip">{calendarFilteredRows.length} installments</span></div>
      <div className="repayment-calendar-toolbar">
        <div className="calendar-period-tabs" role="group" aria-label="Repayment calendar period">
          {([
            ['next', 'Next Due per Plan (Default)'],
            ['month', 'This Month'],
            ['overdue', 'Overdue Only'],
            ['all', 'All Scheduled'],
          ] as const).map(([period, label]) => <button key={period} className={`calendar-period-tab ${calendarPeriod === period ? 'is-active' : ''}`} type="button" aria-pressed={calendarPeriod === period} onClick={() => { setCalendarPeriod(period); setCalendarPage(1); }} data-testid={`button-calendar-period-${period}`}>{label}</button>)}
        </div>
        <div className="calendar-filter-controls">
          <label className="select-filter"><span className="sr-only">Filter repayment calendar by customer</span><select value={calendarCustomerId} onChange={(event) => { setCalendarCustomerId(event.target.value); setCalendarPage(1); }} data-testid="select-calendar-customer"><option value="all">By Customer · All</option>{calendarCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select><ChevronDown size={14} /></label>
          <label className="select-filter"><span className="sr-only">Filter repayment calendar by plan</span><select value={calendarPlanId} onChange={(event) => { setCalendarPlanId(event.target.value); setCalendarPage(1); }} data-testid="select-calendar-plan"><option value="all">By Plan · All</option>{calendarPlans.map((plan) => <option key={plan.planId} value={plan.planId}>{plan.customerName} · {plan.planLabel}</option>)}</select><ChevronDown size={14} /></label>
        </div>
      </div>
      {devices.isLoading || otherPlans.isLoading || installments.isLoading ? <div className="skeleton-stack"><div className="skeleton wide" /><div className="skeleton" /></div>
        : devices.isError ? <QueryMessage error retry={() => void devices.refetch()} />
          : otherPlans.isError ? <QueryMessage error retry={() => void otherPlans.refetch()} />
            : installments.isError ? <QueryMessage error retry={() => void installments.refetch()} />
              : calendarPageRows.length ? <>
                <div className="installment-schedule-list">{calendarPageRows.map(({ customerName, customerPhone, planLabel, category, installment }) => <div className="installment-schedule-row" key={installment.id} data-testid={`row-calendar-installment-${installment.id}`}>
                  <div><strong>{customerName} · {planLabel}</strong><span>{customerPhone} · {category} · Installment #{installment.installmentNumber} · Due {dateLabel(installment.dueDate)}</span></div>
                  <div className="installment-schedule-actions"><div className="installment-payment-breakdown"><span><small>Installment</small><strong>{money(installment.amount)}</strong></span><span><small>Paid</small><strong>{money(installment.paidAmount)}</strong></span><span><small>Remaining</small><strong>{money(Math.max(0, installment.amount - installment.paidAmount))}</strong></span></div><span className={statusClass(installment.status)}>{installment.status}</span><button className="text-action" type="button" onClick={() => openPayment(installment)} data-testid={`button-pay-calendar-${installment.id}`}><CircleDollarSign size={14} /> Pay</button></div>
                </div>)}</div>
                <PageControls page={calendarPage} pageCount={calendarPageCount} onChange={setCalendarPage} numbered />
              </> : <div className="empty-state compact-empty"><strong>{calendarPeriod === 'overdue' ? 'No overdue installments' : 'No installments match these filters'}</strong><p>{calendarPeriod === 'next' ? 'Each unpaid plan’s next scheduled installment appears here.' : 'Try a different period, customer, or plan filter.'}</p></div>}
    </Panel>
    {selectedDevice && (() => {
      const schedule = (installments.data || []).filter((item) => item.deviceId === selectedDevice.id).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
      const devicePayments = (payments.data || []).filter((payment) => payment.deviceId === selectedDevice.id);
      const paid = schedule.reduce((sum, item) => sum + item.paidAmount, 0);
      const outstanding = schedule.reduce((sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0);
      return <Dialog title="Installment plan details" description={`${selectedDevice.customerName} · ${selectedDevice.model}`} onClose={() => setSelectedDevice(null)} testId="dialog-installment-plan-details">
        <div className="customer-detail-grid">
          {[['Customer', selectedDevice.customerName], ['Phone', selectedDevice.customerPhone], ['IMEI', selectedDevice.imei], ['Start date', dateLabel(selectedDevice.startDate)], ['First / next due', dateLabel(selectedDevice.nextDueDate)], ['Installment count', String(selectedDevice.installmentCount)], ['Original price', money(selectedDevice.originalPrice)], ['Advance received', money(selectedDevice.advanceAmount)], ['Financed amount', money(selectedDevice.principal)], ['Installments paid', money(paid)], ['Outstanding', money(outstanding)], ['Profit markup on financed amount', selectedDevice.profitPercent == null ? 'Not set · 0% assumed' : `${selectedDevice.profitPercent}%`], ['Device status', selectedDevice.status], ['Plan notes', selectedDevice.planNotes || 'No notes']].map(([label, value]) => <div className="customer-detail-tile" key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </div>
        <div className="profile-section-head"><div><h3>Repayment schedule</h3><p>Payment actions update saved balances and eligible device commands.</p></div></div>
        <div className="table-scroll customer-subtable"><table><thead><tr><th>No.</th><th>Due date</th><th>Amount</th><th>Paid</th><th>Remaining</th><th>Status</th><th>Action</th></tr></thead><tbody>{schedule.map((item) => <tr key={item.id}><td>#{String(item.installmentNumber).padStart(2, '0')}</td><td>{dateLabel(item.dueDate)}</td><td>{money(item.amount)}</td><td>{money(item.paidAmount)}</td><td>{money(Math.max(0, item.amount - item.paidAmount))}</td><td><span className={statusClass(item.status)}>{item.status}</span></td><td>{item.status !== 'Paid' && <button className="text-action" type="button" onClick={() => openPayment(item)}><CircleDollarSign size={14} /> Pay</button>}</td></tr>)}</tbody></table></div>
        <div className="customer-payment-history installment-history"><strong><History size={14} /> Payment history</strong>{devicePayments.length ? devicePayments.slice(0, 15).map((payment) => <div key={payment.id}><span>{payment.paymentType === 'Advance' ? 'Advance received · ' : ''}{dateTimeLabel(payment.paidAt)} · {payment.method}{payment.reference ? ` · ${payment.reference}` : ''}</span><b>{money(payment.amount)}</b><em className={payment.voidedAt ? 'payment-voided' : ''}>{payment.voidedAt ? 'Voided' : 'Recorded'}</em><button className="text-action" type="button" onClick={() => { setSelectedDevice(null); setSelectedReceipt(payment); }}>Receipt</button></div>) : <small>No payment records for this plan yet.</small>}</div>
        {payments.isError && <p className="form-error" role="alert">Payment history could not be loaded.</p>}
        <div className="dialog-actions"><Button type="button" variant="outline" onClick={() => { setSelectedDevice(null); openEditPlan(selectedDevice); }}><Pencil size={14} /> Edit plan</Button><Button type="button" onClick={() => setSelectedDevice(null)}>Close</Button></div>
      </Dialog>;
    })()}
    {selectedOtherPlan && (() => {
      const schedule = (installments.data || []).filter((item) => item.otherItemPlanId === selectedOtherPlan.id).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)) || a.installmentNumber - b.installmentNumber);
      const planPayments = (payments.data || []).filter((payment) => payment.otherItemPlanId === selectedOtherPlan.id);
      const paid = schedule.reduce((sum, item) => sum + item.paidAmount, 0);
      const outstanding = schedule.reduce((sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0);
      return <Dialog title="Other-item plan details" description={selectedOtherPlan.customerName + ' · ' + selectedOtherPlan.itemDescription} onClose={() => setSelectedOtherPlan(null)} testId="dialog-other-item-plan-details">
        <div className="customer-detail-grid">
          {[['Customer', selectedOtherPlan.customerName], ['Phone', selectedOtherPlan.customerPhone], ['Item', selectedOtherPlan.itemDescription], ['Serial number', selectedOtherPlan.serialNumber || 'Not provided'], ['Start date', dateLabel(selectedOtherPlan.startDate)], ['Next due', dateLabel(selectedOtherPlan.nextDueDate)], ['Installments', String(selectedOtherPlan.installmentCount)], ['Original price', money(selectedOtherPlan.originalPrice)], ['Advance received', money(selectedOtherPlan.advanceAmount)], ['Financed amount', money(selectedOtherPlan.principal)], ['Installments paid', money(paid)], ['Remaining balance', money(outstanding)], ['Profit markup', selectedOtherPlan.profitPercent == null ? 'Not set · 0% assumed' : String(selectedOtherPlan.profitPercent) + '%'], ['Grace days', String(selectedOtherPlan.graceDays)], ['Plan notes', selectedOtherPlan.planNotes || 'No notes']].map(([label, value]) => <div className="customer-detail-tile" key={label}><span>{label}</span><strong>{value}</strong></div>)}
        </div>
        <div className="profile-section-head"><div><h3>Repayment schedule</h3><p>Each row shows the scheduled amount, paid amount, and balance remaining on that installment.</p></div></div>
        {schedule.length ? <div className="table-scroll customer-subtable"><table><thead><tr><th>No.</th><th>Due date</th><th>Installment</th><th>Paid</th><th>Remaining</th><th>Status</th><th>Action</th></tr></thead><tbody>{schedule.map((item) => <tr key={item.id} data-testid={'row-other-installment-detail-' + item.id}><td>#{String(item.installmentNumber).padStart(2, '0')}</td><td>{dateLabel(item.dueDate)}</td><td>{money(item.amount)}</td><td>{money(item.paidAmount)}</td><td><strong>{money(Math.max(0, item.amount - item.paidAmount))}</strong></td><td><span className={statusClass(item.status)}>{item.status}</span></td><td>{item.paidAmount + 0.005 < item.amount && <button className="text-action" type="button" onClick={() => openPayment(item)}><CircleDollarSign size={14} /> Pay</button>}</td></tr>)}</tbody></table></div> : <div className="empty-state compact-empty"><strong>No installment schedule</strong><p>This item does not have scheduled installments yet.</p></div>}
        <div className="customer-payment-history installment-history"><strong><History size={14} /> Payment history</strong>{planPayments.length ? planPayments.slice(0, 15).map((payment) => <div key={payment.id}><span>{payment.paymentType === 'Advance' ? 'Advance received · ' : ''}{dateTimeLabel(payment.paidAt)} · {payment.method}{payment.reference ? ' · ' + payment.reference : ''}</span><b>{money(payment.amount)}</b><em className={payment.voidedAt ? 'payment-voided' : ''}>{payment.voidedAt ? 'Voided' : 'Recorded'}</em><button className="text-action" type="button" onClick={() => { setSelectedOtherPlan(null); setSelectedReceipt(payment); }}>Receipt</button></div>) : <small>No payment records for this plan yet.</small>}</div>
        {payments.isError && <p className="form-error" role="alert">Payment history could not be loaded.</p>}
        <div className="dialog-actions"><Button type="button" variant="outline" onClick={() => openEditOtherPlan(selectedOtherPlan)}><Pencil size={14} /> Edit plan</Button><Button type="button" onClick={() => setSelectedOtherPlan(null)}>Close</Button></div>
      </Dialog>;
    })()}
    {editingPlan && <Dialog title="Edit installment plan" description={`${editingPlan.customerName} · ${editingPlan.model}`} onClose={() => setEditingPlan(null)} testId="dialog-edit-installment-plan">
      <form onSubmit={savePlanChanges} className="form-stack form-grid">
        {editTermsLocked && <p className="form-hint form-full">A payment is already recorded or this device is released. Start date, plan amount, and term are locked so saved payment history cannot be changed. Due dates, grace days, markup, and notes remain editable.</p>}
        <Field label="Total plan amount"><input type="number" min="0.01" step="0.01" required disabled={editTermsLocked} value={editPlanForm.principal} onChange={(event) => setEditPlanForm({ ...editPlanForm, principal: event.target.value })} /></Field>
        <Field label="Monthly installment" hint="The final installment is adjusted to match the total."><input type="number" min="0.01" step="0.01" required disabled={editTermsLocked} value={editPlanForm.monthlyAmount} onChange={(event) => setEditPlanForm({ ...editPlanForm, monthlyAmount: event.target.value })} /></Field>
        <Field label="Number of installments"><input type="number" min="1" max="60" step="1" required disabled={editTermsLocked} value={editPlanForm.installmentCount} onChange={(event) => setEditPlanForm({ ...editPlanForm, installmentCount: event.target.value })} /></Field>
        <Field label="Plan start date"><WorkspaceDateInput required disabled={editTermsLocked} value={editPlanForm.startDate} onChange={(value) => setEditPlanForm({ ...editPlanForm, startDate: value })} /></Field>
        <Field label="Next due date"><WorkspaceDateInput required value={editPlanForm.nextDueDate} onChange={(value) => setEditPlanForm({ ...editPlanForm, nextDueDate: value })} /></Field>
        <Field label="Grace period per installment (days)"><input type="number" min="0" max="30" required value={editPlanForm.graceDays} onChange={(event) => setEditPlanForm({ ...editPlanForm, graceDays: event.target.value })} /></Field>
        <Field label="Profit markup (%)" hint="Leave blank if the purchase cost markup is unknown."><input type="number" min="0" max="1000" step="0.01" value={editPlanForm.profitPercent} onChange={(event) => setEditPlanForm({ ...editPlanForm, profitPercent: event.target.value })} /></Field>
        <Field label="Plan notes"><textarea rows={3} maxLength={2000} value={editPlanForm.planNotes} onChange={(event) => setEditPlanForm({ ...editPlanForm, planNotes: event.target.value })} /></Field>
        {updateSchedule.isError && <p className="form-error form-full" role="alert">Plan changes were not saved. Check the schedule values and make sure the plan has no recorded payments before changing its amount or term.</p>}
        <div className="form-full dialog-actions"><Button type="button" variant="quiet" onClick={() => setEditingPlan(null)}>Cancel</Button><Button type="submit" disabled={updateSchedule.isPending}>{updateSchedule.isPending ? 'Saving…' : 'Save changes'}</Button></div>
      </form>
    </Dialog>}
    {planDialog && <FinancePlanDialog customers={customers.data || []} onClose={() => setPlanDialog(false)} />}
    {editingOtherPlan && <Dialog title="Edit other-item plan" description={editingOtherPlan.customerName + ' · ' + editingOtherPlan.itemDescription} onClose={() => { setEditingOtherPlan(null); setOtherEditError(''); }} testId="dialog-edit-other-item-plan">
      <form onSubmit={saveOtherPlanChanges} className="form-stack form-grid">
        {otherEditTermsLocked && <p className="form-hint form-full">A payment has been recorded. Plan amount, start date, and installment count are locked so saved payment history stays unchanged. The next due date, grace days, markup, and notes can still be edited.</p>}
        {otherEditPlanPaidOff && <p className="inline-notice form-full" role="status">All installments are paid. Only the plan markup and notes can be changed.</p>}
        <Field label="Total financed amount"><input type="number" min="0.01" step="0.01" required disabled={otherEditTermsLocked} value={otherEditForm.principal} onChange={(event) => setOtherEditForm({ ...otherEditForm, principal: event.target.value })} /></Field>
        <Field label="Monthly installment" hint="The final installment is adjusted to match the total."><input type="number" min="0.01" step="0.01" required disabled={otherEditTermsLocked} value={otherEditForm.monthlyAmount} onChange={(event) => setOtherEditForm({ ...otherEditForm, monthlyAmount: event.target.value })} /></Field>
        <Field label="Number of installments"><input type="number" min="1" max="60" step="1" required disabled={otherEditTermsLocked} value={otherEditForm.installmentCount} onChange={(event) => setOtherEditForm({ ...otherEditForm, installmentCount: event.target.value })} /></Field>
        <Field label="Plan start date"><WorkspaceDateInput required disabled={otherEditTermsLocked} value={otherEditForm.startDate} onChange={(value) => setOtherEditForm({ ...otherEditForm, startDate: value })} /></Field>
        <Field label="Next due date"><WorkspaceDateInput required disabled={otherEditPlanPaidOff} value={otherEditForm.nextDueDate} onChange={(value) => setOtherEditForm({ ...otherEditForm, nextDueDate: value })} /></Field>
        <Field label="Grace period per installment (days)"><input type="number" min="0" max="30" step="1" required disabled={otherEditPlanPaidOff} value={otherEditForm.graceDays} onChange={(event) => setOtherEditForm({ ...otherEditForm, graceDays: event.target.value })} /></Field>
        <Field label="Profit markup (%)" hint="Leave blank if the purchase cost markup is unknown."><input type="number" min="0" max="1000" step="0.01" value={otherEditForm.profitPercent} onChange={(event) => setOtherEditForm({ ...otherEditForm, profitPercent: event.target.value })} /></Field>
        <Field label="Plan notes"><textarea rows={3} maxLength={2000} value={otherEditForm.planNotes} onChange={(event) => setOtherEditForm({ ...otherEditForm, planNotes: event.target.value })} /></Field>
        {otherEditError && <p className="form-error form-full" role="alert">{otherEditError}</p>}
        <div className="form-full dialog-actions"><Button type="button" variant="quiet" onClick={() => { setEditingOtherPlan(null); setOtherEditError(''); }}>Cancel</Button><Button type="submit" disabled={otherPlanSaving}>{otherPlanSaving ? 'Saving…' : 'Save changes'}</Button></div>
      </form>
    </Dialog>}

    {selectedInstallment && <Dialog title="Record a payment" description={`${selectedInstallment.customerName} · installment ${selectedInstallment.installmentNumber} · balance ${money(Math.max(0, selectedInstallment.amount - selectedInstallment.paidAmount))}`} onClose={() => setSelectedInstallment(null)} testId="dialog-record-payment"><form onSubmit={submit} className="form-stack">
      <Field label="Payment amount (Rs)"><input required type="number" min="0.01" max={Math.max(0, selectedInstallment.amount - selectedInstallment.paidAmount)} step="0.01" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} data-testid="input-payment-amount" /></Field>
      <Field label="Payment date"><WorkspaceDateInput required value={form.paidAt} onChange={(value) => setForm({ ...form, paidAt: value })} /></Field>
      <Field label="Payment method"><select value={form.method} onChange={(event) => setForm({ ...form, method: event.target.value })} data-testid="select-payment-method">{paymentMethods.map((method) => <option key={method}>{method}</option>)}</select></Field>
      <Field label="Reference" hint="Optional transaction or receipt reference."><input maxLength={120} value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} data-testid="input-payment-reference" /></Field>
      <Field label="Payment notes"><textarea maxLength={1000} rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      {record.isError && <p className="form-error" role="alert">Payment failed. Please try again.</p>}
      <div className="dialog-actions"><Button type="button" variant="quiet" onClick={() => setSelectedInstallment(null)} data-testid="button-cancel-payment">Cancel</Button><Button type="submit" disabled={record.isPending} data-testid="button-submit-payment">{record.isPending ? 'Recording…' : 'Record payment'}</Button></div>
    </form></Dialog>}
    {selectedReceipt && <PaymentReceiptDialog payment={selectedReceipt} onClose={() => setSelectedReceipt(null)} />}
  </div>;
}

function PaymentsPage() {
  const payments = useListPayments();
  const customers = useListCustomers();
  const installments = useListInstallments(undefined);
  const record = useRecordPayment();
  const update = useUpdatePayment();
  const voidPayment = useVoidPayment();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [selected, setSelected] = useState<PaymentRecord | null>(null);
  const [receipt, setReceipt] = useState<PaymentRecord | null>(null);
  const [recordOpen, setRecordOpen] = useState(false);
  const [recordForm, setRecordForm] = useState({ customerId: '', installmentId: '', amount: '', paidAt: todayForWorkspace(), method: 'Cash', reference: '', notes: '' });
  const [form, setForm] = useState({ amount: '', method: 'Cash', paidAt: '', reference: '', notes: '' });
  const [notice, setNotice] = useState('');
  const paymentOptions = useMemo(() => {
    return (installments.data || []).flatMap((installment) => {
      const outstanding = Math.max(0, installment.amount - installment.paidAmount);
      return outstanding > 0.005
        ? [{ installment, customerId: installment.customerId, model: installment.model, outstanding }]
        : [];
    });
  }, [installments.data]);
  const customerOptions = useMemo(() => {
    const eligible = new Set(paymentOptions.map(({ customerId }) => customerId));
    return (customers.data || []).filter((customer) => eligible.has(customer.id));
  }, [customers.data, paymentOptions]);
  const installmentsForCustomer = paymentOptions.filter(({ customerId }) => customerId === recordForm.customerId);
  const selectedRecordInstallment = installmentsForCustomer.find(({ installment }) => installment.id === recordForm.installmentId);
  const recordedPayments = (payments.data || []).filter((payment) => !payment.voidedAt);
  const collectedTotal = recordedPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const currentMonth = todayForWorkspace().slice(0, 7);
  const currentMonthTotal = recordedPayments
    .filter((payment) => calendarDateInWorkspace(payment.paidAt).slice(0, 7) === currentMonth)
    .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const rows = useMemo(() => (payments.data || []).filter((p) =>
    `${p.customerName} ${p.customerPhone} ${p.model} ${p.installmentNumber} ${p.reference || ''} ${p.method} ${p.notes} ${p.recordedBy}`.toLowerCase().includes(search.toLowerCase()) &&
    (methodFilter === 'all' || p.method === methodFilter) &&
    (statusFilter === 'all' || (statusFilter === 'Voided' ? Boolean(p.voidedAt) : !p.voidedAt)) &&
    (!dateFilter || calendarDateInWorkspace(p.paidAt) === dateFilter)
  ), [payments.data, search, methodFilter, statusFilter, dateFilter]);
  const changed = async () => {
    await qc.invalidateQueries({ queryKey: getListPaymentsQueryKey() });
    await qc.invalidateQueries({ queryKey: getListInstallmentsQueryKey() });
    await qc.invalidateQueries({ queryKey: getListOtherItemPlansQueryKey() });
    await qc.invalidateQueries({ queryKey: getListDevicesQueryKey() });
    await qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
    await qc.invalidateQueries({ queryKey: getGetReportSummaryQueryKey() });
    await qc.invalidateQueries({ queryKey: getListActivityQueryKey() });
    await qc.invalidateQueries({ queryKey: getListCustomersQueryKey() });
  };
  const openRecordPayment = () => {
    if (!paymentOptions.length) {
      setNotice('There are no unpaid installments available for payment recording.');
      return;
    }
    setRecordForm({ customerId: '', installmentId: '', amount: '', paidAt: todayForWorkspace(), method: 'Cash', reference: '', notes: '' });
    setRecordOpen(true);
  };
  const submitRecordPayment = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedRecordInstallment) return;
    record.mutate({
      installmentId: selectedRecordInstallment.installment.id,
      data: {
        amount: Number(recordForm.amount),
        method: recordForm.method as PaymentInputMethod,
        paidAt: recordForm.paidAt,
        reference: recordForm.reference.trim() || null,
        notes: recordForm.notes.trim(),
      },
    }, {
      onSuccess: async (result) => {
        await changed();
        setRecordOpen(false);
        setNotice(result.releaseQueued
          ? 'Final payment recorded. Device release is queued for agent confirmation.'
          : result.unlockQueued
            ? 'Payment recorded. Device unlock is queued for agent confirmation.'
            : result.fullyPaid
              ? result.installment.category === 'Mobile Phone'
                ? 'Final payment recorded. The device is marked released.'
                : 'Final installment recorded. The other-item plan is paid in full.'
              : 'Payment recorded successfully.');
      },
      onError: (error) => setNotice(apiErrorMessage(error, 'Payment could not be recorded. Refresh the schedule and try again.')),
    });
  };
  const saveCorrection = (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    update.mutate({ paymentId: selected.id, data: { amount: Number(form.amount), method: form.method as PaymentUpdateMethod, paidAt: form.paidAt, reference: form.reference.trim() || null, notes: form.notes.trim() } }, {
      onSuccess: async () => { await changed(); setSelected(null); setNotice('Payment correction saved.'); },
      onError: () => setNotice('This payment could not be corrected. Released-device protection may prevent changes.'),
    });
  };
  const voidRecord = (payment: PaymentRecord) => {
    if (!window.confirm(`Void the ${money(payment.amount)} payment for ${payment.customerName}? The audit record will be retained.`)) return;
    voidPayment.mutate({ paymentId: payment.id }, {
      onSuccess: async () => { await changed(); setNotice('Payment voided. The audit record remains available.'); },
      onError: () => setNotice('This payment could not be voided. Released-device protection may prevent changes.'),
    });
  };
  return <div className="enter">
    <PageTitle eyebrow="COLLECTIONS & RECEIPTS" title="Payments" detail="Record collections, review every transaction, and issue customer receipts." action={<Button onClick={openRecordPayment} disabled={payments.isLoading || installments.isLoading || !paymentOptions.length} data-testid="button-record-payment"><Plus size={16} /> Record payment</Button>} />
    {notice && <div className="inline-notice" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={15} /></button></div>}
    <div className="finance-summary-grid payment-summary-grid">
      <Panel className="finance-summary-card"><span>Total collected</span><strong>{payments.isLoading ? '—' : money(collectedTotal)}</strong><small>Recorded payments, excluding voided entries</small></Panel>
      <Panel className="finance-summary-card"><span>Transactions</span><strong>{payments.isLoading ? '—' : payments.data?.length ?? 0}</strong><small>Audit records, including voids</small></Panel>
      <Panel className="finance-summary-card"><span>This month</span><strong>{payments.isLoading ? '—' : money(currentMonthTotal)}</strong><small>Collections in the current business month</small></Panel>
      <Panel className="finance-summary-card"><span>Average payment</span><strong>{payments.isLoading ? '—' : money(recordedPayments.length ? collectedTotal / recordedPayments.length : 0)}</strong><small>Per recorded transaction</small></Panel>
    </div>
    <Panel className="data-panel"><div className="table-toolbar"><div className="table-heading"><h2>Payment ledger</h2><span className="count-chip">{payments.data?.length ?? '—'} records</span></div><div className="toolbar-controls payment-toolbar-controls"><label className="searchbox"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer, reference, product..." aria-label="Search payments" /></label><label className="select-filter"><span className="sr-only">Filter payment method</span><select value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)}><option value="all">All methods</option>{[...new Set([...paymentMethods, ...(payments.data || []).map((payment) => payment.method as PaymentInputMethod)])].map((method) => <option key={method}>{method}</option>)}</select></label><label className="select-filter"><span className="sr-only">Filter payment status</span><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All records</option><option value="Active">Recorded</option><option value="Voided">Voided</option></select></label><Field label="Payment date"><WorkspaceDateInput value={dateFilter} onChange={setDateFilter} /></Field><Button variant="outline" type="button" onClick={() => downloadCsv('sr-installment-payments.csv', ['Customer', 'Phone', 'Payment type', 'Product', 'Installment number', 'Paid at', 'Installment due', 'Amount received', 'Method', 'Reference', 'Notes', 'Recorded by', 'Status'], rows.map((p) => [p.customerName, p.customerPhone, p.paymentType, p.model, p.installmentNumber ?? '', p.paidAt, p.dueDate ?? '', p.amount, p.method, p.reference, p.notes, p.recordedBy, p.voidedAt ? 'Voided' : 'Recorded']))}><Download size={15} /> Export CSV</Button></div></div>
      {payments.isLoading ? <LoadingPanel /> : payments.isError ? <QueryMessage error retry={() => void payments.refetch()} /> : rows.length ? <div className="table-scroll payment-table"><table><thead><tr><th>Customer</th><th>Payment details</th><th>Date</th><th>Method</th><th>Reference</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead><tbody>{rows.map((p) => <tr key={p.id}><td><strong>{p.customerName}</strong><span className="table-subline">{p.customerPhone} · by {p.recordedBy}</span></td><td><strong>{p.paymentType === 'Advance' ? `${p.model} · Advance received` : `${p.model} · #${p.installmentNumber}`}</strong><span className="table-subline">{p.paymentType === 'Advance' ? 'Paid when the plan was created' : `Due ${dateLabel(p.dueDate)} · scheduled ${money(p.installmentAmount ?? 0)}`}</span></td><td>{dateLabel(p.paidAt)}<span className="table-subline">{dateTimeLabel(p.paidAt)}</span></td><td>{p.method}</td><td>{p.reference || '—'}</td><td><strong>{money(p.amount)}</strong></td><td><span className={p.voidedAt ? 'badge badge-red' : 'badge badge-green'}>{p.voidedAt ? 'Voided' : 'Recorded'}</span></td><td><div className="row-actions"><button className="text-action" type="button" onClick={() => setReceipt(p)} aria-label={`View receipt for ${p.customerName}`}>Receipt</button>{p.paymentType === 'Advance' ? <span className="table-subline">Fixed with plan</span> : !p.voidedAt && <><button className="text-action" type="button" onClick={() => { setSelected(p); setForm({ amount: String(p.amount), method: p.method, paidAt: calendarDateInWorkspace(p.paidAt), reference: p.reference || '', notes: p.notes || '' }); }}>Edit</button><button className="text-action text-danger" type="button" onClick={() => voidRecord(p)}>Void</button></>}</div></td></tr>)}</tbody></table></div> : <div className="empty-state"><span className="empty-icon"><ReceiptText size={20} /></span><strong>{payments.data?.length ? 'No payments match these filters' : 'No payments recorded yet'}</strong><p>{payments.data?.length ? 'Adjust the filters or search terms to see more results.' : 'Record a payment from an outstanding installment to begin the ledger.'}</p></div>}
    </Panel>
    {recordOpen && <Dialog title="Record a payment" description="Choose a saved customer and unpaid installment. The payment will update the real schedule and device status." onClose={() => setRecordOpen(false)} testId="dialog-create-payment"><form onSubmit={submitRecordPayment} className="form-stack form-grid">
      <Field label="Customer"><select required value={recordForm.customerId} onChange={(event) => {
        const customerId = event.target.value;
        const first = paymentOptions.find((option) => option.customerId === customerId);
        setRecordForm({ ...recordForm, customerId, installmentId: first?.installment.id || '', amount: first ? String(first.outstanding) : '' });
      }} data-testid="select-payment-customer"><option value="">Choose customer</option>{customerOptions.map((customer) => <option key={customer.id} value={customer.id}>{customer.name} · {customer.phone}</option>)}</select></Field>
      <Field label="Installment / product"><select required disabled={!recordForm.customerId} value={recordForm.installmentId} onChange={(event) => {
        const option = installmentsForCustomer.find(({ installment }) => installment.id === event.target.value);
        setRecordForm({ ...recordForm, installmentId: event.target.value, amount: option ? String(option.outstanding) : '' });
      }} data-testid="select-payment-installment"><option value="">Choose unpaid installment</option>{installmentsForCustomer.map(({ installment, model, outstanding }) => <option key={installment.id} value={installment.id}>{model} · #{installment.installmentNumber} · {dateLabel(installment.dueDate)} · {money(outstanding)} due</option>)}</select></Field>
      {selectedRecordInstallment && <p className="payment-installment-summary form-full">{selectedRecordInstallment.model} · {selectedRecordInstallment.installment.category} · installment #{selectedRecordInstallment.installment.installmentNumber}<span>Outstanding balance: <strong>{money(selectedRecordInstallment.outstanding)}</strong></span></p>}
      <Field label="Amount received (Rs)"><input required type="number" min="0.01" max={selectedRecordInstallment?.outstanding || undefined} step="0.01" disabled={!selectedRecordInstallment} value={recordForm.amount} onChange={(event) => setRecordForm({ ...recordForm, amount: event.target.value })} data-testid="input-new-payment-amount" /></Field>
      <Field label="Payment date"><WorkspaceDateInput required value={recordForm.paidAt} onChange={(value) => setRecordForm({ ...recordForm, paidAt: value })} dataTestId="input-new-payment-date" /></Field>
      <Field label="Payment method"><select required value={recordForm.method} onChange={(event) => setRecordForm({ ...recordForm, method: event.target.value })} data-testid="select-new-payment-method">{paymentMethods.filter((method) => method !== 'Mobile Wallet').map((method) => <option key={method}>{method}</option>)}</select></Field>
      <Field label="Transaction reference"><input maxLength={120} value={recordForm.reference} onChange={(event) => setRecordForm({ ...recordForm, reference: event.target.value })} /></Field>
      <Field label="Payment notes"><textarea rows={3} maxLength={1000} value={recordForm.notes} onChange={(event) => setRecordForm({ ...recordForm, notes: event.target.value })} /></Field>
      {record.isError && <p className="form-error form-full" role="alert">{apiErrorMessage(record.error, 'The payment could not be recorded. Refresh the schedule and try again.')}</p>}
      <div className="form-full dialog-actions"><Button type="button" variant="quiet" onClick={() => setRecordOpen(false)}>Cancel</Button><Button type="submit" disabled={record.isPending || !selectedRecordInstallment}>{record.isPending ? 'Recording…' : 'Save payment'}</Button></div>
    </form></Dialog>}
    {selected && <Dialog title="Correct payment" description={`${selected.customerName} · ${selected.model} · installment #${selected.installmentNumber}. Changes are blocked after release begins.`} onClose={() => setSelected(null)} testId="dialog-correct-payment"><form onSubmit={saveCorrection} className="form-stack">
      <Field label="Received amount (Rs)"><input required type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field>
      <Field label="Payment date"><WorkspaceDateInput required value={form.paidAt} onChange={(value) => setForm({ ...form, paidAt: value })} /></Field>
      <Field label="Method"><select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>{[...new Set([...paymentMethods, form.method as PaymentInputMethod])].map((method) => <option key={method}>{method}</option>)}</select></Field>
      <Field label="Reference"><input maxLength={120} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></Field>
      <Field label="Correction note"><textarea maxLength={1000} rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      <div className="dialog-actions"><Button type="button" variant="quiet" onClick={() => setSelected(null)}>Cancel</Button><Button type="submit" disabled={update.isPending}>{update.isPending ? 'Saving…' : 'Save correction'}</Button></div>
    </form></Dialog>}
    {receipt && <PaymentReceiptDialog payment={receipt} onClose={() => setReceipt(null)} />}
  </div>;
}

function ReportsPage() {
  const [range, setRange] = useState({ from: '', to: '' });
  const [collectionMonth, setCollectionMonth] = useState(() => todayForWorkspace().slice(0, 7));
  const [editingMarkupPlanId, setEditingMarkupPlanId] = useState<string | null>(null);
  const [markupValue, setMarkupValue] = useState('');
  const [markupError, setMarkupError] = useState('');
  const [savingMarkup, setSavingMarkup] = useState(false);
  const qc = useQueryClient();
  const report = useGetReportSummary(range.from || range.to ? { from: range.from || undefined, to: range.to || undefined } : undefined);
  const payments = useListPayments(range.from || range.to ? { from: range.from || undefined, to: range.to || undefined } : undefined);
  const allTimePayments = useListPayments();
  const paymentRows = payments.data || [];
  const allTimePaymentRows = allTimePayments.data || [];
  const allTimeRecordedPayments = allTimePaymentRows.filter((payment) => !payment.voidedAt);
  const allTimeCashCollected = allTimeRecordedPayments.reduce(
    (sum, payment) => sum + Number(payment.amount || 0),
    0,
  );
  const allTimeInstallmentCollected = allTimeRecordedPayments
    .filter((payment) => payment.paymentType === 'Installment')
    .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const monthlyPaymentRows = collectionMonth ? allTimePaymentRows : paymentRows;
  const recordedPayments = paymentRows.filter((payment) => !payment.voidedAt);
  const voidedPayments = paymentRows.filter((payment) => Boolean(payment.voidedAt));
  const methodTotals = useMemo(() => {
    const values = new Map<string, number>();
    for (const payment of recordedPayments) values.set(payment.method || 'Unspecified', (values.get(payment.method || 'Unspecified') || 0) + Number(payment.amount || 0));
    return [...values.entries()].sort((a, b) => b[1] - a[1]);
  }, [payments.data]);
  const statusTotals = [
    { label: 'Recorded', count: recordedPayments.length, amount: recordedPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0), tone: 'recorded' },
    { label: 'Voided', count: voidedPayments.length, amount: voidedPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0), tone: 'voided' },
  ];
  const monthlyCollections = useMemo(() => {
    const grouped = new Map<string, number>();
    const timezone = document.documentElement.dataset.timezone || 'Asia/Karachi';
    for (const payment of monthlyPaymentRows) {
      if (payment.voidedAt) continue;
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit' }).formatToParts(new Date(payment.paidAt)).map((part) => [part.type, part.value]));
      const key = `${parts.year}-${parts.month}`;
      grouped.set(key, (grouped.get(key) || 0) + Number(payment.amount || 0));
    }
    return [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-6);
  }, [monthlyPaymentRows]);
  const monthlyInstallments = useListInstallments(undefined, {
    query: { enabled: Boolean(collectionMonth) || monthlyCollections.length > 0 },
  });
  const selectedMonthLabel = collectionMonth
    ? new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${collectionMonth}-01T12:00:00Z`))
    : '';
  const selectedMonthRecordedPayments = collectionMonth
    ? allTimeRecordedPayments.filter((payment) => monthForWorkspace(payment.paidAt) === collectionMonth)
    : [];
  const selectedMonthInstallmentPayments = selectedMonthRecordedPayments
    .filter((payment) => payment.paymentType === 'Installment');
  const selectedMonthInstallmentsCollected = selectedMonthInstallmentPayments.reduce(
    (sum, payment) => sum + Number(payment.amount || 0),
    0,
  );
  const selectedMonthInstallmentCount = new Set(
    selectedMonthInstallmentPayments
      .map((payment) => payment.installmentId)
      .filter((installmentId): installmentId is string => Boolean(installmentId)),
  ).size;
  const selectedMonthAdvanceCollected = selectedMonthRecordedPayments
    .filter((payment) => payment.paymentType === 'Advance')
    .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const monthlyOverdueByMonth = useMemo(() => {
    const overdueByMonth = new Map<string, { amount: number; count: number }>();
    for (const installment of monthlyInstallments.data || []) {
      const dueDateValue: unknown = installment.dueDate;
      const dueDate = dueDateValue instanceof Date
        ? dueDateValue.toISOString().slice(0, 10)
        : String(dueDateValue).slice(0, 10);
      if (installment.status !== 'Overdue' || Number(installment.paidAmount) >= Number(installment.amount)) continue;
      const month = dueDate.slice(0, 7);
      const current = overdueByMonth.get(month) || { amount: 0, count: 0 };
      current.amount += Math.max(0, Number(installment.amount) - Number(installment.paidAmount));
      current.count += 1;
      overdueByMonth.set(month, current);
    }
    return overdueByMonth;
  }, [monthlyInstallments.data]);
  const monthlyOverdue = monthlyOverdueByMonth.get(collectionMonth) || { amount: 0, count: 0 };
  const openMarkupEditor = (planId: string, profitPercent: number | null) => {
    setEditingMarkupPlanId(planId);
    setMarkupValue(profitPercent == null ? '' : String(profitPercent));
    setMarkupError('');
  };
  const closeMarkupEditor = () => {
    setEditingMarkupPlanId(null);
    setMarkupError('');
  };
  const saveMarkup = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingMarkupPlanId) return;
    const profitPercent = markupValue.trim() ? Number(markupValue) : null;
    if (profitPercent !== null && (!Number.isFinite(profitPercent) || profitPercent < 0 || profitPercent > 1000)) {
      setMarkupError('Enter a markup from 0 to 1000, or leave it blank to clear the markup.');
      return;
    }
    setSavingMarkup(true);
    setMarkupError('');
    try {
      const response = await fetch(
        `/api/reports/portfolio-plans/${encodeURIComponent(editingMarkupPlanId)}/markup`,
        { method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profitPercent }) },
      );
      if (!response.ok) {
        const errorBody = await response.json().catch(() => null) as { error?: unknown } | null;
        throw new Error(typeof errorBody?.error === 'string' ? errorBody.error : 'Markup could not be saved. Refresh the report and try again.');
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: getGetReportSummaryQueryKey() }),
        qc.invalidateQueries({ queryKey: getListDevicesQueryKey() }),
        qc.invalidateQueries({ queryKey: getListOtherItemPlansQueryKey() }),
        qc.invalidateQueries({ queryKey: getListCustomersQueryKey() }),
      ]);
      closeMarkupEditor();
    } catch (error) {
      setMarkupError(error instanceof Error ? error.message : 'Markup could not be saved. Refresh the report and try again.');
    } finally {
      setSavingMarkup(false);
    }
  };
  const exportReport = () => {
    if (!report.data) return;
    const summaryRows: Array<Array<string | number | null | undefined>> = [
      ['Summary', 'Collections in selected period', '', report.data.collectedAmount, '', report.data.transactionCount, ''],
      ['Summary', 'Customers with mobile or other-item plans', '', report.data.activeCustomerCount, '', '', ''],
      ['Summary', 'Outstanding schedule balance', '', report.data.outstandingAmount, '', '', ''],
      ['Summary', 'Overdue schedule balance', '', report.data.overdueAmount, '', '', ''],
      ['Summary', 'Pending value', '', report.data.pendingValue, '', '', ''],
      ['Portfolio', 'Estimated purchase cost', '', report.data.portfolioPurchaseCost, '', '', ''],
      ['Portfolio', 'Installment payments received', '', allTimeInstallmentCollected, '', '', ''],
      ['Portfolio', 'Balance in market', '', report.data.portfolioMarketBalance, '', '', ''],
      ['Portfolio', 'Expected gross profit', '', report.data.portfolioExpectedProfit, '', '', ''],
      ['Portfolio', 'Profit received so far (estimate)', '', report.data.portfolioRealizedProfit, '', '', ''],
      ['Portfolio', 'Plans without markup', '', report.data.missingMarkupCount, '', '', ''],
    ];
    downloadCsv('sr-installment-financial-report.csv', ['Type', 'Metric / customer', 'Product / plan', 'Total / amount', 'Estimated cost', 'Received / paid', 'Outstanding', 'Markup', 'Expected profit', 'Next due', 'Status / details', 'Original price', 'Advance received'], [
      ...summaryRows,
      ...report.data.portfolioPlans.map((plan) => [
        'Plan', plan.customerName, plan.model, plan.total, plan.estimatedCost, plan.received,
        plan.outstanding, plan.profitPercent == null ? 'Not set · 0% assumed' : `${plan.profitPercent}%`,
        plan.expectedProfit, plan.nextDueDate || '', plan.status, plan.originalPrice, plan.advanceAmount,
      ]),
    ]);
  };
  const exportTransactions = () => downloadCsv('sr-installment-report-transactions.csv', ['Receipt ID', 'Customer', 'Phone', 'Product', 'Date', 'Method', 'Amount', 'Reference', 'Status', 'Notes'], paymentRows.map((payment) => [payment.id, payment.customerName, payment.customerPhone, payment.model, payment.paidAt, payment.method, payment.amount, payment.reference, payment.voidedAt ? 'Voided' : 'Recorded', payment.notes]));
  return <div className="enter reports-page" data-testid="reports-page">
    <PageTitle eyebrow="FINANCE & PORTFOLIO" title="Reports" detail="Review period collections alongside the full financed portfolio, estimated cost, and profit." action={<div className="toolbar-controls report-actions"><Button variant="outline" onClick={() => window.print()}><Printer size={15} /> Print report</Button><Button variant="outline" onClick={exportTransactions} disabled={!payments.data}><Download size={15} /> Export transactions</Button><Button onClick={exportReport} disabled={!report.data}><FileText size={15} /> Export report CSV</Button></div>} />
    <Panel className="report-filter"><div><div className="eyebrow">REPORTING PERIOD</div><p>Collections, methods, statuses, and transactions update to match these dates.</p></div><div className="report-date-controls"><Field label="From"><WorkspaceDateInput value={range.from} onChange={(value) => setRange({ ...range, from: value })} /></Field><Field label="To"><WorkspaceDateInput value={range.to} onChange={(value) => setRange({ ...range, to: value })} /></Field><Button variant="outline" type="button" onClick={() => setRange({ from: '', to: '' })}>Clear dates</Button></div></Panel>
    {report.isLoading ? <LoadingPanel /> : report.isError || !report.data ? <QueryMessage error retry={() => void report.refetch()} /> : <>
      <div className="report-section-heading"><div><div className="eyebrow">SELECTED PERIOD</div><h2>Collections and obligations</h2></div><span className="report-period">{dateLabel(report.data.periodFrom)} — {dateLabel(report.data.periodTo)}</span></div>
      <div className="report-grid">{[
        ['Total Cash Collected', allTimePayments.isLoading || allTimePayments.isError ? '—' : money(allTimeCashCollected), 'All-time cash collected (Advance + Installments)'],
        ['Transactions', report.data.transactionCount, 'Non-voided payment records'],
        ['Customers', report.data.activeCustomerCount, 'Unique customers with mobile or other-item plans'],
        ['Outstanding', money(report.data.outstandingAmount), 'Remaining scheduled balance'],
        ['Overdue', money(report.data.overdueAmount), 'Past-due unpaid installments'],
        ['Pending value', money(report.data.pendingValue), 'Unpaid installments not yet overdue'],
      ].map(([label, value, note]) => <Panel className="report-stat" key={String(label)}><span>{label}</span><strong>{value}</strong><small>{note}</small></Panel>)}</div>
      <Panel className="portfolio-report-panel">
        <div className="report-panel-heading"><div><div className="eyebrow">ALL SAVED PLANS</div><h2>Installment portfolio financials</h2><p>Purchase cost and profit are estimates based on each plan’s saved markup.</p></div><span className="report-count"><FileText size={15} /> {report.data.portfolioPlans.length} plans</span></div>
        <div className="report-grid portfolio-report-stats">{[
          ['Estimated money spent', money(report.data.portfolioPurchaseCost), 'Estimated purchase cost'],
          ['Collected Installments', allTimePayments.isLoading || allTimePayments.isError ? '—' : money(allTimeInstallmentCollected), 'All-time installments collected (excludes Advance)'],
          ['In the market', money(report.data.portfolioMarketBalance), 'Outstanding customer balances'],
          ['Expected gross profit', money(report.data.portfolioExpectedProfit), 'Estimated across all plans'],
          ['Profit received so far', money(report.data.portfolioRealizedProfit), 'Estimated proportion of collections'],
          ['Plans without markup', report.data.missingMarkupCount, 'Assumed 0% until entered'],
        ].map(([label, value, note]) => <Panel className="report-stat report-finance-stat" key={String(label)}><span>{label}</span><strong>{value}</strong><small>{note}</small></Panel>)}</div>
        <div className="table-scroll"><table><thead><tr><th>Customer</th><th>Product / plan</th><th>Original price</th><th>Advance</th><th>Financed amount</th><th>Estimated cost</th><th>Received</th><th>In market</th><th>Markup</th><th>Expected profit</th><th>Action</th></tr></thead><tbody>{report.data.portfolioPlans.length ? report.data.portfolioPlans.map((plan) => <tr key={plan.deviceId}><td><strong>{plan.customerName}</strong><span className="table-subline report-customer-phone">Phone: {plan.customerPhone || 'No phone saved'}</span></td><td>{plan.model}<span className="table-subline">Due {dateLabel(plan.nextDueDate)}</span></td><td>{money(plan.originalPrice)}</td><td>{money(plan.advanceAmount)}</td><td><strong>{money(plan.total)}</strong></td><td>{money(plan.estimatedCost)}</td><td>{money(plan.received)}</td><td>{money(plan.outstanding)}</td><td>{plan.profitPercent == null ? <span className="badge badge-amber">Not set · 0% assumed</span> : `${plan.profitPercent}%`}</td><td><strong>{money(plan.expectedProfit)}</strong></td><td><button className="text-action" type="button" onClick={() => openMarkupEditor(plan.deviceId, plan.profitPercent)} disabled={savingMarkup} aria-label="Edit profit markup" data-testid={'button-edit-markup-' + plan.deviceId}><Pencil size={14} /> Edit markup</button></td></tr>) : <tr><td colSpan={11} className="report-empty-cell">No finance plans have been saved yet.</td></tr>}</tbody></table></div>
        <p className="finance-explainer">The advance is collected at sale and excluded from the financed balance. Purchase cost and profit calculations use only the financed amount after advance. Profit received so far is estimated from recorded installment collections.</p>
      </Panel>
    </>}
    {payments.isError && <div className="inline-notice report-error" role="alert">Payment details for the selected reporting period could not be loaded. Retry the page after checking the connection.</div>}
    {payments.isLoading ? <LoadingPanel /> : payments.isError ? null : <>
      <div className="report-detail-grid">
        <Panel className="report-detail-panel"><div className="report-panel-heading"><div><div className="eyebrow">SUCCESSFUL COLLECTIONS</div><h2>Monthly collections</h2><p>{collectionMonth ? 'Recorded payments and overdue installments due in the selected month.' : 'Recorded collections and overdue balances grouped by month in the selected period.'}</p></div><div className="monthly-month-actions"><label className="monthly-month-filter"><CalendarDays size={16} /><span className="sr-only">Filter collections by month</span><input type="month" aria-label="Filter collections by month" value={collectionMonth} onChange={(event) => setCollectionMonth(event.target.value)} /></label>{collectionMonth && <button className="text-action" type="button" onClick={() => setCollectionMonth('')}>All months</button>}</div></div>
          {((collectionMonth && (allTimePayments.isLoading || monthlyInstallments.isLoading)) || (monthlyCollections.length > 0 && monthlyInstallments.isLoading)) ? <div className="report-empty">Loading collections…</div> : ((collectionMonth && (allTimePayments.isError || monthlyInstallments.isError)) || (monthlyCollections.length > 0 && monthlyInstallments.isError)) ? <div className="report-empty" role="alert">Monthly collections could not be loaded. <button className="text-action" type="button" onClick={() => { void allTimePayments.refetch(); void monthlyInstallments.refetch(); }}>Retry</button></div> : collectionMonth ? <div className="monthly-collection-metrics" data-testid="monthly-collection-selected">
            <div className="monthly-collection-metric" data-testid="monthly-collection-installments"><span>Installments</span><strong>{money(selectedMonthInstallmentsCollected)} ({selectedMonthInstallmentCount} {selectedMonthInstallmentCount === 1 ? 'installment' : 'installments'})</strong></div>
            <div className="monthly-collection-metric monthly-overdue" data-testid="monthly-collection-overdue"><span>Overdue</span><strong>{money(monthlyOverdue.amount)} ({monthlyOverdue.count} {monthlyOverdue.count === 1 ? 'installment' : 'installments'})</strong></div>
            <div className="monthly-collection-metric" data-testid="monthly-collection-advance"><span>Advance</span><strong>{money(selectedMonthAdvanceCollected)}</strong></div>
          </div> : monthlyCollections.length ? <div className="monthly-collection-list">{monthlyCollections.map(([month, amount]) => {
            const monthOverdue = monthlyOverdueByMonth.get(month) || { amount: 0, count: 0 };
            return <div className="monthly-collection-month" key={month} data-testid="monthly-collection-month">
              <span>{new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}-01T12:00:00Z`))}</span>
              <div className="monthly-collection-values">
                <span><small>Collected</small><strong>{money(amount)}</strong></span>
                <span className="monthly-overdue-row"><small>Overdue · {monthOverdue.count} {monthOverdue.count === 1 ? 'installment' : 'installments'}</small><strong>{money(monthOverdue.amount)}</strong></span>
              </div>
            </div>;
          })}</div> : <div className="report-empty">No successful payments in this period.</div>}
        </Panel>
        <Panel className="report-detail-panel"><div className="report-panel-heading"><div><div className="eyebrow">COLLECTION CHANNELS</div><h2>Collections by method</h2><p>Recorded payments only; voided entries are excluded.</p></div><CircleDollarSign size={18} /></div>
          {methodTotals.length ? <div className="report-breakdown-list">{methodTotals.map(([method, amount]) => {
            const share = report.data?.collectedAmount ? Math.min(100, (amount / report.data.collectedAmount) * 100) : 0;
            return <div className="report-breakdown-row" key={method}><div><span>{method}</span><strong>{money(amount)}</strong></div><div className="progress-track"><span style={{ width: `${share}%` }} /></div></div>;
          })}</div> : <div className="report-empty">No payment methods in this period.</div>}
        </Panel>
      </div>
      <Panel className="report-status-panel"><div className="report-panel-heading"><div><div className="eyebrow">PAYMENT RECORDS</div><h2>Payment status summary</h2><p>Active records are counted as recorded; voided entries remain visible for audit.</p></div><ReceiptText size={18} /></div>
        <div className="report-status-grid">{statusTotals.map(({ label, count, amount, tone }) => <div className={`report-status-item ${tone}`} key={label}><span>{label}</span><strong>{money(amount)}</strong><small>{count} {count === 1 ? 'transaction' : 'transactions'}</small></div>)}</div>
      </Panel>
      <Panel className="report-transactions-panel"><div className="report-panel-heading"><div><div className="eyebrow">LATEST RECORDS</div><h2>Recent transactions</h2><p>Latest saved payments included in the selected reporting period.</p></div><span className="report-count">{paymentRows.length} transactions</span></div>
        <div className="table-scroll"><table><thead><tr><th>Receipt ID</th><th>Customer</th><th>Product / plan</th><th>Date</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead><tbody>{paymentRows.slice(0, 50).map((payment) => <tr key={payment.id}><td><span className="report-reference">{payment.reference || payment.id.slice(0, 8)}</span></td><td><strong>{payment.customerName}</strong><span className="table-subline report-customer-phone">Phone: {payment.customerPhone || 'No phone saved'}</span></td><td>{payment.model}<span className="table-subline">{payment.paymentType === 'Advance' ? 'Advance received at plan creation' : `Installment due ${dateLabel(payment.dueDate)}`}</span></td><td>{dateTimeLabel(payment.paidAt)}</td><td>{payment.method}</td><td><strong>{money(payment.amount)}</strong></td><td><span className={payment.voidedAt ? 'badge badge-red' : 'badge badge-green'}>{payment.voidedAt ? 'Voided' : 'Recorded'}</span></td></tr>)}{!paymentRows.length && <tr><td colSpan={7} className="report-empty-cell">No payment records in this period.</td></tr>}</tbody></table></div>
      </Panel>
      <p className="report-data-note"><ShieldCheck size={15} /> All figures come from saved SR Installment customer, installment, and payment records. Profit figures are estimates, not audited accounting results.</p>
      {editingMarkupPlanId && (() => {
        const plan = report.data?.portfolioPlans.find((candidate) => candidate.deviceId === editingMarkupPlanId);
        if (!plan) return null;
        return <Dialog title="Edit profit markup" description={`${plan.customerName} · ${plan.model}`} onClose={() => { if (!savingMarkup) closeMarkupEditor(); }} testId="dialog-edit-profit-markup">
          <form onSubmit={saveMarkup} className="form-stack form-grid">
            <p className="form-hint form-full">This changes the saved profit ratio used by Reports only. It does not change the plan amount, installment schedule, or payment history.</p>
            <Field label="Profit markup ratio (%)" hint="Enter 0–1000. Leave blank to clear the markup."><input type="number" min="0" max="1000" step="0.01" value={markupValue} onChange={(event) => setMarkupValue(event.target.value)} data-testid="input-report-plan-markup" /></Field>
            {markupError && <p className="form-error form-full" role="alert">{markupError}</p>}
            <div className="dialog-actions form-full"><Button type="button" variant="outline" disabled={savingMarkup} onClick={closeMarkupEditor}>Cancel</Button><Button type="submit" disabled={savingMarkup} data-testid="button-save-report-plan-markup">{savingMarkup ? 'Saving…' : 'Save markup'}</Button></div>
          </form>
        </Dialog>;
      })()}
    </>}
  </div>;
}

function RemindersPage() {
  const reminders = useListReminders();
  const installments = useListInstallments(undefined);
  const customers = useListCustomers();
  const deliveryStatus = useGetNotificationStatus();
  const create = useCreateReminder();
  const update = useUpdateReminder();
  const remove = useDeleteReminder();
  const retryDelivery = useRetryReminderDelivery();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Reminder | null>(null);
  const [notice, setNotice] = useState('');
  const blank = { customerId: '', customerName: '', phone: '', email: '', emailOptIn: false, smsOptIn: false, reminderType: 'Payment', dueDate: '', priority: 'Normal', status: 'Upcoming', subject: '', notes: '' };
  const [form, setForm] = useState(blank);
  const today = todayForWorkspace();
  const allRows = reminders.data || [];
  const automaticRows = useMemo(() => {
    const horizon = addCalendarDays(today, 7);
    const nextUnpaidByPlan = new Map<string, Installment>();
    for (const installment of installments.data || []) {
      if (Number(installment.amount) - Number(installment.paidAmount) <= 0.005) continue;
      const planKey = installment.deviceId || installment.otherItemPlanId;
      if (!planKey) continue;
      const current = nextUnpaidByPlan.get(planKey);
      const dueDate = String(installment.dueDate).slice(0, 10);
      const currentDueDate = current ? String(current.dueDate).slice(0, 10) : '';
      if (!current || dueDate < currentDueDate) {
        nextUnpaidByPlan.set(planKey, installment);
      }
    }
    return [...nextUnpaidByPlan.values()]
      .map((installment) => {
        const dueDate = String(installment.dueDate).slice(0, 10);
        const daysUntilDue = calendarDaysBetween(today, dueDate);
        return {
          ...installment,
          dueDate,
          outstanding: Math.max(0, Number((Number(installment.amount) - Number(installment.paidAmount)).toFixed(2))),
          status: dueDate < today ? 'Overdue' : dueDate === today ? 'Due today' : 'Upcoming',
          daysUntilDue,
        };
      })
      .filter((installment) => installment.dueDate <= horizon)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [installments.data, today]);
  const metrics = useMemo(() => ({
    dueToday: allRows.filter((reminder) => reminder.status !== 'Completed' && reminder.dueDate.slice(0, 10) === today).length + automaticRows.filter((installment) => installment.status === 'Due today').length,
    overdue: allRows.filter((reminder) => reminder.status === 'Overdue').length + automaticRows.filter((installment) => installment.status === 'Overdue').length,
    upcoming: allRows.filter((reminder) => reminder.status === 'Upcoming' && reminder.dueDate.slice(0, 10) > today).length + automaticRows.filter((installment) => installment.status === 'Upcoming').length,
    completed: allRows.filter((reminder) => reminder.status === 'Completed').length,
  }), [allRows, automaticRows, today]);
  const visibleAutomaticRows = useMemo(() => automaticRows.filter((installment) => {
    const matchesSearch = `${installment.customerName} ${installment.customerPhone} ${installment.model} ${installment.installmentNumber}`.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = statusFilter === 'all' ||
      (statusFilter === 'Overdue' && installment.status === 'Overdue') ||
      (statusFilter === 'Due today' && installment.status === 'Due today') ||
      (statusFilter === 'Needs contact' && installment.dueDate <= today) ||
      (statusFilter === 'Upcoming' && installment.status === 'Upcoming');
    return matchesSearch && matchesStatus;
  }), [automaticRows, search, statusFilter, today]);
  const rows = useMemo(() => (reminders.data || []).filter((r) => {
    const matchesSearch = `${r.customerName} ${r.phone} ${r.email || ''} ${r.subject} ${r.notes}`.toLowerCase().includes(search.toLowerCase());
    const due = r.dueDate.slice(0, 10);
    const matchesStatus = statusFilter === 'all' ||
      (statusFilter === 'Overdue' && r.status === 'Overdue') ||
      (statusFilter === 'Completed' && r.status === 'Completed') ||
      (statusFilter === 'Due today' && r.status !== 'Completed' && due === today) ||
      (statusFilter === 'Needs contact' && r.status !== 'Completed' && due <= today) ||
      (statusFilter === 'Upcoming' && r.status !== 'Completed' && due > today);
    return matchesSearch && matchesStatus;
  }), [reminders.data, search, statusFilter, today]);
  const invalidate = async () => qc.invalidateQueries({ queryKey: getListRemindersQueryKey() });
  const dismiss = () => { setOpen(false); setEditing(null); setForm(blank); };
  const startEdit = (item: Reminder) => {
    setEditing(item);
    setForm({ customerId: item.customerId || '', customerName: item.customerName, phone: item.phone, email: item.email || '', emailOptIn: item.emailOptIn, smsOptIn: item.smsOptIn, reminderType: item.reminderType, dueDate: item.dueDate.slice(0, 10), priority: item.priority, status: item.status === 'Completed' ? 'Completed' : 'Upcoming', subject: item.subject, notes: item.notes });
    setOpen(true);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const data = { ...form, customerId: form.customerId || null, customerName: form.customerName.trim(), phone: form.phone.trim(), email: form.email.trim() || null, subject: form.subject.trim(), notes: form.notes.trim(), reminderType: form.reminderType as 'Payment' | 'Follow-up' | 'Document' | 'Other', priority: form.priority as 'Low' | 'Normal' | 'High', status: form.status as 'Upcoming' | 'Completed' };
    if (editing) update.mutate({ reminderId: editing.id, data }, { onSuccess: async () => { await invalidate(); dismiss(); setNotice('Reminder updated. Selected channels will send once on the due date, if consent is recorded.'); }, onError: () => setNotice('Reminder could not be updated. Check the contact details and consent settings.') });
    else create.mutate({ data }, { onSuccess: async () => { await invalidate(); dismiss(); setNotice('Reminder saved. Selected channels will send once on the due date, if consent is recorded.'); }, onError: () => setNotice('Reminder could not be created. Check the contact details and consent settings.') });
  };
  const toggleDone = (r: Reminder) => update.mutate({ reminderId: r.id, data: { status: r.status === 'Completed' ? 'Upcoming' : 'Completed' } }, { onSuccess: () => void invalidate(), onError: () => setNotice('Reminder status could not be changed.') });
  const retry = (r: Reminder, channel: 'email' | 'sms') => retryDelivery.mutate({ reminderId: r.id, channel }, {
    onSuccess: async (result) => { await invalidate(); setNotice(`${channel === 'email' ? 'Email' : 'SMS'} delivery is ${result.status.replaceAll('_', ' ')}.`); },
    onError: () => { void invalidate(); setNotice('The retry could not be completed. Check delivery status and provider setup before trying again.'); },
  });
  const deliveryLabel = (enabled: boolean, delivery: Reminder['emailDelivery'], configured: boolean) => {
    if (!enabled) return 'Not enabled';
    if (!delivery) return configured ? 'Scheduled for due date' : 'Provider setup needed';
    if (delivery.status === 'sent') return `Sent · ${dateTimeLabel(delivery.sentAt)}`;
    if (delivery.status === 'needs_review') return 'Check provider before retry';
    return delivery.status.replaceAll('_', ' ');
  };
  const deleteReminder = (r: Reminder) => {
    if (!window.confirm(`Delete reminder “${r.subject}”?`)) return;
    remove.mutate({ reminderId: r.id }, { onSuccess: () => void invalidate(), onError: () => setNotice('Reminder could not be deleted.') });
  };
  return <div className="enter">
    <PageTitle eyebrow="CUSTOMER FOLLOW-UP" title="Reminders" detail="Payment reminders appear automatically from installment schedules. Add custom follow-ups only when needed." action={<Button onClick={() => { setEditing(null); setForm(blank); setOpen(true); }}><Plus size={16} /> Add custom follow-up</Button>} />
    {notice && <div className="inline-notice" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={15} /></button></div>}
    <div className="reminder-summary-grid">{[
      { label: 'Needs contact', value: metrics.dueToday + metrics.overdue, detail: 'Due today or overdue', tone: 'coral', icon: AlertTriangle },
      { label: 'Due today', value: metrics.dueToday, detail: 'Follow up today', tone: 'amber', icon: CalendarDays },
      { label: 'Upcoming', value: metrics.upcoming, detail: 'Future follow-ups', tone: 'blue', icon: Clock3 },
      { label: 'Completed', value: metrics.completed, detail: 'Closed follow-ups', tone: 'teal', icon: CheckCircle2 },
    ].map(({ label, value, detail, tone, icon: Icon }) => <Panel key={label} className={`reminder-summary-card reminder-summary-${tone}`}><span className="reminder-summary-icon"><Icon size={17} /></span><div><span>{label}</span><strong>{reminders.isLoading || installments.isLoading ? '—' : value}</strong><small>{detail}</small></div></Panel>)}</div>
    <Panel className="data-panel"><div className="table-toolbar"><div className="table-heading"><h2>Automatic payment reminders</h2><span className="count-chip">{installments.isLoading ? '—' : automaticRows.length}</span></div><div className="table-heading"><span className="table-subline">Next unpaid installment per plan · due within 7 days or overdue</span></div></div>
      {installments.isLoading ? <LoadingPanel /> : installments.isError ? <QueryMessage error retry={() => void installments.refetch()} /> : visibleAutomaticRows.length ? <div className="table-scroll"><table className="reminder-table"><thead><tr><th>Customer / contact</th><th>Installment</th><th>Due date</th><th>Amount remaining</th><th>Action</th></tr></thead><tbody>{visibleAutomaticRows.map((installment) => <tr key={`automatic-${installment.id}`} data-testid={`row-automatic-reminder-${installment.id}`}><td><strong>{installment.customerName}</strong><span className="table-subline">{installment.customerPhone || 'No phone saved'}</span><div className="reminder-contact-actions">{installment.customerPhone && <><a className="text-action" href={`tel:${installment.customerPhone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${installment.customerName}`}><Phone size={13} />Call</a><a className="text-action" href={`https://wa.me/${installment.customerPhone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${installment.customerName}`}><MessageCircle size={13} />WhatsApp</a></>}</div></td><td><strong>{installment.model}</strong><span className="table-subline">Installment #{installment.installmentNumber}</span></td><td>{dateLabel(installment.dueDate)}<span className="table-subline"><span className={statusClass(installment.status)}>{installment.status === 'Overdue' ? 'Needs contact' : installment.status === 'Due today' ? 'Due today' : `Due in ${installment.daysUntilDue} days`}</span></span></td><td><strong>{money(installment.outstanding)}</strong></td><td><span className="badge">Automatic · schedule</span></td></tr>)}</tbody></table></div> : <div className="empty-state"><span className="empty-icon"><Bell size={20} /></span><strong>No payment reminders in this window</strong><p>Upcoming reminders appear automatically for the next unpaid installment due within seven days. Overdue installments remain listed until paid.</p></div>}
    </Panel>
    <Panel className="data-panel"><div className="table-toolbar"><div className="table-heading"><h2>Custom follow-up queue</h2><span className="count-chip">{reminders.data?.length ?? '—'}</span></div><div className="toolbar-controls"><label className="searchbox"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer, contact or reminder" aria-label="Search reminders" /></label><label className="select-filter"><span className="sr-only">Filter reminders</span><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All reminders</option><option>Needs contact</option><option>Due today</option><option>Upcoming</option><option>Overdue</option><option>Completed</option></select></label><Button variant="outline" type="button" onClick={() => downloadCsv('sr-installment-reminders.csv', ['Customer', 'Phone', 'Email', 'Type', 'Subject', 'Due date', 'Priority', 'Status', 'Email consent', 'SMS consent', 'Notes'], rows.map((r) => [r.customerName, r.phone, r.email, r.reminderType, r.subject, r.dueDate, r.priority, r.status, r.emailOptIn ? 'Yes' : 'No', r.smsOptIn ? 'Yes' : 'No', r.notes]))}><Download size={15} /> Export CSV</Button></div></div>
      {reminders.isLoading ? <LoadingPanel /> : reminders.isError ? <QueryMessage error retry={() => void reminders.refetch()} /> : rows.length ? <div className="table-scroll"><table className="reminder-table"><thead><tr><th>Customer / contact</th><th>Follow-up</th><th>Due / priority</th><th>Delivery status</th><th>Actions</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id} data-testid={`row-reminder-${r.id}`}><td><strong>{r.customerName}</strong><span className="table-subline">{r.phone || 'No phone saved'}</span><span className="table-subline">{r.email || 'No email saved'}</span><div className="reminder-contact-actions">{r.phone && <><a className="text-action" href={`tel:${r.phone.replace(/[^\d+]/g, '')}`} aria-label={`Call ${r.customerName}`}><Phone size={13} />Call</a><a className="text-action" href={`https://wa.me/${r.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${r.customerName}`}><MessageCircle size={13} />WhatsApp</a></>}</div></td><td><strong>{r.subject}</strong><span className="table-subline">{r.reminderType}</span><span className="table-subline reminder-notes">{r.notes || 'No internal notes'}</span></td><td>{dateLabel(r.dueDate)}<span className="table-subline"><span className={statusClass(r.status)}>{r.status === 'Overdue' ? 'Needs contact' : r.status}</span> · {r.priority} priority</span></td><td><div className="reminder-delivery-lines"><span className={r.emailDelivery?.status === 'sent' ? 'badge badge-green' : r.emailDelivery?.status === 'failed' ? 'badge badge-red' : 'badge'}>Email · {deliveryLabel(r.emailOptIn, r.emailDelivery, Boolean(deliveryStatus.data?.configured))}</span><span className={r.smsDelivery?.status === 'sent' ? 'badge badge-green' : r.smsDelivery?.status === 'failed' ? 'badge badge-red' : 'badge'}>SMS · {deliveryLabel(r.smsOptIn, r.smsDelivery, Boolean(deliveryStatus.data?.smsConfigured))}</span>{(r.emailDelivery?.lastError || r.smsDelivery?.lastError) && <span className="reminder-delivery-error">{r.emailDelivery?.lastError || r.smsDelivery?.lastError}</span>}</div></td><td><div className="row-actions reminder-actions">{r.emailDelivery?.status === 'failed' && <button className="text-action" onClick={() => retry(r, 'email')} disabled={retryDelivery.isPending}><RefreshCw size={13} />Retry email</button>}{r.smsDelivery?.status === 'failed' && <button className="text-action" onClick={() => retry(r, 'sms')} disabled={retryDelivery.isPending}><RefreshCw size={13} />Retry SMS</button>}<button className="text-action" onClick={() => toggleDone(r)}>{r.status === 'Completed' ? 'Reopen' : 'Complete'}</button><button className="text-action" onClick={() => startEdit(r)}>Edit</button><button className="text-action text-danger" onClick={() => deleteReminder(r)}>Delete</button></div></td></tr>)}</tbody></table></div> : <QueryMessage retry={() => void reminders.refetch()} />}</Panel>
    {open && <Dialog title={editing ? 'Edit reminder' : 'Add a reminder'} description="Choose customer contact channels. Enabled channels send once on the due date only after you confirm the customer’s consent." onClose={dismiss}><form className="form-stack form-grid reminder-form" onSubmit={submit}>
      <Field label="Link existing customer (optional)"><select value={form.customerId} onChange={(event) => { const customer = customers.data?.find((item) => item.id === event.target.value); setForm({ ...form, customerId: event.target.value, ...(customer ? { customerName: customer.name, phone: customer.phone, email: customer.email || '' } : {}) }); }}><option value="">Enter contact manually</option>{customers.data?.map((customer) => <option key={customer.id} value={customer.id}>{customer.name} · {customer.phone}</option>)}</select></Field>
      <Field label="Customer name"><input required minLength={2} maxLength={120} value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} /></Field>
      <Field label="Phone"><input type="tel" maxLength={60} placeholder="+923001234567" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
      <Field label="Email address"><input type="email" maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
      <Field label="Reminder type"><select value={form.reminderType} onChange={(e) => setForm({ ...form, reminderType: e.target.value })}><option>Payment</option><option>Follow-up</option><option>Document</option><option>Other</option></select></Field><Field label="Due date"><WorkspaceDateInput required value={form.dueDate} onChange={(value) => setForm({ ...form, dueDate: value })} /></Field>
      <Field label="Priority"><select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}><option>Low</option><option>Normal</option><option>High</option></select></Field><Field label="Status"><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option>Upcoming</option><option>Completed</option></select></Field>
      <Field label="Subject"><input required minLength={2} maxLength={240} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field><Field label="Internal notes"><textarea maxLength={2000} rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      <div className="form-full reminder-consent-grid"><label className="reminder-consent-option"><input type="checkbox" checked={form.emailOptIn} onChange={(e) => setForm({ ...form, emailOptIn: e.target.checked })} /><span><strong>Enable email</strong><small>I confirm the customer agreed to receive this reminder by email.</small></span></label><label className="reminder-consent-option"><input type="checkbox" checked={form.smsOptIn} onChange={(e) => setForm({ ...form, smsOptIn: e.target.checked })} /><span><strong>Enable SMS</strong><small>I confirm the customer agreed to receive this reminder by SMS.</small></span></label></div>
      <p className="form-full reminder-consent-note">SMS delivery requires an international phone number. If a provider is not configured, the failed delivery will be shown here and can be retried after setup.</p>
      <div className="form-full dialog-actions"><Button type="button" variant="quiet" onClick={dismiss}>Cancel</Button><Button type="submit" disabled={create.isPending || update.isPending}>{create.isPending || update.isPending ? 'Saving…' : 'Save reminder'}</Button></div>
    </form></Dialog>}
  </div>;
}

function ProfilePage() {
  const session = useAdminSession();
  const workspace = useGetWorkspaceSettings();
  const emailStatus = useGetNotificationStatus();
  const qc = useQueryClient();
  const saveSettings = useUpdateWorkspaceSettings();
  const [form, setForm] = useState<WorkspaceSettings | null>(null);
  const [notice, setNotice] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  useEffect(() => {
    if (workspace.data) setForm(workspace.data);
  }, [workspace.data]);

  const persist = (next: WorkspaceSettings, successMessage: string) => {
    setNotice(null);
    saveSettings.mutate({ data: next }, {
      onSuccess: async (saved) => {
        setForm(saved);
        setNotice({ message: successMessage, type: 'success' });
        await qc.invalidateQueries({ queryKey: getGetWorkspaceSettingsQueryKey() });
      },
      onError: () => setNotice({ message: 'Your profile could not be saved. Check the connection and try again.', type: 'error' }),
    });
  };
  const saveProfile = (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    persist({
      ...form,
      ownerName: form.ownerName.trim(),
      businessName: form.businessName.trim(),
      phone: form.phone.trim(),
    }, 'Profile details saved.');
  };
  const toggleOtp = () => {
    if (!form) return;
    const enabled = !form.emailOtpEnabled;
    if (enabled && !emailStatus.data?.configured) {
      setNotice({ message: 'One-time verification is unavailable. Ask your system administrator to enable it.', type: 'error' });
      return;
    }
    persist({ ...form, emailOtpEnabled: enabled }, enabled ? 'One-time verification is now required for new sign-ins.' : 'One-time verification has been turned off.');
  };
  const retry = () => {
    void workspace.refetch();
    void emailStatus.refetch();
  };
  const initials = (form?.ownerName || 'A').trim().charAt(0).toUpperCase();
  if (workspace.isLoading || session.isLoading || emailStatus.isLoading) return <LoadingPanel />;
  if (workspace.isError || session.isError || !form) return <QueryMessage error retry={retry} />;
  const emailConfigured = Boolean(emailStatus.data?.configured);

  return <div className="enter">
    <PageTitle eyebrow="ACCOUNT CENTER" title="Profile & security" detail="Manage the shop contact details and sign-in safeguards for this workspace." />
    {notice && <div className={`inline-notice profile-notice ${notice.type}`} role={notice.type === 'error' ? 'alert' : 'status'} data-testid="status-profile-update">{notice.message}<button type="button" onClick={() => setNotice(null)} aria-label="Dismiss profile message"><X size={15} /></button></div>}
    <div className="profile-layout">
      <Panel className="profile-card profile-details-card">
        <h2>Personal and business details</h2>
        <p className="profile-help">These details are saved to your SR Installment workspace database.</p>
        <div className="profile-identity">
          <div className="profile-avatar">{initials}</div>
          <div className="profile-identity-copy">
            <strong>{form.ownerName || 'Shop administrator'}</strong>
            <span className="profile-state"><i /> Private administrator</span>
          </div>
        </div>
        <form className="form-stack profile-form" onSubmit={saveProfile}>
          <div className="profile-form-grid">
            <Field label="Full name"><input maxLength={120} value={form.ownerName} onChange={(event) => setForm({ ...form, ownerName: event.target.value })} placeholder="Your name" /></Field>
            <Field label="Business name"><input maxLength={120} value={form.businessName} onChange={(event) => setForm({ ...form, businessName: event.target.value })} placeholder="Your shop name" /></Field>
            <Field label="Business phone"><input type="tel" maxLength={60} value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="Add a phone number" /></Field>
            <Field label="Account type"><input value="Shop administrator" disabled /></Field>
          </div>
          <Button type="submit" disabled={saveSettings.isPending} data-testid="button-save-profile">{saveSettings.isPending ? 'Saving…' : 'Save profile details'}</Button>
        </form>
      </Panel>
      <div className="profile-side">
        <Panel className="profile-card">
          <div className="profile-card-heading"><span className="profile-card-icon"><ShieldCheck size={17} /></span><div><h2>Sign-in security</h2><p className="profile-help">Manage one-time verification for administrator sign-ins.</p></div></div>
          <div className="profile-security-row">
            <div><strong>One-time-code verification</strong><small>{form.emailOtpEnabled ? 'Enabled. A fresh code is required for new sign-ins.' : 'Disabled for new sign-ins.'}</small></div>
            <button type="button" role="switch" aria-checked={form.emailOtpEnabled} aria-label="Enable one-time-code verification" className={`profile-switch ${form.emailOtpEnabled ? 'is-on' : ''}`} onClick={toggleOtp} disabled={saveSettings.isPending || (!form.emailOtpEnabled && !emailConfigured)} data-testid="toggle-profile-email-otp"><span /></button>
          </div>
          {!emailConfigured && <p className="profile-provider-note" role="status">One-time verification is unavailable. Ask your system administrator to enable it.</p>}
        </Panel>
        <Panel className="profile-card">
          <h2>Account details</h2>
          <p className="profile-help">Workspace information and security status.</p>
          <div className="profile-detail-list">
            <div><span>Workspace</span><strong>{form.businessName || 'SR Installment'}</strong></div>
            <div><span>Account access</span><strong>Private administrator</strong></div>
            <div><span>Profile storage</span><strong>Workspace database</strong></div>
            <div><span>One-time verification</span><strong>{form.emailOtpEnabled ? 'Required at sign-in' : 'Not enabled'}</strong></div>
          </div>
        </Panel>
      </div>
    </div>
  </div>;
}

function SettingsPage() {
  const qc = useQueryClient();
  const paymentSettings = useGetShopPaymentDetails();
  const workspace = useGetWorkspaceSettings();
  const [paymentForm, setPaymentForm] = useState(emptyShopPaymentDetails);
  const [paymentNotice, setPaymentNotice] = useState('');
  const [workspaceForm, setWorkspaceForm] = useState<import('@workspace/api-client-react').WorkspaceSettings | null>(null);
  const [workspaceNotice, setWorkspaceNotice] = useState('');
  const [androidAgentNotice, setAndroidAgentNotice] = useState('');
  const [exportPending, setExportPending] = useState(false);
  useEffect(() => {
    if (paymentSettings.data) setPaymentForm(paymentSettings.data);
  }, [paymentSettings.data]);
  useEffect(() => {
    if (workspace.data) {
      const savedSettings = workspace.data;
      setWorkspaceForm((current) => current ?? savedSettings);
    }
  }, [workspace.data]);
  const savePayment = useUpdateShopPaymentDetails();
  const saveWorkspace = useUpdateWorkspaceSettings();
  const saveAndroidAgent = useUpdateAndroidAgentSettings();
  const savePaymentForm = (event: FormEvent) => {
    event.preventDefault();
    setPaymentNotice('');
    savePayment.mutate({ data: paymentForm }, {
      onSuccess: async (values) => {
        setPaymentForm(values);
        setPaymentNotice('Payment details saved. Enrolled phones will receive them on their next check-in.');
        await qc.invalidateQueries({ queryKey: getGetShopPaymentDetailsQueryKey() });
      },
      onError: () => setPaymentNotice('Payment details could not be saved.'),
    });
  };
  const saveWorkspaceForm = (event: FormEvent) => {
    event.preventDefault();
    if (!workspaceForm) return;
    setWorkspaceNotice('');
    saveWorkspace.mutate({ data: workspaceForm }, {
      onSuccess: async (values) => { setWorkspaceForm(values); setWorkspaceNotice('Workspace preferences saved.'); await qc.invalidateQueries({ queryKey: getGetWorkspaceSettingsQueryKey() }); },
      onError: () => setWorkspaceNotice('Workspace preferences could not be saved.'),
    });
  };
  const saveAndroidAgentForm = (event: FormEvent) => {
    event.preventDefault();
    if (!workspaceForm) return;
    setAndroidAgentNotice('');
    const previousFrpAccountIds = [...new Set(workspaceForm.frpAccountIds)].sort();
    saveAndroidAgent.mutate({ data: {
      androidAgentApkUrl: workspaceForm.androidAgentApkUrl,
      androidAgentComponentName: workspaceForm.androidAgentComponentName,
      androidAgentSignatureChecksum: workspaceForm.androidAgentSignatureChecksum,
      frpAccountIds: workspaceForm.frpAccountIds,
    } }, {
      onSuccess: (values) => {
        const savedFrpAccountIds = [...new Set(values.frpAccountIds)].sort();
        const frpAccountIdsChanged =
          JSON.stringify(previousFrpAccountIds) !== JSON.stringify(savedFrpAccountIds);
        setWorkspaceForm((current) => current ? { ...current, ...values } : current);
        qc.setQueryData<WorkspaceSettings>(getGetWorkspaceSettingsQueryKey(), (current) => current ? { ...current, ...values } : current);
        setAndroidAgentNotice(frpAccountIdsChanged
          ? 'FRP Google Account ID saved — all enrolled phones will update their FRP protection automatically on their next check-in.'
          : 'Android Agent & QR settings saved.');
      },
      onError: (error) => {
        const responseError = (error as { data?: { error?: unknown } } | null)?.data?.error;
        setAndroidAgentNotice(typeof responseError === 'string' ? responseError : 'Android Agent & QR settings could not be saved.');
      },
    });
  };
  const exportWorkspace = async () => {
    setWorkspaceNotice('');
    setExportPending(true);
    try {
      const endpoints = [
        ['customers', '/api/customers'],
        ['devices', '/api/devices'],
        ['installments', '/api/installments'],
        ['otherItemPlans', '/api/other-item-plans'],
        ['payments', '/api/payments'],
        ['reminders', '/api/reminders'],
        ['workspaceSettings', '/api/settings'],
        ['shopPaymentDetails', '/api/shop-payment-details'],
      ] as const;
      const entries = await Promise.all(endpoints.map(async ([key, url]) => {
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) throw new Error('Workspace data could not be exported.');
        return [key, await response.json()] as const;
      }));
      downloadJson('sr-installment-workspace-export.json', { exportedAt: new Date().toISOString(), data: Object.fromEntries(entries) });
      setWorkspaceNotice('Workspace data export downloaded. This is a data file, not a database backup.');
    } catch (error) {
      setWorkspaceNotice(error instanceof Error ? error.message : 'Workspace data could not be exported.');
    } finally {
      setExportPending(false);
    }
  };
  return <div className="enter">
    <PageTitle eyebrow="WORKSPACE CONFIGURATION" title="Settings" detail="Installation and safety notes for shop administrators and device enrollment." />
    <div className="settings-layout"><div className="settings-main">
      <Panel className="settings-card"><div className="settings-card-title"><span className="settings-icon"><Settings2 size={18} /></span><div><div className="eyebrow">BUSINESS & RECEIPT PREFERENCES</div><h2>Workspace settings</h2></div></div>
        {workspaceNotice && <div className="inline-notice" role="status">{workspaceNotice}<button onClick={() => setWorkspaceNotice('')} aria-label="Dismiss"><X size={15} /></button></div>}
        {workspace.isLoading ? <LoadingPanel /> : workspace.isError || !workspaceForm ? <QueryMessage error retry={() => void workspace.refetch()} /> : <form className="form-stack form-grid settings-form" onSubmit={saveWorkspaceForm}>
          <Field label="Business name"><input maxLength={120} value={workspaceForm.businessName} onChange={(e) => setWorkspaceForm({ ...workspaceForm, businessName: e.target.value })} /></Field>
          <Field label="Owner name"><input maxLength={120} value={workspaceForm.ownerName} onChange={(e) => setWorkspaceForm({ ...workspaceForm, ownerName: e.target.value })} /></Field>
          <Field label="Business phone"><input maxLength={60} value={workspaceForm.phone} onChange={(e) => setWorkspaceForm({ ...workspaceForm, phone: e.target.value })} /></Field>
          <Field label="Business email"><input type="email" maxLength={254} value={workspaceForm.email} onChange={(e) => setWorkspaceForm({ ...workspaceForm, email: e.target.value })} /></Field>
          <Field label="City"><input maxLength={120} value={workspaceForm.city} onChange={(e) => setWorkspaceForm({ ...workspaceForm, city: e.target.value })} /></Field>
          <Field label="Currency"><select value={workspaceForm.currency} onChange={(e) => setWorkspaceForm({ ...workspaceForm, currency: e.target.value as typeof workspaceForm.currency })}>{['PKR', 'USD', 'EUR', 'GBP', 'AED'].map((v) => <option key={v}>{v}</option>)}</select></Field>
          <Field label="Address"><input maxLength={500} value={workspaceForm.address} onChange={(e) => setWorkspaceForm({ ...workspaceForm, address: e.target.value })} /></Field>
          <Field label="Timezone"><input maxLength={100} value={workspaceForm.timezone} onChange={(e) => setWorkspaceForm({ ...workspaceForm, timezone: e.target.value })} /></Field>
          <Field label="Date format"><select value={workspaceForm.dateFormat} onChange={(e) => setWorkspaceForm({ ...workspaceForm, dateFormat: e.target.value as typeof workspaceForm.dateFormat })}>{['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'].map((v) => <option key={v}>{v}</option>)}</select></Field>
          <Field label="Rows per page"><select value={workspaceForm.rowsPerPage} onChange={(e) => setWorkspaceForm({ ...workspaceForm, rowsPerPage: Number(e.target.value) as typeof workspaceForm.rowsPerPage })}>{[10, 20, 50, 100].map((v) => <option key={v} value={v}>{v}</option>)}</select></Field>
          <Field label="Week starts"><select value={workspaceForm.weekStart} onChange={(e) => setWorkspaceForm({ ...workspaceForm, weekStart: e.target.value as typeof workspaceForm.weekStart })}><option>Monday</option><option>Sunday</option></select></Field>
          <Field label="Receipt title"><input maxLength={120} value={workspaceForm.receiptTitle} onChange={(e) => setWorkspaceForm({ ...workspaceForm, receiptTitle: e.target.value })} /></Field>
          <Field label="Receipt phone"><input maxLength={60} value={workspaceForm.receiptPhone} onChange={(e) => setWorkspaceForm({ ...workspaceForm, receiptPhone: e.target.value })} /></Field>
          <Field label="Receipt footer"><input maxLength={500} value={workspaceForm.receiptFooter} onChange={(e) => setWorkspaceForm({ ...workspaceForm, receiptFooter: e.target.value })} /></Field>
          <Field label="Payment methods" hint="Select the methods accepted by your business."><div className="check-group">{['Cash', 'Bank transfer', 'JazzCash', 'Easypaisa', 'Card', 'Other'].map((method) => <label key={method}><input type="checkbox" checked={workspaceForm.paymentMethods.includes(method as typeof workspaceForm.paymentMethods[number])} onChange={(e) => setWorkspaceForm({ ...workspaceForm, paymentMethods: e.target.checked ? [...workspaceForm.paymentMethods, method as typeof workspaceForm.paymentMethods[number]] : workspaceForm.paymentMethods.filter((v) => v !== method) })} />{method}</label>)}</div></Field>
          <div className="form-full check-group settings-toggles">{([['showAddress', 'Show business address on receipts'], ['overdueAlerts', 'Overdue alerts'], ['upcomingAlerts', 'Upcoming installment alerts'], ['manualReminders', 'Manual reminders']] as const).map(([key, label]) => <label key={key}><input type="checkbox" checked={workspaceForm[key]} onChange={(e) => setWorkspaceForm({ ...workspaceForm, [key]: e.target.checked })} />{label}</label>)}</div>
          <div className="form-full"><Button type="submit" disabled={saveWorkspace.isPending}>{saveWorkspace.isPending ? 'Saving…' : 'Save workspace settings'}</Button></div>
        </form>}
      </Panel>
      <Panel className="settings-card"><div className="settings-card-title"><span className="settings-icon"><Smartphone size={18} /></span><div><div className="eyebrow">ANDROID DEVICE OWNER</div><h2>Agent installation</h2></div></div><p className="settings-intro">Each financed phone must be enrolled with the shop’s Android Device Owner agent before remote device actions can be executed.</p><div className="setup-steps"><div><span>01</span><div><strong>Create the finance record</strong><p>Add a customer and device in Devices. Store the one-time enrollment token securely.</p></div></div><div><span>02</span><div><strong>Provision the Android phone</strong><p>Install the approved agent and provision the device as Device Owner using your managed setup process.</p></div></div><div><span>03</span><div><strong>Enroll and verify check-in</strong><p>The agent exchanges the token, checks in securely and reports its enrolled status here.</p></div></div><div><span>04</span><div><strong>Wait for command acknowledgment</strong><p>Lock, unlock and release requests remain queued until the device agent reports the result.</p></div></div></div></Panel>
      <Panel className="settings-card"><div className="settings-card-title"><span className="settings-icon"><QrCode size={18} /></span><div><div className="eyebrow">ANDROID PROVISIONING</div><h2>Android Agent &amp; QR Settings</h2></div></div>
        <p className="settings-intro">Save the LockGuard APK download location and signing details used to build a secure, one-time provisioning QR for each pending device.</p>
        <div className="pc-setup-help" data-testid="settings-pc-helper">
          <p><strong>Windows PC helper.</strong> Extract the download and double-click <code>Start-SR-Installment-PC-Helper.cmd</code>. It verifies the bundled APK and checks ADB connections without changing a phone. Enroll with a device Setup QR.</p>
          <div className="pc-setup-actions">
            <a className="button button-outline" href="/SR-Installment-PC-Helper.zip" download>Download Windows PC helper</a>
            <a className="button button-quiet" href="/LockGuardAgent.apk" download>Download APK</a>
          </div>
        </div>
        {androidAgentNotice && <div className="inline-notice" role="status" data-testid="status-android-agent-settings">{androidAgentNotice}<button type="button" onClick={() => setAndroidAgentNotice('')} aria-label="Dismiss Android Agent settings message"><X size={15} /></button></div>}
        {workspace.isLoading ? <LoadingPanel /> : workspace.isError || !workspaceForm ? <QueryMessage error retry={() => void workspace.refetch()} /> : <form className="form-stack form-grid settings-form" onSubmit={saveAndroidAgentForm}>
          <Field label="LockGuardAgent.apk download URL" hint="Use a direct HTTPS download link that new Android devices can reach.">
            <input type="url" maxLength={2048} value={workspaceForm.androidAgentApkUrl} onChange={(event) => setWorkspaceForm({ ...workspaceForm, androidAgentApkUrl: event.target.value })} placeholder="https://www.srinstallment.com/LockGuardAgent.apk" data-testid="input-android-agent-apk-url" />
          </Field>
          <Field label="Android package component name" hint="Default: app.instashops.deviceguard/.MyDeviceAdminReceiver">
            <input required maxLength={255} value={workspaceForm.androidAgentComponentName} onChange={(event) => setWorkspaceForm({ ...workspaceForm, androidAgentComponentName: event.target.value })} data-testid="input-android-agent-component-name" />
          </Field>
          <Field label="APK signing-certificate SHA-256 checksum" hint="Android uses a Base64URL certificate digest. A 64-character hexadecimal SHA-256 digest is converted when generating the QR.">
            <input maxLength={128} autoComplete="off" value={workspaceForm.androidAgentSignatureChecksum} onChange={(event) => setWorkspaceForm({ ...workspaceForm, androidAgentSignatureChecksum: event.target.value })} placeholder="Base64URL digest or 64-character SHA-256 hex" data-testid="input-android-agent-signature-checksum" />
          </Field>
          <Field label="Shop Master FRP Google Account ID(s)" hint="Enter one or more 21-digit numeric Google Account IDs, separated by commas. These are sent only to enrolled device agents for factory-reset protection.">
            <input
              inputMode="numeric"
              maxLength={460}
              autoComplete="off"
              value={workspaceForm.frpAccountIds.join(', ')}
              onChange={(event) => setWorkspaceForm({
                ...workspaceForm,
                frpAccountIds: [...new Set(event.target.value.split(',').map((value) => value.trim()).filter(Boolean))],
              })}
              placeholder="123456789012345678901, 109876543210987654321"
              data-testid="input-android-agent-frp-account-ids"
            />
          </Field>
          <div className="form-full android-qr-readiness" data-testid="status-android-agent-qr-readiness">
            <span className={workspaceForm.androidAgentApkUrl && workspaceForm.androidAgentSignatureChecksum ? 'settings-ready-dot is-ready' : 'settings-ready-dot'} />
            {workspaceForm.androidAgentApkUrl && workspaceForm.androidAgentSignatureChecksum ? 'Ready to generate device setup QRs after saving.' : 'Add the APK URL and checksum before device setup QRs can be generated.'}
          </div>
          <div className="form-full"><Button type="submit" disabled={saveAndroidAgent.isPending} data-testid="button-save-android-agent-settings">{saveAndroidAgent.isPending ? 'Saving…' : 'Save Android Agent Settings'}</Button></div>
        </form>}
      </Panel>
      <Panel className="settings-card"><div className="settings-card-title"><span className="settings-icon"><CreditCard size={18} /></span><div><div className="eyebrow">CUSTOMER PAYMENT SUPPORT</div><h2>Shop payment details</h2></div></div><p className="settings-intro">Enter the Support phone customers should call, plus your payment accounts and instructions. Enrolled phones receive saved details at their next successful check-in. If Support phone is blank, the Business phone above is used.</p>
        {paymentSettings.isError && <p className="form-error" role="alert">Payment details could not be loaded. Try refreshing before editing.</p>}
        {paymentNotice && <div className="inline-notice" role="status" data-testid="status-payment-settings">{paymentNotice}<button onClick={() => setPaymentNotice('')} aria-label="Dismiss"><X size={15} /></button></div>}
        {paymentSettings.isLoading ? <div className="skeleton wide" /> : <form className="form-stack form-grid payment-details-form" onSubmit={savePaymentForm}>
          <Field label="Shop name"><input maxLength={120} value={paymentForm.shopName} onChange={(e) => setPaymentForm({ ...paymentForm, shopName: e.target.value })} placeholder="Your shop name" data-testid="input-shop-name" /></Field>
          <Field label="Support phone"><input maxLength={60} value={paymentForm.supportPhone} onChange={(e) => setPaymentForm({ ...paymentForm, supportPhone: e.target.value })} placeholder="Phone number customers can call" data-testid="input-shop-support-phone" /></Field>
          <Field label="Easypaisa account name"><input maxLength={120} value={paymentForm.easypaisaAccountName} onChange={(e) => setPaymentForm({ ...paymentForm, easypaisaAccountName: e.target.value })} data-testid="input-easypaisa-name" /></Field>
          <Field label="Easypaisa number"><input maxLength={60} value={paymentForm.easypaisaNumber} onChange={(e) => setPaymentForm({ ...paymentForm, easypaisaNumber: e.target.value })} data-testid="input-easypaisa-number" /></Field>
          <Field label="JazzCash account name"><input maxLength={120} value={paymentForm.jazzcashAccountName} onChange={(e) => setPaymentForm({ ...paymentForm, jazzcashAccountName: e.target.value })} data-testid="input-jazzcash-name" /></Field>
          <Field label="JazzCash number"><input maxLength={60} value={paymentForm.jazzcashNumber} onChange={(e) => setPaymentForm({ ...paymentForm, jazzcashNumber: e.target.value })} data-testid="input-jazzcash-number" /></Field>
          <Field label="Bank details"><textarea maxLength={1000} rows={3} value={paymentForm.bankDetails} onChange={(e) => setPaymentForm({ ...paymentForm, bankDetails: e.target.value })} data-testid="input-shop-bank-details" /></Field>
          <Field label="Payment instructions"><textarea maxLength={1000} rows={3} value={paymentForm.paymentInstructions} onChange={(e) => setPaymentForm({ ...paymentForm, paymentInstructions: e.target.value })} data-testid="input-shop-payment-instructions" /></Field>
          <div className="form-full"><Button type="submit" disabled={savePayment.isPending || paymentSettings.isError} data-testid="button-save-shop-payment-details">{savePayment.isPending ? 'Saving…' : 'Save payment details'}</Button></div>
        </form>}
      </Panel>
    </div><aside className="settings-aside"><Panel className="help-card"><div className="eyebrow">DATA MANAGEMENT</div><p>Download a copy of your workspace records.</p><Button variant="outline" type="button" disabled={exportPending} onClick={() => void exportWorkspace()}><Download size={15} />{exportPending ? 'Preparing export…' : 'Export workspace data'}</Button></Panel></aside></div>
  </div>;
}

function Router() {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}><Switch>
    <Route path="/" component={HomeRedirect} />
    <Route path="/sign-in/*?" component={SignInPage} />
    <Route path="/dashboard"><ProtectedShell><DashboardPage /></ProtectedShell></Route>
    <Route path="/customers/:customerId"><ProtectedShell><CustomersPage /></ProtectedShell></Route>
    <Route path="/customers"><ProtectedShell><CustomersPage /></ProtectedShell></Route>
    <Route path="/devices"><ProtectedShell><DevicesPage /></ProtectedShell></Route>
    <Route path="/installments"><ProtectedShell><InstallmentsPage /></ProtectedShell></Route>
    <Route path="/payments"><ProtectedShell><PaymentsPage /></ProtectedShell></Route>
    <Route path="/reports"><ProtectedShell><ReportsPage /></ProtectedShell></Route>
    <Route path="/reminders"><ProtectedShell><RemindersPage /></ProtectedShell></Route>
    <Route path="/settings"><ProtectedShell><SettingsPage /></ProtectedShell></Route>
    <Route path="/profile"><ProtectedShell><ProfilePage /></ProtectedShell></Route>
    <Route><Protected><div className="not-found"><h1>Page not found</h1><Link href="/dashboard" data-testid="link-not-found-dashboard">Return to overview</Link></div></Protected></Route>
  </Switch></ErrorBoundary>;
}
function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><Toaster /><WouterRouter base={basePath}><Router /></WouterRouter></TooltipProvider></QueryClientProvider>;
}
export default App;
