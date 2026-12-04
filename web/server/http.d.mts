import type { IncomingMessage, ServerResponse } from 'node:http';
export function handleAppApi(request: IncomingMessage, response: ServerResponse, origin: string): Promise<boolean>;
