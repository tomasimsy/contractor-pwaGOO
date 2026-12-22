/** Database and network wording that means nothing to the person reading it. */
const TECHNICAL =
  /JSON|coerce|PGRST|fetch|network|violates|row-level|permission denied|schema|relation|column|syntax|duplicate key|constraint|invalid input|undefined|null value|timeout/i;

/** The message to show for a failed action. Our own validation messages
 * ("This shift is already closed.") pass through; technical ones are replaced
 * by `fallback` and kept in the console. */
export function plainError(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : "";
  if (message && !TECHNICAL.test(message)) return message;
  console.error(err);
  return fallback;
}
