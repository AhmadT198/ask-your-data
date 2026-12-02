// Runs once when the server starts: missing or weak settings stop it here, not on a visitor's first click.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") (await import("./core/config")).config();
}
