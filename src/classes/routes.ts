import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { authMiddleware, requireRole } from '../auth/middleware.js';
import { db } from '../db/client.js';
import { classes, enrollments, users } from '../db/schema.js';
import { assertClassMember, assertClassOwner } from '../lib/access.js';
import type { AppEnv } from '../lib/types.js';
import { validate } from '../lib/validate.js';

// Unambiguous alphabet (no 0/O/1/I) for human-friendly join codes.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeJoinCode(length = 6): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[(bytes[i] as number) % CODE_ALPHABET.length];
  }
  return code;
}

/** Generates a join code, retrying on the (rare) unique-collision. */
async function uniqueJoinCode(): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const code = makeJoinCode();
    const clash = await db.query.classes.findFirst({
      where: eq(classes.joinCode, code),
    });
    if (!clash) return code;
  }
  throw new HTTPException(500, { message: 'Could not generate a join code' });
}

const createClassSchema = z.object({ name: z.string().min(1).max(120) });
const joinSchema = z.object({ joinCode: z.string().min(1) });
const pointsSchema = z.object({
  studentId: z.string().min(1),
  delta: z.union([z.literal(1), z.literal(-1)]),
});

export const classRoutes = new Hono<AppEnv>()
  .use('*', authMiddleware)

  // Teacher creates a class; receives the join code to share with students.
  .post(
    '/',
    requireRole('teacher'),
    validate('json', createClassSchema),
    async (c) => {
      const { name } = c.req.valid('json');
      const teacher = c.get('user');
      const joinCode = await uniqueJoinCode();
      const [created] = await db
        .insert(classes)
        .values({ name, teacherId: teacher.id, joinCode })
        .returning();
      return c.json({ class: created }, 201);
    },
  )

  // List classes relevant to the caller: owned (teacher) or enrolled (student).
  .get('/', async (c) => {
    const user = c.get('user');
    if (user.role === 'teacher') {
      const owned = await db.query.classes.findMany({
        where: eq(classes.teacherId, user.id),
      });
      return c.json({ classes: owned });
    }
    const rows = await db
      .select({
        id: classes.id,
        name: classes.name,
        joinCode: classes.joinCode,
        teacherId: classes.teacherId,
        createdAt: classes.createdAt,
      })
      .from(enrollments)
      .innerJoin(classes, eq(enrollments.classId, classes.id))
      .where(eq(enrollments.studentId, user.id));
    return c.json({ classes: rows });
  })

  // Student joins a class by its code (idempotent on the unique constraint).
  .post(
    '/join',
    requireRole('student'),
    validate('json', joinSchema),
    async (c) => {
      const { joinCode } = c.req.valid('json');
      const student = c.get('user');
      const target = await db.query.classes.findFirst({
        where: eq(classes.joinCode, joinCode.toUpperCase()),
      });
      if (!target) {
        throw new HTTPException(404, { message: 'No class with that code' });
      }
      const already = await db.query.enrollments.findFirst({
        where: and(
          eq(enrollments.classId, target.id),
          eq(enrollments.studentId, student.id),
        ),
      });
      if (!already) {
        await db
          .insert(enrollments)
          .values({ classId: target.id, studentId: student.id });
      }
      return c.json({ class: target, joined: true });
    },
  )

  // Teacher (owner only) lists the students enrolled in their class.
  .get('/:id/students', requireRole('teacher'), async (c) => {
    const classId = c.req.param('id');
    const teacher = c.get('user');
    const target = await db.query.classes.findFirst({
      where: eq(classes.id, classId),
    });
    if (!target) throw new HTTPException(404, { message: 'Class not found' });
    if (target.teacherId !== teacher.id) {
      throw new HTTPException(403, { message: 'Not your class' });
    }
    const roster = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        avatar: users.avatar,
        points: enrollments.points,
        enrolledAt: enrollments.createdAt,
      })
      .from(enrollments)
      .innerJoin(users, eq(enrollments.studentId, users.id))
      .where(eq(enrollments.classId, classId));
    return c.json({ students: roster });
  })

  // Teacher (owner) awards or removes a point for a student in their class.
  .post(
    '/:id/points',
    requireRole('teacher'),
    validate('json', pointsSchema),
    async (c) => {
      const classId = c.req.param('id');
      const { studentId, delta } = c.req.valid('json');
      await assertClassOwner(classId, c.get('user'));

      const enrollment = await db.query.enrollments.findFirst({
        where: and(
          eq(enrollments.classId, classId),
          eq(enrollments.studentId, studentId),
        ),
      });
      if (!enrollment) {
        throw new HTTPException(404, { message: 'Student not in this class' });
      }

      const [updated] = await db
        .update(enrollments)
        .set({ points: enrollment.points + delta })
        .where(eq(enrollments.id, enrollment.id))
        .returning({
          studentId: enrollments.studentId,
          points: enrollments.points,
        });
      return c.json({ student: updated });
    },
  )

  // Standings for any class member (teacher owner or enrolled student); no emails.
  .get('/:id/leaderboard', async (c) => {
    const classId = c.req.param('id');
    await assertClassMember(classId, c.get('user'));
    const rows = await db
      .select({
        id: users.id,
        name: users.name,
        avatar: users.avatar,
        points: enrollments.points,
      })
      .from(enrollments)
      .innerJoin(users, eq(enrollments.studentId, users.id))
      .where(eq(enrollments.classId, classId));
    return c.json({ students: rows });
  });
