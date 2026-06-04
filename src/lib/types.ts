export type Role = 'teacher' | 'student';

/** The authenticated user attached to the request context by auth middleware. */
export type AuthUser = {
  id: string;
  email: string;
  role: Role;
};

/** Hono environment: typed `c.get('user')` after auth middleware runs. */
export type AppEnv = {
  Variables: {
    user: AuthUser;
  };
};
