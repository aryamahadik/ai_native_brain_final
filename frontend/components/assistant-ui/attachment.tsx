"use client";

import {
  type PropsWithChildren,
  useCallback,
  useEffect,
  useState,
  type FC,
  isValidElement,
} from "react";
import {
  XIcon,
  PlusIcon,
  FileText,
  FileTextIcon,
  PaperclipIcon,
  Loader2Icon,
  AlertCircleIcon,
} from "lucide-react";
import {
  AttachmentPrimitive,
  ComposerPrimitive,
  MessagePrimitive,
  useAuiState,
  useAui,
} from "@assistant-ui/react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PagePicker, type PickablePage } from "@/components/aichat/page-picker";
import { useShallow } from "zustand/shallow";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { TooltipIconButton } from "@/components/assistant-ui/tooltip-icon-button";
import { usePanel } from "@/components/aichat/panel-store";
import {
  artifactFromParts,
  pageAttachmentFile,
} from "@/components/aichat/backend-attachment-adapter";
import {
  FileRoot,
  FileIconDisplay,
  FileName,
  FileSize,
  FileTextSheet,
  fileContentNode,
  getBase64Size,
  isImageLike,
  isTextLike,
} from "@/components/assistant-ui/file";
import { cn } from "@/lib/utils";

// name · mimeType · byte size for the non-image chip (composer: from the File object;
// message: from the file part's base64 data).
const useAttachmentMeta = () =>
  useAuiState(
    useShallow((s): { name: string; mimeType: string; size: number } => {
      const a = s.attachment;
      const mimeType = a.contentType ?? a.file?.type ?? "";
      let size = a.file?.size ?? 0;
      if (!size && a.content) {
        const fp = a.content.find((c) => c.type === "file") as
          | { data?: string }
          | undefined;
        if (fp?.data) size = getBase64Size(fp.data);
      }
      return { name: a.name, mimeType, size };
    }),
  );

/* The attachment's REAL content for the NON-image chip — the same "show the file, not a type
   icon" contract the rest of the app gets from <FileThumb>, done entirely client-side because
   these bytes never touch the server as a file: the composer holds the picked File, a sent
   message holds the text the attachment adapter inlined (or a base64 file part). A pdf/office
   has no client-side renderer here, so it returns null and the mime icon stands in. */
const ATTACHMENT_OPEN = /^<attachment\b[^>]*>\s*\n?/i;
const ATTACHMENT_CLOSE = /\n?<\/attachment>\s*$/i;

const useAttachmentPreview = () => {
  const { file, text, data, mimeType, name } = useAuiState(
    useShallow(
      (s): { file?: File; text: string; data: string; mimeType: string; name: string } => {
        const a = s.attachment;
        const parts = (a.content ?? []) as Array<{ type: string; text?: string; data?: string }>;
        return {
          file: a.file,
          text: parts.find((c) => c.type === "text")?.text ?? "",
          data: parts.find((c) => c.type === "file")?.data ?? "",
          mimeType: a.contentType ?? a.file?.type ?? "",
          name: a.name,
        };
      },
    ),
  );
  const [read, setRead] = useState("");
  /* `data` is no longer always base64. The chat's attachment adapter puts an HTTP URL there (see
     backend-attachment-adapter.ts — it is what keeps a 5 MB screenshot out of the message envelope).
     An IMAGE still renders from it, because `toDataHref` passes an absolute URL through untouched —
     but TEXT cannot be decoded from a URL synchronously, so treating a URL as content would return
     null and short-circuit the local-file read below, replacing a text file's little content sheet
     with a bare mime icon. Distinguish the two rather than assuming base64. */
  const dataIsUrl = /^(https?:|blob:)/i.test(data);
  const inlineData = dataIsUrl ? "" : data;
  // An image the runtime did NOT classify as `type:"image"` (a heic/typeless pick, or an adapter
  // that reports "document") still has its bytes right here — render THEM rather than a mime icon.
  // Object URL, so nothing is uploaded and nothing is extracted.
  const imgFile = file && !inlineData && isImageLike(mimeType, name) ? file : undefined;
  const imgSrc = useFileSrc(imgFile);

  useEffect(() => {
    setRead("");
    if (!file || text || inlineData || !isTextLike(mimeType, name)) return undefined;
    let alive = true;
    const fr = new FileReader();
    fr.onload = () => {
      if (alive) setRead(String(fr.result ?? "").slice(0, 700));
    };
    fr.onerror = () => {};
    try {
      fr.readAsText(file.slice(0, 4000)); // only the head — the sheet shows ~40 lines
    } catch {
      /* unreadable → mime icon */
    }
    return () => {
      alive = false;
    };
  }, [file, text, inlineData, mimeType, name]);

  // `fileContentNode` returns null when it cannot render (a pdf/office type, or a URL it cannot
  // decode as text). Only short-circuit on a REAL node — falling through is what lets an image
  // render from its URL and a text file from the locally-held File.
  if (data) {
    const node = fileContentNode(data, mimeType, name);
    if (node) return node;
  }
  if (imgSrc) {
    return <img src={imgSrc} alt="" className="size-full object-cover" />;
  }
  const t = (text || read)
    .replace(ATTACHMENT_OPEN, "")
    .replace(ATTACHMENT_CLOSE, "")
    .trim();
  return t ? <FileTextSheet text={t.slice(0, 700)} /> : null;
};

/* The STORED artifact behind this attachment, if it has one — the id the preview panel opens.
   Resolved from the attachment's own content parts, which works identically for a pending composer
   attachment (the adapter's parts) and a reloaded message attachment (the parts the AI-SDK converter
   rebuilt from the persisted message). Returns null when the bytes were never stored, and the caller
   then keeps the old image dialog rather than offering a preview that would 404. */
const useAttachmentArtifact = () =>
  useAuiState(
    useShallow((s): { id: string; name: string; mime: string } | null => {
      const a = s.attachment;
      return artifactFromParts(a.content as never, {
        name: a.name,
        mime: a.contentType ?? a.file?.type ?? "",
      });
    }),
  );

const useFileSrc = (file: File | undefined) => {
  const [src, setSrc] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!file) {
      setSrc(undefined);
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setSrc(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  return src;
};

const useAttachmentSrc = () => {
  const { file, src } = useAuiState(
    useShallow((s): { file?: File; src?: string } => {
      if (s.attachment.type !== "image") return {};
      if (s.attachment.file) return { file: s.attachment.file };
      const src = s.attachment.content?.filter((c) => c.type === "image")[0]
        ?.image;
      if (!src) return {};
      return { src };
    }),
  );

  return useFileSrc(file) ?? src;
};

type AttachmentPreviewProps = {
  src: string;
};

/* FULL-QUALITY image preview.
   `src` is the ORIGINAL bytes (an object URL for a picked file, the message part's own data URL) —
   never a downscaled raster. Two things keep it honest:
     • NOTHING in this subtree may apply a colour-altering or compositing effect. A wide-gamut
       (Display-P3) <img> inside a GPU-composited layer is rasterized clamped to flat sRGB by
       Chrome, which is exactly the "preview removes all the colour" report — the dialog wrapper
       below neutralises the transform + enter animation that promoted this layer.
     • FIT is not full quality. An image shrunk to the dialog is, by definition, resampled, so one
       click swaps to 1:1 ACTUAL PIXELS and the stage scrolls. Sized in pixels rather than a CSS
       transform, so the decode → paint path stays native. */
const AttachmentPreview: FC<AttachmentPreviewProps> = ({ src }) => {
  const [isLoaded, setIsLoaded] = useState(false);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [actual, setActual] = useState(false);

  useEffect(() => {
    setIsLoaded(false);
    setNat(null);
    setActual(false);
  }, [src]);

  // only offer 1:1 when it would actually show more than the fitted view does
  const canZoom = !!nat && (nat.w > 640 || nat.h > 480);
  const zoomed = actual && canZoom;

  return (
    <div
      className={cn(
        "flex size-full items-center justify-center",
        zoomed ? "overflow-auto" : "overflow-hidden",
      )}
    >
      <img
        src={src}
        alt="Attachment preview"
        decoding="async"
        onClick={() => canZoom && setActual((v) => !v)}
        title={canZoom ? (zoomed ? "Fit to window" : "Actual size (100%)") : undefined}
        style={zoomed && nat ? { width: nat.w, height: nat.h, maxWidth: "none" } : undefined}
        className={cn(
          "block object-contain",
          zoomed ? "shrink-0 cursor-zoom-out" : "h-auto max-h-full w-auto max-w-full",
          !zoomed && canZoom && "cursor-zoom-in",
          isLoaded
            ? "aui-attachment-preview-image-loaded"
            : "aui-attachment-preview-image-loading invisible",
        )}
        onLoad={(e) => {
          setIsLoaded(true);
          setNat({
            w: e.currentTarget.naturalWidth,
            h: e.currentTarget.naturalHeight,
          });
        }}
      />
    </div>
  );
};

const AttachmentPreviewDialog: FC<PropsWithChildren> = ({ children }) => {
  const src = useAttachmentSrc();

  if (!src) return children;

  return (
    <Dialog>
      {/* radix has no base-ui `render`/`nativeButton` props — `asChild` renders the
          given child as the trigger (className is slot-merged onto it). */}
      <DialogTrigger
        asChild
        className="aui-attachment-preview-trigger hover:bg-accent/50 cursor-pointer transition-colors"
      >
        {isValidElement(children) ? children : <button type="button" />}
      </DialogTrigger>
      {/* The shared DialogContent (components/ui/dialog) centres itself with a PERMANENT
          `translate-x/y-[-50%]` and enters with `zoom-in-95`/`fade-in-0`. Both promote this
          subtree to a composited layer, and Chrome paints a wide-gamut image in one clamped to
          flat sRGB — the "preview shows a dull image, it removes all the colour" bug. Neutralised
          HERE ONLY (ui/dialog.tsx is shared by every chat dialog): `inset-*` replaces the
          centring offsets so no transform is needed, and the inline style is the belt-and-braces
          that holds whatever the class merge does. The cap also goes from sm:max-w-lg to nearly
          the whole viewport — a photo you can only ever see at 512px isn't a preview. */}
      <DialogContent
        className="aui-attachment-preview-dialog-content [&>button]:bg-foreground/60 [&_svg]:text-background [&>button]:hover:[&_svg]:text-destructive inset-3 flex max-w-none flex-col p-2 sm:inset-8 [&>button]:rounded-full [&>button]:p-1 [&>button]:opacity-100 [&>button]:ring-0!"
        style={{ transform: "none", animation: "none" }}
      >
        <DialogTitle className="aui-sr-only sr-only">
          Image Attachment Preview
        </DialogTitle>
        <div className="aui-attachment-preview bg-background relative flex min-h-0 w-full flex-1 items-center justify-center">
          <AttachmentPreview src={src} />
        </div>
      </DialogContent>
    </Dialog>
  );
};

const AttachmentThumb: FC = () => {
  const src = useAttachmentSrc();

  return (
    <Avatar className="aui-attachment-tile-avatar h-full w-full rounded-none">
      <AvatarImage
        src={src}
        alt="Attachment preview"
        className="aui-attachment-tile-image object-cover"
      />
      <AvatarFallback>
        <FileText className="aui-attachment-tile-fallback-icon text-muted-foreground size-8" />
      </AvatarFallback>
    </Avatar>
  );
};

const AttachmentUI: FC = () => {
  const aui = useAui();
  const isComposer = aui.attachment.source !== "message";

  const isImage = useAuiState((s) => s.attachment.type === "image");
  const typeLabel = useAuiState((s) => {
    const type = s.attachment.type;
    switch (type) {
      case "image":
        return "Image";
      case "document":
        return "Document";
      case "file":
        return "File";
      default:
        return type;
    }
  });

  const uploadState = useAuiState((s) =>
    s.attachment.status.type === "running"
      ? "uploading"
      : s.attachment.status.type === "incomplete" &&
          s.attachment.status.reason === "error"
        ? "error"
        : undefined,
  );
  const isUploading = uploadState === "uploading";
  const isError = uploadState === "error";

  const errorMessage = useAuiState((s) =>
    s.attachment.status.type === "incomplete" &&
    s.attachment.status.reason === "error"
      ? (s.attachment.status.message ?? "Upload failed")
      : undefined,
  );

  const meta = useAttachmentMeta();
  const preview = useAttachmentPreview();
  const artifact = useAttachmentArtifact();
  // Clicking an attachment opens the right-hand ARTIFACT PANEL: the document rendered as itself,
  // plus the exact text the model was given for it. Only offered once the upload has produced a
  // stored artifact — while it is still uploading, or if the bytes were never kept, there is nothing
  // to open and a dead click is worse than none.
  const openArtifact =
    artifact && !isUploading
      ? () => usePanel.getState().openArtifact(artifact.id, artifact.name, artifact.mime)
      : null;

  // NON-IMAGE attachments render as a premium horizontal file chip (the file's own content
  // when it can render, else the mime icon); images keep the thumbnail + preview dialog.
  if (!isImage) {
    return (
      <div className="aui-attachment-root relative">
        <FileRoot
          variant="muted"
          size="default"
          {...(openArtifact
            ? {
                role: "button",
                tabIndex: 0,
                onClick: openArtifact,
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openArtifact();
                  }
                },
                title: `Preview ${meta.name}`,
              }
            : {})}
          className={cn(
            "max-w-[240px]",
            isError && "border border-destructive",
            isComposer && "pe-8",
            openArtifact && "hover:bg-accent/50 cursor-pointer transition-colors",
          )}
        >
          {isUploading ? (
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" />
            </span>
          ) : isError ? (
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <AlertCircleIcon className="size-4" />
            </span>
          ) : (
            <FileIconDisplay
              mimeType={meta.mimeType}
              className={preview ? "overflow-hidden" : undefined}
            >
              {preview ?? undefined}
            </FileIconDisplay>
          )}
          <span className="flex min-w-0 flex-col gap-0.5">
            <FileName>{meta.name || typeLabel}</FileName>
            {isUploading ? (
              <span className="text-xs text-muted-foreground">Uploading…</span>
            ) : isError ? (
              <span className="text-xs text-destructive">
                {errorMessage ?? "Upload failed"}
              </span>
            ) : meta.size > 0 ? (
              <FileSize bytes={meta.size} />
            ) : (
              <span className="text-xs text-muted-foreground">{typeLabel}</span>
            )}
          </span>
        </FileRoot>
        {isComposer && (
          <AttachmentRemove className="top-1/2 -translate-y-1/2 shadow-none" />
        )}
      </div>
    );
  }

  const tile = (
    /* radix has no base-ui `render` prop — `asChild` renders the same div. */
    <TooltipTrigger asChild>
      <div
        className={cn(
          "aui-attachment-tile bg-muted relative size-14 cursor-pointer overflow-hidden rounded-[calc(var(--composer-radius)-var(--composer-padding))] border transition-opacity hover:opacity-75",
          isError && "border-destructive",
        )}
        role="button"
        tabIndex={0}
        {...(openArtifact
          ? {
              onClick: openArtifact,
              onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openArtifact();
                }
              },
            }
          : {})}
        aria-label={`${typeLabel} attachment${
          isError ? ", upload failed" : isUploading ? ", uploading" : ""
        }`}
      >
        <AttachmentThumb />
        {isUploading && (
          <div
            aria-hidden="true"
            className="aui-attachment-tile-uploading bg-background/60 absolute inset-0 flex items-center justify-center backdrop-blur-[1px]"
          >
            <Loader2Icon className="text-muted-foreground size-5 animate-spin" />
          </div>
        )}
        {isError && (
          <div
            aria-hidden="true"
            className="aui-attachment-tile-error bg-destructive/10 absolute inset-0 flex items-center justify-center"
          >
            <AlertCircleIcon className="text-destructive size-5" />
          </div>
        )}
      </div>
    </TooltipTrigger>
  );

  return (
    <TooltipProvider>
      <Tooltip>
        <AttachmentPrimitive.Root
          className={cn(
            "aui-attachment-root relative",
            isImage &&
              !isComposer &&
              "aui-attachment-root-message only:*:first:size-24",
          )}
        >
          {/* An image with a stored artifact opens the PANEL, like every other attachment type — one
              consistent gesture, and the panel also shows what the OCR actually read out of it, which
              for a screenshot is usually the thing you want to check. The full-screen dialog stays as
              the fallback for an image with no stored artifact (bytes over the Storage blob cap, or
              Storage unavailable), where there is nothing for the panel to fetch. */}
          {openArtifact ? tile : <AttachmentPreviewDialog>{tile}</AttachmentPreviewDialog>}
          {isComposer && <AttachmentRemove />}
        </AttachmentPrimitive.Root>
        <TooltipContent side="top">
          <AttachmentPrimitive.Name />
          {errorMessage && (
            <p className="aui-attachment-error-message">{errorMessage}</p>
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

const AttachmentRemove: FC<{ className?: string }> = ({ className }) => {
  return (
    <AttachmentPrimitive.Remove
      render={
        <TooltipIconButton
          tooltip="Remove file"
          className={cn(
            "aui-attachment-tile-remove text-muted-foreground hover:[&_svg]:text-destructive absolute end-1.5 top-1.5 size-3.5 rounded-full bg-white opacity-100 shadow-sm hover:bg-white! [&_svg]:text-black",
            className,
          )}
          side="top"
        />
      }
    >
      <XIcon className="aui-attachment-remove-icon size-3 dark:stroke-[2.5px]" />
    </AttachmentPrimitive.Remove>
  );
};

export const UserMessageAttachments: FC = () => {
  return (
    <div className="aui-user-message-attachments-end col-span-full col-start-1 row-start-1 flex w-full flex-row justify-end gap-2">
      <MessagePrimitive.Attachments>
        {() => <AttachmentUI />}
      </MessagePrimitive.Attachments>
    </div>
  );
};

export const ComposerAttachments: FC = () => {
  return (
    <div className="aui-composer-attachments flex w-full flex-row items-center gap-2 overflow-x-auto empty:hidden">
      <ComposerPrimitive.Attachments>
        {() => <AttachmentUI />}
      </ComposerPrimitive.Attachments>
    </div>
  );
};

/* The "+" is a MENU now, because there are two different things a person can attach and they come
 * from two different places: a file from their machine, and a page from this workspace. Opening an
 * OS file dialog on click made the second one unreachable — there was nowhere to put it.
 *
 * The file branch does NOT go through `ComposerPrimitive.AddAttachment`. That primitive IS the
 * button: it owns the click, builds the hidden <input type=file> itself, and cannot be asked to fire
 * from a menu item. So the same few lines are performed here against the same public hook
 * (`useComposerAddAttachment`), which is what the primitive does internally — verified in
 * @assistant-ui/react/dist/primitives/composer/ComposerAddAttachment.js. `attachmentAccept` is still
 * read from the composer state, so the adapter's `accept: "*"` keeps the OS dialog unfiltered
 * exactly as before.
 *
 * The page branch mints a placeholder File carrying the page id (`pageAttachmentFile`) and hands it
 * to the SAME `addAttachment`, so a page and a file share one pipeline from here on. */
export const ComposerAddAttachment: FC = () => {
  // `useComposerAddAttachment` lives in @assistant-ui/CORE, which is a TRANSITIVE dependency here —
  // importing across that boundary would break on any hoisting or version change. Its whole body is
  // `aui.composer().addAttachment(file)` with `disabled = !composer.isEditing`, so it is called
  // through the public `useAui` / `useAuiState` this file already uses.
  const aui = useAui();
  const composerEditing = useAuiState((s) => s.composer.isEditing);
  const addAttachment = useCallback((f: File) => aui.composer().addAttachment(f), [aui]);
  const [pickerOpen, setPickerOpen] = useState(false);

  const pickFiles = useCallback(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.hidden = true;
    let accept = "*";
    try {
      accept = aui.composer().getState().attachmentAccept || "*";
    } catch {
      /* no composer state (unlikely): fall back to accepting everything */
    }
    if (accept !== "*") input.accept = accept;
    document.body.appendChild(input);
    const cleanup = () => {
      try {
        document.body.removeChild(input);
      } catch {
        /* already gone */
      }
    };
    input.onchange = (e) => {
      const list = (e.target as HTMLInputElement).files;
      if (list) for (const f of Array.from(list)) addAttachment(f);
      cleanup();
    };
    // `oncancel` does not fire in every browser; without the guard the stray input leaks into the DOM.
    input.oncancel = () => {
      if (!input.files || input.files.length === 0) cleanup();
    };
    input.click();
  }, [addAttachment, aui]);

  const attachPages = useCallback(
    (pages: PickablePage[]) => {
      for (const p of pages) addAttachment(pageAttachmentFile(p));
    },
    [addAttachment],
  );

  if (!composerEditing) return null;

  return (
    <>
      <DropdownMenu>
        {/* A PLAIN button, not the TooltipIconButton the old bare "+" used. This menu is
            @base-ui/react (not Radix), whose Trigger composes through a `render` prop rather than
            `asChild`, and threading that through a tooltip-wrapped button buys nothing here: the
            menu items ARE the labels, so a tooltip repeating "Attach" would be noise. The classes
            are carried over verbatim so the control looks identical to what it replaces. */}
        <DropdownMenuTrigger
          className="aui-composer-add-attachment hover:bg-muted-foreground/15 dark:border-muted-foreground/15 dark:hover:bg-muted-foreground/30 flex size-7 items-center justify-center rounded-full p-1 text-xs font-semibold transition-colors"
          aria-label="Attach a file or a page"
        >
          <PlusIcon className="aui-attachment-add-icon size-4.5 stroke-[1.5px]" />
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" side="top" sideOffset={8} className="w-60">
          <DropdownMenuItem onClick={pickFiles} className="gap-2.5 py-2">
            <PaperclipIcon className="size-4 shrink-0 opacity-70" />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm">Files and images</span>
              <span className="truncate text-xs text-muted-foreground">
                PDF, Word, Excel, images, code
              </span>
            </span>
          </DropdownMenuItem>

          <DropdownMenuItem onClick={() => setPickerOpen(true)} className="gap-2.5 py-2">
            <FileTextIcon className="size-4 shrink-0 opacity-70" />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm">Pages</span>
              <span className="truncate text-xs text-muted-foreground">
                From your workspace
              </span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <PagePicker open={pickerOpen} onOpenChange={setPickerOpen} onAttach={attachPages} />
    </>
  );
};
