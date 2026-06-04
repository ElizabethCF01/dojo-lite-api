import { hashPassword } from '../lib/password.js';
import { db } from './client.js';
import {
  answers,
  attempts,
  classes,
  enrollments,
  options,
  questions,
  quizzes,
  users,
} from './schema.js';

// Shared dev password for every seeded account.
const PASSWORD = 'password123';

type SeededQuestion = {
  text: string;
  options: { text: string; correct?: boolean }[];
};

type SeededQuiz = { title: string; questions: SeededQuestion[] };

async function reset() {
  // Delete children first to respect foreign keys.
  await db.delete(answers);
  await db.delete(attempts);
  await db.delete(options);
  await db.delete(questions);
  await db.delete(quizzes);
  await db.delete(enrollments);
  await db.delete(classes);
  await db.delete(users);
}

async function createUser(
  email: string,
  name: string,
  role: 'teacher' | 'student',
) {
  const [user] = await db
    .insert(users)
    .values({ email, name, role, passwordHash: await hashPassword(PASSWORD) })
    .returning();
  if (!user) throw new Error(`Failed to create user ${email}`);
  return user;
}

async function createQuiz(classId: string, quiz: SeededQuiz) {
  const [created] = await db
    .insert(quizzes)
    .values({ classId, title: quiz.title })
    .returning();
  if (!created) throw new Error(`Failed to create quiz ${quiz.title}`);

  for (const [index, q] of quiz.questions.entries()) {
    const [question] = await db
      .insert(questions)
      .values({ quizId: created.id, text: q.text, position: index })
      .returning();
    if (!question) continue;
    await db.insert(options).values(
      q.options.map((o) => ({
        questionId: question.id,
        text: o.text,
        isCorrect: Boolean(o.correct),
      })),
    );
  }
  return created;
}

async function main() {
  console.log('Resetting database...');
  await reset();

  console.log('Creating teachers and students...');
  const ada = await createUser('ada@dojolite.test', 'Ada Lovelace', 'teacher');
  const alan = await createUser('alan@dojolite.test', 'Alan Turing', 'teacher');

  const students = await Promise.all([
    createUser('sam@dojolite.test', 'Sam Carter', 'student'),
    createUser('lia@dojolite.test', 'Lia Gómez', 'student'),
    createUser('noa@dojolite.test', 'Noa Park', 'student'),
    createUser('ravi@dojolite.test', 'Ravi Patel', 'student'),
  ]);

  console.log('Creating classes...');
  const [mathClass] = await db
    .insert(classes)
    .values({ name: 'Math 101', teacherId: ada.id, joinCode: 'MATH01' })
    .returning();
  const [csClass] = await db
    .insert(classes)
    .values({ name: 'Intro to CS', teacherId: alan.id, joinCode: 'CS1000' })
    .returning();
  if (!mathClass || !csClass) throw new Error('Failed to create classes');

  console.log('Enrolling students...');
  // Everyone in Math 101; first two also in Intro to CS.
  await db
    .insert(enrollments)
    .values(students.map((s) => ({ classId: mathClass.id, studentId: s.id })));
  await db.insert(enrollments).values(
    students
      .slice(0, 2)
      .map((s) => ({ classId: csClass.id, studentId: s.id })),
  );

  console.log('Creating quizzes...');
  const additionQuiz = await createQuiz(mathClass.id, {
    title: 'Addition Basics',
    questions: [
      {
        text: 'What is 2 + 2?',
        options: [
          { text: '3' },
          { text: '4', correct: true },
          { text: '5' },
        ],
      },
      {
        text: 'What is 7 + 6?',
        options: [
          { text: '12' },
          { text: '13', correct: true },
          { text: '14' },
        ],
      },
      {
        text: 'What is 10 + 15?',
        options: [
          { text: '25', correct: true },
          { text: '20' },
          { text: '30' },
        ],
      },
    ],
  });

  await createQuiz(csClass.id, {
    title: 'Binary & Logic',
    questions: [
      {
        text: 'What is 1010 in decimal?',
        options: [
          { text: '8' },
          { text: '10', correct: true },
          { text: '12' },
        ],
      },
      {
        text: 'Result of true AND false?',
        options: [
          { text: 'true' },
          { text: 'false', correct: true },
        ],
      },
    ],
  });

  console.log('Recording a sample attempt...');
  // Sam takes the addition quiz: scores 2 of 3.
  const sam = students[0];
  if (sam) {
    const qs = await db.query.questions.findMany();
    const additionQs = qs.filter((q) => q.quizId === additionQuiz.id);
    const opts = await db.query.options.findMany();

    const correctFor = (questionId: string) =>
      opts.find((o) => o.questionId === questionId && o.isCorrect);
    const wrongFor = (questionId: string) =>
      opts.find((o) => o.questionId === questionId && !o.isCorrect);

    // Right on first two, wrong on the third.
    const picks = additionQs.map((q, i) =>
      i < 2 ? correctFor(q.id) : wrongFor(q.id),
    );
    const score = picks.filter((o) => o?.isCorrect).length;

    const [attempt] = await db
      .insert(attempts)
      .values({
        quizId: additionQuiz.id,
        studentId: sam.id,
        score,
        totalQuestions: additionQs.length,
      })
      .returning();
    if (attempt) {
      await db.insert(answers).values(
        additionQs.map((q, i) => ({
          attemptId: attempt.id,
          questionId: q.id,
          selectedOptionId: (picks[i] as { id: string }).id,
        })),
      );
    }
  }

  console.log('\nSeed complete. All accounts use password:', PASSWORD);
  console.table([
    { email: 'ada@dojolite.test', role: 'teacher', class: 'Math 101 (MATH01)' },
    { email: 'alan@dojolite.test', role: 'teacher', class: 'Intro to CS (CS1000)' },
    { email: 'sam@dojolite.test', role: 'student', class: 'Math 101, Intro to CS' },
    { email: 'lia@dojolite.test', role: 'student', class: 'Math 101, Intro to CS' },
    { email: 'noa@dojolite.test', role: 'student', class: 'Math 101' },
    { email: 'ravi@dojolite.test', role: 'student', class: 'Math 101' },
  ]);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
