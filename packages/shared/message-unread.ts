import {z} from 'zod';

const count=z.number().int().nonnegative();
export const MessageUnreadSchema=z.object({
  direct:count,
  guild:count,
  squad:count,
  world:count,
}).strict();
export type MessageUnread=z.infer<typeof MessageUnreadSchema>;
