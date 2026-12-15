export function TableSkeletonRows({
  columns,
  twoLines = false,
}: {
  columns: number;
  twoLines?: boolean;
}) {
  return Array.from({ length: 6 }, (_, row) => (
    <tr
      key={row}
      aria-hidden="true"
      className={`border-t motion-safe:animate-pulse ${twoLines ? "h-14" : "h-10"}`}
    >
      {Array.from({ length: columns }, (_, column) => (
        <td key={column} className="py-3 pr-3 last:pr-0">
          <div
            className={`h-2.5 rounded bg-border ${column === columns - 1 ? "ml-auto" : ""}`}
            style={{
              width: row % 2 ? "60%" : "75%",
              maxWidth: column === 0 ? "12rem" : "7rem",
            }}
          />
          {twoLines && column === 0 && (
            <div className="mt-2 h-2 w-1/3 max-w-28 rounded bg-border" />
          )}
        </td>
      ))}
    </tr>
  ));
}
