import type { ReactNode } from "react";

export function DashboardHeader({
  title,
  compact = false,
  children,
}: {
  title: string;
  compact?: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="relative z-10 mb-6 flex w-full flex-wrap items-center justify-between gap-3">
      <h1
        className={`tracking-tight text-neutral-900 dark:text-dark-1000 ${compact ? "text-base font-semibold" : "font-bold sm:text-base"}`}
      >
        {title}
      </h1>
      {children}
    </header>
  );
}
