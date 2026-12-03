/** Runs one module's setup. A module that fails reports the error and leaves the rest of the page working. */
export function guard<T>(name: string, fn: () => T): T | undefined {
  try {
    return fn();
  } catch (error) {
    console.error(`[${name}]`, error);
    return undefined;
  }
}
