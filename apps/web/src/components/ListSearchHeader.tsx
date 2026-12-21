import { useEffect, useState } from "react";

import { DashboardHeader } from "./DashboardHeader";

export const listCreateClass =
  "shrink-0 rounded-md border border-transparent bg-foreground px-3 py-2 text-xs text-background hover:bg-foreground/90 disabled:opacity-50";

export function ListSearchHeader({
  title,
  setSearch,
  children,
}: {
  children?: React.ReactNode;
  title: string;
  setSearch: (value: string) => void;
}) {
  const label = "Search " + title.toLowerCase();
  const [input, setInput] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(input.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [input, setSearch]);
  return (
    <DashboardHeader title={title}>
      <div className="flex min-w-0 items-center justify-end gap-2 max-sm:w-full max-sm:flex-wrap">
        <input
          type="search"
          aria-label={label}
          placeholder={label + "…"}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          className="w-48 max-w-full min-w-0 rounded-md border border-border bg-background px-3 py-2 text-xs max-sm:min-w-32 max-sm:flex-1"
        />
        {children}
      </div>
    </DashboardHeader>
  );
}
