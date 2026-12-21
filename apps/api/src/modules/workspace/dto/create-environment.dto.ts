import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const CreateEnvironmentSchema = z.object({
  name: z.string().trim().min(1).max(255),
});

export class CreateEnvironmentDto extends createZodDto(
  CreateEnvironmentSchema,
) {}

export class RenameEnvironmentDto extends createZodDto(
  CreateEnvironmentSchema,
) {}
