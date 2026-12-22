import { useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  Bell,
  Banknote,
  Building2,
  Calculator,
  CalendarDays,
  ClipboardCheck,
  Database,
  FlaskConical,
  LayoutDashboard,
  Lightbulb,
  Leaf,
  LineChart,
  LogIn,
  LogOut,
  Play,
  RotateCcw,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { api } from "@/lib/wattwatch/api";
import { RANGE_LABEL } from "@/lib/wattwatch/selectors";
import { useWW, useWWOptional } from "@/lib/wattwatch/store";
import { fmtShort } from "@/lib/wattwatch/time";
import { useApiData } from "@/lib/wattwatch/use-api-data";
import type { RangeKey } from "@/lib/wattwatch/types";
import { ChatDrawer } from "./chat-drawer";
import { LiveDemo } from "./live-demo";
import { LogoMark } from "./logo";
import { ResetDemoDialog } from "./reset-demo";
import { SeverityBadge } from "./ui-bits";

const MAIN = [
  { title: "Overview", to: "/", icon: LayoutDashboard },
  { title: "Energy Analytics", to: "/analytics", icon: LineChart },
  { title: "Forecast & Bill Plan", to: "/forecast", icon: Banknote },
  { title: "Carbon & Benchmarking", to: "/sustainability", icon: Leaf },
  { title: "Anomaly Alerts", to: "/alerts", icon: TriangleAlert },
  { title: "Recommendations", to: "/recommendations", icon: Lightbulb },
  { title: "Inspections", to: "/inspections", icon: ClipboardCheck },
  { title: "Data Management", to: "/data", icon: Database },
] as const;
const TOOLS = [
  { title: "Results & Evaluation", to: "/results", icon: FlaskConical },
  { title: "Impact Calculator", to: "/impact", icon: Calculator },
] as const;

function NavGroup({ label, items }: { label: string; items: typeof MAIN | typeof TOOLS }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((item) => (
            <SidebarMenuItem key={item.to}>
              <SidebarMenuButton asChild isActive={path === item.to} tooltip={item.title}>
                <Link to={item.to} onClick={() => setOpenMobile(false)}>
                  <item.icon />
                  <span>{item.title}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function AppSidebar() {
  const { backendMode, storageBackend } = useWW();
  const dbLabel = storageBackend === "postgres" ? "Supabase Postgres" : "SQLite";
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <Link to="/" className="flex items-center gap-2.5 px-1 py-1.5">
          <LogoMark className="size-8 shrink-0" />
          <span className="min-w-0 group-data-[collapsible=icon]:hidden">
            <span className="block text-base leading-tight font-semibold text-sidebar-accent-foreground">WattWatch</span>
            <span className="block truncate text-[11px] text-sidebar-foreground/70">Turning Energy Data into Action</span>
          </span>
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <NavGroup label="Monitoring" items={MAIN} />
        <NavGroup label="Evaluation" items={TOOLS} />
      </SidebarContent>
      <SidebarFooter className="group-data-[collapsible=icon]:hidden">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border border-sidebar-border px-3 py-2.5 text-xs">
          <dt className="text-sidebar-foreground/60">Project</dt>
          <dd className="text-sidebar-foreground">WattWatch</dd>
          <dt className="text-sidebar-foreground/60">Mode</dt>
          <dd className="text-sidebar-foreground">{backendMode === "api" ? "Live API" : "Mock Fallback"}</dd>
          <dt className="text-sidebar-foreground/60">Status</dt>
          <dd className="flex items-center gap-1.5 text-sidebar-foreground">
            <span className={backendMode === "api" ? "size-1.5 rounded-full bg-success" : "size-1.5 rounded-full bg-sev-medium"} />
            {backendMode === "api" ? `${dbLabel} Connected` : "Offline Demo"}
          </dd>
        </dl>
      </SidebarFooter>
    </Sidebar>
  );
}

function Notifications() {
  const { state } = useWW();
  const [open, setOpen] = useState(false);
  const remote = useApiData(() => api.notifications(), [state.alerts, state.lastAnalysisAt]);
  const urgentLocal = state.alerts.filter((a) => a.status === "Open" && (a.severity === "Critical" || a.severity === "High"));
  const urgentCount = remote?.count ?? urgentLocal.length;
  const latest = remote?.items ?? [...urgentLocal].sort((a, b) => b.t - a.t).slice(0, 5);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications: ${urgentCount} open critical or high alerts`}>
          <Bell />
          {urgentCount > 0 ? (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-sev-critical px-1 text-[10px] font-semibold text-destructive-foreground">
              {urgentCount}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-4 py-3">
          <p className="text-sm font-semibold">Notifications</p>
          <p className="text-xs text-muted-foreground">{urgentCount} open critical or high alerts</p>
        </div>
        {latest.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">No open critical or high alerts.</p>
        ) : (
          <ul className="divide-y">
            {latest.map((a) => (
              <li key={a.id}>
                <Link to="/alerts" search={{ alert: a.id }} onClick={() => setOpen(false)} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-muted">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{a.id} · {a.building}</span>
                    <span className="block text-xs text-muted-foreground">{fmtShort(a.t)} · +{a.deviation}%</span>
                  </span>
                  <SeverityBadge severity={a.severity} />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t p-2">
          <Button asChild variant="ghost" size="sm" className="w-full">
            <Link to="/alerts" onClick={() => setOpen(false)}>View all alerts</Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function AuthDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { login, register } = useWW();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("manager@wattwatch.local");
  const [password, setPassword] = useState("wattwatch-demo");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError("");
    setBusy(true);
    try {
      const user = mode === "login" ? await login(email.trim(), password) : await register(email.trim(), password, name.trim());
      toast.success(`Signed in as ${user.name}`);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === "login" ? "Sign in to WattWatch API" : "Create WattWatch account"}</DialogTitle>
          <DialogDescription>
            {mode === "login" ? "Demo account: manager@wattwatch.local / wattwatch-demo" : "Stored in the local SQLite database."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {mode === "register" ? (
            <div className="grid gap-1.5">
              <Label htmlFor="auth-name">Name</Label>
              <Input id="auth-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ops Lead" />
            </div>
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor="auth-email">Email</Label>
            <Input id="auth-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="auth-password">Password</Label>
            <Input id="auth-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
          <Button variant="ghost" size="sm" onClick={() => setMode(mode === "login" ? "register" : "login")}>
            {mode === "login" ? "Create account" : "Back to sign in"}
          </Button>
          <Button disabled={busy} onClick={() => void submit()}>
            {busy ? "Working…" : mode === "login" ? "Sign in" : "Register"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TopBar() {
  const { state, buildings, backendMode, storageBackend, apiUrl, authUser, logout, setBuilding, setRange, setDemoOpen } = useWW();
  const [resetOpen, setResetOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const badgeClass =
    backendMode === "api"
      ? "rounded-full border border-success/30 bg-success/10 px-2.5 py-1 text-[11px] font-semibold tracking-wider text-success"
      : "rounded-full border border-sev-medium/30 bg-sev-medium/10 px-2.5 py-1 text-[11px] font-semibold tracking-wider text-sev-medium";
  const badgeLabel =
    backendMode === "api"
      ? storageBackend === "postgres"
        ? "LIVE API · SUPABASE"
        : "LIVE API · SQLITE"
      : "OFFLINE DEMO FALLBACK";
  const badgeTitle =
    backendMode === "api"
      ? `Synced with Flask API at ${apiUrl}`
      : `Flask API unreachable at ${apiUrl} — using built-in mock data & localStorage`;
  return (
    <header className="glass-topbar sticky top-0 z-20 flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2.5 sm:px-5">
      <SidebarTrigger aria-label="Toggle navigation" />
      <div className="order-3 flex w-full flex-wrap items-center gap-2 md:order-none md:w-auto">
        <Select value={state.building} onValueChange={setBuilding}>
          <SelectTrigger aria-label="Current building" className="h-9 min-w-0 flex-1 gap-2 md:w-56 md:flex-none">
            <Building2 className="size-4 shrink-0 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All buildings</SelectItem>
            {buildings.map((b) => (
              <SelectItem key={b} value={b}>{b}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={state.range} onValueChange={(v) => setRange(v as RangeKey)}>
          <SelectTrigger aria-label="Date range" className="h-9 min-w-0 flex-1 gap-2 md:w-44 md:flex-none">
            <CalendarDays className="size-4 shrink-0 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(RANGE_LABEL) as RangeKey[]).map((r) => (
              <SelectItem key={r} value={r}>{RANGE_LABEL[r]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
        <Button size="sm" onClick={() => setDemoOpen(true)}>
          <Play />
          Start Live Demo
        </Button>
        <span className={`hidden sm:inline ${badgeClass}`} title={badgeTitle}>
          {badgeLabel}
        </span>
        <Notifications />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-9 gap-2 px-1.5" aria-label="Facility Manager profile">
              <span className="flex size-7 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                <UserRound className="size-4" />
              </span>
              <span className="hidden text-left leading-tight lg:block">
                <span className="block text-xs font-medium">{authUser?.name ?? "Facility Manager"}</span>
                <span className="block text-[11px] text-muted-foreground">{authUser?.role ?? "Campus operations"}</span>
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>
              <span className="block">{authUser?.name ?? "Facility Manager"}</span>
              <span className="block text-xs font-normal text-muted-foreground">
                {authUser ? authUser.email : backendMode === "api" ? "Not signed in (optional)" : "Demo profile — offline mode"}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {backendMode === "api" ? (
              authUser ? (
                <DropdownMenuItem
                  onSelect={() => {
                    void logout().then(() => toast.success("Signed out"));
                  }}
                >
                  <LogOut /> Sign out
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => setAuthOpen(true)}>
                  <LogIn /> Sign in
                </DropdownMenuItem>
              )
            ) : null}
            <DropdownMenuItem asChild>
              <Link to="/data"><Database /> Data Management</Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setResetOpen(true)}>
              <RotateCcw /> Reset Demo
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <span className={`order-4 w-full text-center sm:hidden ${badgeClass}`} title={badgeTitle}>
        {badgeLabel}
      </span>
      <ResetDemoDialog open={resetOpen} onOpenChange={setResetOpen} />
      <AuthDialog open={authOpen} onOpenChange={setAuthOpen} />
    </header>
  );
}

function BootScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-transparent">
      <div className="flex items-center gap-3 rounded-2xl border bg-card px-6 py-4 text-sm text-muted-foreground shadow-(--shadow-card)">
        <LogoMark className="size-9" />
        Loading WattWatch…
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const ww = useWWOptional();
  if (!ww) return <BootScreen />;
  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full bg-transparent">
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar />
          <main className="mx-auto w-full max-w-[1400px] flex-1 space-y-6 px-3 py-6 sm:px-6">{children}</main>
        </div>
      </div>
      {ww.demoOpen ? <LiveDemo /> : null}
      <ChatDrawer />
    </SidebarProvider>
  );
}
