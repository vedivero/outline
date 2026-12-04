import { observer } from "mobx-react";
import { SparklesIcon } from "outline-icons";
import { Suspense, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { richExtensions } from "@shared/editor/nodes";
import { s } from "@shared/styles";
import Button from "~/components/Button";
import Editor from "~/components/Editor";
import Flex from "~/components/Flex";
import Text from "~/components/Text";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "~/components/primitives/Popover";
import { useEditor } from "~/editor/components/EditorContext";
import { AIActionsWithPrompt, AIAction } from "../shared/types";
import type AIExtension from "./AIExtension";
import { getAIRange } from "./aiRange";
import { actionLabel, languageLabel } from "./menuItems";

interface Props {
  /** The extension that owns the open session. */
  extension: AIExtension;
}

/**
 * Floating panel that shows the AI response for the current session and lets
 * the user apply it to the document.
 */
export const AIPanel = observer(function AIPanel({ extension }: Props) {
  const { t } = useTranslation();
  const { view } = useEditor();
  const session = extension.session;
  const [prompt, setPrompt] = useState("");

  // Positions the panel under the target, measured whenever the popper
  // updates so that it follows scrolling and edits from other people.
  const anchor = useMemo(
    () => ({
      getBoundingClientRect: () => {
        const range = getAIRange(view.state);
        if (!range) {
          return new DOMRect();
        }
        try {
          const start = view.coordsAtPos(range.from);
          const end = view.coordsAtPos(range.to, -1);
          const top = Math.min(start.top, end.top);
          const bottom = Math.max(start.bottom, end.bottom);
          const left = Math.min(start.left, end.left);
          const right = Math.max(start.right, end.right);
          return new DOMRect(left, top, right - left, bottom - top);
        } catch {
          return new DOMRect();
        }
      },
    }),
    [view]
  );

  const isBusy =
    session?.status === "loading" || session?.status === "streaming";
  const needsPrompt = !!session && AIActionsWithPrompt.includes(session.action);

  const handleSubmitPrompt = useCallback(
    (ev?: React.FormEvent) => {
      ev?.preventDefault();
      if (!prompt.trim()) {
        return;
      }
      extension.generate(prompt.trim());
    },
    [extension, prompt]
  );

  const handleRegenerate = useCallback(() => {
    extension.generate();
  }, [extension]);

  const handleReplace = useCallback(() => {
    extension.apply("replace");
  }, [extension]);

  const handleInsertBelow = useCallback(() => {
    extension.apply("below");
  }, [extension]);

  const handleStop = useCallback(() => {
    extension.stop();
  }, [extension]);

  const handleClose = useCallback(() => {
    extension.close();
  }, [extension]);

  const handleEscapeKeyDown = useCallback(
    (ev: KeyboardEvent) => {
      ev.preventDefault();
      if (isBusy) {
        extension.stop();
      } else {
        extension.close();
      }
    },
    [extension, isBusy]
  );

  const handleInteractOutside = useCallback(
    (ev: Event) => {
      // Keep the panel while a response is on its way or waiting to be used.
      if (isBusy || session?.output) {
        ev.preventDefault();
        return;
      }
      extension.close();
    },
    [extension, isBusy, session?.output]
  );

  const handleOpenAutoFocus = useCallback(
    (ev: Event) => {
      if (!needsPrompt) {
        ev.preventDefault();
      }
    },
    [needsPrompt]
  );

  if (!session) {
    return null;
  }

  const title =
    session.action === AIAction.Translate && session.language
      ? `${actionLabel(session.action)} · ${languageLabel(session.language)}`
      : actionLabel(session.action);

  const errorMessage =
    session.error === "rateLimited"
      ? t("Too many AI requests. Please wait a moment and try again.")
      : t("The AI could not respond. Please try again.");

  const hasOutput = !!session.output.trim();

  return (
    <Popover open modal={false}>
      <PopoverAnchor virtualRef={{ current: anchor }} />
      <PopoverContent
        side="bottom"
        align="start"
        width={520}
        shrink
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={(ev) => ev.preventDefault()}
        onEscapeKeyDown={handleEscapeKeyDown}
        onInteractOutside={handleInteractOutside}
        aria-label={t("AI writing assistant")}
      >
        <Wrapper column gap={8}>
          <Flex align="center" gap={6}>
            <SparklesIcon size={18} />
            <Text weight="bold" size="small">
              {title}
            </Text>
            {isBusy && (
              <Text type="tertiary" size="xsmall">
                {session.thinking && session.status === "loading"
                  ? t("Thinking…")
                  : t("Writing…")}
              </Text>
            )}
          </Flex>

          {needsPrompt && (
            <form onSubmit={handleSubmitPrompt}>
              <Flex gap={6}>
                <PromptInput
                  autoFocus
                  value={prompt}
                  disabled={isBusy}
                  onChange={(ev) => setPrompt(ev.target.value)}
                  placeholder={
                    session.action === AIAction.Draft
                      ? t(
                          "Describe what to write, e.g. an agenda for a weekly meeting"
                        )
                      : t("Tell AI what to do with the selected text")
                  }
                  aria-label={t("Instruction")}
                />
                <Button type="submit" disabled={isBusy || !prompt.trim()}>
                  {t("Generate")}
                </Button>
              </Flex>
            </form>
          )}

          {(isBusy || hasOutput) && (
            <Output>
              {session.status === "done" && hasOutput ? (
                <Suspense fallback={<Plain>{session.output}</Plain>}>
                  <Editor
                    key={session.output.length}
                    extensions={richExtensions}
                    defaultValue={session.output}
                    embedsDisabled
                    readOnly
                  />
                </Suspense>
              ) : (
                <Plain>{session.output || "…"}</Plain>
              )}
            </Output>
          )}

          {session.status === "error" && (
            <Text type="danger" size="small">
              {errorMessage}
            </Text>
          )}

          <Flex gap={6} justify="flex-end" wrap>
            {isBusy ? (
              <Button neutral onClick={handleStop}>
                {t("Stop")}
              </Button>
            ) : (
              <>
                {hasOutput && session.mode === "selection" && (
                  <>
                    <Button onClick={handleReplace}>{t("Replace")}</Button>
                    <Button neutral onClick={handleInsertBelow}>
                      {t("Insert below")}
                    </Button>
                  </>
                )}
                {hasOutput && session.mode === "cursor" && (
                  <Button onClick={handleReplace}>{t("Insert")}</Button>
                )}
                {(hasOutput || session.status === "error") &&
                  (!needsPrompt || !!session.prompt) && (
                    <Button neutral onClick={handleRegenerate}>
                      {session.status === "error"
                        ? t("Try again")
                        : t("Regenerate")}
                    </Button>
                  )}
                <Button neutral onClick={handleClose}>
                  {hasOutput ? t("Discard") : t("Close")}
                </Button>
              </>
            )}
          </Flex>
        </Wrapper>
      </PopoverContent>
    </Popover>
  );
});

const Wrapper = styled(Flex)`
  padding: 10px 14px;
`;

const PromptInput = styled.input`
  flex: 1;
  min-width: 0;
  padding: 6px 10px;
  font-size: 14px;
  color: ${s("text")};
  background: ${s("background")};
  border: 1px solid ${s("inputBorder")};
  border-radius: 6px;
  outline: none;

  &:focus {
    border-color: ${s("inputBorderFocused")};
  }
`;

const Output = styled.div`
  max-height: 320px;
  overflow-y: auto;
  padding: 8px 10px;
  border-radius: 6px;
  background: ${s("backgroundSecondary")};
  font-size: 14px;
`;

const Plain = styled.div`
  white-space: pre-wrap;
  word-break: break-word;
  color: ${s("text")};
`;
