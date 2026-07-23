"use client";

/* Premium File message-part card — renders a sent/received FILE attachment as a rich
   horizontal card: [MIME icon tile] [filename over size] [download]. Drop-in for
   MessagePrimitive.Parts `components={{ File }}`, and its sub-parts (FileRoot / FileIcon
   / FileName / FileSize / FileDownload) + utils (getMimeTypeIcon / getBase64Size /
   formatFileSize) are reused by the composer attachment chip so composer + message look
   identical. Themed with the --aui-* tokens; light + dark. */

import type { FC, PropsWithChildren, ReactNode } from "react";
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

export type FileRootProps = PropsWithChildren<
  VariantProps<typeof fileRootVariants> & { className?: string }
>;

export const FileRoot: FC<FileRootProps> = ({ variant, size, className, children }) => (
  <div data-slot="aui_file-root" className={cn(fileRootVariants({ variant, size }), className)}>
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
  return (
    <FileRoot variant="outline" size="default">
      <FileIconDisplay mimeType={mimeType} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <FileName>{filename || "file"}</FileName>
        {bytes > 0 && <FileSize bytes={bytes} />}
      </span>
      <FileDownload data={data} mimeType={mimeType} filename={filename} className="ms-1" />
    </FileRoot>
  );
};
