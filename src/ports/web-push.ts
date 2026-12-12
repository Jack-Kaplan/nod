export interface WebPushMessage {
  endpoint: string;
  p256dh: string;
  auth: string;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  subject: string;
  payload: string;
  ttlSeconds: number;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
  topic?: string;
}

export interface WebPushResult {
  ok: boolean;
  status: number;
  gone: boolean;
  reason?: string;
}

export interface WebPushSender {
  send(message: WebPushMessage, signal?: AbortSignal): Promise<WebPushResult>;
  validateEndpoint(endpoint: string): Promise<URL>;
}
