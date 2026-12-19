/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Mode navigateur uniquement : URL du serveur OpenCode lancé à la main. */
  readonly VITE_DEV_SERVER_URL?: string;
  /** Mode navigateur uniquement : mot de passe de ce serveur. */
  readonly VITE_DEV_SERVER_PASSWORD?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
