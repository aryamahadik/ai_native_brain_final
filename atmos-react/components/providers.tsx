"use client";
import { StoreProvider } from "@/lib/store";
import { AtmosProvider, PersonCardProvider, FileViewerProvider } from "@/components/atmos-ui";
import { resolvePerson } from "@/lib/data";

/* All client-side context in one place: theme/density store, toast/overlay host,
   the global document FileViewer, and the "people never navigate" PersonCard. */
export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <StoreProvider>
      <AtmosProvider>
        <FileViewerProvider>
          <PersonCardProvider resolve={resolvePerson}>{children}</PersonCardProvider>
        </FileViewerProvider>
      </AtmosProvider>
    </StoreProvider>
  );
}
