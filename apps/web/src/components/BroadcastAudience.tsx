import {
  Combobox,
  ComboboxButton,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from "@headlessui/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { TbCheck, TbChevronDown, TbX } from "react-icons/tb";

import type {
  AttributeCondition,
  AudienceCondition,
  TagCondition,
} from "@subscriber.dev/api-client/hooks";
import {
  previewBroadcastAudience,
  useListTags,
} from "@subscriber.dev/api-client/hooks";

import { BroadcastRecipients } from "./BroadcastRecipients";
import { monoStack } from "./Marketing";
import { menuContentClass, menuItemClass } from "./menuStyles";

type Rule = TagCondition | AttributeCondition;
const optedIn = { type: "optedIn" } as const;
const input = "min-w-0 rounded-md border bg-background px-3 py-2";
export function BroadcastSelect<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  compact = false,
}: {
  id?: string;
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  compact?: boolean;
}) {
  return (
    <Listbox value={value} onChange={onChange}>
      <ListboxButton
        id={id}
        aria-label={label}
        className={`flex min-w-0 items-center justify-between gap-3 rounded-md border bg-background text-left text-xs text-foreground transition-colors outline-none hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-foreground/30 data-open:border-foreground/30 ${compact ? "px-2.5 py-1" : "px-3 py-2"}`}
      >
        <span className="truncate">
          {options.find(([key]) => key === value)?.[1]}
        </span>
        <TbChevronDown
          aria-hidden="true"
          size={14}
          className="shrink-0 text-muted-foreground"
        />
      </ListboxButton>
      <ListboxOptions
        anchor={{ to: "bottom start", gap: 4 }}
        style={{ fontFamily: monoStack }}
        className={menuContentClass + " w-(--button-width)! min-w-28 text-xs"}
      >
        {options.map(([key, text]) => (
          <ListboxOption
            key={key}
            value={key}
            className={menuItemClass + " group justify-between text-xs!"}
          >
            <span>{text}</span>
            <TbCheck
              aria-hidden="true"
              size={14}
              className="invisible shrink-0 group-data-selected:visible"
            />
          </ListboxOption>
        ))}
      </ListboxOptions>
    </Listbox>
  );
}

function isRule(condition: AudienceCondition): condition is Rule {
  return condition.type === "tag" || condition.type === "attribute";
}

function describeAudience(audience: AudienceCondition): string {
  switch (audience.type) {
    case "optedIn":
      return "All opted-in subscribers";
    case "tag":
      return "Tagged “" + audience.tag + "”";
    case "attribute":
      return audience.op === "exists"
        ? audience.field + " exists"
        : audience.field +
            " " +
            audience.op +
            " “" +
            (audience.value ?? "") +
            "”";
    case "not":
      return "Exclude (" + describeAudience(audience.clause) + ")";
    case "and":
    case "or":
      return (
        "(" +
        audience.clauses.map(describeAudience).join(" " + audience.type + " ") +
        ")"
      );
  }
}

function parseAudience(value: AudienceCondition) {
  if (value.type === "optedIn") return { rules: [], any: false };
  if (value.type !== "and" || value.clauses[0]?.type !== "optedIn") return null;
  const [, ...rest] = value.clauses;
  const group = rest.length === 1 ? rest[0] : undefined;
  const any = group?.type === "or";
  const rules = any ? group.clauses : rest;
  return rules.every(isRule) ? { rules, any } : null;
}

export function incompleteAudience(value: AudienceCondition) {
  return parseAudience(value)?.rules.some((rule) =>
    rule.type === "tag"
      ? !rule.tag
      : !rule.field.trim() || (rule.op !== "exists" && !rule.value),
  );
}

function AudienceCount({
  audience,
  environment,
  user,
}: {
  audience: AudienceCondition;
  environment: string;
  user: string;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 300);
    return () => window.clearTimeout(timer);
  }, []);
  const result = useQuery({
    queryKey: ["dashboard", user, environment, "audience-count", audience],
    enabled: ready,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const response = await previewBroadcastAudience(
        { audience },
        { headers: { "x-environment-id": environment }, signal },
      );
      return response.data.matchedCount;
    },
  });
  if (result.isError && !result.isFetching)
    return (
      <button
        type="button"
        className="underline"
        onClick={() => void result.refetch()}
      >
        Count unavailable. Retry
      </button>
    );
  if (!ready || result.data === undefined) return <>Counting…</>;
  return (
    <BroadcastRecipients
      count={result.data}
      audience={audience}
      user={user}
      environment={environment}
    />
  );
}

export function BroadcastAudience({
  value,
  original,
  environment,
  user,
  readOnly,
  onChange,
}: {
  value: AudienceCondition;
  original?: AudienceCondition;
  environment: string;
  user: string;
  readOnly: boolean;
  onChange: (value: AudienceCondition) => void;
}) {
  const parsed = parseAudience(value);
  const { rules, any } = parsed ?? { rules: [], any: false };
  const tagRules = rules.filter((rule) => rule.type === "tag");
  const attributes = rules.filter((rule) => rule.type === "attribute");
  const selected = tagRules.map((rule) => rule.tag).filter(Boolean);
  function update(next: Rule[], matchAny = any) {
    onChange(
      next.length
        ? {
            type: "and",
            clauses: [
              optedIn,
              ...(matchAny && next.length > 1
                ? [{ type: "or" as const, clauses: next }]
                : next),
            ],
          }
        : optedIn,
    );
  }
  function changeTags(names: string[]) {
    const next = names.length ? names : [""];
    update([
      ...next.map((tag): TagCondition => ({ type: "tag", tag })),
      ...attributes,
    ]);
  }
  function addAttribute() {
    update([
      ...rules,
      { type: "attribute", field: "", op: "equals", value: "" },
    ]);
  }
  const incomplete = incompleteAudience(value);
  const custom = original && !parseAudience(original);
  return (
    <>
      <div className="grid min-w-0 gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <label htmlFor="broadcast-audience">Audience</label>
          {!readOnly && (
            <span
              role="status"
              aria-live="polite"
              className="text-muted-foreground tabular-nums"
            >
              {incomplete ? (
                "Complete filters to count"
              ) : (
                <AudienceCount
                  key={JSON.stringify(value)}
                  audience={value}
                  environment={environment}
                  user={user}
                />
              )}
            </span>
          )}
        </div>
        {readOnly ? (
          <span className={input + " break-words"}>
            {describeAudience(value)}
          </span>
        ) : (
          <BroadcastSelect
            id="broadcast-audience"
            label="Audience"
            options={[
              ["all", "All opted-in subscribers"],
              ["tags", "Filter by tag"],
              ["attributes", "Filter by attribute"],
              ...(tagRules.length && attributes.length
                ? [["mixed", "Tags and attributes"] as const]
                : []),
              ...(custom ? [["saved", "Saved audience"] as const] : []),
            ]}
            value={
              !parsed
                ? "saved"
                : tagRules.length
                  ? attributes.length
                    ? "mixed"
                    : "tags"
                  : attributes.length
                    ? "attributes"
                    : "all"
            }
            onChange={(choice) => {
              if (choice === "saved" && original) onChange(original);
              else if (choice === "tags")
                update(tagRules.length ? tagRules : [{ type: "tag", tag: "" }]);
              else if (choice === "attributes")
                update(
                  attributes.length
                    ? attributes
                    : [
                        {
                          type: "attribute",
                          field: "",
                          op: "equals",
                          value: "",
                        },
                      ],
                );
              else if (choice === "all") update([]);
            }}
          />
        )}
      </div>
      {!readOnly && !parsed && (
        <p className="col-span-full break-words text-muted-foreground">
          {describeAudience(value)}
        </p>
      )}
      {!readOnly && rules.length > 0 && (
        <div className="col-span-full -mt-1 min-w-0 space-y-3 rounded-lg border p-4">
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            {rules.length > 1 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                Opted-in subscribers matching
                <BroadcastSelect
                  label="Match filters"
                  compact
                  options={[
                    ["all", "all"],
                    ["any", "any"],
                  ]}
                  value={any ? "any" : "all"}
                  onChange={(choice) => update(rules, choice === "any")}
                />
                {attributes.length === 0
                  ? "of these tags"
                  : "of these conditions"}
              </div>
            ) : tagRules.length ? (
              "Opted-in subscribers with this tag"
            ) : (
              "Opted-in subscribers matching this attribute"
            )}
          </div>
          {tagRules.length > 0 && (
            <div className="flex items-center gap-2">
              <TagPicker
                environment={environment}
                user={user}
                selected={selected}
                onChange={changeTags}
              />
              {attributes.length > 0 && (
                <button
                  type="button"
                  aria-label="Remove tag filter"
                  className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-border hover:text-foreground"
                  onClick={() => update(attributes)}
                >
                  <TbX size={12} />
                </button>
              )}
            </div>
          )}
          {attributes.map((rule, index) => {
            function replace(next: AttributeCondition) {
              update([
                ...tagRules,
                ...attributes.map((item, i) => (i === index ? next : item)),
              ]);
            }
            return (
              <div key={index} className="flex flex-wrap items-center gap-2">
                <input
                  required
                  pattern=".*\S.*"
                  aria-label="Attribute name"
                  placeholder="Attribute name"
                  className={input + " w-32 flex-1"}
                  value={rule.field}
                  onChange={(event) =>
                    replace({ ...rule, field: event.target.value })
                  }
                />
                <BroadcastSelect<AttributeCondition["op"]>
                  label="Comparison"
                  options={[
                    ["equals", "equals"],
                    ["contains", "contains"],
                    ["exists", "exists"],
                  ]}
                  value={rule.op}
                  onChange={(op) =>
                    replace({
                      type: "attribute",
                      field: rule.field,
                      op,
                      value: op === "exists" ? undefined : (rule.value ?? ""),
                    })
                  }
                />

                {rule.op !== "exists" && (
                  <input
                    required
                    aria-label="Attribute value"
                    placeholder="Value"
                    className={input + " w-32 flex-1"}
                    value={rule.value ?? ""}
                    onChange={(event) =>
                      replace({ ...rule, value: event.target.value })
                    }
                  />
                )}

                {rules.length > 1 && (
                  <button
                    type="button"
                    className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-border hover:text-foreground"
                    aria-label="Remove attribute filter"
                    onClick={() =>
                      update([
                        ...tagRules,
                        ...attributes.filter((_, i) => i !== index),
                      ])
                    }
                  >
                    <TbX size={12} />
                  </button>
                )}
              </div>
            );
          })}
          <div className="flex flex-wrap gap-4 text-muted-foreground">
            {!tagRules.length && (
              <button
                type="button"
                className="hover:text-foreground"
                onClick={() => changeTags([])}
              >
                + Add tag filter
              </button>
            )}
            <button
              type="button"
              className="hover:text-foreground"
              onClick={addAttribute}
            >
              + Add attribute filter
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function TagPicker({
  environment,
  user,
  selected,
  onChange,
}: {
  environment: string;
  user: string;
  selected: string[];
  onChange: (names: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const tags = useListTags({
    request: { headers: { "x-environment-id": environment } },
    query: {
      staleTime: 30000,
      queryKey: ["dashboard", user, environment, "tags"],
    },
  });

  const available = tags.data?.status === 200 ? tags.data.data.tags : [];
  const options = available.filter((name) =>
    name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <div
      className="min-w-0 flex-1"
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement)
          event.preventDefault();
      }}
    >
      <Combobox
        multiple
        immediate
        value={selected}
        onChange={(names: string[]) => {
          setSearch("");
          onChange(names);
        }}
        onClose={() => setSearch("")}
      >
        <div className="relative flex min-w-0 flex-wrap items-center gap-1.5 rounded-md border bg-background p-1.5 focus-within:ring-1 focus-within:ring-foreground/40">
          {selected.length > 0 && (
            <div className="flex w-full flex-wrap gap-1.5">
              {selected.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-label={"Remove " + name}
                  className="inline-flex max-w-full items-center gap-1 rounded bg-border/60 px-2 py-1 hover:bg-border"
                  onClick={() =>
                    onChange(selected.filter((tag) => tag !== name))
                  }
                >
                  <span className="truncate">{name}</span>
                  <TbX className="shrink-0 text-muted-foreground" size={10} />
                </button>
              ))}
            </div>
          )}
          <ComboboxInput
            aria-label="Search tags"
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent py-1 pr-8 pl-1.5 outline-none"
            placeholder={selected.length ? "Add another tag…" : "Search tags…"}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <ComboboxButton
            aria-label="Show tags"
            className="absolute right-2 bottom-1.5 rounded p-1 text-muted-foreground hover:bg-border"
          >
            <TbChevronDown size={14} />
          </ComboboxButton>
        </div>
        <ComboboxOptions
          style={{ fontFamily: monoStack }}
          anchor={{ to: "bottom start", gap: 10, offset: -7 }}
          className={
            menuContentClass +
            " max-h-56! w-[calc(var(--input-width)+14px)]! text-xs"
          }
        >
          {options.map((name) => (
            <ComboboxOption
              key={name}
              value={name}
              className={menuItemClass + " group !text-xs"}
            >
              <span className="min-w-0 flex-1 break-words">{name}</span>
              <TbCheck
                className="invisible shrink-0 group-data-selected:visible"
                size={14}
              />
            </ComboboxOption>
          ))}
          {!options.length && (
            <div className="p-2 text-muted-foreground">
              {tags.isPending
                ? "Loading tags…"
                : tags.isError
                  ? "Couldn’t load tags."
                  : available.length
                    ? "No matching tags."
                    : "No tags in this environment yet."}
            </div>
          )}
        </ComboboxOptions>
      </Combobox>
      {tags.isError && (
        <button
          type="button"
          className="mt-2 underline"
          onClick={() => void tags.refetch()}
        >
          Retry loading tags
        </button>
      )}
    </div>
  );
}
