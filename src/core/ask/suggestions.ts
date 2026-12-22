// The suggested questions on the Ask page. In the public demo these are answered from recordings, so each one
// must be recorded (evals/run.ts does that).
export const SUGGESTIONS = [
  "Which technicians closed the most tickets last month?",
  "How many tickets are open right now?",
  "Break down our open tickets by status",
  "What was our total invoiced revenue for tickets closed last month?",
  "How many tickets did we close per month from July to October 2026?",
  "Which customers opened the most tickets?",
  "What are the 5 most expensive parts in our price list?",
  "How many open tickets do we have per category, and what is the hourly labour rate for each?",
];
/** Which suggestions use the spreadsheet, so the page can say so. */
export const FROM_SPREADSHEET = new Set(SUGGESTIONS.slice(-2));
