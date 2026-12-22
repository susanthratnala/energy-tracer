import { cn } from "@/lib/utils";

/** Electricity bolt inside an open monitoring ring. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn("size-8", className)} aria-hidden="true">
      <rect width="64" height="64" rx="14" className="fill-sidebar-accent" />
      <circle
        cx="32"
        cy="32"
        r="19"
        fill="none"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray="92 28"
        transform="rotate(-62 32 32)"
        className="stroke-sidebar-primary"
      />
      <path d="M35 16 22 35h9l-2 13 13-19h-9z" className="fill-sidebar-accent-foreground" />
    </svg>
  );
}
