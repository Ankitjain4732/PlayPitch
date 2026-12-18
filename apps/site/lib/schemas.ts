import { z } from 'zod';

export const optText = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();
export const Phone = z.string().trim().max(30).regex(/^[0-9+\-() ]*$/, 'digits, spaces and + - ( ) only').transform((v) => v || null).nullable().optional();
export const Username = z.string().trim().regex(/^[a-zA-Z0-9_.]{3,30}$/, '3 to 30 letters, digits, _ or .');
export const Amount = z.number().int().positive().max(1_000_000_000);
export const Key = z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9_.:-]+$/);
