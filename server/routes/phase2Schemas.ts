import { z } from 'zod';

export const speakerBindingSchema = z.object({
  speaker: z.string().min(1),
  source: z.enum([
    'voice-library',
    'mimo-preset',
    'gemini-preset',
    'local-preset',
    'local-default',
  ]),
  voiceId: z.string().min(1),
  style: z.string().optional(),
});

export const segmentItemSchema = z.object({
  id: z.string().optional(),
  speaker: z.string(),
  style: z.string().optional(),
  text: z.string(),
});

export const chapterMinutesSchema = z.union([
  z.literal(10),
  z.literal(20),
  z.literal(30),
  z.literal(45),
  z.literal(60),
]);
