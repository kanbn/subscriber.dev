import { useEffect, useState } from "react";

import { DashboardHeader } from "./DashboardHeader";

export function ListSearchHeader({
  title,
  setSearch,
}: {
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
      <input
        type="search"
        aria-label={label}
        placeholder={label + "…"}
        value={input}
        onChange={(event) => setInput(event.target.value)}
        className="w-48 max-w-[55%] min-w-0 rounded-md border border-border bg-background px-3 py-2 text-xs"
      />
    </DashboardHeader>
  );
}
