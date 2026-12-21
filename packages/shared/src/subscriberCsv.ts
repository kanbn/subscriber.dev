import { z } from "zod";

export const maxCsvBytes = 250 * 1024 * 1024;
export const subscriberFields = [
  ["email", "Email"],
  ["name", "Display name"],
  ["firstName", "First name"],
  ["lastName", "Last name"],
  ["phone", "Phone"],
  ["externalId", "External ID"],
] as const;

export const csvFields = [
  ["skip", "Skip column"],
  ...subscriberFields,
  ["subscribed", "Subscribed"],
  ["unsubscribed", "Unsubscribed"],
  ["listStatus", "List status"],
] as const;
export type Field = (typeof csvFields)[number][0];
export type Row = Partial<
  Record<(typeof subscriberFields)[number][0], string>
> & { optOut?: boolean; listOptOut?: boolean };
export interface ParsedCsv {
  headers: string[];
  rows: string[][];
  lines: number[];
}
export interface CsvFile extends ParsedCsv {
  fields: Field[];
}

function guessField(header: string): Field {
  const key = header.toLowerCase().replace(/[ _-]/g, "");
  if (key === "emailaddress") return "email";
  if (key === "fullname" || key === "displayname") return "name";
  if (key === "phonenumber") return "phone";
  if (
    [
      "status",
      "acceptsmarketing",
      "acceptsemailmarketing",
      "acceptsmarketingemails",
      "emailmarketing",
      "emailmarketingconsent",
      "emailmarketingoptin",
      "marketingoptin",
      "marketingemails",
      "emailconsent",
      "optin",
      "emailoptin",
      "emailoptedin",
      "marketingstatus",
      "emailsubscribed",
      "emailpreference",
      "preferences.email",
      "optedin",
      "emailstatus",
      "subscriptionstatus",
      "emailmarketingstatus",
    ].includes(key)
  )
    return "subscribed";
  if (
    [
      "donotemail",
      "donotcontact",
      "marketingoptout",
      "optout",
      "optedout",
      "emailoptout",
      "emailunsubscribed",
      "emailoptedout",
    ].includes(key)
  )
    return "unsubscribed";
  return (
    csvFields.find(([field]) => field.toLowerCase() === key)?.[0] ?? "skip"
  );
}

export function mapColumns(file: ParsedCsv): CsvFile {
  return { ...file, fields: file.headers.map(guessField) };
}

const email = z.email();
export function mappingIssues({
  fields,
  headers,
}: Pick<CsvFile, "fields" | "headers">) {
  const issues: string[] = [];
  const mapped = fields
    .filter((field) => field !== "skip")
    .map((field) => (field === "unsubscribed" ? "subscribed" : field));
  if (new Set(mapped).size !== mapped.length)
    issues.push("Map each subscriber field only once.");
  if (!mapped.includes("email") && !mapped.includes("externalId"))
    issues.push("Map an email or external ID column.");
  for (const [i, header] of headers.entries()) {
    const guessed = guessField(header);
    if (guessed === "listStatus" && fields[i] !== "listStatus")
      issues.push("Map the List status column to List status.");
    if (
      (guessed === "subscribed" || guessed === "unsubscribed") &&
      fields[i] !== guessed
    ) {
      issues.push(
        "Map “" +
          header +
          "” to " +
          (guessed === "subscribed" ? "Subscribed" : "Unsubscribed") +
          " or correct the CSV header.",
      );
    } else if (
      /unsubscr|subscri(ption[ _-]?status|bed)|opt[ _-]?(in|out|ed)|suppress|email[ _-]?status|consent|marketing|do[ _-]?not[ _-]?(contact|email|mail)|permission|bounc|complaint|blacklist|blocklist/i.test(
        header,
      ) &&
      guessed === "skip"
    )
      issues.push(
        "Review the subscription column “" +
          header +
          "”. Rename it to Subscribed or Unsubscribed after checking the values.",
      );
  }
  return issues;
}

export function parseContact(fields: Field[], values: string[]) {
  const row: Row = {};
  const errors: string[] = [];
  const issue = (message: string) => errors.push(message);
  for (const [i, field] of fields.entries()) {
    const value = values[i]?.trim();
    if (field === "skip") continue;
    if (!value) {
      if (
        field === "subscribed" ||
        field === "unsubscribed" ||
        field === "listStatus"
      )
        issue("Missing subscription status.");
      continue;
    }
    if (
      field === "subscribed" ||
      field === "unsubscribed" ||
      field === "listStatus"
    ) {
      const flag = value.toLowerCase();
      const yes = ["true", "yes", "1"].includes(flag);
      const no = ["false", "no", "0"].includes(flag);
      if (flag === "unsubscribed" || (field !== "unsubscribed" ? no : yes)) {
        if (field === "listStatus") row.listOptOut = true;
        else row.optOut = true;
      } else if (flag !== "subscribed" && !yes && !no)
        issue("Unknown subscription status.");
      // New subscribers default to subscribed. Never opt an existing contact back in.
    } else {
      if (value.includes("\0")) issue("Unsupported character.");
      else if (value.length > 255) issue("Field exceeds 255 characters.");
      else row[field] = value;
    }
  }
  if (!row.externalId && !row.email) issue("Missing email or external ID.");
  if (row.email && !email.safeParse(row.email).success) issue("Invalid email.");
  return { data: row, error: errors.length ? errors.join(" ") : null };
}
