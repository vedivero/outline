import { reaction } from "mobx";
import { observer } from "mobx-react";
import { SparklesIcon } from "outline-icons";
import { useEffect } from "react";
import styled from "styled-components";
import { depths, s } from "@shared/styles";
import Tooltip from "~/components/Tooltip";
import env from "~/env";
import useStores from "~/hooks/useStores";
import { aiChat } from "./AIChatStore";
import { ChatText } from "./strings";

/** The narrowest the sidebar is made when the chat opens. */
const MinChatWidth = 400;

/**
 * Round button in the bottom corner of the screen that opens the AI chat
 * sidebar. Only one right sidebar is shown at a time, so opening the chat
 * closes comments or history and opening those closes the chat.
 */
export const AIChatLauncher = observer(function AIChatLauncher() {
  const { ui } = useStores();

  useEffect(
    () =>
      reaction(
        () => aiChat.isOpen,
        (isOpen) => {
          if (isOpen) {
            ui.setRightSidebar(null);
            if (ui.sidebarRightWidth < MinChatWidth) {
              ui.set({ sidebarRightWidth: MinChatWidth });
            }
          }
        }
      ),
    [ui]
  );

  useEffect(
    () =>
      reaction(
        () => ui.rightSidebar,
        (panel) => {
          if (panel) {
            aiChat.close();
          }
        }
      ),
    [ui]
  );

  if (
    !env.AI_ENABLED ||
    aiChat.isOpen ||
    ui.sidebarHidden ||
    ui.presentationData
  ) {
    return null;
  }

  return (
    <Tooltip content={ChatText.openChat} side="left">
      <Launcher
        type="button"
        onClick={aiChat.open}
        aria-label={ChatText.openChat}
        data-ai-chat-launcher
      >
        <SparklesIcon size={26} />
      </Launcher>
    </Tooltip>
  );
});

const Launcher = styled.button`
  position: fixed;
  inset-inline-end: 24px;
  bottom: 24px;
  z-index: ${depths.sidebar + 1};
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  padding: 0;
  border: 1px solid ${s("divider")};
  border-radius: 50%;
  color: ${s("text")};
  background: ${s("menuBackground")};
  box-shadow: ${s("menuShadow")};
  cursor: var(--pointer);
  transition:
    transform 100ms ease-out,
    background 100ms ease-out;

  &:hover {
    transform: scale(1.06);
    background: ${s("backgroundSecondary")};
  }

  &:active {
    transform: scale(0.96);
  }

  &:focus-visible {
    outline: 2px solid ${s("accent")};
    outline-offset: 2px;
  }

  @media print {
    display: none;
  }
`;
