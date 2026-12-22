/**
 * True when `err` is Prisma's unique-constraint violation (P2002).
 *
 * Callers that check-then-insert (findUnique, then create) can still hit the
 * unique index when two requests race. Map that to the same conflict they
 * report for the check, instead of letting it surface as a 500.
 */
export function isUniqueConstraintViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 'P2002';
}
