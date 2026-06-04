import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../db/client.js';
import { users } from '../db/schema.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import type { AppEnv } from '../lib/types.js';
import { validate } from '../lib/validate.js';
import { signToken } from './jwt.js';
import { authMiddleware } from './middleware.js';

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1),
  role: z.enum(['teacher', 'student']),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const authRoutes = new Hono<AppEnv>()
  .post('/register', validate('json', registerSchema), async (c) => {
    const { email, password, name, role } = c.req.valid('json');

    const existing = await db.query.users.findFirst({
      where: eq(users.email, email),
    });
    if (existing) {
      throw new HTTPException(409, { message: 'Email already registered' });
    }

    const passwordHash = await hashPassword(password);
    const [user] = await db
      .insert(users)
      .values({ email, passwordHash, name, role })
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
      });

    if (!user) {
      throw new HTTPException(500, { message: 'Failed to create user' });
    }

    const token = await signToken(user);
    return c.json({ user, token }, 201);
  })
  .post('/login', validate('json', loginSchema), async (c) => {
    const { email, password } = c.req.valid('json');

    const user = await db.query.users.findFirst({
      where: eq(users.email, email),
    });
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new HTTPException(401, { message: 'Invalid credentials' });
    }

    const token = await signToken({
      id: user.id,
      email: user.email,
      role: user.role,
    });
    return c.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
      token,
    });
  })
  // Returns the current user — handy smoke test for a guarded route.
  .get('/me', authMiddleware, (c) => c.json({ user: c.get('user') }));
