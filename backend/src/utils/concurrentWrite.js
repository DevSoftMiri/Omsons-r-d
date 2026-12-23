const SAVE_ATTEMPTS = 4;

// A concurrent save bumps the document's __v, so Mongoose rejects ours with a VersionError
// (and a simultaneous first-time upsert can collide on a unique index). Both mean
// "someone else wrote first": re-read the document and replay the change.
export function isConcurrentWriteError(error) {
  return error?.name === 'VersionError' || error?.code === 11000 || error?.code === 'E11000';
}

export async function withConcurrentWriteRetry(run, message, attempts = SAVE_ATTEMPTS) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await run(attempt);
    } catch (error) {
      if (!isConcurrentWriteError(error)) throw error;
      if (attempt === attempts - 1) {
        const conflictError = new Error(message);
        conflictError.statusCode = 409;
        throw conflictError;
      }
    }
  }
  // Unreachable: the final attempt either returns or throws.
  return undefined;
}
