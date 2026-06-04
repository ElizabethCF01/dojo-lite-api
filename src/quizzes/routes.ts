import { eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { authMiddleware, requireRole } from '../auth/middleware.js';
import { db } from '../db/client.js';
import {
  answers,
  attempts,
  options,
  questions,
  quizzes,
} from '../db/schema.js';
import { assertClassMember, assertClassOwner } from '../lib/access.js';
import type { AppEnv } from '../lib/types.js';
import { validate } from '../lib/validate.js';

const createQuizSchema = z.object({
  classId: z.string().min(1),
  title: z.string().min(1).max(200),
  questions: z
    .array(
      z.object({
        text: z.string().min(1),
        options: z
          .array(
            z.object({
              text: z.string().min(1),
              isCorrect: z.boolean().default(false),
            }),
          )
          .min(2)
          .max(6)
          .refine(
            (opts) => opts.some((o) => o.isCorrect),
            'Each question needs at least one correct option',
          ),
      }),
    )
    .min(1),
});

const submitSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1),
        selectedOptionId: z.string().min(1),
      }),
    )
    .min(1),
});

const listQuery = z.object({ classId: z.string().min(1) });

export const quizRoutes = new Hono<AppEnv>()
  .use('*', authMiddleware)

  // Teacher (class owner) creates a quiz with its questions and options.
  .post(
    '/',
    requireRole('teacher'),
    validate('json', createQuizSchema),
    async (c) => {
      const body = c.req.valid('json');
      const user = c.get('user');
      await assertClassOwner(body.classId, user);

      // All-or-nothing: a failure mid-insert must not leave a partial quiz.
      const quiz = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(quizzes)
          .values({ classId: body.classId, title: body.title })
          .returning();
        if (!created) {
          throw new HTTPException(500, { message: 'Failed to create quiz' });
        }

        for (const [index, q] of body.questions.entries()) {
          const [question] = await tx
            .insert(questions)
            .values({ quizId: created.id, text: q.text, position: index })
            .returning();
          if (!question) continue;
          await tx.insert(options).values(
            q.options.map((o) => ({
              questionId: question.id,
              text: o.text,
              isCorrect: o.isCorrect,
            })),
          );
        }

        return created;
      });

      return c.json({ quiz }, 201);
    },
  )

  // List quizzes for a class the caller belongs to (owner or enrolled student).
  .get('/', validate('query', listQuery), async (c) => {
    const { classId } = c.req.valid('query');
    await assertClassMember(classId, c.get('user'));
    const rows = await db.query.quizzes.findMany({
      where: eq(quizzes.classId, classId),
    });
    return c.json({ quizzes: rows });
  })

  // Full quiz with questions + options. Students never see which option is correct.
  .get('/:id', async (c) => {
    const quizId = c.req.param('id');
    const user = c.get('user');
    const quiz = await db.query.quizzes.findFirst({
      where: eq(quizzes.id, quizId),
    });
    if (!quiz) throw new HTTPException(404, { message: 'Quiz not found' });
    await assertClassMember(quiz.classId, user);

    const qs = await db.query.questions.findMany({
      where: eq(questions.quizId, quizId),
    });
    const qIds = qs.map((q) => q.id);
    const opts = qIds.length
      ? await db.query.options.findMany({
          where: inArray(options.questionId, qIds),
        })
      : [];

    const showAnswers = user.role === 'teacher';
    const shaped = qs
      .sort((a, b) => a.position - b.position)
      .map((q) => ({
        id: q.id,
        text: q.text,
        position: q.position,
        options: opts
          .filter((o) => o.questionId === q.id)
          .map((o) => ({
            id: o.id,
            text: o.text,
            ...(showAnswers ? { isCorrect: o.isCorrect } : {}),
          })),
      }));

    return c.json({ quiz: { ...quiz, questions: shaped } });
  })

  // Student submits answers; the server grades against the stored options.
  .post(
    '/:id/attempts',
    requireRole('student'),
    validate('json', submitSchema),
    async (c) => {
      const quizId = c.req.param('id');
      const student = c.get('user');
      const quiz = await db.query.quizzes.findFirst({
        where: eq(quizzes.id, quizId),
      });
      if (!quiz) throw new HTTPException(404, { message: 'Quiz not found' });
      await assertClassMember(quiz.classId, student);

      const qs = await db.query.questions.findMany({
        where: eq(questions.quizId, quizId),
      });
      if (qs.length === 0) {
        throw new HTTPException(400, { message: 'Quiz has no questions' });
      }
      const opts = await db.query.options.findMany({
        where: inArray(
          options.questionId,
          qs.map((q) => q.id),
        ),
      });

      // option id -> { questionId, isCorrect } for validation + grading.
      const optionIndex = new Map(
        opts.map((o) => [
          o.id,
          { questionId: o.questionId, isCorrect: o.isCorrect },
        ]),
      );
      // Keep the last answer given per question.
      const chosen = new Map<string, string>();
      for (const a of c.req.valid('json').answers) {
        const opt = optionIndex.get(a.selectedOptionId);
        if (!opt || opt.questionId !== a.questionId) {
          throw new HTTPException(400, {
            message: `Invalid option for question ${a.questionId}`,
          });
        }
        chosen.set(a.questionId, a.selectedOptionId);
      }

      let score = 0;
      for (const optId of chosen.values()) {
        if (optionIndex.get(optId)?.isCorrect) score += 1;
      }

      const [attempt] = await db
        .insert(attempts)
        .values({
          quizId,
          studentId: student.id,
          score,
          totalQuestions: qs.length,
        })
        .returning();
      if (!attempt) {
        throw new HTTPException(500, { message: 'Failed to save attempt' });
      }

      const answerRows = [...chosen.entries()].map(
        ([questionId, selectedOptionId]) => ({
          attemptId: attempt.id,
          questionId,
          selectedOptionId,
        }),
      );
      if (answerRows.length) await db.insert(answers).values(answerRows);

      return c.json(
        { attempt: { ...attempt, score, totalQuestions: qs.length } },
        201,
      );
    },
  )

  // Teacher (class owner) reviews all attempts/scores for a quiz.
  .get('/:id/attempts', requireRole('teacher'), async (c) => {
    const quizId = c.req.param('id');
    const quiz = await db.query.quizzes.findFirst({
      where: eq(quizzes.id, quizId),
    });
    if (!quiz) throw new HTTPException(404, { message: 'Quiz not found' });
    await assertClassOwner(quiz.classId, c.get('user'));
    const rows = await db.query.attempts.findMany({
      where: eq(attempts.quizId, quizId),
    });
    return c.json({ attempts: rows });
  });
