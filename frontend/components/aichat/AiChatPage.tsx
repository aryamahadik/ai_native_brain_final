"use client";

import { DemoRuntimeProvider } from "@/components/runtime/demo-runtime-provider";
import { Base } from "@/components/examples/base";

// The AI-chat section mount: the assistant-ui demo page (page.tsx = `main.h-dvh >
// DemoRuntimeProvider > Base`) sized to the shell card instead of the whole viewport.
// `.auic` scopes the ported demo theme (tokens + preflight + fonts — see
// app/styles/aichat.css) to this subtree; portaled overlays re-apply the class on
// their content roots.
// Full --shell-h: the chat section renders WITHOUT the breadcrumb bar (AppShell skips
// TopBar for `chat`), so the chat column owns the whole shell card.
export default function AiChatPage() {
  return (
    <div
      className="auic"
      style={{
        height: "var(--shell-h)",
        overflow: "hidden",
      }}
    >
      <DemoRuntimeProvider>
        <Base />
      </DemoRuntimeProvider>
    </div>
  );
}
