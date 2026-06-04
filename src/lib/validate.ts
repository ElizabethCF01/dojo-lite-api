import { zValidator } from '@hono/zod-validator';
import type { ValidationTargets } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ZodSchema } from 'zod';

// Wraps zValidator so validation failures throw an HTTPException and flow
// through the app's onError handler — giving every error the same
// `{ "error": "..." }` shape the client can rely on.
export function validate<
  T extends ZodSchema,
  Target extends keyof ValidationTargets,
>(target: Target, schema: T) {
  return zValidator(target, schema, (result) => {
    if (!result.success) {
      const message = result.error.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ');
      throw new HTTPException(400, { message });
    }
  });
}
