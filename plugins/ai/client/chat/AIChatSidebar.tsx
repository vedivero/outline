import copy from "copy-to-clipboard";
import { observer } from "mobx-react";
import {
  ArrowIcon,
  CopyIcon,
  DocumentIcon,
  GlobeIcon,
  PadlockIcon,
  InsertBelowIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
} from "outline-icons";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { matchPath } from "react-router-dom";
import { toast } from "sonner";
import styled from "styled-components";
import { richExtensions } from "@shared/editor/nodes";
import { s } from "@shared/styles";
import Button from "~/components/Button";
import { useDocumentContext } from "~/components/DocumentContext";
import Editor from "~/components/Editor";
import Flex from "~/components/Flex";
import NudeButton from "~/components/NudeButton";
import Text from "~/components/Text";
import Tooltip from "~/components/Tooltip";
import { useLocationSelector } from "~/hooks/useLocationSelector";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import type Document from "~/models/Document";
import { matchDocumentSlug } from "~/utils/routeHelpers";
import SidebarLayout from "~/scenes/Document/components/SidebarLayout";
import { insertMarkdown } from "../insertMarkdown";
import type { ChatEntry } from "./AIChatStore";
import type { AISource } from "../api";
import { aiChat } from "./AIChatStore";
import { ChatText } from "./strings";

/**
 * Returns the document open in the main pane, if any.
 *
 * @returns the document, or undefined when no document is open.
 */
function useOpenDocument(): Document | undefined {
  const { documents } = useStores();
  const documentSlug = useLocationSelector(
    (location) =>
      matchPath<{ documentSlug: string }>(location.pathname, {
        path: `/doc/${matchDocumentSlug}`,
      })?.params.documentSlug
  );
  const document = documentSlug ? documents.get(documentSlug) : undefined;
  return document && !document.isDeleted ? document : undefined;
}

/**
 * Sidebar where the user chats with the AI, optionally about the open
 * document.
 */
export const AIChatSidebar = observer(function AIChatSidebar() {
  const document = useOpenDocument();
  const { editor } = useDocumentContext();
  const can = usePolicy(document);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const documentId = document?.id;
  const documentTitle = document?.displayTitle;
  const includeDocument = aiChat.includeDocument;
  const sharedDocument = useMemo(
    () =>
      documentId && documentTitle !== undefined && includeDocument
        ? { id: documentId, title: documentTitle }
        : undefined,
    [documentId, documentTitle, includeDocument]
  );

  // Only the editor of the open document can receive replies.
  const targetEditor =
    document &&
    can.update &&
    editor &&
    editor.props.id === document.id &&
    !editor.props.readOnly
      ? editor
      : undefined;

  const entryCount = aiChat.entries.length;
  const last = aiChat.entries[entryCount - 1];
  const lastLength = last?.content.length ?? 0;
  const status = aiChat.status;

  // Keep the newest message in view as replies stream in.
  useEffect(() => {
    const element = scrollRef.current;
    if (element) {
      element.scrollTop = element.scrollHeight;
    }
  }, [entryCount, lastLength, status]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const send = useCallback(
    (text: string) => {
      if (!text.trim() || aiChat.isBusy) {
        return;
      }
      setInput("");
      void aiChat.send(text, sharedDocument);
    },
    [sharedDocument]
  );

  const handleSubmit = useCallback(
    (ev?: React.FormEvent) => {
      ev?.preventDefault();
      send(input);
    },
    [send, input]
  );

  const handleKeyDown = useCallback(
    (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // Enter while composing Korean text confirms the syllable instead.
      if (ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing) {
        ev.preventDefault();
        send(input);
        return;
      }

      // Escape stops a reply that is being written, otherwise closes the chat.
      if (ev.key === "Escape" && !ev.nativeEvent.isComposing) {
        ev.preventDefault();
        ev.stopPropagation();
        if (aiChat.isBusy) {
          aiChat.stop();
        } else {
          aiChat.close();
        }
      }
    },
    [send, input]
  );

  const handleInsert = useCallback(
    (markdown: string) => {
      if (!targetEditor) {
        return;
      }
      const { selection, schema } = targetEditor.view.state;
      const { $from } = selection;
      const onEmptyLine =
        selection.empty &&
        $from.depth === 1 &&
        $from.parent.type === schema.nodes.paragraph &&
        $from.parent.content.size === 0;
      if (
        insertMarkdown(
          targetEditor,
          markdown,
          { from: selection.from, to: selection.to },
          onEmptyLine ? "replace" : "below"
        )
      ) {
        toast.success(ChatText.inserted);
      }
    },
    [targetEditor]
  );

  const suggestions = document
    ? [
        ChatText.suggestSummarize,
        ChatText.suggestActionItems,
        ChatText.suggestReadability,
      ]
    : [
        ChatText.suggestMeetingNotes,
        ChatText.suggestEmail,
        ChatText.suggestReport,
      ];

  const title = (
    <Flex align="center" gap={6} style={{ width: "100%" }}>
      <SparklesIcon size={20} />
      <span>{ChatText.title}</span>
      <Spacer />
      {aiChat.entries.length > 0 && (
        <Tooltip content={ChatText.newChat}>
          <NudeButton onClick={aiChat.reset} aria-label={ChatText.newChat}>
            <PlusIcon />
          </NudeButton>
        </Tooltip>
      )}
    </Flex>
  );

  return (
    <SidebarLayout title={title} onClose={aiChat.close} scrollable={false}>
      <Body column>
        <Messages ref={scrollRef}>
          {aiChat.entries.length === 0 ? (
            <Empty column gap={12}>
              <SparklesIcon size={32} />
              <Text weight="bold">{ChatText.emptyTitle}</Text>
              <Text type="tertiary" size="small">
                {document
                  ? ChatText.emptyWithDocument
                  : ChatText.emptyWithoutDocument}
              </Text>
              <Flex column gap={6}>
                {suggestions.map((suggestion) => (
                  <Suggestion
                    key={suggestion}
                    type="button"
                    onClick={() => send(suggestion)}
                  >
                    {suggestion}
                  </Suggestion>
                ))}
              </Flex>
            </Empty>
          ) : (
            aiChat.entries.map((entry) =>
              entry.role === "user" ? (
                <UserMessage key={entry.id} entry={entry} />
              ) : (
                <AssistantMessage
                  key={entry.id}
                  entry={entry}
                  isStreaming={entry === last && aiChat.isBusy}
                  onInsert={targetEditor ? handleInsert : undefined}
                  onRetry={() => aiChat.retry(sharedDocument)}
                />
              )
            )
          )}
        </Messages>

        <Composer onSubmit={handleSubmit}>
          {document && (
            <Tooltip
              content={
                aiChat.includeDocument
                  ? ChatText.stopSharing
                  : ChatText.startSharing
              }
            >
              <ContextChip
                type="button"
                $active={aiChat.includeDocument}
                onClick={() =>
                  aiChat.setIncludeDocument(!aiChat.includeDocument)
                }
              >
                <DocumentIcon size={18} />
                <ChipLabel>
                  {aiChat.includeDocument
                    ? document.displayTitle
                    : ChatText.notUsingDocument}
                </ChipLabel>
              </ContextChip>
            </Tooltip>
          )}
          <InputBox>
            <TextArea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(ev) => setInput(ev.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={ChatText.placeholder}
              aria-label={ChatText.message}
            />
            {aiChat.isBusy ? (
              <Button type="button" neutral onClick={aiChat.stop}>
                {ChatText.stop}
              </Button>
            ) : (
              <Tooltip content={ChatText.send} shortcut="Enter">
                <Button
                  type="submit"
                  icon={<ArrowIcon />}
                  disabled={!input.trim()}
                  aria-label={ChatText.send}
                />
              </Tooltip>
            )}
          </InputBox>
          <Text type="tertiary" size="xsmall">
            {ChatText.disclaimer}
          </Text>
        </Composer>
      </Body>
    </SidebarLayout>
  );
});

const UserMessage = observer(function UserMessage({
  entry,
}: {
  entry: ChatEntry;
}) {
  return (
    <Flex column align="flex-end" gap={4}>
      <UserBubble>{entry.content}</UserBubble>
      {entry.documentTitle && (
        <Text type="tertiary" size="xsmall">
          <Flex align="center" gap={2}>
            <DocumentIcon size={14} />
            {entry.documentTitle}
          </Flex>
        </Text>
      )}
    </Flex>
  );
});

interface AssistantMessageProps {
  entry: ChatEntry;
  /** Whether the reply is still being written. */
  isStreaming: boolean;
  /** Inserts the reply into the open document, if it can be edited. */
  onInsert?: (markdown: string) => void;
  /** Asks again after a failed reply. */
  onRetry: () => void;
}

const AssistantMessage = observer(function AssistantMessage({
  entry,
  isStreaming,
  onInsert,
  onRetry,
}: AssistantMessageProps) {
  const hasContent = !!entry.content.trim();

  const handleCopy = useCallback(() => {
    copy(withSources(entry.content, entry.sources));
    toast.success(ChatText.copied);
  }, [entry]);

  const steps = entry.steps?.length ? <Steps entry={entry} /> : null;

  if (entry.error) {
    return (
      <Flex column gap={6}>
        {hasContent && <Plain>{entry.content}</Plain>}
        <Text type="danger" size="small">
          {entry.error === "rateLimited"
            ? ChatText.rateLimited
            : ChatText.failed}
        </Text>
        <div>
          <Button neutral onClick={onRetry}>
            {ChatText.tryAgain}
          </Button>
        </div>
      </Flex>
    );
  }

  if (isStreaming) {
    return (
      <Flex column gap={6}>
        {steps}
        <Reply>
          {hasContent ? (
            <Plain>{entry.content}</Plain>
          ) : (
            <Text type="tertiary" size="small">
              {aiChat.thinking ? ChatText.thinking : ChatText.writing}
            </Text>
          )}
        </Reply>
      </Flex>
    );
  }

  if (!hasContent) {
    return (
      <Text type="tertiary" size="small">
        {ChatText.stopped}
      </Text>
    );
  }

  return (
    <Flex column gap={4}>
      {steps}
      <Reply>
        <Suspense fallback={<Plain>{entry.content}</Plain>}>
          <Editor
            extensions={richExtensions}
            defaultValue={entry.content}
            embedsDisabled
            readOnly
          />
        </Suspense>
      </Reply>
      {!!entry.sources?.length && <Sources sources={entry.sources} />}
      <Flex gap={2}>
        <Tooltip content={ChatText.copy}>
          <NudeButton onClick={handleCopy} aria-label={ChatText.copy}>
            <CopyIcon size={18} />
          </NudeButton>
        </Tooltip>
        {onInsert && (
          <Tooltip content={ChatText.insert}>
            <NudeButton
              onClick={() =>
                onInsert(withSources(entry.content, entry.sources))
              }
              aria-label={ChatText.insert}
            >
              <InsertBelowIcon size={18} />
            </NudeButton>
          </Tooltip>
        )}
      </Flex>
    </Flex>
  );
});

/**
 * Appends the numbered sources of an answer as a Markdown list.
 *
 * @param content the answer.
 * @param sources the web pages used.
 * @returns the answer with its sources.
 */
function withSources(content: string, sources?: AISource[]): string {
  if (!sources?.length) {
    return content;
  }
  const list = sources
    .map(
      (source) =>
        `${source.n}. [${source.title.replace(/[[\]]/g, "")}](${source.url})`
    )
    .join("\n");
  return `${content}\n\n**${ChatText.sources}**\n\n${list}`;
}

const Steps = observer(function Steps({ entry }: { entry: ChatEntry }) {
  return (
    <StepList>
      {entry.steps?.map((step, index) => (
        <Step key={index}>
          {step.kind === "search" ? (
            <SearchIcon size={16} />
          ) : step.kind === "read" ? (
            <GlobeIcon size={16} />
          ) : (
            <PadlockIcon size={16} />
          )}
          <StepText
            title={step.kind === "blocked" ? ChatText.blockedHint : undefined}
          >
            “{step.text}”{" "}
            {step.kind === "search"
              ? ChatText.searched
              : step.kind === "read"
                ? ChatText.read
                : ChatText.blocked}
          </StepText>
        </Step>
      ))}
    </StepList>
  );
});

function Sources({ sources }: { sources: AISource[] }) {
  return (
    <SourceList aria-label={ChatText.sources}>
      <Text type="tertiary" size="xsmall" weight="bold">
        {ChatText.sources}
      </Text>
      {sources.map((source) => (
        <SourceLink
          key={source.n}
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          title={source.url}
        >
          [{source.n}] {source.title}
        </SourceLink>
      ))}
    </SourceList>
  );
}

const StepList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 13px;
  color: ${s("textTertiary")};
`;

const Step = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;

  svg {
    flex-shrink: 0;
  }
`;

const StepText = styled.span`
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
`;

const SourceList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 6px;
  background: ${s("backgroundSecondary")};
`;

const SourceLink = styled.a`
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 13px;
  color: ${s("textSecondary")};

  &:hover {
    color: ${s("text")};
    text-decoration: underline;
  }
`;

const Spacer = styled.div`
  flex-grow: 1;
`;

const Body = styled(Flex)`
  flex: 1;
  min-height: 0;
`;

const Messages = styled.div`
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 8px 16px 16px;

  /* Messages keep their full height so the list scrolls instead of squeezing
     them, which made their text spill over the next message. */
  > * {
    flex-shrink: 0;
    min-width: 0;
  }
`;

const Empty = styled(Flex)`
  margin: auto 0;
  padding: 16px 4px;
  color: ${s("textSecondary")};
`;

const Suggestion = styled.button`
  text-align: start;
  padding: 8px 12px;
  font-size: 14px;
  color: ${s("text")};
  background: none;
  border: 1px solid ${s("divider")};
  border-radius: 8px;
  cursor: var(--pointer);

  &:hover {
    background: ${s("backgroundSecondary")};
  }
`;

const UserBubble = styled.div`
  max-width: 85%;
  padding: 8px 12px;
  border-radius: 12px;
  background: ${s("backgroundSecondary")};
  color: ${s("text")};
  font-size: 14px;
  white-space: pre-wrap;
  word-break: break-word;
`;

const Reply = styled.div`
  min-width: 0;
  max-width: 100%;
  font-size: 14px;
  color: ${s("text")};

  .ProseMirror {
    padding: 0;
  }

  /* The editor keeps table headers in view while the page scrolls, measured
     from the page header. Inside the chat that moves the header over the
     first row, so replies keep their table headers in place. */
  table > tbody > tr:first-child > th {
    animation: none !important;
    transform: none !important;
  }
`;

const Plain = styled.div`
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 14px;
  color: ${s("text")};
`;

const Composer = styled.form`
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 16px 12px;
  border-top: 1px solid ${s("divider")};
  flex-shrink: 0;
`;

const ContextChip = styled.button<{ $active: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 2px;
  align-self: flex-start;
  max-width: 100%;
  padding: 2px 8px 2px 4px;
  font-size: 13px;
  color: ${(props) =>
    props.$active ? props.theme.text : props.theme.textTertiary};
  text-decoration: ${(props) => (props.$active ? "none" : "line-through")};
  background: ${s("backgroundSecondary")};
  border: 1px solid ${s("divider")};
  border-radius: 12px;
  cursor: var(--pointer);
`;

const ChipLabel = styled.span`
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
`;

const InputBox = styled.div`
  display: flex;
  align-items: flex-end;
  gap: 6px;
  padding: 6px;
  border: 1px solid ${s("inputBorder")};
  border-radius: 10px;
  background: ${s("background")};

  &:focus-within {
    border-color: ${s("inputBorderFocused")};
  }
`;

const TextArea = styled.textarea`
  flex: 1;
  min-width: 0;
  min-height: 32px;
  max-height: 200px;
  field-sizing: content;
  padding: 6px;
  font-family: inherit;
  font-size: 14px;
  line-height: 1.4;
  color: ${s("text")};
  background: none;
  border: none;
  outline: none;
  resize: none;
`;
