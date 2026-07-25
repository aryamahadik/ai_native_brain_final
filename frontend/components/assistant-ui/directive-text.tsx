"use client";

import { memo, type FC } from "react";
import type { TextMessagePartComponent } from "@assistant-ui/react";
import type {
  Unstable_DirectiveFormatter,
  Unstable_DirectiveSegment,
} from "@assistant-ui/react";
import { unstable_defaultDirectiveFormatter } from "@assistant-ui/react";
import {
  CodeXmlIcon,
  DatabaseIcon,
  DownloadCloudIcon,
  FileTextIcon,
  GlobeIcon,
  HelpCircleIcon,
  LanguagesIcon,
  RadarIcon,
  SlashIcon,
  TelescopeIcon,
  WrenchIcon,
} from "lucide-react";
import { Badge } from "./badge";

type IconComponent = FC<{ className?: string }>;

/* A directive rides in the message text as `:type[label]{name=id}` (see
   @assistant-ui/core `unstable_defaultDirectiveFormatter`). Two things follow:

   · ICON (12c) — a command pill leads with a real glyph, the way ChatGPT marks a tool.
     Keyed off the command ID so the pill carries the SAME mark the slash-command menu
     showed when the user picked it (base.tsx `slashIconMap`) — one icon vocabulary, not
     two. lucide marks are inline SVG on the 24-grid with round caps and currentColor,
     so they inherit the pill's blue in both themes; no emoji, nothing to load.

   · COPY (12b) — the pill renders the command TOKEN (`/investigation`), not the prose
     label ("investigation"), so a plain drag-select + ⌘C over the bubble already
     reproduces exactly what the user typed, in position. `directiveTextToPlain()` below
     is the same mapping for the copy BUTTON, so both paths agree byte-for-byte. */
const COMMAND_ICONS: Record<string, IconComponent> = {
  // the six commands the composer actually offers (base.tsx `slashCommands`)
  summarize: FileTextIcon,
  translate: LanguagesIcon,
  help: HelpCircleIcon,
  investigation: TelescopeIcon,
  "ai-webscraping": RadarIcon,
  search: GlobeIcon,
  // aliases + adjacent lanes, so a renamed/added command is never iconless
  investigate: TelescopeIcon,
  "web-search": GlobeIcon,
  web: GlobeIcon,
  scrape: DownloadCloudIcon,
  webscrape: DownloadCloudIcon,
  "web-scrape": DownloadCloudIcon,
  lookup: DatabaseIcon,
  data: DatabaseIcon,
  "data-lookup": DatabaseIcon,
  code: CodeXmlIcon,
  codebase: CodeXmlIcon,
};

/** `web search` / `Web Search` → `web-search`: the command token as it is typed. */
function commandToken(seg: Extract<Unstable_DirectiveSegment, { kind: "mention" }>) {
  const raw = (seg.id || seg.label || "").trim();
  return raw.replace(/\s+/g, "-");
}

/** The exact characters the pill stands for — `/investigation`, `@some-tool`. */
function directiveDisplay(
  seg: Extract<Unstable_DirectiveSegment, { kind: "mention" }>,
) {
  return seg.type === "command"
    ? `/${commandToken(seg)}`
    : `@${(seg.label || seg.id || "").trim()}`;
}

function directiveIcon(
  seg: Extract<Unstable_DirectiveSegment, { kind: "mention" }>,
  iconMap?: Record<string, IconComponent>,
  fallbackIcon?: IconComponent,
): IconComponent | undefined {
  // an explicit per-type map from the caller always wins
  const byType = iconMap?.[seg.type];
  if (byType) return byType;
  if (seg.type === "command") {
    return COMMAND_ICONS[commandToken(seg).toLowerCase()] ?? SlashIcon;
  }
  // mentions/tools: the composer's own fallback mark (base.tsx mention adapter)
  return fallbackIcon ?? WrenchIcon;
}

/**
 * Flattens directive syntax back to the text the user typed — `:command[web
 * search]{name=search} why is checkout failing` → `/search why is checkout failing`.
 * Used by the copy action so a copied message reproduces its commands in place
 * instead of losing them (or leaking the raw `:command[…]{name=…}` markup).
 */
export function directiveTextToPlain(
  text: string,
  formatter: Unstable_DirectiveFormatter = unstable_defaultDirectiveFormatter,
): string {
  if (!text) return "";
  const segments = formatter.parse(text);
  if (segments.length === 1 && segments[0]!.kind === "text") return text;
  return segments
    .map((seg) => (seg.kind === "text" ? seg.text : directiveDisplay(seg)))
    .join("");
}

export type CreateDirectiveTextOptions = {
  /** Maps a directive `type` to an icon component. */
  iconMap?: Record<string, IconComponent>;
  /** Icon rendered when `iconMap` has no entry for the segment type. */
  fallbackIcon?: IconComponent;
};

/** Creates a `Text` message part component that parses directive syntax and renders inline chips. */
export function createDirectiveText(
  formatter: Unstable_DirectiveFormatter,
  options?: CreateDirectiveTextOptions,
): TextMessagePartComponent {
  const iconMap = options?.iconMap;
  const fallbackIcon = options?.fallbackIcon;

  const Component: TextMessagePartComponent = ({ text }) => {
    const segments = formatter.parse(text);

    if (segments.length === 1 && segments[0]!.kind === "text") {
      return <>{text}</>;
    }

    return (
      <>
        {segments.map((seg, i) => {
          if (seg.kind === "text") {
            return (
              <span key={i} className="whitespace-pre-wrap">
                {seg.text}
              </span>
            );
          }

          const Icon = directiveIcon(seg, iconMap, fallbackIcon);
          return (
            <Badge
              key={i}
              variant="info"
              size="sm"
              data-slot="directive-text-chip"
              data-directive-type={seg.type}
              data-directive-id={seg.id}
              aria-label={`${seg.type}: ${seg.label}`}
              title={seg.label}
              className="aui-directive-chip items-baseline gap-1.5 text-[13px] leading-none [&_svg]:size-3.5 [&_svg]:self-center"
            >
              {Icon && <Icon />}
              {directiveDisplay(seg)}
            </Badge>
          );
        })}
      </>
    );
  };
  Component.displayName = "DirectiveText";
  return Component;
}

const DirectiveTextImpl = createDirectiveText(
  unstable_defaultDirectiveFormatter,
);

/** `Text` message part component that renders directive syntax as inline chips. */
export const DirectiveText: TextMessagePartComponent = memo(DirectiveTextImpl);
