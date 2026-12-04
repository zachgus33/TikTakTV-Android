export const ANILIST_AUTH_PREFIX: string;
export const ANILIST_AUTH_CHANNEL: string;
export type AniListPending = { state: string; profileIndex: number; accountId: string; clientId: string; verificationUri: string; expires: number };
export function beginAniListAuth(input: Omit<AniListPending, 'expires'>, storage?: Storage, now?: number): AniListPending;
export function pendingAniListAuth(profileIndex: number, accountId: string, storage?: Storage, now?: number): AniListPending | null;
export function cancelAniListAuth(state: string, storage?: Storage): void;
export function completeAniListAuth(params: URLSearchParams, storage?: Storage, now?: number): 'invalid' | 'manual' | 'received' | 'denied';
export function takeAniListResult(profileIndex: number, accountId: string, storage?: Storage, now?: number): {
  state: string; client_id: string; access_token?: string; expires_at?: number; error?: string;
} | null;
