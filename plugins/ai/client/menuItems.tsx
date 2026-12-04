import { t } from "i18next";
import {
  CheckmarkIcon,
  EditIcon,
  GlobeIcon,
  GrowIcon,
  LightBulbIcon,
  NextIcon,
  ShrinkIcon,
  SparklesIcon,
  SummaryIcon,
} from "outline-icons";
import type { MenuItem } from "@shared/editor/types";
import { AIAction, AILanguage } from "../shared/types";

/** The name of the editor command that opens the AI panel. */
export const AIAssistCommand = "aiAssist";

/**
 * Returns the display name of a translation language in the UI language.
 *
 * @param language the language.
 * @returns the display name.
 */
export function languageLabel(language: AILanguage): string {
  switch (language) {
    case AILanguage.Korean:
      return t("Korean");
    case AILanguage.English:
      return t("English");
    case AILanguage.Japanese:
      return t("Japanese");
    case AILanguage.Chinese:
      return t("Chinese");
  }
}

/**
 * Returns the display name of an AI action.
 *
 * @param action the action.
 * @returns the display name.
 */
export function actionLabel(action: AIAction): string {
  switch (action) {
    case AIAction.Improve:
      return t("Improve writing");
    case AIAction.FixSpelling:
      return t("Fix spelling and grammar");
    case AIAction.Shorter:
      return t("Make shorter");
    case AIAction.Longer:
      return t("Make longer");
    case AIAction.Summarize:
      return t("Summarize");
    case AIAction.Translate:
      return t("Translate");
    case AIAction.Continue:
      return t("Continue writing");
    case AIAction.Custom:
      return t("Ask AI");
    case AIAction.Draft:
      return t("Write with AI");
    case AIAction.SummarizeDocument:
      return t("Summarize document");
  }
}

/**
 * Returns the AI dropdown shown in the formatting toolbar for a text
 * selection.
 *
 * @returns the toolbar menu item.
 */
export function aiToolbarMenuItem(): MenuItem {
  const item = (action: AIAction, icon: React.ReactElement): MenuItem => ({
    name: AIAssistCommand,
    label: actionLabel(action),
    icon,
    attrs: { action },
  });

  return {
    label: t("AI"),
    tooltip: t("AI writing assistant"),
    icon: <SparklesIcon />,
    children: [
      item(AIAction.Custom, <LightBulbIcon />),
      { name: "separator" },
      item(AIAction.Improve, <SparklesIcon />),
      item(AIAction.FixSpelling, <CheckmarkIcon />),
      item(AIAction.Shorter, <ShrinkIcon />),
      item(AIAction.Longer, <GrowIcon />),
      item(AIAction.Summarize, <SummaryIcon />),
      {
        label: t("Translate"),
        icon: <GlobeIcon />,
        children: Object.values(AILanguage).map((language) => ({
          name: AIAssistCommand,
          label: languageLabel(language),
          attrs: { action: AIAction.Translate, language },
        })),
      },
      item(AIAction.Continue, <NextIcon />),
    ],
  };
}

/**
 * Returns the AI items shown in the "/" block menu.
 *
 * @returns the block menu items.
 */
export function aiBlockMenuItems(): MenuItem[] {
  return [
    {
      name: AIAssistCommand,
      title: t("Write with AI"),
      icon: <SparklesIcon />,
      keywords: "ai gpt write draft generate 인공지능 초안 작성",
      attrs: { action: AIAction.Draft },
    },
    {
      name: AIAssistCommand,
      title: t("Continue writing with AI"),
      icon: <EditIcon />,
      keywords: "ai gpt continue 이어쓰기",
      attrs: { action: AIAction.Continue },
    },
  ];
}
