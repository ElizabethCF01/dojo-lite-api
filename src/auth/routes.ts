import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../db/client.js';
import { classes, enrollments, users } from '../db/schema.js';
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
  joinCode: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const avatarSchema = z.object({
  avatar: z.record(z.string(), z.string()).nullable(),
});

export const authRoutes = new Hono<AppEnv>()
  .post('/register', validate('json', registerSchema), async (c) => {
    const { email, password, name, role, joinCode } = c.req.valid('json');

    const existing = await db.query.users.findFirst({
      where: eq(users.email, email),
    });
    if (existing) {
      throw new HTTPException(409, { message: 'Email already registered' });
    }

    // Students may join a class on sign-up via its code. Validate before
    // creating anything so we never leave an orphaned account.
    let targetClassId: string | null = null;
    if (role === 'student' && joinCode) {
      const target = await db.query.classes.findFirst({
        where: eq(classes.joinCode, joinCode.toUpperCase()),
      });
      if (!target) {
        throw new HTTPException(404, { message: 'No class with that code' });
      }
      targetClassId = target.id;
    }

    const passwordHash = await hashPassword(password);
    const user = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({ email, passwordHash, name, role })
        .returning({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          avatar: users.avatar,
        });
      if (!created) {
        throw new HTTPException(500, { message: 'Failed to create user' });
      }
      if (targetClassId) {
        await tx
          .insert(enrollments)
          .values({ classId: targetClassId, studentId: created.id });
      }
      return created;
    });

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
        avatar: user.avatar,
      },
      token,
    });
  })
  .get('/me', authMiddleware, (c) => c.json({ user: c.get('user') }))
  .patch(
    '/me/avatar',
    authMiddleware,
    validate('json', avatarSchema),
    async (c) => {
      const { avatar } = c.req.valid('json');
      await db
        .update(users)
        .set({ avatar: avatar ? JSON.stringify(avatar) : null })
        .where(eq(users.id, c.get('user').id));
      return c.json({ ok: true });
    },
  );
