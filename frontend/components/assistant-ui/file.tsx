"use client";

/* Premium File message-part card — renders a sent/received FILE attachment as a rich
   horizontal card: [MIME icon tile] [filename over size] [download]. Drop-in for
   MessagePrimitive.Parts `components={{ File }}`, and its sub-parts (FileRoot / FileIcon
   / FileName / FileSize / FileDownload) + utils (getMimeTypeIcon / getBase64Size /
   formatFileSize) are reused by the composer attachment chip so composer + message look
   identical. Themed with the --aui-* tokens; light + dark. */

import type { ComponentPropsWithoutRef, FC, PropsWithChildren, ReactNode } from "react";
import type { FileMessagePartComponent } from "@assistant-ui/react";
import {
  BracesIcon,
  DownloadIcon,
  FileArchiveIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  ImageIcon,
  type LucideIcon,
  MusicIcon,
  VideoIcon,
} from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/* ── utils ───────────────────────────────────────────────────────────────── */

export function getMimeTypeIcon(mimeType: string | undefined): LucideIcon {
  const m = (mimeType || "").toLowerCase();
  if (m.startsWith("image/")) return ImageIcon;
  if (m === "application/pdf") return FileTextIcon;
  if (m === "application/json") return BracesIcon;
  if (m.startsWith("text/")) return FileTextIcon;
  if (m.startsWith("audio/")) return MusicIcon;
  if (m.startsWith("video/")) return VideoIcon;
  if (/(zip|compressed|tar|rar|gzip|7z)/.test(m)) return FileArchiveIcon;
  if (/(csv|excel|spreadsheet|sheet)/.test(m)) return FileSpreadsheetIcon;
  return FileIcon;
}

// decoded byte length of a base64 / data-URL string
export function getBase64Size(base64: string | undefined): number {
  if (!base64) return 0;
  /* A file part's `data` is not always base64 any more. The chat's attachment adapter puts an HTTP
     URL there — pointing at the stored original — precisely so a 5 MB screenshot is not persisted
     and re-sent as ~6.7 MB of base64 on every turn. Measuring a URL's length as if it were base64
     produced a confident, entirely fabricated file size on every reloaded chip (a ~90-char URL read
     as "67 B"). Return 0 instead, which callers already treat as "size unknown" and render as the
     file's type. */
  if (/^(https?:|blob:)/i.test(base64)) return 0;
  const b64 = base64.includes(",") ? base64.slice(base64.indexOf(",") + 1) : base64;
  const clean = b64.replace(/=+$/, "");
  const padding = b64.length - clean.length;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toFixed(1)} ${units[u]}`;
}

// normalize a base64 / data-URL into a downloadable href
function toDataHref(data: string | undefined, mimeType: string | undefined): string {
  if (!data) return "";
  if (data.startsWith("data:") || data.startsWith("http")) return data;
  return `data:${mimeType || "application/octet-stream"};base64,${data}`;
}

/* ── real-content preview ────────────────────────────────────────────────────
   An attachment shows the FILE, not a type icon. The bytes are already here
   (base64 in the message part / an object URL in the composer), so no endpoint
   is involved: an image renders itself, a text-family file is decoded and
   typeset on a mini sheet. A pdf/office/archive has no client-side renderer, so
   it keeps the mime icon — the honest fallback. */

const TEXT_EXT =
  /\.(txt|md|markdown|csv|tsv|json|jsonl|ndjson|xml|ya?ml|toml|ini|cfg|conf|env|log|sql|jsx?|tsx?|py|rb|go|rs|java|kt|c|h|cc|cpp|cs|php|sh|bash|zsh|css|scss|html?|vue|svelte|diff|patch)$/i;

export function isTextLike(mimeType?: string, filename?: string): boolean {
  const m = (mimeType || "").split(";")[0]!.trim().toLowerCase();
  if (m.startsWith("text/")) return true;
  if (/^application\/(json|xml|x-ndjson|javascript|x-yaml|yaml|sql|x-sh)$/.test(m)) return true;
  return TEXT_EXT.test(filename || "");
}

export function isImageLike(mimeType?: string, filename?: string): boolean {
  const m = (mimeType || "").split(";")[0]!.trim().toLowerCase();
  if (m === "image/svg+xml" || /\.svg$/i.test(filename || "")) return false; // never render svg as itself
  return m.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|avif|heic)$/i.test(filename || "");
}

// base64 → UTF-8 text (atob yields latin-1 bytes; TextDecoder puts them back together)
export function decodeBase64Text(data: string | undefined, max = 700): string {
  if (!data) return "";
  const b64 = data.includes(",") ? data.slice(data.indexOf(",") + 1) : data;
  try {
    const bin = atob(b64.slice(0, 4000));
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes).slice(0, max);
  } catch {
    return "";
  }
}

/* the file's own first lines, typeset tiny on a paper sheet — deliberately constant
   paper-white in both themes, matching the rasterized document thumbnails elsewhere. */
export const FileTextSheet: FC<{ text: string }> = ({ text }) => (
  <span
    aria-hidden="true"
    className="block size-full overflow-hidden bg-white p-0.75 text-left font-mono text-[2.5px] leading-normal break-all whitespace-pre-wrap text-neutral-700"
  >
    {text}
  </span>
);

/* the real content for a base64-backed file part, or NULL when the type can't render here.
   A plain function (not a component) on purpose: the caller has to distinguish "no preview"
   from "a component that renders nothing", or the tile goes blank instead of showing the icon. */
export function fileContentNode(
  data: string | undefined,
  mimeType?: string,
  filename?: string,
): ReactNode | null {
  if (!data) return null;
  if (isImageLike(mimeType, filename)) {
    return (
      <img src={toDataHref(data, mimeType)} alt="" loading="lazy" className="size-full object-cover" />
    );
  }
  if (isTextLike(mimeType, filename)) {
    const text = decodeBase64Text(data).trim();
    if (text) return <FileTextSheet text={text} />;
  }
  return null;
}

/* ── sub-components ──────────────────────────────────────────────────────── */

const fileRootVariants = cva(
  "aui-file-root inline-flex max-w-full items-center gap-2.5 rounded-[calc(var(--composer-radius,1rem)-var(--composer-padding,8px))] transition-colors",
  {
    variants: {
      variant: {
        outline: "border border-border bg-background",
        ghost: "bg-transparent hover:bg-muted/60",
        muted: "bg-muted/60",
      },
      size: {
        sm: "px-2 py-1.5 text-[13px]",
        default: "px-2.5 py-2 text-sm",
        lg: "px-3 py-2.5 text-[15px]",
      },
    },
    defaultVariants: { variant: "outline", size: "default" },
  },
);

/* `...rest` is FORWARDED to the div, and that is load-bearing rather than cosmetic: this component
   used to destructure only {variant,size,className,children} and drop everything else, so a caller
   passing `onClick` / `role` / `tabIndex` got a chip that silently did nothing. TypeScript does not
   catch it either — a JSX spread of a non-literal object skips excess-property checking — so the
   only symptom was a dead click. (The attachment chip's click-to-open-the-artifact-panel was exactly
   that bug.) */
export type FileRootProps = PropsWithChildren<
  VariantProps<typeof fileRootVariants> &
    Omit<ComponentPropsWithoutRef<"div">, "color"> & { className?: string }
>;

export const FileRoot: FC<FileRootProps> = ({ variant, size, className, children, ...rest }) => (
  <div
    data-slot="aui_file-root"
    className={cn(fileRootVariants({ variant, size }), className)}
    {...rest}
  >
    {children}
  </div>
);

const iconTileSize = { sm: "size-7", default: "size-8", lg: "size-9" } as const;

export const FileIconDisplay: FC<{
  mimeType?: string;
  size?: "sm" | "default" | "lg";
  className?: string;
  children?: ReactNode;
}> = ({ mimeType, size = "default", className, children }) => {
  const Icon = getMimeTypeIcon(mimeType);
  return (
    <span
      data-slot="aui_file-icon"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground",
        iconTileSize[size],
        className,
      )}
    >
      {children ?? <Icon className="size-1/2" />}
    </span>
  );
};

export const FileName: FC<{ className?: string; children?: ReactNode }> = ({
  className,
  children,
}) => (
  <span
    data-slot="aui_file-name"
    className={cn("truncate font-medium text-foreground", className)}
  >
    {children}
  </span>
);

export const FileSize: FC<{ bytes: number; className?: string }> = ({ bytes, className }) => (
  <span
    data-slot="aui_file-size"
    className={cn("text-xs text-muted-foreground tabular-nums", className)}
  >
    {formatFileSize(bytes)}
  </span>
);

export const FileDownload: FC<{
  data?: string;
  mimeType?: string;
  filename?: string;
  className?: string;
}> = ({ data, mimeType, filename, className }) => {
  const href = toDataHref(data, mimeType);
  if (!href) return null;
  return (
    <a
      href={href}
      download={filename || "file"}
      title="Download"
      aria-label="Download"
      className={cn(
        "aui-file-download text-muted-foreground hover:text-foreground hover:bg-muted inline-flex size-7 shrink-0 items-center justify-center rounded-full transition-colors",
        className,
      )}
    >
      <DownloadIcon className="size-4" />
    </a>
  );
};

/* ── the composed default — a FileMessagePartComponent ──────────────────────
   Rendered by MessagePrimitive.Parts for part.type === "file"; reads the part
   props { data, filename, mimeType }. */
export const File: FileMessagePartComponent = ({ data, filename, mimeType }) => {
  const bytes = getBase64Size(data);
  // the tile shows the FILE (image / typeset text), and only falls back to the mime icon
  const preview = fileContentNode(data, mimeType, filename);
  return (
    <FileRoot variant="outline" size="default">
      <FileIconDisplay mimeType={mimeType} className={preview ? "overflow-hidden" : undefined}>
        {preview ?? undefined}
      </FileIconDisplay>
      <span className="flex min-w-0 flex-col gap-0.5">
        <FileName>{filename || "file"}</FileName>
        {bytes > 0 && <FileSize bytes={bytes} />}
      </span>
      <FileDownload data={data} mimeType={mimeType} filename={filename} className="ms-1" />
    </FileRoot>
  );
};
