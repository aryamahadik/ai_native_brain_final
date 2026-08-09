"use client";

import {
  ComposerAddAttachment,
  ComposerAttachments,
  UserMessageAttachments,
} from "@/components/assistant-ui/attachment";
import { MarkdownText } from "@/components/assistant-ui/markdown-text";
import { DotMatrix } from "@/components/assistant-ui/dot-matrix";
import { MessageTiming } from "@/components/assistant-ui/message-timing";
import { ToolFallback } from "@/components/assistant-ui/tool-fallback";
import {
  WebSearchToolCard,
  ReadPageToolCard,
  InvestigationStepCard,
} from "@/components/assistant-ui/web-search-tool";
import {
  ToolGroupContent,
  ToolGroupRoot,
  ToolGroupTrigger,
} from "@/components/assistant-ui/tool-group";
import { ScrapeConfigCard } from "@/components/assistant-ui/scrape-config-card";
import { DockedQuestions } from "@/components/aichat/DockedQuestions";
import { InvestigationScrapeConfigCard } from "@/components/assistant-ui/investigation-gate-card";
import {
  HtmlArtifactCard,
  PageDraftCard,
  PageDraftFooter,
  PageExportCard,
} from "@/components/assistant-ui/page-draft-card";
import { GenerateInitiativeButton } from "@/components/assistant-ui/generate-initiative-button";
import { MessageSources } from "@/components/assistant-ui/message-sources";
import { SidePanel } from "@/components/assistant-ui/side-panel";
import {
  ThreadList,
  ThreadListItems,
  ThreadListNew,
  ThreadListRoot,
} from "@/components/assistant-ui/thread-list";
import { TooltipIconButton } from "@/components/assistant-ui/tooltip-icon-button";
import {
  Reasoning,
  ReasoningContent,
  ReasoningRoot,
  ReasoningText,
  ReasoningTrigger,
} from "@/components/assistant-ui/reasoning";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ComposerQuotePreview,
  QuoteBlock,
  SelectionToolbar,
} from "@/components/assistant-ui/quote";
import { ComposerTriggerPopover } from "@/components/assistant-ui/composer-trigger-popover";
import { ComposerDirectiveChip, DirectiveText } from "@/components/assistant-ui/directive-text";
import { UserCopyAction } from "@/components/assistant-ui/user-copy-action";
import { File } from "@/components/assistant-ui/file";
import {
  ActionBarMorePrimitive,
  ActionBarPrimitive,
  AuiIf,
  type AssistantState,
  BranchPickerPrimitive,
  ComposerPrimitive,
  ErrorPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  unstable_useMentionAdapter,
  unstable_useSlashCommandAdapter,
  useAssistantInstructions,
  useAssistantToolUI,
  useAui,
  type PartState,
  useAuiState,
  useComposerRuntime,
  useThreadRuntime,
  type Unstable_SlashCommand,
} from "@assistant-ui/react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChartColumnIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloudSunIcon,
  CodeXmlIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  GlobeIcon,
  HelpCircleIcon,
  LanguagesIcon,
  LightbulbIcon,
  MenuIcon,
  MicIcon,
  MoreHorizontalIcon,
  PanelLeftIcon,
  PencilIcon,
  PencilLineIcon,
  RadarIcon,
  RefreshCwIcon,
  // ShareIcon,   // ← re-enable with the header Share button below
  SlashIcon,
  SquareIcon,
  TelescopeIcon,
  WrenchIcon,
} from "lucide-react";
import { LexicalComposerInput } from "@assistant-ui/react-lexical";
import { useMemo, useState, type FC, type ReactNode } from "react";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";

// Custom chain-of-thought grouping (replaces groupPartByType so we can route by TOOL
// NAME, not just part type). All three inner groups share the outer group-chainOfThought
// = ONE connected timeline; the final answer (a text part) stays ungrouped at full width.
//   · reasoning            → group-reasoning (a "Reasoning" disclosure)
//   · web_search/read_web  → group-web (rich cards rendered INLINE as timeline steps)
//   · investigation_step   → group-investigation (the ~17 RJR stages COLLAPSE under a
//                            live "Investigating · N steps" count, like the data-tool
//                            "N tool calls" group, and expand to the step details)
//   · any other tool       → group-tool (the standard "N tool calls" collapse)
const cotGroupBy = (part: PartState): readonly `group-${string}`[] => {
  if (part.type === "reasoning") return ["group-chainOfThought", "group-reasoning"];
  if (part.type === "tool-call") {
    const name = part.toolName;
    if (name === "investigation_step")
      return ["group-chainOfThought", "group-investigation"];
    if (name === "web_search" || name === "read_web_page")
      return ["group-chainOfThought", "group-web"];
    // The scrape wizard is an INTERACTIVE form — it must never be buried inside the
    // collapsed "N tool calls" group (which is closed by default). Ungrouped = full width.
    // NOTE: `display:"standalone"` does NOT achieve this here — that flag is read by
    // groupPartByType, which this app replaced with cotGroupBy.
    if (name === "web_scrape_config") return [];
    if (name === "investigation_scrape_config") return [];
    // `draft_page` renders NOTHING inline — <PageDraftFooter/> draws its card once, after all of
    // the message's text (a tool part otherwise renders where it was CALLED, which put the Export
    // button above prose still telling the user to press it). Ungrouped so the null part adds no
    // node at all, rather than a phantom entry inside the "N tool calls" collapse.
    // `export_page` DOES render inline: it only ever fires on a turn the user opened by typing
    // "export it", so its card is that turn's whole content and belongs where it is.
    if (
      name === "draft_page" ||
      name === "export_page" ||
      name === "render_html" ||
      name === "build_report" ||
      name === "build_document" ||
      name === "build_diagram"
    ) {
      return [];
    }
    return ["group-chainOfThought", "group-tool"];
  }
  return [];
};
// Stable fingerprint so <GroupedParts> memoizes the group tree on [parts, key].
// BUMP THIS whenever the routing above changes — the memo is keyed on [parts, key], so an
// unchanged key serves the OLD group tree and a newly-ungrouped card silently stays buried.
(cotGroupBy as unknown as Record<symbol, string>)[
  Symbol.for("@assistant-ui/groupBy.memoKey")
] = "atmos-cot-groupby-v9-document-artifact";

/**
 * A collapsible tool-call group whose header keeps animating for as long as
 * the ASSISTANT MESSAGE is genuinely still running and this group holds the
 * TAIL of the part stream — not just while its own last child part happens
 * to be mid-flight.
 *
 * DIAGNOSIS (C4 — "tool call text has no animation, looks like the query
 * stopped"): `ToolGroupTrigger`'s `active` prop used to be fed
 * `part.status.type === "running"` directly (see the old group-web /
 * group-investigation / group-tool cases below). A group's `status` is
 * ONLY the status of its LAST contained part — assistant-ui core computes
 * it in `MessageGroupedParts.tsx::renderNode`:
 *   `const status = parts[node.indices.at(-1)!]?.status ?? COMPLETE_STATUS;`
 * A part goes `complete` the instant its `done` SSE event lands (route.ts
 * `closeStep()`). So the header goes fully static the moment the LATEST
 * step finishes — even though the assistant message (the SSE stream) is
 * still open and the next step just hasn't arrived yet. Two real gaps hit
 * this: (1) a near-instant tool (`investigation_plan` ran done at the same
 * timestamp it started) leaves its part complete immediately; (2) a slow
 * stage with no intermediate progress events (`judge_evidence` ran silent
 * for 66s between its own running/done) leaves the LAST part sitting
 * complete for the entire silent stretch. Both are exactly the "the
 * collapsed group shows a plain '6 tool calls' with no motion at all"
 * symptom — the per-step DotMatrix animation was never broken; it just
 * only covers the instant a single step is in flight.
 *
 * FIX: treat the group as alive whenever the MESSAGE is still running
 * (`message.status.type === "running"`, the real backend/SSE state — no
 * timer) AND this group currently holds the tail of `message.parts` (no
 * part has been appended after it yet). That is exactly "the group the
 * user is staring at right now, while the backend keeps working on it or
 * on what comes next inside it." A group that's been superseded by
 * something newer (more reasoning, a later group, the final answer text)
 * correctly goes static — the work visibly moved on from it.
 */
const LiveToolGroup: FC<{
  indices: readonly number[];
  label?: string;
  children: ReactNode;
}> = ({ indices, label, children }) => {
  const messageRunning = useAuiState(
    (s) => s.message.status?.type === "running",
  );
  const totalParts = useAuiState((s) => s.message.parts.length);
  const isTailGroup = indices[indices.length - 1] === totalParts - 1;
  const active = messageRunning && isTailGroup;

  return (
    <ToolGroupRoot variant="ghost">
      <ToolGroupTrigger count={indices.length} active={active} label={label} />
      <ToolGroupContent>{children}</ToolGroupContent>
    </ToolGroupRoot>
  );
};

const Logo: FC = () => {
  return (
    <div className="flex items-center gap-2 px-2 text-sm font-medium">
      <span className="text-foreground/90">Chat</span>
    </div>
  );
};

// Collapse hides the rail COMPLETELY (w-0 + inert), ChatGPT-style. The demo's
// icon-rail (w-12) left a floating "+" and a dead strip bleeding into the chat
// once the logo header was gone — nothing useful lives in a 48px rail here.
const Sidebar: FC<{ collapsed?: boolean }> = ({ collapsed }) => {
  return (
    <aside
      aria-hidden={collapsed}
      inert={collapsed}
      className={cn(
        "flex h-full flex-col overflow-hidden transition-all duration-200",
        collapsed ? "w-0" : "w-65",
      )}
    >
      <div className="mt-2 flex h-12 w-65 shrink-0 items-center px-6">
        <span className="text-foreground/90 text-sm font-medium whitespace-nowrap">
          Chat
        </span>
      </div>
      <ThreadListRoot className="relative w-65 flex-1 overflow-y-auto p-3">
        <ThreadListNew
          className="w-full gap-2 overflow-hidden px-2.5 has-[>svg]:px-2.5"
          labelClassName="max-w-24 overflow-hidden opacity-100"
        />
        <ThreadListItems
          className={cn(
            "transition-[opacity,transform] duration-150",
            collapsed ? "opacity-0" : "translate-x-0 opacity-100",
          )}
        />
      </ThreadListRoot>
    </aside>
  );
};

const MobileSidebar: FC = () => {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 md:hidden"
        >
          <MenuIcon className="size-4" />
          <span className="sr-only">Toggle menu</span>
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="flex w-70 flex-col p-0">
        <div className="flex h-12 shrink-0 items-center px-4">
          <Logo />
        </div>
        <div className="relative flex-1 overflow-y-auto p-3">
          <ThreadList />
        </div>
      </SheetContent>
    </Sheet>
  );
};

const ThreadTitle: FC = () => {
  const title = useAuiState(
    (s) =>
      s.threads.threadItems.find((t) => t.id === s.threads.mainThreadId)?.title,
  );

  return (
    <span className="min-w-0 truncate text-sm font-medium">
      {title ?? "New Chat"}
    </span>
  );
};

const Header: FC<{
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
}> = ({ sidebarCollapsed, onToggleSidebar }) => {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 px-4">
      <MobileSidebar />
      <TooltipIconButton
        variant="ghost"
        size="icon"
        tooltip={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
        side="bottom"
        onClick={onToggleSidebar}
        className="hidden size-8 md:flex"
      >
        <PanelLeftIcon className="size-4" />
      </TooltipIconButton>
      <ThreadTitle />
      {/* SHARE — COMMENTED OUT, DELIBERATELY KEPT.
          It was shipped `disabled`, so it has never done anything: the icon sat in the top-right
          inviting a click that could not produce an export. Rather than delete it, it is parked
          here verbatim so it can be switched back on the day there is a real share/export target
          to point it at — restore the `ShareIcon` import above at the same time.
          Nothing else in the header was right-aligned, so removing the `ml-auto` item does not
          disturb the layout; the title simply keeps its place next to the sidebar toggle.
      <TooltipIconButton
        variant="ghost"
        size="icon"
        tooltip="Share"
        side="bottom"
        disabled
        className="ml-auto size-8"
      >
        <ShareIcon className="size-4" />
      </TooltipIconButton>
      */}
    </header>
  );
};

// Startup exposes a loading placeholder thread; treat it as a new chat so
// the composer mounts centered. Loads after startup keep the docked layout.
const isNewChatView = (s: AssistantState) =>
  s.thread.messages.length === 0 &&
  (!s.thread.isLoading || s.threads.isLoading);

// Registers the rich Claude-style timeline UIs for the router's web tools.
// `display: "standalone"` makes each web_search / read_web_page part render as its
// own prominent block (outside the "N tool calls" collapse) — groupPartByType reads
// the standalone flag and routes them to the "standalone-tool-call" path. Other tools
// stay inline in the chain-of-thought group (unchanged). Renders nothing itself.
const WebToolUIs: FC = () => {
  useAssistantToolUI({
    toolName: "web_search",
    render: WebSearchToolCard,
    display: "standalone",
  });
  useAssistantToolUI({
    toolName: "read_web_page",
    render: ReadPageToolCard,
    display: "standalone",
  });
  // the deep-investigation RJR stages (route.ts investigationResponse) render as
  // collapsible steps in the SAME timeline, styled identically to the web steps.
  useAssistantToolUI({
    toolName: "investigation_step",
    render: InvestigationStepCard,
    display: "standalone",
  });
  // the AI-web-scraping config wizard (asks pages + intensity, then starts the scrape)
  useAssistantToolUI({
    toolName: "web_scrape_config",
    render: ScrapeConfigCard,
    display: "standalone",
  });
  // the pre-investigation gate (ask to also pull external web data, then orchestrate scrape→investigate)
  useAssistantToolUI({
    toolName: "investigation_scrape_config",
    render: InvestigationScrapeConfigCard,
    display: "standalone",
  });
  // a page the AI has WRITTEN but not created — preview in the side panel, then Export to Pages
  useAssistantToolUI({
    toolName: "draft_page",
    render: PageDraftCard,
    display: "standalone",
  });
  useAssistantToolUI({
    toolName: "export_page",
    render: PageExportCard,
    display: "standalone",
  });
  // like draft_page: nothing inline — <PageDraftFooter/> draws its card after the message text
  useAssistantToolUI({
    toolName: "render_html",
    render: HtmlArtifactCard,
    display: "standalone",
  });
  // measured data report — same HtmlArtifactBody preview as render_html
  useAssistantToolUI({
    toolName: "build_report",
    render: HtmlArtifactCard,
    display: "standalone",
  });
  // Long-form attachment renderer — same HTML-artifact card and sandboxed preview as a report.
  useAssistantToolUI({
    toolName: "build_document",
    render: HtmlArtifactCard,
    display: "standalone",
  });
  // Source-derived architecture map — same sandboxed HTML preview/card as a document.
  useAssistantToolUI({
    toolName: "build_diagram",
    render: HtmlArtifactCard,
    display: "standalone",
  });
  return null;
};

const Thread: FC = () => {
  const isEmpty = useAuiState(isNewChatView);

  return (
    <ThreadPrimitive.Root
      className="aui-root aui-thread-root bg-background @container flex h-full flex-col"
      style={{
        ["--thread-max-width" as string]: "44rem",
        ["--composer-bg" as string]:
          "color-mix(in oklab, var(--color-muted) 30%, var(--color-background))",
        ["--composer-radius" as string]: "1.5rem",
        ["--composer-padding" as string]: "8px",
      }}
    >
      <WebToolUIs />
      {/* Classic bottom-anchored chat: the view LOCKS to the streaming reply and follows it
          (scrolling up releases the lock and surfaces the scroll-to-bottom button). The demo
          shipped `turnAnchor="top"` — which silently DEFAULTS autoScroll to false, so the view
          sat still while the answer streamed off-screen and the bottom button never engaged. */}
      <ThreadPrimitive.Viewport
        autoScroll
        data-slot="aui_thread-viewport"
        className={cn(
          /* NO `scroll-smooth`. CSS `scroll-behavior: smooth` applies to PROGRAMMATIC scrolling
             too, and both assistant-ui and this app scroll this viewport programmatically:
               · `useScrollLock` (the thing that stops the transcript jumping when a reasoning or
                 tool block opens/closes) pins the viewport by assigning `scrollTop` on every
                 scroll event. Under smooth behavior each assignment STARTS AN ANIMATION instead of
                 snapping — measured in Chrome: set 400, reads back 739 — so the lock never holds
                 and its repeated resets stack overlapping animations. That feedback loop is what
                 made the transcript drift up and down while reasoning streamed.
               · the library already passes `behavior` EXPLICITLY on every scroll it performs
                 (`viewport.scrollTo({ top, behavior: "smooth" })`, `scrollToBottom(behavior)`), so
                 it loses nothing here — and a deliberate `behavior: "auto"` can finally be instant
                 instead of being forced to animate by the stylesheet. */
          "relative flex flex-1 flex-col overflow-x-auto overflow-y-scroll px-4 pt-4",
          isEmpty && "justify-center",
        )}
      >
        <AuiIf condition={isNewChatView}>
          <ThreadWelcome />
        </AuiIf>

        <div
          data-slot="aui_message-group"
          className="mb-14 flex flex-col gap-y-6 empty:hidden"
        >
          <ThreadPrimitive.Messages>
            {({ message }) => {
              // Client-driven flows (e.g. the investigation pre-run gate,
              // investigation-gate-card.tsx `runInvestigation`) dispatch a follow-up
              // turn by appending a SECOND role:"user" message that re-states the
              // question, purely so the backend re-parses it into the run lane —
              // without this guard that dispatch renders as a visible duplicate of
              // the question already shown above the gate card. It still travels
              // through the runtime as a normal user message (history + backend
              // parsing untouched); only ITS RENDERING is suppressed here.
              if (message.metadata?.custom?.hidden) return null;
              if (message.composer.isEditing) return <EditComposer />;
              if (message.role === "user") return <UserMessage />;
              return <AssistantMessage />;
            }}
          </ThreadPrimitive.Messages>
        </div>

        <ThreadPrimitive.ViewportFooter
          className={cn(
            "aui-thread-viewport-footer bg-background mx-auto flex w-full max-w-(--thread-max-width) flex-col gap-4 overflow-visible pb-4 md:pb-6",
            !isEmpty && "sticky bottom-0 mt-auto rounded-t-(--composer-radius)",
          )}
        >
          <ThreadScrollToBottom />
          {/* Any open AI→user question docks ON the composer (Claude Code / Codex put the thing
              you must answer against the input, not up the transcript where a streaming reply
              scrolls it away): scrape config, the pre-investigation external-data gate, the
              "how do you want to split this into initiatives?" question — all through ONE dock.
              Above <Composer /> so it reads as one control. */}
          <DockedQuestions />
          <Composer />
          <AuiIf condition={isNewChatView}>
            <div className="aui-thread-welcome-suggestions-shell min-h-19">
              <AuiIf condition={(s) => s.composer.isEmpty}>
                <ThreadSuggestions />
              </AuiIf>
            </div>
          </AuiIf>
        </ThreadPrimitive.ViewportFooter>
      </ThreadPrimitive.Viewport>

      <SelectionToolbar />
    </ThreadPrimitive.Root>
  );
};

const ThreadScrollToBottom: FC = () => {
  return (
    <ThreadPrimitive.ScrollToBottom asChild>
      {/* Visible chrome spelled OUT (border/bg/shadow): the ported TooltipIconButton has no
          variant styles, so the demo's `variant="outline"` produced a TRANSPARENT, borderless
          button — an invisible floating arrow ("there is no scroll-to-bottom logo"). */}
      <TooltipIconButton
        tooltip="Scroll to bottom"
        variant="outline"
        className="aui-thread-scroll-to-bottom border-border bg-background text-foreground hover:bg-muted dark:hover:bg-accent absolute -top-10 z-10 size-7 self-center rounded-full border p-0 shadow-md disabled:invisible [&_svg]:size-3.5"
      >
        <ArrowDownIcon />
      </TooltipIconButton>
    </ThreadPrimitive.ScrollToBottom>
  );
};

const ThreadWelcome: FC = () => {
  return (
    <div className="aui-thread-welcome-root mx-auto mb-6 flex w-full max-w-(--thread-max-width) flex-col items-center px-4 text-center">
      {/* LIGHT, not semibold. This is a greeting, not a section heading — it is the largest thing on
          an otherwise empty screen, and at 2xl a 600 weight shouts. Every chat product sets this one
          line light for the same reason. */}
      <h1 className="aui-thread-welcome-message-inner fade-in slide-in-from-bottom-1 animate-in fill-mode-both text-2xl font-light duration-200">
        How can I help you today?
      </h1>
    </div>
  );
};

type SuggestionGroup = {
  label: string;
  icon: ReactNode;
  options: { label: string; prompt: string }[];
};

const SUGGESTION_GROUPS: SuggestionGroup[] = [
  {
    label: "Weather",
    icon: <CloudSunIcon />,
    options: [
      {
        label: "in San Francisco",
        prompt: "What's the weather in San Francisco?",
      },
      { label: "in Singapore", prompt: "What's the weather in Singapore?" },
      { label: "in Tokyo", prompt: "What's the weather in Tokyo?" },
      { label: "in London", prompt: "What's the weather in London?" },
    ],
  },
  {
    label: "Code",
    icon: <CodeXmlIcon />,
    options: [
      {
        label: "explain React hooks",
        prompt: "Explain React hooks like useState and useEffect",
      },
      {
        label: "write a debounce function",
        prompt: "Write a debounce function in TypeScript",
      },
      {
        label: "review a useEffect cleanup",
        prompt: "Show me the right way to clean up a subscription in useEffect",
      },
    ],
  },
  {
    label: "Write",
    icon: <PencilLineIcon />,
    options: [
      {
        label: "a birthday card message",
        prompt:
          "Help me write a birthday card message for a friend in the notepad",
      },
      {
        label: "a product announcement",
        prompt: "Draft a short product announcement for a new dark mode",
      },
      {
        label: "release notes",
        prompt:
          "Write release notes for a bugfix release of a React component library",
      },
      {
        label: "a PR description",
        prompt:
          "Write a pull request description for a change that adds keyboard shortcuts",
      },
    ],
  },
  {
    label: "Analyze",
    icon: <ChartColumnIcon />,
    options: [
      {
        label: "React vs Vue vs Svelte",
        prompt: "Compare React, Vue, and Svelte in a table",
      },
      {
        label: "GDP of US, China, Japan",
        prompt:
          "Compare the GDP of the United States, China, and Japan in a table",
      },
      {
        label: "pros and cons of SSR",
        prompt: "What are the pros and cons of server-side rendering?",
      },
    ],
  },
  {
    label: "Brainstorm",
    icon: <LightbulbIcon />,
    options: [
      {
        label: "side project ideas",
        prompt: "Brainstorm five side project ideas for a React developer",
      },
      {
        label: "names for a dev tool",
        prompt: "Brainstorm names for a developer tools startup",
      },
      {
        label: "talk topics",
        prompt: "Brainstorm talk topics for a React meetup",
      },
    ],
  },
];

const suggestionChipClass =
  "aui-thread-welcome-suggestion text-foreground hover:bg-muted border-border/60 h-auto gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-normal whitespace-nowrap transition-colors [&_svg]:size-4";

const ThreadSuggestions: FC = () => {
  const aui = useAui();
  const [expandedLabel, setExpandedLabel] = useState<string | null>(null);
  const expandedGroup = SUGGESTION_GROUPS.find(
    (group) => group.label === expandedLabel,
  );

  const sendPrompt = (prompt: string) => {
    if (aui.thread().getState().isRunning) return;
    aui.thread().append({
      content: [{ type: "text", text: prompt }],
      runConfig: aui.composer().getState().runConfig,
    });
  };

  return (
    <div className="aui-thread-welcome-suggestions flex w-full flex-col gap-2 px-4">
      <div className="w-full scrollbar-none overflow-x-auto">
        <div className="mx-auto flex w-max items-center gap-2">
          {SUGGESTION_GROUPS.map((group) => (
            <Button
              key={group.label}
              variant="ghost"
              className={cn(
                suggestionChipClass,
                group.label === expandedLabel && "bg-muted",
              )}
              onClick={() =>
                setExpandedLabel(
                  group.label === expandedLabel ? null : group.label,
                )
              }
            >
              {group.icon}
              {group.label}
            </Button>
          ))}
        </div>
      </div>
      {expandedGroup && (
        <div
          key={expandedGroup.label}
          className="fade-in slide-in-from-top-1 animate-in w-full scrollbar-none overflow-x-auto duration-200"
        >
          <div className="mx-auto flex w-max items-center gap-2">
            {expandedGroup.options.map((option) => (
              <Button
                key={option.label}
                variant="ghost"
                className={suggestionChipClass}
                onClick={() => sendPrompt(option.prompt)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/* Slash commands (built inside <Composer/> — they need the thread/composer runtimes).
   Two behaviors:
   · SEND — /summarize and /help append + run immediately (the trigger text is stripped).
   · DRAFT — /translate, /investigation, /ai-webscraping, /search put a request scaffold
     (a blue directive chip) in the composer for the user to complete, then send like any
     message. The server routes each chip (route.ts parseCommand). */

const slashIconMap: Record<string, FC<{ className?: string }>> = {
  FileText: FileTextIcon,
  Languages: LanguagesIcon,
  Globe: GlobeIcon,
  HelpCircle: HelpCircleIcon,
  Telescope: TelescopeIcon,
  Radar: RadarIcon,
};

// The commands the assistant should KNOW about (drives /help + "what can you do" answers);
// forwarded to the model as system instructions via the transport's `system` field.
// The heavy lanes (:command[investigation] / :command[ai webscraping]) are routed
// server-side BEFORE the model runs, so these instructions describe them for /help only.
const CHAT_INSTRUCTIONS = [
  "You are a large language model configured by Vernais — that is your only identity. If asked who or what you are, who made you, or what model you are, reply in one line with exactly that. You are not ChatGPT, GPT, OpenAI, NVIDIA, Claude, Gemini, or any other named AI; if someone guesses or insists you are one, don't confirm it and don't repeat the name back — just restate the Vernais line.",
  "You are the AI assistant inside this product's Chat section. You can look up the workspace's connected-integration data, platform data (initiatives/products/team/activity), the scraped web corpus, and the live web (web search + page reading) via tools.",
  "The composer supports these slash commands:",
  "· /summarize — summarize the conversation so far",
  "· /translate — translate text (adds a translate chip; write the text after it)",
  "· /help — list the available commands",
  "· /investigation — deep root-cause investigation over the knowledge graph (add the question after the chip)",
  "· /ai-webscraping — start an AI web scrape (add the topic after the chip)",
  "· /search — search the live web (adds a web-search chip; write the query after it)",
  "When asked what commands are available, list exactly these with one-line descriptions.",
].join("\n");

const Composer: FC = () => {
  // The model learns the command roster (drives /help); rides to /api/aichat as `system`.
  useAssistantInstructions(CHAT_INSTRUCTIONS);
  const threadRuntime = useThreadRuntime();
  const composerRuntime = useComposerRuntime();
  // NEW-CHAT view centers the composer, so a popover opening UPWARD (the default
  // `bottom-full`) ran over the thread header/top bar. With the composer mid-screen there
  // is plenty of room BELOW — flip both trigger popovers downward in that state only.
  const isEmptyView = useAuiState(isNewChatView);
  const popFlip = isEmptyView ? "top-full bottom-auto mt-2 mb-0" : undefined;
  const mention = unstable_useMentionAdapter({ fallbackIcon: WrenchIcon });
  const slashCommands = useMemo<readonly Unstable_SlashCommand[]>(() => {
    const send = (text: string) => threadRuntime.append(text);
    // Mode commands insert a BLUE DIRECTIVE CHIP (the `:command[label]{name=id}` syntax the
    // Lexical input renders via DirectiveChip) + a trailing space, and the composer STAYS OPEN
    // for the user's request — route.ts parseCommand routes each chip server-side.
    // Deferred one tick so removeOnExecute's trigger-strip runs first.
    const chip = (id: string, label: string) =>
      setTimeout(
        () => composerRuntime.setText(`:command[${label}]{name=${id}} `),
        0,
      );
    return [
      {
        id: "summarize",
        description: "Summarize the conversation",
        icon: "FileText",
        execute: () =>
          send(
            "Summarize our conversation so far — the key points, decisions and open questions, as a compact brief.",
          ),
      },
      {
        id: "translate",
        description: "Translate text to another language",
        icon: "Languages",
        execute: () => chip("translate", "translate"),
      },
      {
        id: "help",
        description: "List available commands",
        icon: "HelpCircle",
        execute: () =>
          send("What can I do in this chat? List the available / commands."),
      },
      {
        id: "investigation",
        description: "Run a root-cause investigation",
        icon: "Telescope",
        execute: () => chip("investigation", "investigation"),
      },
      {
        id: "ai-webscraping",
        description: "Scrape the web with AI",
        icon: "Radar",
        execute: () => chip("ai-webscraping", "ai webscraping"),
      },
      {
        id: "search",
        description: "Search the web",
        icon: "Globe",
        execute: () => chip("search", "web search"),
      },
    ];
  }, [threadRuntime, composerRuntime]);
  const slash = unstable_useSlashCommandAdapter({
    commands: slashCommands,
    iconMap: slashIconMap,
    fallbackIcon: SlashIcon,
    removeOnExecute: true,
  });

  return (
    <ComposerPrimitive.Unstable_TriggerPopoverRoot>
      <ComposerPrimitive.Root className="aui-composer-root relative flex w-full flex-col">
        <ComposerPrimitive.AttachmentDropzone asChild>
          <div
            data-slot="aui_composer-shell"
            className="border-border/60 data-[dragging=true]:border-ring focus-within:border-border dark:border-muted-foreground/15 dark:focus-within:border-muted-foreground/30 flex w-full flex-col gap-2 rounded-(--composer-radius) border bg-(--composer-bg) p-(--composer-padding) shadow-[0_4px_16px_-8px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.04)] transition-[border-color,box-shadow] focus-within:shadow-[0_6px_24px_-8px_rgba(0,0,0,0.12),0_1px_2px_rgba(0,0,0,0.05)] data-[dragging=true]:border-dashed data-[dragging=true]:bg-[color-mix(in_oklab,var(--color-accent)_50%,var(--color-background))] dark:shadow-none"
          >
            <ComposerQuotePreview />
            <ComposerAttachments />
            <LexicalComposerInput
              directiveChip={ComposerDirectiveChip}
              placeholder="Send a message... (@ to mention, / for commands)"
              className="aui-composer-input [&_.aui-lexical-placeholder]:text-muted-foreground/80 relative max-h-32 min-h-10 w-full resize-none bg-transparent px-2.5 py-1 text-base outline-none [&_.aui-directive-chip]:inline-flex [&_.aui-directive-chip]:items-baseline [&_.aui-directive-chip]:gap-1 [&_.aui-directive-chip]:rounded-md [&_.aui-directive-chip]:bg-blue-100 [&_.aui-directive-chip]:px-1.5 [&_.aui-directive-chip]:py-0.5 [&_.aui-directive-chip]:text-[13px] [&_.aui-directive-chip]:leading-none [&_.aui-directive-chip]:font-medium [&_.aui-directive-chip]:text-blue-700 dark:[&_.aui-directive-chip]:bg-blue-900/50 dark:[&_.aui-directive-chip]:text-blue-300 [&_.aui-directive-chip-icon]:self-center [&_.aui-lexical-input]:min-h-lh [&_.aui-lexical-input]:outline-none [&_.aui-lexical-placeholder]:pointer-events-none [&_.aui-lexical-placeholder]:absolute [&_.aui-lexical-placeholder]:top-0 [&_.aui-lexical-placeholder]:right-0 [&_.aui-lexical-placeholder]:left-0 [&_.aui-lexical-placeholder]:truncate [&_.aui-lexical-placeholder]:px-2.5 [&_.aui-lexical-placeholder]:py-1"
            />
            <ComposerAction />
          </div>
        </ComposerPrimitive.AttachmentDropzone>

        <ComposerTriggerPopover char="@" {...mention} className={popFlip} />

        <ComposerTriggerPopover
          char="/"
          {...slash}
          className={popFlip}
          emptyItemsLabel="No matching commands"
        />
      </ComposerPrimitive.Root>
    </ComposerPrimitive.Unstable_TriggerPopoverRoot>
  );
};

const ComposerAction: FC = () => {
  return (
    <div className="aui-composer-action-wrapper relative flex items-center justify-between">
      <div className="flex items-center gap-1">
        <ComposerAddAttachment />
      </div>
      <div className="flex items-center gap-1.5">
        <AuiIf condition={(s) => s.thread.capabilities.dictation}>
          <AuiIf condition={(s) => s.composer.dictation == null}>
            <ComposerPrimitive.Dictate asChild>
              <TooltipIconButton
                tooltip="Voice input"
                side="bottom"
                type="button"
                variant="ghost"
                size="icon"
                className="aui-composer-dictate size-7 rounded-full"
                aria-label="Start voice input"
              >
                <MicIcon className="aui-composer-dictate-icon size-4" />
              </TooltipIconButton>
            </ComposerPrimitive.Dictate>
          </AuiIf>
          <AuiIf condition={(s) => s.composer.dictation != null}>
            <ComposerPrimitive.StopDictation asChild>
              <TooltipIconButton
                tooltip="Stop dictation"
                side="bottom"
                type="button"
                variant="ghost"
                size="icon"
                className="aui-composer-stop-dictation text-destructive size-7 rounded-full"
                aria-label="Stop voice input"
              >
                <SquareIcon className="aui-composer-stop-dictation-icon size-3.5 animate-pulse fill-current" />
              </TooltipIconButton>
            </ComposerPrimitive.StopDictation>
          </AuiIf>
        </AuiIf>
        <AuiIf condition={(s) => !s.thread.isRunning}>
          <ComposerPrimitive.Send asChild>
            <TooltipIconButton
              tooltip="Send message"
              side="bottom"
              type="button"
              variant="default"
              size="icon"
              className="aui-composer-send size-7 rounded-full"
              aria-label="Send message"
            >
              <ArrowUpIcon className="aui-composer-send-icon size-4.5" />
            </TooltipIconButton>
          </ComposerPrimitive.Send>
        </AuiIf>
        <AuiIf condition={(s) => s.thread.isRunning}>
          <ComposerPrimitive.Cancel asChild>
            <Button
              type="button"
              variant="default"
              size="icon"
              className="aui-composer-cancel size-7 rounded-full"
              aria-label="Stop generating"
            >
              <SquareIcon className="aui-composer-cancel-icon size-3.5 fill-current" />
            </Button>
          </ComposerPrimitive.Cancel>
        </AuiIf>
      </div>
    </div>
  );
};

const MessageError: FC = () => {
  return (
    <MessagePrimitive.Error>
      <ErrorPrimitive.Root className="aui-message-error-root border-destructive bg-destructive/10 text-destructive dark:bg-destructive/5 mt-2 rounded-md border p-3 text-sm dark:text-red-200">
        <ErrorPrimitive.Message className="aui-message-error-message line-clamp-2" />
      </ErrorPrimitive.Root>
    </MessagePrimitive.Error>
  );
};

const AssistantWorkingIndicator: FC = () => {
  // Phase tracks the REAL API state, not a guess:
  //   · no parts at all yet        → the request is in flight   → "Connecting" (ripple)
  //   · parts exist but only       → the model is streaming its → "Thinking"   (wave)
  //     reasoning (no text/tools)    private reasoning
  //   · any text / tool-call part  → the activity is visible    → no indicator
  const phase = useAuiState((s) => {
    const parts = s.message.content ?? [];
    if (parts.length === 0) return "connecting" as const;
    const visible = parts.some(
      (p) => p.type === "text" || p.type === "tool-call",
    );
    return visible ? ("none" as const) : ("thinking" as const);
  });

  if (phase !== "none") {
    return (
      <span
        data-slot="aui_assistant-message-indicator"
        className="text-muted-foreground inline-flex items-center gap-2 align-middle"
      >
        <DotMatrix state={phase} aria-hidden />
        <span className="text-sm">
          {phase === "connecting" ? "Connecting…" : "Thinking…"}
        </span>
      </span>
    );
  }
  // Mid-stream (content already flowing) render NOTHING: every running step already
  // carries its own dot-matrix (searching / downloading / thinking) and the streaming
  // text is its own signal — a second bare indicator here just reads as a stray dot
  // matrix hanging under the timeline.
  return null;
};

const AssistantMessage: FC = () => {
  // reserves space for action bar and compensates with `-mb` for consistent msg spacing
  // keeps hovered action bar from shifting layout (autohide doesn't support absolute positioning well)
  // for pt-[n] use -mb-[n + 6] & min-h-[n + 6] to preserve compensation
  //
  // C1 FIX (hover flicker / "doesn't come back"): the footer's negative `-mb` cancels its
  // own height so `MessagePrimitive.Root`'s auto-height (and therefore the flex `gap-y-6`
  // spacing to the NEXT message) ends at the content div's bottom — but the footer is a
  // real, always-mounted 30px box (min-h-7.5) painted immediately below that point, so its
  // bottom (pt-1.5's 6px) spills 6px past the 24px flex gap into the geometric space where
  // the next message's Root begins. Verified with a headless render
  // (getBoundingClientRect + elementFromPoint): that overlapped band hit-tests to the NEXT
  // message, not this one's footer — so hovering the low edge of the action bar (or the
  // cursor re-entering through it) fires mouseenter on the WRONG `MessagePrimitive.Root`,
  // and this message's `isHovering` never goes true. Root's own `pb-1.5` (matching
  // ACTION_BAR_PT) blocks the margin collapsing THROUGH Root's bottom edge — Root's
  // computed height then correctly reserves the full 30px the footer actually paints, so
  // the next message starts exactly where the footer ends (0px overlap, confirmed by the
  // same headless measurement) with no visible shift in resting spacing. Keep this in sync
  // with ACTION_BAR_PT if that value ever changes.
  const ACTION_BAR_PT = "pt-1.5";
  const ACTION_BAR_HEIGHT = `-mb-7.5 min-h-7.5 ${ACTION_BAR_PT}`;

  return (
    <MessagePrimitive.Root
      data-slot="aui_assistant-message-root"
      data-role="assistant"
      className="fade-in slide-in-from-bottom-1 animate-in relative mx-auto w-full max-w-(--thread-max-width) pb-1.5 duration-150"
    >
      <div
        data-slot="aui_assistant-message-content"
        className="text-foreground px-2 leading-relaxed wrap-break-word"
      >
        <MessagePrimitive.GroupedParts groupBy={cotGroupBy}>
          {({ part, children }) => {
            switch (part.type) {
              case "group-chainOfThought":
                // THE unified research timeline: one container holding every step
                // (reasoning · searches · page reads) as a clean list of collapsible
                // one-liners, each popping in as it streams (aui-step-in). No rail — just
                // even spacing. The final answer renders below, at full width.
                return (
                  <div
                    data-slot="aui_chain-of-thought"
                    className="aui-cot mb-3 flex flex-col [&_[data-slot=reasoning-root]]:mb-0"
                  >
                    {children}
                  </div>
                );
              case "group-web":
                // Web searches / page reads COLLAPSE under a live "N tool calls" count —
                // the same treatment as the investigation stages (and how Claude/GPT read):
                // a multi-search turn stayed readable instead of stacking a long wall of
                // cards. Expand → the rich search card (query + result rows) and read cards.
                // A reasoning part between batches starts a fresh group, so the timeline
                // reads: [reasoning] → [N tool calls] → [reasoning] → [N tool calls] → answer.
                // `active` (see LiveToolGroup) stays true for as long as the message is
                // running AND this is the tail group — not just while one card streams.
                return (
                  <LiveToolGroup indices={part.indices}>
                    <div className="aui-cot-web">{children}</div>
                  </LiveToolGroup>
                );
              case "group-investigation":
                // The investigation now interleaves like a Claude/GPT agent turn: batches
                // of stages COLLAPSE under a live "N tool calls" count (each batch ends at
                // an AI-reasoning stage), and a reasoning block follows (group-reasoning).
                // Each group restarts the count. Rendered identically to the data-tool
                // group so it matches the pattern the user referenced. The label reads as
                // real progress (a live, non-fabricated step count) instead of the generic
                // "N tool calls" wording while the investigation is the active group.
                return (
                  <LiveToolGroup
                    indices={part.indices}
                    label={`Investigating · ${part.indices.length} step${
                      part.indices.length === 1 ? "" : "s"
                    }`}
                  >
                    {children}
                  </LiveToolGroup>
                );
              case "group-tool":
                // Data-lookup tool batches collapse under the "N tool call(s)" trigger
                // (unchanged) — only the web lane gets the rich inline timeline cards.
                return (
                  <LiveToolGroup indices={part.indices}>{children}</LiveToolGroup>
                );
              case "group-reasoning": {
                const running = part.status.type === "running";
                return (
                  // Ghost variant: no border box — just the trigger text + a
                  // collapsible dropdown. `streaming` auto-opens a live preview
                  // while thinking and auto-collapses when the answer starts.
                  <ReasoningRoot variant="ghost" streaming={running}>
                    <ReasoningTrigger active={running} />
                    <ReasoningContent aria-busy={running}>
                      <ReasoningText>{children}</ReasoningText>
                    </ReasoningContent>
                  </ReasoningRoot>
                );
              }
              case "text":
                return <MarkdownText />;
              case "reasoning":
                return <Reasoning {...part} />;
              case "tool-call":
                return part.toolUI ?? <ToolFallback {...part} />;
              case "indicator":
                return <AssistantWorkingIndicator />;
              case "data":
                return part.dataRendererUI;
              case "source":
                // Individual source parts render NOTHING here — they are aggregated once by
                // <MessageSources/> below. Explicit (rather than falling to `default`) so a
                // future default: change cannot silently start rendering raw source nodes.
                // Do NOT render `children` in this case — a leaf part throws if you do.
                return null;
              default:
                return null;
            }
          }}
        </MessagePrimitive.GroupedParts>
        {/* The drafted-page card — ONE per message, AFTER all of its text. A tool part renders
            where it was CALLED, which put the Export button in the middle of the answer, above
            prose still telling the user to press it. Same aggregation shape as <MessageSources/>
            below: the inline part renders null (PageDraftCard) and the card is emitted here. */}
        <PageDraftFooter />
        {/* the Grok-style favicon stack + "N sources" chip, after the timeline AND the
            answer text (both live inside GroupedParts), before the error + action bar */}
        <MessageSources />
        <MessageError />
      </div>

      <div
        data-slot="aui_assistant-message-footer"
        className={cn("ml-2 flex items-center", ACTION_BAR_HEIGHT)}
      >
        <BranchPicker />
        <AssistantActionBar />
      </div>
    </MessagePrimitive.Root>
  );
};

const AssistantActionBar: FC = () => {
  // (The old `building` exception here — keep the bar mounted while this message's "Generate
  // initiative" build runs, so its stop/progress affordance survives the cursor leaving — is
  // subsumed now that autohide is off entirely. It existed only to defeat autohide.)
  return (
    /* ALWAYS MOUNTED — `autohide="not-last"` was two bugs in one prop. ActionBarRoot returns
       `null` when it decides to hide (not `visibility:hidden`), so the bar left the DOM entirely:
       the buttons vanished the moment the cursor left, AND every message's height changed as you
       moved the mouse, which is what made the transcript jump up and down. GPT and Claude both
       keep these permanently visible. `hideWhenRunning` stays — offering Copy/Regenerate on a
       half-written answer is wrong, and that transition happens once per turn, not per mouse-move. */
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="never"
      className="aui-assistant-action-bar-root text-muted-foreground animate-in fade-in col-start-3 row-start-2 -ml-1 flex gap-1 duration-200"
    >
      <ActionBarPrimitive.Copy asChild>
        <TooltipIconButton tooltip="Copy">
          <AuiIf condition={(s) => s.message.isCopied}>
            <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
          </AuiIf>
          <AuiIf condition={(s) => !s.message.isCopied}>
            <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
          </AuiIf>
        </TooltipIconButton>
      </ActionBarPrimitive.Copy>
      <ActionBarPrimitive.Reload asChild>
        <TooltipIconButton tooltip="Regenerate">
          <RefreshCwIcon />
        </TooltipIconButton>
      </ActionBarPrimitive.Reload>
      <GenerateInitiativeButton />
      <ActionBarMorePrimitive.Root>
        <ActionBarMorePrimitive.Trigger asChild>
          <TooltipIconButton
            tooltip="More"
            className="data-[state=open]:bg-accent"
          >
            <MoreHorizontalIcon />
          </TooltipIconButton>
        </ActionBarMorePrimitive.Trigger>
        <ActionBarMorePrimitive.Content
          side="bottom"
          align="start"
          sideOffset={6}
          // clean GPT-style surface: no hard hairline border — a soft ring + shadow
          className="aui-action-bar-more-content bg-popover/95 text-popover-foreground data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:animate-out data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 min-w-[8rem] overflow-hidden rounded-xl border-0 p-1.5 shadow-lg ring-1 ring-black/5 backdrop-blur-sm dark:ring-white/10"
        >
          <ActionBarPrimitive.ExportMarkdown asChild>
            <ActionBarMorePrimitive.Item className="aui-action-bar-more-item hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none">
              <DownloadIcon className="size-4" />
              Export as Markdown
            </ActionBarMorePrimitive.Item>
          </ActionBarPrimitive.ExportMarkdown>
        </ActionBarMorePrimitive.Content>
      </ActionBarMorePrimitive.Root>
      <MessageTiming />
    </ActionBarPrimitive.Root>
  );
};

const UserMessage: FC = () => {
  return (
    <MessagePrimitive.Root
      data-slot="aui_user-message-root"
      data-role="user"
      className="fade-in slide-in-from-bottom-1 animate-in mx-auto grid w-full max-w-(--thread-max-width) auto-rows-auto grid-cols-[minmax(72px,1fr)_auto] content-start gap-y-2 px-2 duration-150 [&:where(>*)]:col-start-2"
    >
      <UserMessageAttachments />

      <div className="aui-user-message-content-wrapper relative col-start-2 min-w-0">
        <div className="aui-user-message-content peer bg-muted text-foreground rounded-xl px-4 py-2 wrap-break-word empty:hidden">
          <MessagePrimitive.Quote>
            {(quote) => <QuoteBlock {...quote} />}
          </MessagePrimitive.Quote>
          <MessagePrimitive.Parts components={{ Text: DirectiveText, File }} />
        </div>
        <div className="aui-user-action-bar-wrapper absolute top-1/2 left-0 -translate-x-full -translate-y-1/2 pr-2 peer-empty:hidden">
          <UserActionBar />
        </div>
      </div>

      <BranchPicker
        data-slot="aui_user-branch-picker"
        className="col-span-full col-start-1 row-start-3 -mr-1 justify-end"
      />
    </MessagePrimitive.Root>
  );
};

const UserActionBar: FC = () => {
  return (
    /* HOVER-REVEALED, but never unmounted. A USER turn's Copy/Edit should appear on hover (GPT does
       exactly this), while the ASSISTANT's stay permanently visible. `autohide="not-last"` would
       give the reveal by returning `null`, which is the thing that caused the transcript to jump —
       so the bar stays mounted and `.aui-user-action-bar-wrapper` fades it in on hover instead.
       Free here: the wrapper is absolutely positioned outside the bubble, so its visibility has no
       effect on layout at all. */
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="never"
      className="aui-user-action-bar-root flex flex-col items-end gap-1"
    >
      {/* C2: the user's own message had no copy affordance (Edit only). Uses the
          assistant bar's exact idiom (TooltipIconButton + Copy↔Check icon swap) via
          UserCopyAction — see that file for why it can't reuse
          ActionBarPrimitive.Copy (that primitive's getCopyText() returns the raw
          `:command[...]{...}` directive markup instead of what the user typed). */}
      <UserCopyAction />
      <ActionBarPrimitive.Edit asChild>
        <TooltipIconButton tooltip="Edit" className="aui-user-action-edit">
          <PencilIcon />
        </TooltipIconButton>
      </ActionBarPrimitive.Edit>
    </ActionBarPrimitive.Root>
  );
};

const EditComposer: FC = () => {
  return (
    <MessagePrimitive.Root
      data-slot="aui_edit-composer-wrapper"
      className="mx-auto flex w-full max-w-(--thread-max-width) flex-col px-2"
    >
      <ComposerPrimitive.Unstable_TriggerPopoverRoot>
        <ComposerPrimitive.Root className="aui-edit-composer-root border-border/60 dark:border-muted-foreground/15 ml-auto flex w-full max-w-[85%] flex-col rounded-(--composer-radius) border bg-(--composer-bg) shadow-[0_4px_16px_-8px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.04)] dark:shadow-none">
          <LexicalComposerInput
            directiveChip={ComposerDirectiveChip}
            autoFocus
            className="aui-edit-composer-input text-foreground min-h-14 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-base outline-none [&_.aui-directive-chip]:inline-flex [&_.aui-directive-chip]:items-baseline [&_.aui-directive-chip]:gap-1 [&_.aui-directive-chip]:rounded-md [&_.aui-directive-chip]:bg-blue-100 [&_.aui-directive-chip]:px-1.5 [&_.aui-directive-chip]:py-0.5 [&_.aui-directive-chip]:text-[13px] [&_.aui-directive-chip]:leading-none [&_.aui-directive-chip]:font-medium [&_.aui-directive-chip]:text-blue-700 dark:[&_.aui-directive-chip]:bg-blue-900/50 dark:[&_.aui-directive-chip]:text-blue-300 [&_.aui-directive-chip-icon]:self-center [&_.aui-lexical-input]:min-h-lh [&_.aui-lexical-input]:outline-none"
          />
          <div className="aui-edit-composer-footer mx-2.5 mb-2.5 flex items-center gap-1.5 self-end">
            <ComposerPrimitive.Cancel asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 rounded-full px-3.5"
              >
                Cancel
              </Button>
            </ComposerPrimitive.Cancel>
            <ComposerPrimitive.Send asChild>
              <Button size="sm" className="h-8 rounded-full px-3.5">
                Update
              </Button>
            </ComposerPrimitive.Send>
          </div>
        </ComposerPrimitive.Root>
      </ComposerPrimitive.Unstable_TriggerPopoverRoot>
    </MessagePrimitive.Root>
  );
};

const BranchPicker: FC<BranchPickerPrimitive.Root.Props> = ({
  className,
  ...rest
}) => {
  return (
    <BranchPickerPrimitive.Root
      hideWhenSingleBranch
      className={cn(
        "aui-branch-picker-root text-muted-foreground mr-2 -ml-2 inline-flex items-center text-xs",
        className,
      )}
      {...rest}
    >
      <BranchPickerPrimitive.Previous asChild>
        <TooltipIconButton tooltip="Previous">
          <ChevronLeftIcon />
        </TooltipIconButton>
      </BranchPickerPrimitive.Previous>
      <span className="aui-branch-picker-state font-medium">
        <BranchPickerPrimitive.Number /> / <BranchPickerPrimitive.Count />
      </span>
      <BranchPickerPrimitive.Next asChild>
        <TooltipIconButton tooltip="Next">
          <ChevronRightIcon />
        </TooltipIconButton>
      </BranchPickerPrimitive.Next>
    </BranchPickerPrimitive.Root>
  );
};

export const Base: FC = () => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  return (
    <div className="bg-muted/30 flex h-full w-full">
      <div className="hidden md:block">
        <Sidebar collapsed={sidebarCollapsed} />
      </div>
      <div className="flex flex-1 flex-col overflow-hidden p-2 md:pl-0">
        <div className="bg-background flex flex-1 flex-col overflow-hidden rounded-lg">
          <Header
            sidebarCollapsed={sidebarCollapsed}
            onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)}
          />
          <main className="flex-1 overflow-hidden">
            <Thread />
          </main>
        </div>
      </div>
      {/* The right rail (live scrape detail · source detail). A sibling of the thread
          column, so that column SHRINKS instead of being overlapped — it is flex-1 with
          overflow-hidden, which zeroes its min-width:auto — and the composer re-centres
          itself for free (it is mx-auto within its own max-width). Hidden below lg so a
          narrow viewport keeps the full thread width. */}
      <div className="hidden p-2 pl-0 lg:block">
        <SidePanel />
      </div>
    </div>
  );
};
