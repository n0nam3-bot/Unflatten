// Keep release preflight and raw URL indexing separate from the full repository audit.
// The argument is retained for compatibility with the previous GitHub Actions workflow.
await import('../scripts/prepare-audit.mjs');
await import('../scripts/apply-v048.mjs');
if (process.argv.includes('--update-file-index') || process.argv.includes('--update-handoff-index')) {
  await import('../scripts/regenerate-file-index.mjs');
}
await import('./audit-core.js');
