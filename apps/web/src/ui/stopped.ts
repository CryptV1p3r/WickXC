/** What is worked out about a part of the page that stopped (see `ErrorBoundary.tsx`), apart from React. */

export interface Report {
  /** The error in one line. */
  message: string;
  /** Everything there is to pass on: the part, the error, and where in the code and on the page it came from. */
  text: string;
}

/** `where` is React's list of the components around the error. */
export function reportOf(name: string, error: unknown, where: string | null | undefined): Report {
  const message = (error instanceof Error ? error.message || error.name : String(error)) || 'An error without a text';
  const stack = error instanceof Error ? (error.stack ?? '') : '';
  // Chrome's stack starts with the message, Firefox's and Safari's do not.
  const code = stack.includes(message) ? stack : `${message}\n${stack}`;
  const place = (where ?? '').replace(/^\n+/, '').trimEnd();
  return { message, text: [`WickXC: ${name} stopped working`, code.trimEnd(), ...(place === '' ? [] : [`On the page:\n${place}`])].join('\n\n') };
}

/** Whether two lists of what a part shows are the same. */
export const sameKeys = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
