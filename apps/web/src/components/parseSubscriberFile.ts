import { parse } from "csv-parse/browser/esm/sync";

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
  lines: number[];
}

export function parseSubscriberFile(text: string): ParsedCsv {
  const lines: number[] = [];
  let records: string[][];
  try {
    // csv-parse counts CR and LF separately inside quoted fields.
    records = parse(text.replace(/\r\n?/g, "\n"), {
      bom: true,
      skip_empty_lines: true,
      trim: true,
      to: 2,
      max_record_size: 1024 * 1024,
      on_record: (record: string[], info: { lines: number }) => {
        if (record.length > 100)
          throw new RangeError("Choose a CSV with up to 100 columns.");
        // The parser reports the last physical line, including quoted newlines.
        let start = info.lines;
        for (const cell of record)
          start -= cell.match(/\r\n|\r|\n/g)?.length ?? 0;
        lines.push(start);
        return record;
      },
    });
  } catch (error) {
    if (error instanceof RangeError) throw error;
    throw new Error("Check the CSV for mismatched quotes or uneven columns.");
  }
  const [headers, ...rows] = records;
  if (!headers || !rows.length)
    throw new Error("Include a header and at least one subscriber.");
  if (headers.some((h) => !h.trim()))
    throw new Error("Give each column a header.");
  return { headers, rows, lines: lines.slice(1) };
}
