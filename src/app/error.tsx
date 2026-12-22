"use client";

// Shown when a page can't load, most often because the database can't be reached. In production the server's
// error text is hidden from the browser, so this says what is likely and what to do, and nothing more.
export default function PageError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="min-h-dvh grid place-items-center px-5">
      <div className="max-w-md text-center">
        <h1 className="font-display text-[1.75rem] leading-tight font-bold">This page couldn&rsquo;t load</h1>
        <p className="mt-3 text-muted">
          The demo&rsquo;s database didn&rsquo;t answer. Nothing was changed. Please try again in a minute.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <button type="button" className="btn btn-primary" onClick={reset}>Try again</button>
          <a className="btn" href="/?stay=1">Back to the start</a>
        </div>
      </div>
    </main>
  );
}
