"use client";

import { memo, type FC } from "react";
import type { TextMessagePartComponent } from "@assistant-ui/react";
import type {
  Unstable_DirectiveFormatter,
  Unstable_DirectiveSegment,
} from "@assistant-ui/react";
import { unstable_defaultDirectiveFormatter } from "@assistant-ui/react";
import type { DirectiveChipProps } from "@assistant-ui/react-lexical";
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

/* The shape both sources of a directive reduce to: a parsed message segment
   (`{kind:"mention", type, label, id}`) AND a live composer chip
   (`DirectiveChipProps = {directiveType, label, directiveId}`, §12c/composer).
   One minimal shape + one set of pure functions means the SENT pill and the
   COMPOSER pill can never drift — same icon, same "/"-prefixed token, from
   the same source. */
type DirectiveLike = { type: string; label: string; id: string };

function toDirectiveLike(
  seg: Extract<Unstable_DirectiveSegment, { kind: "mention" }>,
): DirectiveLike {
  return { type: seg.type, label: seg.label, id: seg.id };
}

/** `web search` / `Web Search` → `web-search`: the command token as it is typed. */
function commandTokenOf(d: DirectiveLike) {
  const raw = (d.id || d.label || "").trim();
  return raw.replace(/\s+/g, "-");
}

/** The exact characters the pill stands for — `/investigation`, `@some-tool`. */
function directiveDisplayOf(d: DirectiveLike) {
  return d.type === "command"
    ? `/${commandTokenOf(d)}`
    : `@${(d.label || d.id || "").trim()}`;
}

function directiveIconOf(
  d: DirectiveLike,
  iconMap?: Record<string, IconComponent>,
  fallbackIcon?: IconComponent,
): IconComponent | undefined {
  // an explicit per-type map from the caller always wins
  const byType = iconMap?.[d.type];
  if (byType) return byType;
  if (d.type === "command") {
    return COMMAND_ICONS[commandTokenOf(d).toLowerCase()] ?? SlashIcon;
  }
  // mentions/tools: the composer's own fallback mark (base.tsx mention adapter)
  return fallbackIcon ?? WrenchIcon;
}

/** @deprecated kept for any external caller — use `commandTokenOf`. */
function commandToken(seg: Extract<Unstable_DirectiveSegment, { kind: "mention" }>) {
  return commandTokenOf(toDirectiveLike(seg));
}

/** @deprecated kept for any external caller — use `directiveDisplayOf`. */
function directiveDisplay(
  seg: Extract<Unstable_DirectiveSegment, { kind: "mention" }>,
) {
  return directiveDisplayOf(toDirectiveLike(seg));
}

/** @deprecated kept for any external caller — use `directiveIconOf`. */
function directiveIcon(
  seg: Extract<Unstable_DirectiveSegment, { kind: "mention" }>,
  iconMap?: Record<string, IconComponent>,
  fallbackIcon?: IconComponent,
): IconComponent | undefined {
  return directiveIconOf(toDirectiveLike(seg), iconMap, fallbackIcon);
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

/* An ATTACHMENT ENVELOPE is not message prose and must never be painted into the bubble.

   An attachment reaches the model as a `text` part — `<attachment name=…>…file contents…</attachment>`
   — because that is the only shape a text-only model can read (see backend-attachment-adapter.ts).
   But `AISDKMessageConverter.convertParts` maps EVERY part into `message.content`, so that same text
   part is also handed to `MessagePrimitive.Parts`. Without this, attaching a file prints its entire
   extracted contents — a 2,000-character image description, up to 120,000 characters of a PDF —
   inside the user's own chat bubble, directly above the chip that already represents it.

   STRIP, don't all-or-nothing. The first version of this guard required the part to be NOTHING BUT
   the envelope (`/^\s*<attachment…<\/attachment>\s*$/`) and it leaked in practice: the user's typed
   question and the envelope can arrive CONCATENATED in a single text part, so the anchored test
   failed and the whole thing rendered. Removing the envelopes and keeping the remainder is correct
   for every shape — envelope alone, question + envelope, two attachments in one part — and it is
   what makes "what is this img?" still show above the chip.

   The unclosed-tail case is deliberate too: a part that opens an envelope and never closes it (a
   truncated or still-streaming message) would otherwise dump the whole body. */
const ATTACHMENT_BLOCK = /<attachment\b[^>]*>[\s\S]*?<\/attachment>/gi;
const ATTACHMENT_UNCLOSED = /<attachment\b[^>]*>[\s\S]*$/i;

/** Remove every attachment envelope from a text part, returning what the user actually wrote.
 *  Exported for tests — this is pure, and it is the whole decision. */
export function stripAttachmentEnvelopes(text: string): string {
  if (!text || !text.includes("<attachment")) return text;
  return text.replace(ATTACHMENT_BLOCK, "").replace(ATTACHMENT_UNCLOSED, "").trim();
}

/** `Text` message part component that renders directive syntax as inline chips. */
export const DirectiveText: TextMessagePartComponent = memo((props) => {
  const raw = typeof props.text === "string" ? props.text : "";
  if (raw.includes("<attachment")) {
    const cleaned = stripAttachmentEnvelopes(raw);
    if (!cleaned) return null;                      // the part was only attachment(s)
    return <DirectiveTextImpl {...props} text={cleaned} />;
  }
  return <DirectiveTextImpl {...props} />;
});
DirectiveText.displayName = "DirectiveText";

/* ── LIVE composer chip (C3) ───────────────────────────────────────────────
   `LexicalComposerInput`'s `directiveChip` prop (react-lexical) renders this
   for a directive the MOMENT it lands in the composer — a popover pick (@/
   slash-select) or a programmatic `composerRuntime.setText(":command[...]")`
   (the mode-command helper in base.tsx) both go through the SAME
   `unstable_defaultDirectiveFormatter` round-trip, so this fires live, before
   send, not only in the sent message.

   Deliberately reuses `directiveIconOf`/`directiveDisplayOf` (the exact
   functions `DirectiveText` above uses, called the same way — no iconMap/
   fallbackIcon override) so the composer pill and the sent-message pill can
   never visually drift: same icon per command, same "/token" / "@label"
   text. It also emits the SAME class grammar the sent pill's Badge relies on
   (`aui-directive-chip` / `-icon` / `-label`) — the composer's own container
   already styles those classes (bg-blue-100/dark:bg-blue-900 etc., matching
   Badge's `variant="info"` — see aichat.css's "sent-message command pill"
   note for the shared token list), so no new CSS is required for parity.

   REMOVAL: `DirectiveNode` (the Lexical node this renders inside) is an
   atomic `DecoratorNode` — `contentEditable=false`, `isKeyboardSelectable`.
   The library's own `DirectivePlugin` intercepts Backspace/Delete at the
   chip's edge and removes the WHOLE node in one keystroke (never a partial
   edit of the `:command[...]` text), and that removal round-trips through
   `SyncPlugin` back into the composer's plain text — so clearing the chip
   really does clear the directive from what gets sent. No click-to-remove
   button: `DirectiveChipProps` carries no Lexical node key to target one
   (adding that would mean patching the vendored node_modules package or
   base.tsx's mount point, both out of scope here) — backspace-at-boundary is
   the same removal gesture the sent pill's underlying node type already
   uses everywhere else in this composer (mentions, tools).

   MOUNT POINT (base.tsx owns this file — not edited here): swap the local
   `directiveChip={DirectiveChip}` prop on `<LexicalComposerInput>` (Composer,
   ~line 734; the identical prop also exists on the EditComposer instance,
   ~line 1109 — no chip there today, but if it's ever added, the same import
   applies) for `directiveChip={ComposerDirectiveChip}`, importing it
   alongside the existing `DirectiveText` import (line 49):
     import { ComposerDirectiveChip, DirectiveText } from "@/components/assistant-ui/directive-text";
   The local `DirectiveChip` function (base.tsx ~line 632) then becomes dead
   code and can be deleted. */
export const ComposerDirectiveChip: FC<DirectiveChipProps> = memo(
  function ComposerDirectiveChip({ directiveId, directiveType, label }) {
    const d: DirectiveLike = { type: directiveType, label, id: directiveId };
    const Icon = directiveIconOf(d);
    return (
      <span
        className="aui-directive-chip"
        data-directive-type={directiveType}
        data-directive-id={directiveId}
        aria-label={`${directiveType}: ${label}`}
        title={label}
      >
        <span className="aui-directive-chip-icon">
          {/* size-3.5 set directly (not via a descendant-selector utility, unlike
              the sent pill's Badge) so it renders identically regardless of which
              container's Tailwind classes happen to be present around it. */}
          {Icon && <Icon className="size-3.5" />}
        </span>
        <span className="aui-directive-chip-label">{directiveDisplayOf(d)}</span>
      </span>
    );
  },
);
ComposerDirectiveChip.displayName = "ComposerDirectiveChip";
