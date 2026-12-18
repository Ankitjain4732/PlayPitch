import { hash } from '@node-rs/argon2';

export const hashPassword = (p: string) => hash(p, { algorithm: 2 /* argon2id */, memoryCost: 19456, timeCost: 2 });

/** At least 10 characters with a letter and a digit. */
export function passwordProblem(p: string): string | null {
  if (p.length < 10) return 'Use at least 10 characters.';
  if (p.length > 200) return 'Use at most 200 characters.';
  if (!/[a-zA-Z]/.test(p) || !/\d/.test(p)) return 'Use at least one letter and one digit.';
  return null;
}
