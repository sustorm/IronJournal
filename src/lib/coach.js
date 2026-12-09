// Exercise-swap suggestions. The Claude call happens server-side in
// api/swap.js so the API key never reaches the browser.
export async function suggestExerciseSwap(exercise, day, allDays, excludeNames = []) {
  // A client-side abort turns a hang into a clear error instead of an
  // indefinite wait (the server also times out at 25s).
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  let res;
  try {
    res = await fetch('/api/swap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exercise, day, allDays, excludeNames }),
      signal: controller.signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Request took too long — please try again.', { cause: e });
    throw e;
  } finally {
    clearTimeout(timeout);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Swap request failed (${res.status})`);
  }
  const text = data.text || '';
  // Extract the array by its brackets rather than anchoring to the string's
  // start/end — at temperature 1 the model occasionally adds a bit of prose
  // or fences it differently despite being told not to, and a strict anchor
  // fails the whole parse over a few stray words.
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`No JSON array found in swap response: ${text.slice(0, 200)}`);
  }
  const parsed = JSON.parse(text.slice(start, end + 1));
  return Array.isArray(parsed) ? parsed : [parsed];
}
