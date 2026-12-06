/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional absolute API base URL. Defaults to `/api` (same-origin / Vite proxy). */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
