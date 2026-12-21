import { createZodDto } from "nestjs-zod";
import { z } from "zod";

const name = z.string().trim().min(1).max(255);
export const AvatarFieldsSchema = z.object({ name: name.optional() });
export class AvatarFieldsDto extends createZodDto(AvatarFieldsSchema) {}
// Older terminal clients submit both fields, using "" for absent values.
export const UpdateUserSchema = z.object({
  name: name.or(z.literal("")).optional(),
  image: z
    .url({ protocol: /^https?$/ })
    .max(255)
    .or(z.literal(""))
    .nullable()
    .optional(),
});

export const UserResponseSchema = z.object({
  publicId: z.string(),
  name: z.string().nullable(),
  email: z.string(),
  image: z.string().nullable(),
});

export const UpdateUserResponseSchema = z.object({
  publicId: z.string(),
  name: z.string().nullable(),
  image: z.string().nullable(),
});

export const AgentResponseSchema = z.object({
  clientId: z.string(),
  name: z.string().nullable(),
  connectedAt: z.iso.datetime(),
});

export class UpdateUserDto extends createZodDto(UpdateUserSchema) {}
export class UserResponseDto extends createZodDto(UserResponseSchema) {}
export class UpdateUserResponseDto extends createZodDto(
  UpdateUserResponseSchema,
) {}
export class AgentResponseDto extends createZodDto(AgentResponseSchema) {}
