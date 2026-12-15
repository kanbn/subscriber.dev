import type { ReactNode } from "react";

export function DashboardHeader({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="relative z-10 mb-6 flex w-full items-center justify-between gap-3">
      <h1 className="font-bold tracking-tight text-neutral-900 sm:text-base dark:text-dark-1000">
        {title}
      </h1>
      {children}
    </header>
  );
}
