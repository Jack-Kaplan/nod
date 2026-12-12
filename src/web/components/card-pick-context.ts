import { injection } from '../lib/view';
export interface CardPick {
  chosen: number[];
  written: string;
  multiple?: boolean;
  disabled: boolean;
  sent: boolean;
  choose(index: number): void;
  write(text: string): void;
  send(fallback?: string): void;
  skip(): void;
}
export const CardPickContext = injection<CardPick | null>(null);
