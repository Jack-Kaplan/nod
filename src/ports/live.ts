import type { ProviderUsageEvent } from './provider-usage.ts';

export type LiveEngine = 'google' | 'openai';
export type LiveOutput = { audio: string } | { caption: string } | { heard: string };
export type LiveResult = { transcript: string } & (
  { answer: string; handoff?: never } | { handoff: true; answer?: never }
);
export interface LiveConnection {
  frame(jpeg: string): void;
  respond(
    pcm: AsyncIterable<Uint8Array>,
    signal: AbortSignal,
    output: (value: LiveOutput) => void,
    report: (usage: ProviderUsageEvent) => void,
  ): Promise<LiveResult>;
  close(): void;
}
export interface LiveProvider {
  id: LiveEngine;
  configured(): boolean;
  connect(options: {
    instructions: string;
    window: boolean;
    signal: AbortSignal;
    failed: (error: Error) => void;
  }): Promise<LiveConnection>;
}
