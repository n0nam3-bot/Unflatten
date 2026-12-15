// Apply the staged release patch before loading the full repository audit.
// The audit is kept in audit-core.js so it imports the newly patched sources.
import '../scripts/apply-v048.mjs';
await import('./audit-core.js');
