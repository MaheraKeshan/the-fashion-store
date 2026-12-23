import { z } from 'zod';

const emailSchema = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((email) => email.toLowerCase());

export const adminLoginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1).max(128),
  })
  .strict();

export const createAdminAccountSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(14).max(128),
  })
  .strict();

export const createAdminInvitationSchema = z
  .object({
    email: emailSchema,
  })
  .strict();

export const acceptAdminInvitationSchema = z
  .object({
    token: z.string().trim().min(32).max(256),
    email: emailSchema,
    password: z.string().min(14).max(128),
  })
  .strict();

export const adminAccountIdSchema = z
  .string()
  .regex(/^[a-f\d]{24}$/i, 'Invalid administrator account identifier.');

export const listAdminInvitationsQuerySchema = z
  .object({
    cursor: z
      .string()
      .regex(/^\d{13}_[a-f\d]{24}$/i)
      .optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export type AdminLogin = z.infer<typeof adminLoginSchema>;
