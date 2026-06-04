# DojoLite API

Backend for DojoLite: teacher/student authentication, classes, and quizzes.

Built to be **serverless-portable**: [Hono](https://hono.dev) on the standard
Web `Request`/`Response` API, [Drizzle ORM](https://orm.drizzle.team) over
**libSQL** — a local SQLite file in development, [Turso](https://turso.tech)
in production. Auth is JWT (`hono/jwt`, HS256) and passwords are hashed with
Web Crypto PBKDF2, so nothing here depends on a Node-only native module.

> **Quizzes are asynchronous** (students take a teacher's quiz on their own
> time). A live/Kahoot-style mode would need a stateful realtime layer
> (WebSockets via Cloudflare Durable Objects, Ably/Pusher, or a persistent
> Node host) and is intentionally out of scope for the serverless target.

## Stack

| Concern        | Choice                                  |
| -------------- | --------------------------------------- |
| HTTP framework | Hono (`@hono/node-server` locally)      |
| Database       | libSQL — `file:dev.db` dev, Turso prod  |
| ORM/migrations | Drizzle ORM + drizzle-kit               |
| Auth           | JWT (`hono/jwt`) + PBKDF2 password hash |
| Validation     | Zod + `@hono/zod-validator`             |
| Tooling        | pnpm, TypeScript, Biome                 |

## Getting started

```bash
pnpm install
cp .env.example .env       # then set a real JWT_SECRET
pnpm db:generate           # generate SQL migrations from src/db/schema.ts
pnpm db:migrate            # apply them to the local dev.db
pnpm dev                   # tsx watch on http://localhost:3333
```

## Data model (`src/db/schema.ts`)

`users` (teacher | student) → `classes` (owned by a teacher, has a join code)
→ `enrollments` (students ↔ classes) → `quizzes` → `questions` → `options`.
A student's run is an `attempt` with graded `answers`.

## API

All routes except `/auth/*` and `/health` require
`Authorization: Bearer <token>`.

### Auth

| Method | Path             | Role | Notes                                |
| ------ | ---------------- | ---- | ------------------------------------ |
| POST   | `/auth/register` | —    | `{ email, password, name, role }`    |
| POST   | `/auth/login`    | —    | `{ email, password }` → `{ token }`  |
| GET    | `/auth/me`       | any  | current user (token smoke test)      |

### Classes

| Method | Path                    | Role    | Notes                                  |
| ------ | ----------------------- | ------- | -------------------------------------- |
| POST   | `/classes`              | teacher | `{ name }` → class + `joinCode`        |
| GET    | `/classes`              | any     | owned (teacher) or enrolled (student)  |
| POST   | `/classes/join`         | student | `{ joinCode }`                         |
| GET    | `/classes/:id/students` | teacher | roster (owner only)                    |

### Quizzes

| Method | Path                     | Role    | Notes                                          |
| ------ | ------------------------ | ------- | ---------------------------------------------- |
| POST   | `/quizzes`               | teacher | `{ classId, title, questions[] }` (owner only) |
| GET    | `/quizzes?classId=…`     | member  | list quizzes in a class                        |
| GET    | `/quizzes/:id`           | member  | full quiz; `isCorrect` hidden from students    |
| POST   | `/quizzes/:id/attempts`  | student | `{ answers[] }`; graded server-side            |
| GET    | `/quizzes/:id/attempts`  | teacher | scores for the quiz (owner only)               |

## Deploying to Turso

```bash
turso db create dojolite
turso db show dojolite --url        # → DATABASE_URL (libsql://…)
turso db tokens create dojolite     # → DATABASE_AUTH_TOKEN
```

Set `DATABASE_URL`, `DATABASE_AUTH_TOKEN` and `JWT_SECRET` in your host's env,
run `pnpm db:migrate` once against the remote DB, and deploy. The libSQL client
in `src/db/client.ts` is unchanged between local and Turso. For an edge host
(Cloudflare Workers / Vercel Edge) swap `@hono/node-server` in `src/index.ts`
for that platform's adapter — the route code stays the same.
