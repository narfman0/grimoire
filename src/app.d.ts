// See https://kit.svelte.dev/docs/types#app
declare global {
  namespace App {
    interface Error {
      message: string;
      code?: string;
      requestId?: string;
    }
    interface Locals {
      user: {
        id: string;
        username: string;
        isAdmin: boolean;
        email: string | null;
        emailVerified: boolean;
      } | null;
      /** Set when the request was made with a personal API token instead
       *  of a session. Such a request only ever reaches the routes the
       *  token's scopes name (auth/api-tokens.ts). */
      apiToken?: { id: string; scopes: string[] };
      requestId: string;
    }
    // interface PageData {}
    // interface Platform {}
  }
}

export {};
