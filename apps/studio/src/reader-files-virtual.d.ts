/** What Vite gives this app. `vite/client` would give much more (css-modules.d.ts says why it is not used). */
interface ImportMeta { readonly env: { readonly BASE_URL: string } }

/** Made by ../reader-files.ts. */
declare module "virtual:archie-reader" {
  export const folder: string;
  export const names: string[];
}
