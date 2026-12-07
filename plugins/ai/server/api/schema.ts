import { z } from "zod";
import { BaseSchema } from "@server/routes/api/schema";
import {
  AIAction,
  AIActionsWithPrompt,
  AIChatValidation,
  AILanguage,
  AIValidation,
} from "../../shared/types";

/** Actions that work on text sent from the editor. */
const actionsWithText: AIAction[] = [
  AIAction.Improve,
  AIAction.FixSpelling,
  AIAction.Shorter,
  AIAction.Longer,
  AIAction.Summarize,
  AIAction.Translate,
  AIAction.Continue,
  AIAction.Custom,
];

export const AIGenerateSchema = BaseSchema.extend({
  body: z
    .object({
      /** The document being edited or summarized. */
      documentId: z.uuid(),

      /** The action to perform. */
      action: z.enum(AIAction),

      /** The text the action applies to, in Markdown. */
      text: z.string().max(AIValidation.maxTextLength).optional(),

      /** An instruction typed by the user. */
      prompt: z.string().trim().max(AIValidation.maxPromptLength).optional(),

      /** The target language for translation. */
      language: z.enum(AILanguage).optional(),
    })
    .refine(
      (body) => !AIActionsWithPrompt.includes(body.action) || !!body.prompt,
      { error: "An instruction is required for this action", path: ["prompt"] }
    )
    .refine(
      (body) => !actionsWithText.includes(body.action) || !!body.text?.trim(),
      { error: "Text is required for this action", path: ["text"] }
    ),
});

export type AIGenerateReq = z.infer<typeof AIGenerateSchema>;

export const AIChatSchema = BaseSchema.extend({
  body: z.object({
    /** The conversation so far, ending with the user's new message. */
    messages: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          content: z.string().min(1).max(AIChatValidation.maxMessageLength),
        })
      )
      .min(1)
      .max(AIChatValidation.maxMessages)
      .refine((messages) => messages[messages.length - 1]?.role === "user", {
        error: "The last message must be from the user",
      }),

    /** The document the user is looking at, shared with the AI. */
    documentId: z.uuid().optional(),
  }),
});

export type AIChatReq = z.infer<typeof AIChatSchema>;
