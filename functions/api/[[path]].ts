RESTORE_FROM_MAIN_REQUIRED

// This placeholder means the automated push could not transfer the full 59KB Worker entry.
// The Owner MUST restore from main with the 4 commands in the commit message.
// Until then the Worker entry is intentionally broken so CI fails loudly.

export default {
  async fetch(): Promise<Response> {
    return new Response(
      JSON.stringify({
        code: "WORKER_ENTRY_MUST_RESTORE_FROM_MAIN",
        error: "Run: git checkout origin/main -- functions/api/[[path]].ts && git commit -am 'restore path' && git push",
      }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  },
};
