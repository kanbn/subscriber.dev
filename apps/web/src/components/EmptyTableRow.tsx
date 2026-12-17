import { TbInbox, TbSearchOff } from "react-icons/tb";

export function EmptyTableRow({
  columns,
  label,
  searching,
}: {
  columns: number;
  label: string;
  searching: boolean;
}) {
  const Icon = searching ? TbSearchOff : TbInbox;
  return (
    <tr className="border-t">
      <td colSpan={columns} className="py-10">
        <div
          role="status"
          className="flex items-center justify-center gap-2 text-xs text-muted-foreground"
        >
          <Icon size={16} aria-hidden="true" />
          No {label} found
        </div>
      </td>
    </tr>
  );
}
