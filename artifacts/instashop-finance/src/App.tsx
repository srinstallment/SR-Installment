import { useEffect, useMemo, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import './app.css';
import {
  Activity, ArrowDownLeft, ArrowRight, ArrowUpRight, Bell, ChevronDown,
  CircleAlert, Clock3, CreditCard, LayoutDashboard, LockKeyhole,
  LogOut, Mail, Menu, MoreHorizontal, Plus, Search, Settings2, ShieldCheck,
  Smartphone, Users, X, KeyRound,
} from 'lucide-react';
import {
  getGetDashboardQueryKey,
  getListActivityQueryKey, getListCustomersQueryKey, getListDevicesQueryKey,
  getListInstallmentsQueryKey, useCreateCustomer,
  useCreateDevice, useGetDashboard, useGetNotificationStatus, useHealthCheck,
  useListActivity, useListCustomers, useListDevices,
  useListInstallments, useQueueDeviceAction,
  useRecordPayment, useUpdateDeviceSchedule,
} from '@workspace/api-client-react';
import type { Customer, Device, Installment } from '@workspace/api-client-react';
import { Link, Redirect, Route, Router as WouterRouter, Switch, useLocation } from 'wouter';

const queryClient = new QueryClient();
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
type AdminSession = { authenticated: boolean; email: string | null };
type ShopPaymentDetails = {
  shopName: string;
  supportPhone: string;
  easypaisaAccountName: string;
  easypaisaNumber: string;
  jazzcashAccountName: string;
  jazzcashNumber: string;
  bankDetails: string;
  paymentInstructions: string;
};
type OfflinePinResult = { pin: string; expiresAt: string; validForSeconds: number };
const emptyShopPaymentDetails: ShopPaymentDetails = {
  shopName: '', supportPhone: '', easypaisaAccountName: '', easypaisaNumber: '',
  jazzcashAccountName: '', jazzcashNumber: '', bankDetails: '', paymentInstructions: '',
};
const adminSessionQueryKey = ['admin-session'] as const;
async function loadAdminSession(): Promise<AdminSession> {
  const response = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error('Could not verify administrator session.');
  return response.json() as Promise<AdminSession>;
}
function useAdminSession() {
  return useQuery({
    queryKey: adminSessionQueryKey,
    queryFn: loadAdminSession,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

type NavItem = { href: string; label: string; icon: typeof LayoutDashboard };
const navItems: NavItem[] = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/customers', label: 'Customers', icon: Users },
  { href: '/devices', label: 'Devices', icon: Smartphone },
  { href: '/installments', label: 'Installments', icon: CreditCard },
  { href: '/settings', label: 'Settings', icon: Settings2 },
];
const money = (value: number) => `Rs ${new Intl.NumberFormat('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value || 0)}`;
const dateLabel = (value?: string | null) => value ? new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value)) : '—';
const dateTimeLabel = (value?: string | null) => value ? new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '—';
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
function Shell({ children }: { children: ReactNode }) {
  const [path, setLocation] = useLocation();
  const [mobileNav, setMobileNav] = useState(false);
  const session = useAdminSession();
  const [signOutError, setSignOutError] = useState(false);
  const current = navItems.find((item) => path === item.href) ?? navItems[0];
  const signOut = async () => {
    setSignOutError(false);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      if (!response.ok) throw new Error('Sign out failed.');
      queryClient.clear();
      setLocation('/sign-in');
    } catch {
      setSignOutError(true);
    }
  };
  return <div className="app-frame">
    {mobileNav && <button className="mobile-scrim" onClick={() => setMobileNav(false)} aria-label="Close navigation" data-testid="button-close-navigation" />}
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <Link className="brand" href="/" data-testid="link-brand-home"><img src={`${basePath}/logo.svg`} alt="" /><span>InstaShop<span>Business Suite</span></span></Link>
      <div className="workspace-tag"><span className="workspace-dot" /> SHOP FINANCE</div>
      <nav aria-label="Main navigation">{navItems.map(({ href, label, icon: Icon }) => <Link key={href} href={href} onClick={() => setMobileNav(false)} className={`nav-link ${path === href ? 'nav-active' : ''}`} data-testid={`nav-${label.toLowerCase().replaceAll(' ', '-')}`}><Icon size={18} strokeWidth={1.8} /><span>{label}</span></Link>)}</nav>
      <div className="sidebar-bottom">
        <div className="sidebar-note"><ShieldCheck size={17} /><span>Device actions are confirmed by the enrolled agent.</span></div>
        <div className="profile-row"><div className="profile-avatar">{(session.data?.email?.[0] || 'A').toUpperCase()}</div><div className="profile-copy"><strong>{session.data?.email?.split('@')[0] || 'Administrator'}</strong><span>{signOutError ? 'Sign out failed · try again' : 'Shop administrator'}</span></div><button className="icon-button profile-logout" aria-label="Sign out" onClick={() => void signOut()} data-testid="button-sign-out"><LogOut size={17} /></button></div>
      </div>
    </aside>
    <main className="main-column">
      <header className="topbar">
        <button className="icon-button mobile-menu" onClick={() => setMobileNav(true)} aria-label="Open navigation" data-testid="button-open-navigation"><Menu size={20} /></button>
        <div className="breadcrumbs"><span>InstaShop Business Suite</span><span className="crumb-slash">/</span><strong>{current.label}</strong></div>
        <div className="topbar-right"><span className="live-label"><span /> Live records</span></div>
      </header>
      <div className="content-wrap">{children}</div>
      <footer className="app-footer"><span>InstaShop Business Suite</span><span>Private shop workspace · no public sign-up</span></footer>
    </main>
  </div>;
}

function SignInPage() {
  const session = useAdminSession();
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Sign in failed. Check your details and try again.');
      await queryClient.fetchQuery({ queryKey: adminSessionQueryKey, queryFn: loadAdminSession });
      setPassword('');
      setLocation('/dashboard');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign in failed. Check your details and try again.');
    } finally {
      setSubmitting(false);
    }
  };
  if (session.data?.authenticated) return <Redirect to="/dashboard" />;
  return <div className="sign-in-page">
    <div className="signin-aside"><Link className="brand brand-dark" href="/" data-testid="link-signin-brand"><img src={`${basePath}/logo.svg`} alt="" /><span>InstaShop<span>Business Suite</span></span></Link><div className="signin-aside-copy"><div className="eyebrow">SHOP ADMINISTRATION</div><h1>Good finance starts with a clear picture.</h1><p>Your customer records and device schedules, protected in one private workspace.</p><div className="signin-assurance"><ShieldCheck size={19} /><span>Authorized shop administrators only</span></div></div><span className="signin-aside-foot">INSTASHOP BUSINESS SUITE · PRIVATE ACCESS</span></div>
    <div className="signin-form-wrap"><section className="admin-signin-card" aria-labelledby="admin-signin-title">
      <div className="eyebrow">ADMINISTRATOR ACCESS</div><h2 id="admin-signin-title">Sign in to your workspace</h2><p>Enter the administrator email and password configured for this shop.</p>
      <form className="admin-signin-form" onSubmit={submit}>
        <Field label="Email address"><input required type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@example.com" data-testid="input-admin-email" /></Field>
        <Field label="Password"><input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} data-testid="input-admin-password" /></Field>
        {error && <p className="admin-signin-error" role="alert" data-testid="status-admin-signin-error">{error}</p>}
        <Button type="submit" disabled={submitting || !email.trim() || !password} className="admin-signin-submit" data-testid="button-admin-signin">{submitting ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <div className="admin-signin-note"><ShieldCheck size={15} />Private administrator access · no public registration</div>
    </section></div>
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
  const dashboard = useGetDashboard();
  const activity = useListActivity();
  const health = useHealthCheck();
  const retry = () => { void dashboard.refetch(); void activity.refetch(); };
  if (dashboard.isLoading) return <LoadingPanel />;
  if (dashboard.isError || !dashboard.data) return <QueryMessage error retry={retry} />;
  const d = dashboard.data;
  const metrics = [
    { label: 'Customers', value: d.customerCount, icon: Users, note: 'Customer records', tone: 'teal' },
    { label: 'Financed devices', value: d.deviceCount, icon: Smartphone, note: 'Across all schedules', tone: 'blue' },
    { label: 'In grace period', value: d.graceCount, icon: Clock3, note: 'Within the grace window', tone: 'amber' },
    { label: 'Currently locked', value: d.lockedCount, icon: LockKeyhole, note: 'Confirmed device state', tone: 'coral' },
  ];
  return <div className="enter">
    <PageTitle eyebrow="YOUR SHOP, AT A GLANCE" title="Good morning." detail="A live view of your customer finance portfolio." action={<span className={`connection-pill ${health.isError ? 'connection-offline' : ''}`} data-testid="status-api-connection"><span />{health.isLoading ? 'Checking connection' : health.isError ? 'Connection issue' : 'System connected'}</span>} />
    <div className="metric-grid">{metrics.map(({ label, value, icon: Icon, note, tone }) => <Panel className={`metric-card metric-${tone}`} key={label}><div className="metric-top"><span>{label}</span><span className="metric-icon"><Icon size={17} /></span></div><strong data-testid={`metric-${label.toLowerCase().replaceAll(' ', '-')}`}>{value}</strong><small>{note}</small></Panel>)}</div>
    <div className="summary-grid">
      <Panel className="balance-panel"><div className="section-head"><div><div className="eyebrow">PORTFOLIO POSITION</div><h2>Money in motion</h2></div><span className="mini-mark"><ArrowUpRight size={17} /></span></div><div className="balance-main"><span>Outstanding balance</span><strong data-testid="amount-outstanding">{money(d.outstandingAmount)}</strong></div><div className="balance-divider" /><div className="balance-pair"><div><span><ArrowDownLeft size={14} /> Collected</span><b data-testid="amount-collected">{money(d.collectedAmount)}</b></div><div><span><CircleAlert size={14} /> Overdue</span><b data-testid="amount-overdue">{money(d.overdueAmount)}</b></div></div></Panel>
      <Panel className="status-panel"><div className="section-head"><div><div className="eyebrow">DEVICE STATUS</div><h2>Where things stand</h2></div><Link href="/devices" className="subtle-link" data-testid="link-dashboard-devices">All devices <ArrowRight size={14} /></Link></div><div className="status-line"><span className="status-label"><i className="state-dot state-active" />Active</span><b data-testid="metric-active-devices">{d.activeCount}</b></div><div className="status-line"><span className="status-label"><i className="state-dot state-locked" />Locked</span><b data-testid="metric-locked-devices">{d.lockedCount}</b></div><div className="status-line"><span className="status-label"><i className="state-dot state-released" />Released</span><b data-testid="metric-released-devices">{d.releasedCount}</b></div><div className="status-note"><ShieldCheck size={15} /> Queued actions are not applied until the device confirms.</div></Panel>
    </div>
    <Panel className="activity-panel"><div className="section-head"><div><div className="eyebrow">LATEST UPDATES</div><h2>Recent activity</h2></div><span className="activity-live"><Activity size={15} /> Live activity</span></div>
      {activity.isLoading ? <div className="skeleton wide" /> : activity.isError ? <QueryMessage error retry={() => void activity.refetch()} /> : activity.data?.length ? <div className="activity-list">{activity.data.slice(0, 6).map((item) => <div className="activity-row" key={item.id} data-testid={`activity-item-${item.id}`}><span className="activity-marker"><Activity size={14} /></span><div className="activity-message"><strong>{item.eventType}</strong><p>{item.message}</p></div><span className="activity-time">{dateTimeLabel(item.createdAt)}</span></div>)}</div> : <QueryMessage retry={retry} />}</Panel>
  </div>;
}

function CustomersPage() {
  const customers = useListCustomers();
  const create = useCreateCustomer();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({ name: '', phone: '', email: '' });
  const rows = useMemo(() => (customers.data || []).filter((c) => `${c.name} ${c.phone} ${c.email || ''}`.toLowerCase().includes(search.toLowerCase())), [customers.data, search]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({ data: { name: form.name.trim(), phone: form.phone.trim(), email: form.email.trim() || null } }, {
      onSuccess: async () => { await qc.invalidateQueries({ queryKey: getListCustomersQueryKey() }); await qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); await qc.invalidateQueries({ queryKey: getListActivityQueryKey() }); setForm({ name: '', phone: '', email: '' }); setOpen(false); setNotice('Customer record created.'); },
      onError: () => setNotice('Customer could not be saved. Review the details and try again.'),
    });
  };
  return <div className="enter">
    <PageTitle eyebrow="PEOPLE & ACCOUNTS" title="Customers" detail="Keep customer contact details together with their financed devices." action={<Button onClick={() => { setNotice(''); setOpen(true); }} data-testid="button-add-customer"><Plus size={17} /> Add customer</Button>} />
    {notice && <div className="inline-notice" role="status" data-testid="status-customer-feedback">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss" data-testid="button-dismiss-customer-feedback"><X size={15} /></button></div>}
    <Panel className="data-panel"><div className="table-toolbar"><div className="table-heading"><h2>Customer records</h2><span className="count-chip">{customers.data?.length ?? '—'}</span></div><label className="searchbox"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a customer" aria-label="Search customers" data-testid="input-search-customers" /></label></div>
      {customers.isLoading ? <LoadingPanel /> : customers.isError ? <QueryMessage error retry={() => void customers.refetch()} /> : rows.length ? <div className="table-scroll"><table><thead><tr><th>Customer</th><th>Phone</th><th>Email</th><th>Added</th></tr></thead><tbody>{rows.map((c) => <tr key={c.id} data-testid={`row-customer-${c.id}`}><td><div className="person-cell"><span className="person-initials">{c.name.trim().slice(0, 1).toUpperCase()}</span><strong>{c.name}</strong></div></td><td>{c.phone}</td><td>{c.email || <span className="muted">Not provided</span>}</td><td>{dateLabel(c.createdAt)}</td></tr>)}</tbody></table></div> : <QueryMessage retry={() => void customers.refetch()} />}</Panel>
    {open && <Dialog title="Add a customer" description="Create a customer record for a financed device." onClose={() => setOpen(false)} testId="dialog-create-customer"><form onSubmit={submit} className="form-stack">
      <Field label="Full name"><input autoFocus required minLength={2} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Customer name" data-testid="input-customer-name" /></Field>
      <Field label="Phone number"><input required minLength={5} maxLength={40} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+1 555 000 0000" data-testid="input-customer-phone" /></Field>
      <Field label="Email address" hint="Optional; used for customer email notifications."><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@example.com" data-testid="input-customer-email" /></Field>
      <div className="dialog-actions"><Button type="button" variant="quiet" onClick={() => setOpen(false)} data-testid="button-cancel-customer">Cancel</Button><Button type="submit" disabled={create.isPending} data-testid="button-submit-customer">{create.isPending ? 'Saving…' : 'Save customer'}</Button></div>
    </form></Dialog>}
  </div>;
}

function DevicesPage() {
  const devices = useListDevices();
  const installments = useListInstallments(undefined);
  const customers = useListCustomers();
  const create = useCreateDevice();
  const queue = useQueueDeviceAction();
  const update = useUpdateDeviceSchedule();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [scheduleDevice, setScheduleDevice] = useState<Device | null>(null);
  const [scheduleValues, setScheduleValues] = useState({ nextDueDate: '', graceDays: '3' });
  const [createdToken, setCreatedToken] = useState<{ token: string; endpoint: string; model: string } | null>(null);
  const [offlinePin, setOfflinePin] = useState<{ device: Device; result: OfflinePinResult } | null>(null);
  const [pinLoadingDeviceId, setPinLoadingDeviceId] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({ customerId: '', model: '', imei: '', serialNumber: '', principal: '', installmentCount: '', startDate: '', firstDueDate: '', graceDays: '' });
  const rows = useMemo(() => (devices.data || []).filter((d) => `${d.customerName} ${d.model} ${d.imei}`.toLowerCase().includes(search.toLowerCase()) && (statusFilter === 'all' || d.status === statusFilter)), [devices.data, search, statusFilter]);
  const deviceCounts = useMemo(() => {
    const records = devices.data || [];
    return {
      enrolled: records.filter((device) => device.agentEnrolled).length,
      active: records.filter((device) => device.status === 'Active').length,
      grace: records.filter((device) => device.status === 'Grace Period').length,
      lockedQueued: records.filter((device) => /locked|queued/i.test(device.status)).length,
      released: records.filter((device) => device.status === 'Released').length,
    };
  }, [devices.data]);
  const installmentsFullyPaid = (deviceId: string) => {
    const schedule = installments.data?.filter((item) => item.deviceId === deviceId);
    return Boolean(schedule?.length && schedule.every((item) => item.status === 'Paid' && item.paidAmount + 0.005 >= item.amount));
  };
  const invalidate = async () => { await qc.invalidateQueries({ queryKey: getListDevicesQueryKey() }); await qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); await qc.invalidateQueries({ queryKey: getListActivityQueryKey() }); await qc.invalidateQueries({ queryKey: getListInstallmentsQueryKey() }); };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate({ data: { customerId: form.customerId, model: form.model.trim(), imei: form.imei.trim(), serialNumber: form.serialNumber.trim() || null, principal: Number(form.principal), installmentCount: Number(form.installmentCount), startDate: form.startDate, firstDueDate: form.firstDueDate, graceDays: Number(form.graceDays) } }, {
      onSuccess: async (created) => { await invalidate(); setCreatedToken({ token: created.enrollmentToken, endpoint: created.enrollmentEndpoint, model: created.device.model }); setOpen(false); setForm({ customerId: '', model: '', imei: '', serialNumber: '', principal: '', installmentCount: '', startDate: '', firstDueDate: '', graceDays: '' }); },
      onError: () => setNotice('Device could not be created. Check the schedule and device identifiers.'),
    });
  };
  const doAction = (device: Device, action: 'lock' | 'unlock' | 'release' | 'siren') => {
    const message = action === 'lock' || action === 'siren'
      ? window.prompt(action === 'lock' ? 'Optional lock-screen message:' : 'Optional payment alert message:', '')
      : undefined;
    if (message === null) return;
    if (!window.confirm(`Queue a ${action} request for ${device.model}? It will not be applied until the enrolled agent acknowledges it.`)) return;
    queue.mutate({ deviceId: device.id, data: { action, message: message?.trim() || null } }, { onSuccess: async () => { await invalidate(); setNotice(`${action[0].toUpperCase()}${action.slice(1)} request queued. Waiting for device acknowledgment.`); }, onError: () => setNotice('The action could not be queued. No device state was changed.') });
  };
  const saveSchedule = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!scheduleDevice) return;
    update.mutate({ deviceId: scheduleDevice.id, data: { nextDueDate: scheduleValues.nextDueDate, graceDays: Number(scheduleValues.graceDays) } }, { onSuccess: async () => { await invalidate(); setScheduleDevice(null); setNotice('Repayment schedule updated.'); }, onError: () => setNotice('Schedule could not be updated.') });
  };
  const generateOfflinePin = async (device: Device) => {
    setPinLoadingDeviceId(device.id);
    setNotice('');
    try {
      const response = await fetch(`/api/devices/${device.id}/offline-pin`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const data = await response.json() as OfflinePinResult & { error?: string };
      if (!response.ok) throw new Error(data.error || 'Could not generate the offline PIN.');
      setOfflinePin({ device, result: data });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not generate the offline PIN.');
    } finally {
      setPinLoadingDeviceId('');
    }
  };
  return <div className="enter">
    <PageTitle eyebrow="HARDWARE & ENROLLMENT" title="Devices" detail="Manage financed Android phones, schedules and agent-confirmed status." action={<Button onClick={() => { setNotice(''); setOpen(true); }} disabled={!customers.data?.length} data-testid="button-add-device"><Plus size={17} /> Finance a device</Button>} />
    <div className="safety-callout"><ShieldCheck size={18} /><div><strong>Command status stays honest.</strong><span>A queued request is not an applied device change. The enrolled Android Device Owner agent must acknowledge it first.</span></div></div>
    {notice && <div className="inline-notice" role="status" data-testid="status-device-feedback">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss" data-testid="button-dismiss-device-feedback"><X size={15} /></button></div>}
    <div className="device-summary-grid">{[
      { key: 'enrolled', label: 'Enrolled', value: deviceCounts.enrolled, icon: ShieldCheck },
      { key: 'active', label: 'Active', value: deviceCounts.active, icon: Smartphone },
      { key: 'grace', label: 'Grace period', value: deviceCounts.grace, icon: Clock3 },
      { key: 'locked-queued', label: 'Locked / queued', value: deviceCounts.lockedQueued, icon: LockKeyhole },
      { key: 'released', label: 'Released', value: deviceCounts.released, icon: ArrowRight },
    ].map(({ key, label, value, icon: Icon }) => <Panel className="device-summary-card" key={key} testId={`device-summary-${key}`}><span className="device-summary-icon"><Icon size={16} /></span><span className="device-summary-label">{label}</span><strong>{devices.isLoading || devices.isError ? '—' : value}</strong></Panel>)}</div>
    <Panel className="data-panel"><div className="table-toolbar"><div className="table-heading"><h2>Financed devices</h2><span className="count-chip">{devices.data?.length ?? '—'}</span></div><div className="device-filters"><label className="searchbox"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer, model or IMEI" aria-label="Search devices" data-testid="input-search-devices" /></label><label className="select-filter"><span className="sr-only">Filter devices by status</span><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} data-testid="select-device-status-filter"><option value="all">All statuses</option><option value="Pending">Pending</option><option value="Active">Active</option><option value="Grace Period">Grace period</option><option value="Lock Queued">Lock queued</option><option value="Locked">Locked</option><option value="Unlock Queued">Unlock queued</option><option value="Release Queued">Release queued</option><option value="Released">Released</option></select><ChevronDown size={14} /></label></div></div>
      {devices.isLoading ? <LoadingPanel /> : devices.isError ? <QueryMessage error retry={() => void devices.refetch()} /> : rows.length ? <div className="table-scroll"><table><thead><tr><th>Device</th><th>Customer</th><th>Schedule</th><th>Device status</th><th>Agent</th><th aria-label="Actions" /></tr></thead><tbody>{rows.map((d) => <tr key={d.id} data-testid={`row-device-${d.id}`}><td><strong>{d.model}</strong><span className="table-subline">IMEI · {d.imei}</span></td><td>{d.customerName}<span className="table-subline">{d.customerPhone}</span></td><td>{dateLabel(d.nextDueDate)}<span className="table-subline">{d.installmentCount} installments</span></td><td><span className={statusClass(d.status)} data-testid={`status-device-${d.id}`}>{d.status}</span></td><td><span className={`agent-status ${d.agentEnrolled ? 'agent-on' : 'agent-off'}`}><i />{d.agentEnrolled ? 'Enrolled' : 'Not enrolled'}</span><span className="table-subline">{d.lastSeenAt ? `Seen ${dateTimeLabel(d.lastSeenAt)}` : 'No check-in yet'}</span></td><td><div className="row-actions">
        {d.agentEnrolled && (d.status === 'Active' || d.status === 'Grace Period') ? <button className="text-action" onClick={() => doAction(d, 'lock')} disabled={queue.isPending} data-testid={`button-queue-lock-${d.id}`}><LockKeyhole size={14} /> Lock</button> : null}
        {d.agentEnrolled && d.status === 'Locked' ? <button className="text-action" onClick={() => doAction(d, 'unlock')} disabled={queue.isPending} data-testid={`button-queue-unlock-${d.id}`}><LockKeyhole size={14} /> Unlock</button> : null}
        {d.agentEnrolled && d.status !== 'Released' ? <button className="text-action" onClick={() => void generateOfflinePin(d)} disabled={pinLoadingDeviceId === d.id} data-testid={`button-offline-pin-${d.id}`}><KeyRound size={14} /> {pinLoadingDeviceId === d.id ? 'Generating…' : 'Offline PIN'}</button> : null}
        {d.agentEnrolled && !['Released', 'Release Queued', 'Lock Queued', 'Unlock Queued'].includes(d.status) ? <button className="text-action" onClick={() => doAction(d, 'siren')} disabled={queue.isPending} data-testid={`button-queue-siren-${d.id}`}><Bell size={14} /> Alert</button> : null}
        {d.agentEnrolled && installmentsFullyPaid(d.id) && !['Released', 'Release Queued', 'Lock Queued', 'Unlock Queued'].includes(d.status) && <button className="text-action" onClick={() => doAction(d, 'release')} disabled={queue.isPending} data-testid={`button-queue-release-${d.id}`}><ArrowRight size={14} /> Release</button>}
        {!['Released', 'Release Queued'].includes(d.status) && <span className="table-subline release-hint" data-testid={`text-release-eligibility-${d.id}`}>{!d.agentEnrolled ? 'Agent enrollment required' : installments.isLoading ? 'Checking repayment status' : installments.isError ? 'Repayment status unavailable' : installmentsFullyPaid(d.id) ? '' : 'Release after full payment'}</span>}
        {d.status !== 'Released' && <button className="icon-button" aria-label={`Edit schedule for ${d.model}`} onClick={() => { setScheduleValues({ nextDueDate: d.nextDueDate.slice(0, 10), graceDays: String(d.graceDays) }); setScheduleDevice(d); }} data-testid={`button-schedule-device-${d.id}`}><MoreHorizontal size={18} /></button>}
      </div></td></tr>)}</tbody></table></div> : devices.data?.length ? <div className="empty-state"><span className="empty-icon"><Search size={20} /></span><strong>No matching devices</strong><p>Try a different search or status filter.</p><Button variant="outline" onClick={() => { setSearch(''); setStatusFilter('all'); }} data-testid="button-clear-device-filters">Clear filters</Button></div> : <QueryMessage retry={() => void devices.refetch()} />}</Panel>
    {open && <Dialog title="Finance a device" description="Add the device and establish its repayment schedule." onClose={() => setOpen(false)} testId="dialog-create-device"><form onSubmit={submit} className="form-stack form-grid">
      <Field label="Customer"><select required value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })} data-testid="select-device-customer"><option value="">Choose customer</option>{customers.data?.map((c: Customer) => <option value={c.id} key={c.id}>{c.name} · {c.phone}</option>)}</select></Field>
      <Field label="Phone model"><input required minLength={2} maxLength={100} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Android device model" data-testid="input-device-model" /></Field>
      <Field label="IMEI"><input required minLength={8} maxLength={32} value={form.imei} onChange={(e) => setForm({ ...form, imei: e.target.value })} data-testid="input-device-imei" /></Field>
      <Field label="Serial number"><input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} data-testid="input-device-serial" /></Field>
      <Field label="Principal amount (Rs)"><input required type="number" min="0.01" step="0.01" value={form.principal} onChange={(e) => setForm({ ...form, principal: e.target.value })} data-testid="input-device-principal" /></Field>
      <Field label="Installment count"><input required type="number" min="1" max="60" value={form.installmentCount} onChange={(e) => setForm({ ...form, installmentCount: e.target.value })} data-testid="input-installment-count" /></Field>
      <Field label="Finance start date"><input required type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} data-testid="input-device-start-date" /></Field>
      <Field label="First due date"><input required type="date" value={form.firstDueDate} onChange={(e) => setForm({ ...form, firstDueDate: e.target.value })} data-testid="input-device-first-due" /></Field>
      <Field label="Grace days"><input required type="number" min="0" max="30" value={form.graceDays} onChange={(e) => setForm({ ...form, graceDays: e.target.value })} data-testid="input-device-grace-days" /></Field>
      <div className="form-full"><div className="dialog-actions"><Button type="button" variant="quiet" onClick={() => setOpen(false)} data-testid="button-cancel-device">Cancel</Button><Button type="submit" disabled={create.isPending || !customers.data?.length} data-testid="button-submit-device">{create.isPending ? 'Creating…' : 'Create schedule'}</Button></div></div>
    </form></Dialog>}
    {scheduleDevice && <Dialog title="Repayment schedule" description={`${scheduleDevice.model} · ${scheduleDevice.customerName}`} onClose={() => setScheduleDevice(null)} testId="dialog-device-schedule"><form onSubmit={saveSchedule} className="form-stack">
      <Field label="Next due date"><input type="date" required value={scheduleValues.nextDueDate} onChange={(e) => setScheduleValues({ ...scheduleValues, nextDueDate: e.target.value })} data-testid="input-update-due-date" /></Field>
      <Field label="Grace days"><input type="number" min="0" max="30" required value={scheduleValues.graceDays} onChange={(e) => setScheduleValues({ ...scheduleValues, graceDays: e.target.value })} data-testid="input-update-grace-days" /></Field>
      <div className="dialog-actions"><Button type="button" variant="quiet" onClick={() => setScheduleDevice(null)} data-testid="button-cancel-schedule">Cancel</Button><Button type="submit" disabled={update.isPending} data-testid="button-save-schedule">{update.isPending ? 'Saving…' : 'Save schedule'}</Button></div>
    </form></Dialog>}
    {createdToken && <Dialog title="Device record created" description="Enrollment credentials are shown once. Keep this token private and use it with the enrolled Android Device Owner agent." onClose={() => setCreatedToken(null)} testId="dialog-device-enrollment"><div className="token-panel"><span>ENROLLMENT TOKEN</span><code data-testid="text-enrollment-token">{createdToken.token}</code><span>ENROLLMENT ENDPOINT</span><code data-testid="text-enrollment-endpoint">{createdToken.endpoint}</code><p>{createdToken.model} remains pending until its agent completes enrollment.</p></div><div className="dialog-actions"><Button onClick={() => { void navigator.clipboard?.writeText(createdToken.token); setNotice('Enrollment token copied.'); }} variant="outline" data-testid="button-copy-enrollment-token">Copy token</Button><Button onClick={() => setCreatedToken(null)} data-testid="button-done-enrollment">Done</Button></div></Dialog>}
    {offlinePin && <Dialog title="Offline recovery PIN" description={`${offlinePin.device.customerName} · ${offlinePin.device.model}`} onClose={() => setOfflinePin(null)} testId="dialog-offline-pin"><div className="token-panel"><span>DEVICE-SPECIFIC PIN</span><code className="offline-pin-code" data-testid="text-offline-pin">{offlinePin.result.pin}</code><p>Share this code privately with the customer. It can be used once on the enrolled phone before {dateTimeLabel(offlinePin.result.expiresAt)}. It only provides a temporary 30-minute offline unlock; the server’s payment status is unchanged.</p></div><div className="dialog-actions"><Button variant="outline" onClick={() => { void navigator.clipboard?.writeText(offlinePin.result.pin); setNotice('Offline recovery PIN copied.'); }} data-testid="button-copy-offline-pin">Copy PIN</Button><Button onClick={() => setOfflinePin(null)} data-testid="button-close-offline-pin">Done</Button></div></Dialog>}
  </div>;
}

function InstallmentsPage() {
  const installments = useListInstallments(undefined);
  const record = useRecordPayment();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState<Installment | null>(null);
  const [form, setForm] = useState({ amount: '', method: 'Cash', reference: '' });
  const [notice, setNotice] = useState('');
  const rows = useMemo(() => (installments.data || []).filter((i) => `${i.customerName} ${i.model}`.toLowerCase().includes(search.toLowerCase()) && (filter === 'all' || i.status.toLowerCase() === filter)), [installments.data, search, filter]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    record.mutate({ installmentId: selected.id, data: { amount: Number(form.amount), method: form.method as 'Cash' | 'Bank Transfer' | 'Mobile Wallet' | 'Other', reference: form.reference.trim() || null } }, {
      onSuccess: async (result) => {
        await qc.invalidateQueries({ queryKey: getListInstallmentsQueryKey() });
        await qc.invalidateQueries({ queryKey: getListDevicesQueryKey() });
        await qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        await qc.invalidateQueries({ queryKey: getListActivityQueryKey() });
        setSelected(null); setForm({ amount: '', method: 'Cash', reference: '' });
        setNotice(result.releaseQueued ? 'Final payment recorded. A release request is queued and still requires device-agent confirmation.' : result.unlockQueued ? 'Payment recorded. An unlock request was queued; it is not applied until acknowledged by the device.' : result.fullyPaid ? 'Final payment recorded. This device is marked Released because no agent is enrolled.' : 'Payment recorded.');
      },
      onError: () => setNotice('Payment could not be recorded. No payment was added.'),
    });
  };
  return <div className="enter">
    <PageTitle eyebrow="REPAYMENT MANAGEMENT" title="Installments" detail="Review upcoming and overdue payments, then record received payments." />
    {notice && <div className="inline-notice" role="status" data-testid="status-payment-feedback">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss" data-testid="button-dismiss-payment-feedback"><X size={15} /></button></div>}
    <Panel className="data-panel"><div className="table-toolbar"><div className="table-heading"><h2>Repayment schedule</h2><span className="count-chip">{installments.data?.length ?? '—'}</span></div><div className="toolbar-controls"><label className="searchbox"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer or model" aria-label="Search installments" data-testid="input-search-installments" /></label><label className="select-filter"><span className="sr-only">Filter installments</span><select value={filter} onChange={(e) => setFilter(e.target.value)} data-testid="select-installment-filter"><option value="all">All status</option><option value="due">Due</option><option value="overdue">Overdue</option><option value="paid">Paid</option></select><ChevronDown size={14} /></label></div></div>
      {installments.isLoading ? <LoadingPanel /> : installments.isError ? <QueryMessage error retry={() => void installments.refetch()} /> : rows.length ? <div className="table-scroll"><table><thead><tr><th>Installment</th><th>Customer / device</th><th>Due date</th><th>Amount due</th><th>Paid</th><th>Status</th><th /></tr></thead><tbody>{rows.map((i) => <tr key={i.id} data-testid={`row-installment-${i.id}`}><td><span className="installment-number">#{String(i.installmentNumber).padStart(2, '0')}</span></td><td><strong>{i.customerName}</strong><span className="table-subline">{i.model}</span></td><td>{dateLabel(i.dueDate)}</td><td><strong>{money(i.amount)}</strong></td><td>{money(i.paidAmount)}</td><td><span className={statusClass(i.status)} data-testid={`status-installment-${i.id}`}>{i.status}</span></td><td>{i.status !== 'Paid' && <button className="text-action" onClick={() => { setSelected(i); setForm({ amount: String(Math.max(0, i.amount - i.paidAmount)), method: 'Cash', reference: '' }); }} data-testid={`button-record-payment-${i.id}`}><Plus size={14} /> Record payment</button>}</td></tr>)}</tbody></table></div> : <QueryMessage retry={() => void installments.refetch()} />}</Panel>
    {selected && <Dialog title="Record a payment" description={`${selected.customerName} · installment ${selected.installmentNumber} · balance ${money(Math.max(0, selected.amount - selected.paidAmount))}`} onClose={() => setSelected(null)} testId="dialog-record-payment"><form onSubmit={submit} className="form-stack">
      <Field label="Payment amount (Rs)"><input required type="number" min="0.01" max={Math.max(0, selected.amount - selected.paidAmount)} step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} data-testid="input-payment-amount" /></Field>
      <Field label="Payment method"><select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} data-testid="select-payment-method"><option>Cash</option><option>Bank Transfer</option><option>Mobile Wallet</option><option>Other</option></select></Field>
      <Field label="Reference" hint="Optional transaction or receipt reference."><input maxLength={120} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} data-testid="input-payment-reference" /></Field>
      {record.isError && <p className="form-error" role="alert">Payment failed. Please try again.</p>}
      <div className="dialog-actions"><Button type="button" variant="quiet" onClick={() => setSelected(null)} data-testid="button-cancel-payment">Cancel</Button><Button type="submit" disabled={record.isPending} data-testid="button-submit-payment">{record.isPending ? 'Recording…' : 'Record payment'}</Button></div>
    </form></Dialog>}
  </div>;
}

function SettingsPage() {
  const status = useGetNotificationStatus();
  const qc = useQueryClient();
  const paymentSettings = useQuery<ShopPaymentDetails>({
    queryKey: ['shop-payment-details'],
    queryFn: async () => {
      const response = await fetch('/api/shop-payment-details', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('Shop payment details could not be loaded.');
      return response.json() as Promise<ShopPaymentDetails>;
    },
  });
  const [paymentForm, setPaymentForm] = useState(emptyShopPaymentDetails);
  const [paymentNotice, setPaymentNotice] = useState('');
  useEffect(() => {
    if (paymentSettings.data) setPaymentForm(paymentSettings.data);
  }, [paymentSettings.data]);
  const savePayment = useMutation({
    mutationFn: async (values: ShopPaymentDetails) => {
      const response = await fetch('/api/shop-payment-details', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      const result = await response.json() as ShopPaymentDetails & { error?: string };
      if (!response.ok) throw new Error(result.error || 'Shop payment details could not be saved.');
      return result;
    },
    onSuccess: async (values) => {
      setPaymentForm(values);
      setPaymentNotice('Payment details saved. Enrolled phones will receive them on their next check-in.');
      await qc.invalidateQueries({ queryKey: ['shop-payment-details'] });
    },
    onError: (error) => setPaymentNotice(error instanceof Error ? error.message : 'Payment details could not be saved.'),
  });
  const savePaymentForm = (event: FormEvent) => {
    event.preventDefault();
    setPaymentNotice('');
    savePayment.mutate(paymentForm);
  };
  return <div className="enter">
    <PageTitle eyebrow="WORKSPACE CONFIGURATION" title="Settings" detail="Installation and safety notes for shop administrators and device enrollment." />
    <div className="settings-layout"><div className="settings-main">
      <Panel className="settings-card"><div className="settings-card-title"><span className="settings-icon"><Smartphone size={18} /></span><div><div className="eyebrow">ANDROID DEVICE OWNER</div><h2>Agent installation</h2></div></div><p className="settings-intro">Each financed phone must be enrolled with the shop’s Android Device Owner agent before remote device actions can be executed.</p><div className="setup-steps"><div><span>01</span><div><strong>Create the finance record</strong><p>Add a customer and device in Devices. Store the one-time enrollment token securely.</p></div></div><div><span>02</span><div><strong>Provision the Android phone</strong><p>Install the approved agent and provision the device as Device Owner using your managed setup process.</p></div></div><div><span>03</span><div><strong>Enroll and verify check-in</strong><p>The agent exchanges the token, checks in securely and reports its enrolled status here.</p></div></div><div><span>04</span><div><strong>Wait for command acknowledgment</strong><p>Lock, unlock and release requests remain queued until the device agent reports the result.</p></div></div></div></Panel>
      <Panel className="settings-card"><div className="settings-card-title"><span className="settings-icon warm"><Mail size={18} /></span><div><div className="eyebrow">CUSTOMER COMMUNICATION</div><h2>Email delivery</h2></div></div><div className="settings-status-line"><span>Provider status</span><strong data-testid="settings-email-status">{status.isLoading ? 'Checking…' : status.isError ? 'Status unavailable' : status.data?.configured ? 'Configured' : 'Not configured'}</strong></div><p className="settings-intro">{status.isError ? 'Delivery configuration could not be confirmed. Sending remains disabled until the status check succeeds.' : status.data?.configured ? `Email provider: ${status.data.provider}${status.data.senderEmail ? ` · ${status.data.senderEmail}` : ''}` : 'Add a Resend API key to the server environment to enable branded email delivery. Until then, send controls stay disabled.'}</p><Link href="/email-templates" className="text-link" data-testid="link-settings-email">Review email templates <ArrowRight size={15} /></Link></Panel>
      <Panel className="settings-card"><div className="settings-card-title"><span className="settings-icon"><CreditCard size={18} /></span><div><div className="eyebrow">CUSTOMER PAYMENT SUPPORT</div><h2>Shop payment details</h2></div></div><p className="settings-intro">These details are sent to enrolled phones at their next server check-in and shown on the payment-status screen.</p>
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
    </div><aside className="settings-aside"><Panel className="safety-card"><ShieldCheck size={22} /><div className="eyebrow">SAFETY PRINCIPLE</div><h2>Queued is not applied.</h2><p>The shop console only requests actions. The enrolled agent controls execution and is the source of truth for applied device state.</p><div className="safety-state"><span className="state-pulse" /> Server queued <ArrowRight size={13} /> Agent confirms</div></Panel><Panel className="help-card"><div className="eyebrow">PRIVATE BY DESIGN</div><p>This workspace has no public sign-up and contains no demonstration customer or payment records.</p></Panel></aside></div>
  </div>;
}

function Router() {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}><Switch>
    <Route path="/" component={HomeRedirect} />
    <Route path="/sign-in/*?" component={SignInPage} />
    <Route path="/dashboard"><ProtectedShell><DashboardPage /></ProtectedShell></Route>
    <Route path="/customers"><ProtectedShell><CustomersPage /></ProtectedShell></Route>
    <Route path="/devices"><ProtectedShell><DevicesPage /></ProtectedShell></Route>
    <Route path="/installments"><ProtectedShell><InstallmentsPage /></ProtectedShell></Route>
    <Route path="/settings"><ProtectedShell><SettingsPage /></ProtectedShell></Route>
    <Route><Protected><div className="not-found"><h1>Page not found</h1><Link href="/dashboard" data-testid="link-not-found-dashboard">Return to overview</Link></div></Protected></Route>
  </Switch></ErrorBoundary>;
}
function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><Toaster /><WouterRouter base={basePath}><Router /></WouterRouter></TooltipProvider></QueryClientProvider>;
}
export default App;
