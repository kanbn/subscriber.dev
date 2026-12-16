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
      {Array.from({ length: columns }, (_, column) =>
        twoLines && column === columns - 1 ? (
          <td key={column} className="px-3">
            <div className="ml-auto grid size-7 place-items-center">
              <div className="h-1 w-4 rounded bg-border" />
            </div>
          </td>
        ) : (
          <td
            key={column}
            className={twoLines ? "py-3 first:pl-3" : "py-3 pr-3 last:pr-0"}
          >
            <div
              className={`h-2.5 rounded bg-border ${column === columns - (twoLines ? 2 : 1) ? "ml-auto" : ""}`}
              style={{
                width:
                  twoLines && column === 0
                    ? ["72%", "48%", "83%", "64%", "52%", "78%"][row]
                    : row % 2
                      ? "60%"
                      : "75%",
                maxWidth:
                  column === 0 ? (twoLines ? "18rem" : "12rem") : "7rem",
              }}
            />
            {twoLines && column === 0 && (
              <div className="mt-2 h-2 w-1/3 max-w-28 rounded bg-border" />
            )}
          </td>
        ),
      )}
    </tr>
  ));
}
