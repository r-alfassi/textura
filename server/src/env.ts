import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

export interface Env {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  /** The Worker's own https origin, with no trailing slash. */
  PUBLIC_URL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
}

/** What a signed-in grant carries to every MCP request. */
export interface Props {
  userId: string;
  email: string;
}

export const FORMATS = ['feed-post', 'carousel', 'reel', 'story'] as const;
export type Format = (typeof FORMATS)[number];

export const DOC_KINDS = ['voice', 'audience', 'story', 'example', 'format_note', 'method_note'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const SCOPE = 'brand';
