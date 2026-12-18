import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const UpdateWorkspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe("Workspace display name. Renaming keeps the same ID and slug."),
  postalAddress: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .transform((value) => (value === "" ? null : value))
    .optional()
    .describe(
      "The business's physical postal address, shown in every email's footer. Shown on one line; line breaks become commas. Send null or an empty string to remove it.",
    ),
  poweredBy: z
    .boolean()
    .optional()
    .describe(
      'Whether emails end with a small "Powered by subscriber.dev" line. Paid plans can turn it off; the free plan always shows it.',
    ),
});

export class UpdateWorkspaceDto extends createZodDto(UpdateWorkspaceSchema) {}
