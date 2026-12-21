import {
  Combobox,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
} from "@headlessui/react";
import { useState } from "react";
import { TbPlus, TbX } from "react-icons/tb";

import { useListTags } from "@subscriber.dev/api-client/hooks";

export function SubscriberTags({
  user,
  environment,
  selected,
  onChange,
  disabled,
}: {
  user: string;
  environment: string;
  selected: string[];
  onChange: (tags: string[]) => void;
  disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const query = useListTags({
    request: { headers: { "x-environment-id": environment } },
    query: {
      enabled: !disabled,
      staleTime: 30000,
      queryKey: ["dashboard", user, environment, "tags"],
    },
  });
  const available = query.data?.status === 200 ? query.data.data.tags : [];
  const value = search.trim();
  const matches = available.filter(
    (tag) =>
      !selected.includes(tag) &&
      tag.toLowerCase().includes(value.toLowerCase()),
  );
  const create =
    value && !selected.includes(value) && !available.includes(value);
  const option =
    "flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 wrap-anywhere data-focus:bg-border/60";
  return (
    <div
      className="grid min-w-0 gap-1"
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement)
          event.preventDefault();
      }}
    >
      <label htmlFor="subscriber-tags">Tags</label>
      <Combobox
        immediate
        disabled={disabled}
        value={null}
        onChange={(tag: string | null) => {
          if (tag && !selected.includes(tag)) onChange([...selected, tag]);
          setSearch("");
        }}
        onClose={() => setSearch("")}
      >
        <div className="relative flex min-w-0 flex-wrap items-center gap-1.5 rounded-md border bg-background px-2 py-1.5 focus-within:ring-1 focus-within:ring-foreground/40">
          {selected.map((tag) => (
            <button
              type="button"
              key={tag}
              aria-label={"Remove " + tag}
              title={tag}
              onClick={() => onChange(selected.filter((t) => t !== tag))}
              className="inline-flex max-w-full items-center gap-1 rounded bg-border/60 px-1.5 py-1 hover:bg-border"
            >
              <span className="truncate">{tag}</span>
              <TbX className="shrink-0 text-muted-foreground" size={11} />
            </button>
          ))}
          <ComboboxInput
            id="subscriber-tags"
            placeholder={
              selected.length ? "Add tag…" : "Search or create a tag…"
            }
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            autoComplete="off"
            maxLength={100}
            className="min-w-24 flex-1 bg-transparent px-1 py-0.5 outline-none"
          />
          <ComboboxOptions
            modal={false}
            className="absolute inset-x-0 bottom-full z-10 mb-1 max-h-40 overflow-auto rounded-md border bg-background p-1 shadow-md empty:hidden"
          >
            {create && (
              <ComboboxOption value={value} className={option}>
                <TbPlus size={13} className="shrink-0" />
                <span>Create “{value}”</span>
              </ComboboxOption>
            )}
            {matches.map((tag) => (
              <ComboboxOption key={tag} value={tag} className={option}>
                {tag}
              </ComboboxOption>
            ))}
            {!matches.length && !create && (
              <div className="px-2 py-1.5 text-muted-foreground">
                {selected.includes(value)
                  ? "Tag already added"
                  : query.isPending
                    ? "Loading tags…"
                    : query.isError
                      ? "Couldn’t load suggestions"
                      : "Type a name to create a tag"}
              </div>
            )}
          </ComboboxOptions>
        </div>
      </Combobox>
    </div>
  );
}
