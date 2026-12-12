export function assistantNotificationPreview(
  message:
    | {
        text?: string | null;
        attachments?: Array<{ name?: string | null }> | null;
      }
    | null
    | undefined,
  secrets?: readonly string[],
): string;

export function isQuietTime(
  preferences: {
    quietHoursEnabled?: boolean;
    timeZone?: string | null;
    quietStart: string;
    quietEnd: string;
  },
  now?: Date,
): boolean;
