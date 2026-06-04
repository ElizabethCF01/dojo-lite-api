import { sign } from 'hono/jwt';
import { env } from '../lib/env.js';
import type { AuthUser } from '../lib/types.js';

const ONE_WEEK_SECONDS = 60 * 60 * 24 * 7;

/** Signs a JWT carrying the user's id, email and role. */
export function signToken(user: AuthUser): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      iat: now,
      exp: now + ONE_WEEK_SECONDS,
    },
    env.JWT_SECRET,
  );
}
