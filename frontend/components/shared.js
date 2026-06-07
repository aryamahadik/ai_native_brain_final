// Re-export shim. The canonical integration primitives live in
// ./integrations/shared.js. An editor auto-import was repeatedly rewriting
// GenericPanel's import to '../shared' / '@/components/shared' (which resolve
// HERE); this shim makes those paths valid too, so the app compiles regardless
// of which path the formatter lands on. Prefer importing from
// '@/components/integrations/shared' (or './shared' within integrations/).
export * from './integrations/shared';
