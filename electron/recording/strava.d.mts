export function authorizeWithLoopback(options: {
  clientId: string;
  openExternal?: (url: string) => Promise<void>;
}): Promise<{ code: string; redirectUri: string }>;

export function createStravaExport(options: {
  enabled?: boolean;
  clientId?: string;
  clientSecret?: string;
  tokenPath: string;
  openExternal?: (url: string) => Promise<void>;
  fetchImpl?: typeof fetch;
  authorize?: (options: {
    clientId: string;
    openExternal?: (url: string) => Promise<void>;
  }) => Promise<{ code: string; redirectUri: string }>;
}): {
  enabled: boolean;
  upload: (
    fit: Uint8Array,
    name: string,
  ) => Promise<{ id: number; status: string }>;
};
