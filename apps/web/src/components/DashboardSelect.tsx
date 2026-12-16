import {
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from "@headlessui/react";
import { TbCheck, TbChevronDown } from "react-icons/tb";

import { monoStack } from "./Marketing";
import { menuContentClass, menuItemClass } from "./menuStyles";

export function DashboardSelect<T extends string>({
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
            <span className="min-w-0 wrap-anywhere">{text}</span>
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
