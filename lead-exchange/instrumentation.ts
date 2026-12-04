// Runs once when the server starts. Makes every database request uncached (see lib/dbNoStore.ts).
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./lib/dbNoStore');
  }
}
