import { z } from 'zod';

// Only the shape here; lengths are checked in the route (in code points, with older turns trimmed, not rejected).
export const chatBody = z
  .object({
    deviceId: z.uuid('Invalid device id.'),
    messages: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          content: z.string().max(6000, 'Message is too long.'),
        }).strict(),
      )
      .min(1, 'Send a message.')
      .max(12, 'Too many messages.'),
  })
  .strict();

export const CHAT_LIMITS = { user: 500, assistant: 1500, turns: 6 };
