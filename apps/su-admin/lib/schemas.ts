import { z } from 'zod';
import { devMode } from './dev';

const optText = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();
export const Domain = z.string().trim().toLowerCase().regex(/^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z0-9-]{2,}$/, 'a domain like play.example.com');
export const ApiUrl = z.string().trim().url().refine(
  (u) => u.startsWith('https://') || (devMode() && u.startsWith('http://localhost')),
  'must start with https://');

export const SiteCreate = z.object({
  name: z.string().trim().min(1).max(100),
  domain: Domain,
  api_base_url: ApiUrl,
  contact_name: optText(100),
  contact_email: z.string().trim().email().max(200).or(z.literal('')).transform((v) => v || null).nullable().optional(),
  notes: optText(2000),
});
export const SitePatch = SiteCreate.partial();

export const OrgCreate = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/, '2 to 40 lowercase letters, digits or dashes'),
  primary_domain: Domain.or(z.literal('')).transform((v) => v || null).nullable().optional(),
  daily_push_cap: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
});
export const OrgPatch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  primary_domain: Domain.or(z.literal('')).transform((v) => v || null).nullable().optional(),
  daily_push_cap: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
});
