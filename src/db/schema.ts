import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';

/** Helper: text primary key defaulting to a random UUID. */
const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

/** Helper: created-at timestamp stored as a unix epoch (seconds). */
const createdAt = () =>
  integer('created_at', { mode: 'timestamp' })
    .notNull()
    .default(sql`(unixepoch())`);

export const users = sqliteTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: text('role', { enum: ['teacher', 'student'] }).notNull(),
  avatar: text('avatar'),
  createdAt: createdAt(),
});

export const classes = sqliteTable('classes', {
  id: id(),
  name: text('name').notNull(),
  teacherId: text('teacher_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  joinCode: text('join_code').notNull().unique(),
  createdAt: createdAt(),
});

/** Many-to-many: which students belong to which class. */
export const enrollments = sqliteTable(
  'enrollments',
  {
    id: id(),
    classId: text('class_id')
      .notNull()
      .references(() => classes.id, { onDelete: 'cascade' }),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    points: integer('points').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => ({
    classStudentUnq: unique('enrollments_class_student_unq').on(
      t.classId,
      t.studentId,
    ),
    studentIdx: index('enrollments_student_idx').on(t.studentId),
  }),
);

export const quizzes = sqliteTable('quizzes', {
  id: id(),
  classId: text('class_id')
    .notNull()
    .references(() => classes.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  createdAt: createdAt(),
});

export const questions = sqliteTable(
  'questions',
  {
    id: id(),
    quizId: text('quiz_id')
      .notNull()
      .references(() => quizzes.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => ({ quizIdx: index('questions_quiz_idx').on(t.quizId) }),
);

export const options = sqliteTable(
  'options',
  {
    id: id(),
    questionId: text('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    isCorrect: integer('is_correct', { mode: 'boolean' })
      .notNull()
      .default(false),
  },
  (t) => ({ questionIdx: index('options_question_idx').on(t.questionId) }),
);

/** A student's single run through a quiz. Async: no live session needed. */
export const attempts = sqliteTable(
  'attempts',
  {
    id: id(),
    quizId: text('quiz_id')
      .notNull()
      .references(() => quizzes.id, { onDelete: 'cascade' }),
    studentId: text('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    score: integer('score').notNull().default(0),
    totalQuestions: integer('total_questions').notNull().default(0),
    submittedAt: createdAt(),
  },
  (t) => ({ quizIdx: index('attempts_quiz_idx').on(t.quizId) }),
);

export const answers = sqliteTable(
  'answers',
  {
    id: id(),
    attemptId: text('attempt_id')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
    questionId: text('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    selectedOptionId: text('selected_option_id')
      .notNull()
      .references(() => options.id, { onDelete: 'cascade' }),
  },
  (t) => ({ attemptIdx: index('answers_attempt_idx').on(t.attemptId) }),
);
