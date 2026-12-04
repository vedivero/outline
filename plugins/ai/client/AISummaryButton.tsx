import copy from "copy-to-clipboard";
import { observer } from "mobx-react";
import { SparklesIcon } from "outline-icons";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import styled from "styled-components";
import { richExtensions } from "@shared/editor/nodes";
import { s } from "@shared/styles";
import Button from "~/components/Button";
import Editor from "~/components/Editor";
import Flex from "~/components/Flex";
import Text from "~/components/Text";
import Tooltip from "~/components/Tooltip";
import type { Editor as SharedEditor } from "~/editor";
import env from "~/env";
import useStores from "~/hooks/useStores";
import Document from "~/models/Document";
import type Template from "~/models/Template";
import Logger from "~/utils/Logger";
import { AIAction } from "../shared/types";
import { AIRequestError, streamAI } from "./api";
import { insertMarkdown } from "./insertMarkdown";

interface Props {
  /** The document shown in the header. */
  document: Document | Template;
  /** The document editor, if it has loaded. */
  editor?: SharedEditor;
  /** Whether the current user may edit the document. */
  canUpdate: boolean;
}

/**
 * Header button that summarizes the whole document with AI.
 */
export const AISummaryButton = observer(function AISummaryButton({
  document,
  editor,
  canUpdate,
}: Props) {
  const { t } = useTranslation();
  const { dialogs } = useStores();

  const handleClick = useCallback(() => {
    dialogs.openModal({
      title: t("AI summary"),
      width: 640,
      content: (
        <SummaryDialog
          documentId={document.id}
          editor={editor}
          canUpdate={canUpdate}
          onClose={dialogs.closeAllModals}
        />
      ),
    });
  }, [dialogs, document.id, editor, canUpdate, t]);

  if (
    !env.AI_ENABLED ||
    !(document instanceof Document) ||
    document.isDeleted
  ) {
    return null;
  }

  return (
    <Tooltip content={t("Summarize document with AI")} side="bottom">
      <Button
        icon={<SparklesIcon />}
        onClick={handleClick}
        aria-label={t("Summarize document with AI")}
        neutral
        borderOnHover
      />
    </Tooltip>
  );
});

interface DialogProps {
  documentId: string;
  editor?: SharedEditor;
  canUpdate: boolean;
  onClose: () => void;
}

type Status = "loading" | "streaming" | "done" | "error";

/**
 * Streams a summary of the document and offers to insert it at the top.
 */
function SummaryDialog({
  documentId,
  editor,
  canUpdate,
  onClose,
}: DialogProps) {
  const { t } = useTranslation();
  const [output, setOutput] = useState("");
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const abortRef = useRef<AbortController>(undefined);

  useEffect(() => {
    const abortController = new AbortController();
    abortRef.current = abortController;
    let text = "";

    streamAI(
      { documentId, action: AIAction.SummarizeDocument },
      {
        onText: (chunk) => {
          text += chunk;
          setOutput(text);
          setStatus("streaming");
        },
      },
      abortController.signal
    )
      .then(() => setStatus("done"))
      .catch((err: unknown) => {
        if (abortController.signal.aborted) {
          return;
        }
        Logger.error(
          "AI summary failed",
          err instanceof Error ? err : new Error(String(err))
        );
        setError(
          err instanceof AIRequestError && err.status === 429
            ? t("Too many AI requests. Please wait a moment and try again.")
            : err instanceof AIRequestError && err.status === 400
              ? t("There is nothing to summarize yet.")
              : t("The AI could not respond. Please try again.")
        );
        setStatus("error");
      });

    return () => abortController.abort();
  }, [documentId, attempt, t]);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
    setStatus("done");
  }, []);

  const handleRetry = useCallback(() => {
    setOutput("");
    setStatus("loading");
    setError(undefined);
    setAttempt((value) => value + 1);
  }, []);

  const handleCopy = useCallback(() => {
    copy(output);
    toast.success(t("Copied to clipboard"));
  }, [output, t]);

  const canInsert = canUpdate && !!editor && !editor.props.readOnly;

  const handleInsert = useCallback(() => {
    if (!editor) {
      return;
    }
    insertMarkdown(editor, output, { from: 0, to: 0 }, "top");
    onClose();
  }, [editor, output, onClose]);

  const isBusy = status === "loading" || status === "streaming";
  const hasOutput = !!output.trim();

  return (
    <Flex column gap={12}>
      <Output>
        {status === "done" && hasOutput ? (
          <Suspense fallback={<Plain>{output}</Plain>}>
            <Editor
              key={output.length}
              extensions={richExtensions}
              defaultValue={output}
              embedsDisabled
              readOnly
            />
          </Suspense>
        ) : status === "error" ? (
          <Text type="danger" size="small">
            {error}
          </Text>
        ) : (
          <Plain>{output || t("Reading the document…")}</Plain>
        )}
      </Output>
      <Flex gap={8} justify="flex-end" wrap>
        {isBusy ? (
          <Button neutral onClick={handleStop}>
            {t("Stop")}
          </Button>
        ) : (
          <>
            {hasOutput && canInsert && (
              <Button onClick={handleInsert}>{t("Insert at top")}</Button>
            )}
            {hasOutput && (
              <Button neutral onClick={handleCopy}>
                {t("Copy")}
              </Button>
            )}
            <Button neutral onClick={handleRetry}>
              {status === "error" ? t("Try again") : t("Regenerate")}
            </Button>
            <Button neutral onClick={onClose}>
              {t("Close")}
            </Button>
          </>
        )}
      </Flex>
    </Flex>
  );
}

const Output = styled.div`
  min-height: 120px;
  max-height: 60vh;
  overflow-y: auto;
  padding: 12px 14px;
  border-radius: 8px;
  background: ${s("backgroundSecondary")};
  font-size: 15px;
`;

const Plain = styled.div`
  white-space: pre-wrap;
  word-break: break-word;
  color: ${s("text")};
`;
