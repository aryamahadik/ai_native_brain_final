"use client";

/* Copy action for the user's OWN message (12a).

   The assistant bar gets copy for free from `ActionBarPrimitive.Copy`; the user bar
   only ever had Edit, so a message you typed yourself could not be copied with one
   click. This is the same button, same idiom (TooltipIconButton + Copy↔Check swap),
   for `UserActionBar`.

   It does NOT reuse `ActionBarPrimitive.Copy`: that primitive hard-wires its own
   clipboard writer around `getCopyText()`, which returns the RAW message text — i.e.
   `:command[web search]{name=search} why is checkout failing`. Copying that leaks the
   directive markup instead of the command. So the text is assembled here and run
   through `directiveTextToPlain`, the same mapping the pill renders (12b), which puts
   `/search` back in its exact position. Assembling from `message.parts` also matches
   the primitive's own rule: text parts only, joined by a blank line. */

import { useCallback, useEffect, useMemo, useRef, useState, type FC } from "react";
import { useAuiState } from "@assistant-ui/react";
import { CheckIcon, CopyIcon } from "lucide-react";

import { TooltipIconButton } from "@/components/assistant-ui/tooltip-icon-button";
import {
  directiveTextToPlain,
  stripAttachmentEnvelopes,
} from "@/components/assistant-ui/directive-text";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const UserCopyAction: FC<{ copiedDuration?: number }> = ({
  copiedDuration = 2000,
}) => {
  // `message.parts` (PartState[]) — the same source MessageSources reads.
  const parts = useAuiState((s: any) => s.message.parts);
  const [isCopied, setIsCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const text = useMemo(() => {
    const chunks: string[] = [];
    for (const p of (parts ?? []) as readonly any[]) {
      if (p?.type !== "text" || typeof p.text !== "string" || !p.text) continue;
      // STRIP THE ATTACHMENT ENVELOPE TOO, not just the :command[] directive.
      // An image attachment rides in the user's message as
      // `<attachment name=… extracted_by=vision+ppocr>…</attachment>` carrying the OCR text AND the
      // vision description — thousands of characters. `directiveTextToPlain` removes the directive
      // and leaves that block, so copying an image query put the model's own extracted description
      // on the clipboard instead of the sentence the user typed. Rendering already strips it
      // (DirectiveText); the clipboard is the other end of the same requirement.
      const plain = stripAttachmentEnvelopes(directiveTextToPlain(p.text)).trim();
      if (plain) chunks.push(plain);
    }
    return chunks.join("\n\n").trim();
  }, [parts]);

  const onCopy = useCallback(() => {
    if (!text || typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(
      () => {
        setIsCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setIsCopied(false), copiedDuration);
      },
      () => {
        /* clipboard denied — stay silent, never a browser popup */
      },
    );
  }, [text, copiedDuration]);

  return (
    <TooltipIconButton
      tooltip={isCopied ? "Copied" : "Copy"}
      className="aui-user-action-copy"
      onClick={onCopy}
      disabled={!text}
      {...(isCopied ? { "data-copied": "true" } : {})}
    >
      {isCopied ? (
        <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
      ) : (
        <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
      )}
    </TooltipIconButton>
  );
};
