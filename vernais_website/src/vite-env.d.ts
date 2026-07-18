/// <reference types="vite/client" />

// Env used by the invite-code sign-in handoff (merges with vite/client's ImportMetaEnv).
interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
  readonly VITE_PRODUCT_URL?: string;
}

declare module '*.html?raw' {
  const content: string;
  export default content;
}
