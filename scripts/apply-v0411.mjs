/**
 * v0.4.11 visibility projection was withdrawn from the production pipeline in
 * v0.4.12 after the archived character comparison showed stronger facial color
 * banding. Keep this compatibility entry point because apply-v048.mjs imports
 * it during audits; it must remain a no-op and must never patch reconstruction.
 */
export function applyVisibilityProjectionPatch() {
  console.log('✓ v0.4.11 visibility color gate remains retired; the helper is test-only.');
}
