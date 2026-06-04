import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { verify } from 'hono/jwt';
import { env } from '../lib/env.js';
import type { AppEnv, Role } from '../lib/types.js';

/** Verifies the `Authorization: Bearer <token>` header and attaches the user. */
export const authMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header('Authorization');
  if (!header?.startsWith('Bearer ')) {
    throw new HTTPException(401, { message: 'Missing bearer token' });
  }
  const token = header.slice('Bearer '.length);
  try {
    const payload = await verify(token, env.JWT_SECRET, 'HS256');
    c.set('user', {
      id: payload.sub as string,
      email: payload.email as string,
      role: payload.role as Role,
    });
  } catch {
    throw new HTTPException(401, { message: 'Invalid or expired token' });
  }
  await next();
});

/** Guards a route to one or more roles. Use after `authMiddleware`. */
export function requireRole(...roles: Role[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    if (!roles.includes(user.role)) {
      throw new HTTPException(403, {
        message: `Requires role: ${roles.join(' or ')}`,
      });
    }
    await next();
  });
}
