import { and, eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../db/client.js';
import { classes, enrollments } from '../db/schema.js';
import type { AuthUser } from './types.js';

/** Loads a class or throws 404. */
export async function getClassOr404(classId: string) {
  const target = await db.query.classes.findFirst({
    where: eq(classes.id, classId),
  });
  if (!target) throw new HTTPException(404, { message: 'Class not found' });
  return target;
}

/** Throws 403 unless the user is the class owner (teacher). */
export async function assertClassOwner(classId: string, user: AuthUser) {
  const target = await getClassOr404(classId);
  if (target.teacherId !== user.id) {
    throw new HTTPException(403, { message: 'Not your class' });
  }
  return target;
}

/** Throws 403 unless the user owns the class (teacher) or is enrolled (student). */
export async function assertClassMember(classId: string, user: AuthUser) {
  const target = await getClassOr404(classId);
  if (user.role === 'teacher') {
    if (target.teacherId !== user.id) {
      throw new HTTPException(403, { message: 'Not your class' });
    }
    return target;
  }
  const enrolled = await db.query.enrollments.findFirst({
    where: and(
      eq(enrollments.classId, classId),
      eq(enrollments.studentId, user.id),
    ),
  });
  if (!enrolled) {
    throw new HTTPException(403, { message: 'You are not in this class' });
  }
  return target;
}
