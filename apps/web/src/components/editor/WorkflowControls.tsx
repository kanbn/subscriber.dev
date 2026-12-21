import { useState } from "react";
import { TbMail, TbPlus, TbWebhook, TbX } from "react-icons/tb";

import type { WorkflowResponseDto } from "@subscriber.dev/api-client/hooks";
import { useListTriggerSources } from "@subscriber.dev/api-client/hooks";

import { DashboardSelect } from "../DashboardSelect";
import { liquidLabel } from "./extensions";

type Conditions = WorkflowResponseDto["exitConditions"];
const action =
  "inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-muted-foreground hover:bg-border/50 hover:text-foreground disabled:opacity-50";
const field = "min-w-0 rounded-md border bg-background px-3 py-2 text-xs";
const add =
  "flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed py-2 text-muted-foreground hover:bg-border/30 hover:text-foreground disabled:opacity-50";

export function SubjectText({ value }: { value: string }) {
  return (
    <>
      {value.split(/(\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\})/g).map((part, i) =>
        i % 2 ? (
          <span
            key={i}
            className={
              "liquid-chip" + (part.startsWith("{%") ? " liquid-tag" : "")
            }
            title={part}
          >
            {liquidLabel(part)}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

// Keep an ordinary input for editing the full Liquid expression, including filters.
export function WorkflowSubject({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-w-0 items-center gap-3 border-b py-3 focus-within:border-foreground/50">
      <span className="w-24 shrink-0 text-muted-foreground">Subject</span>
      <span className="relative min-w-0 flex-1">
        <input
          name="subject"
          value={value}
          required
          maxLength={500}
          onChange={(e) => onChange(e.target.value)}
          className="peer block w-full bg-transparent py-1 text-transparent outline-none placeholder:text-transparent focus:text-foreground focus:placeholder:text-muted-foreground"
          placeholder="Add a subject"
        />
        <span
          aria-hidden="true"
          className="subject-tokens pointer-events-none absolute inset-0 truncate leading-6 whitespace-pre peer-focus:hidden"
        >
          {value ? (
            <SubjectText value={value} />
          ) : (
            <span className="text-muted-foreground">Add a subject</span>
          )}
        </span>
      </span>
    </label>
  );
}

export function AddStep({
  onAdd,
  disabled,
}: {
  onAdd: (type: "email" | "webhook") => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2">
      {open ? (
        <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
          {(["email", "webhook"] as const).map((type) => (
            <button
              key={type}
              type="button"
              className={add}
              disabled={disabled}
              onClick={() => {
                setOpen(false);
                onAdd(type);
              }}
            >
              {type === "email" ? (
                <>
                  <TbMail size={14} />
                  Email
                </>
              ) : (
                <>
                  <TbWebhook size={14} />
                  Webhook
                </>
              )}
            </button>
          ))}
          <button
            type="button"
            aria-label="Cancel adding step"
            className={action}
            onClick={() => setOpen(false)}
          >
            <TbX size={14} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          className={add}
          onClick={() => setOpen(true)}
        >
          <TbPlus size={14} />
          Add step
        </button>
      )}
    </div>
  );
}

const units = [
  ["60000", "Minutes"],
  ["3600000", "Hours"],
  ["86400000", "Days"],
] as const;
export function StepDelay({
  first,
  onChange,
  delay,
}: {
  first: boolean;
  delay: number;
  onChange: (ms: number) => void;
}) {
  const initial =
    delay && delay % 86400000 === 0
      ? "86400000"
      : delay && delay % 3600000 === 0
        ? "3600000"
        : "60000";
  const [amount, setAmount] = useState(String(delay / Number(initial)));
  const [unit, setUnit] = useState(initial);
  function change(value: string, multiplier: string) {
    if (!/^\d{0,6}$/.test(value)) return;
    setAmount(value);
    setUnit(multiplier);
    onChange(Number(value) * Number(multiplier));
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2">
        Wait
        <input
          className={field + " w-20"}
          inputMode="numeric"
          value={amount}
          onFocus={(e) => e.target.select()}
          onBlur={() => setAmount(String(Number(amount)))}
          onChange={(e) => change(e.target.value, unit)}
        />
      </label>
      <DashboardSelect
        label="Wait unit"
        value={unit}
        options={units}
        onChange={(next) => change(amount, next)}
      />
      <span className="text-muted-foreground">
        {first ? "after the trigger" : "after the previous step"}
      </span>
    </div>
  );
}

export function WorkflowEvents({
  trigger = false,
  conditions,
  environment,
  user,
  onChange,
  disabled,
}: {
  trigger?: boolean;
  conditions: Conditions;
  environment: string;
  user: string;
  onChange: (items: Conditions) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState("");
  const [event, setEvent] = useState("");
  const query = useListTriggerSources({
    request: { headers: { "x-environment-id": environment } },
    query: {
      queryKey: ["dashboard", user, environment, "trigger-sources"],
      enabled: open,
      retry: false,
    },
  });
  const connected =
    query.data?.data.sources.filter(
      (source) => source.connected && (trigger || source.source !== "lists"),
    ) ?? [];
  const source =
    connected.find((item) => item.source === provider) ?? connected[0];
  const available =
    source?.events.filter(
      (item) =>
        !conditions.some(
          (c) => c.source === source.source && c.event === item.name,
        ),
    ) ?? [];
  const selected = available.find((item) => item.name === event);
  function close() {
    setOpen(false);
    setEvent("");
    setProvider("");
  }
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <legend className="mb-2 font-medium">
        {trigger ? "Triggers" : "Exit conditions"}
      </legend>
      {conditions.map((item, i) => (
        <div
          key={item.source + ":" + item.event}
          className="flex items-center justify-between gap-2"
        >
          <span className="min-w-0 wrap-anywhere text-muted-foreground">
            {item.source} · {item.label}
            {!item.active && " (disconnected)"}
          </span>
          <button
            type="button"
            aria-label={"Remove " + item.label}
            className={action}
            onClick={() =>
              onChange(conditions.filter((_, index) => index !== i))
            }
          >
            <TbX size={14} />
          </button>
        </div>
      ))}
      {open ? (
        <div className="grid gap-3 rounded-md border p-3">
          <p className="text-muted-foreground">
            {trigger
              ? "Start this workflow when a subscriber triggers this event."
              : "Stop future steps when a subscriber triggers this event."}
          </p>
          {query.isPending ? (
            <p role="status">Loading events…</p>
          ) : query.isError ? (
            <p role="alert">
              Couldn’t load events.{" "}
              <button
                type="button"
                className="underline"
                onClick={() => void query.refetch()}
              >
                Retry
              </button>
            </p>
          ) : !source ? (
            <p>
              Connect an event source such as Stripe in this environment to add
              {trigger ? "a trigger." : "an exit condition."}
            </p>
          ) : (
            <>
              <DashboardSelect
                label="Event source"
                options={connected.map(
                  (item) => [item.source, item.name] as const,
                )}
                value={source.source}
                onChange={(next) => {
                  setProvider(next);
                  setEvent("");
                }}
              />
              {available.length ? (
                <DashboardSelect
                  label={trigger ? "Trigger event" : "Exit event"}
                  value={selected?.name ?? ""}
                  options={[
                    ["", "Select event…"],
                    ...available.map(
                      (item) => [item.name, item.label] as const,
                    ),
                  ]}
                  onChange={setEvent}
                />
              ) : (
                <p>All available events have been added.</p>
              )}
            </>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className={action} onClick={close}>
              Cancel
            </button>
            {source && !query.isError && (
              <button
                type="button"
                className="rounded-md bg-foreground px-3 py-2 text-background disabled:opacity-40"
                disabled={!selected}
                onClick={() => {
                  if (!selected) return;
                  onChange([
                    ...conditions,
                    {
                      source: source.source,
                      event: selected.name,
                      label: selected.label,
                      active: true,
                    },
                  ]);
                  close();
                }}
              >
                {trigger ? "Add trigger" : "Add condition"}
              </button>
            )}
          </div>
        </div>
      ) : conditions.length < 50 ? (
        <button type="button" className={add} onClick={() => setOpen(true)}>
          <TbPlus size={14} />
          {trigger ? "Add trigger" : "Add exit condition"}
        </button>
      ) : null}
    </fieldset>
  );
}
