"use client";
/* App shell state — theme + display density + accent — ported from app/js/shell.js.
   Density mirrors the original: Auto (scale-to-fit) → 80% → 90% → 100% → Auto.
   Accent recolors the whole app by overriding the accent CSS vars on <html>. */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

type Theme = "light" | "dark";
type StoreValue = {
  theme: Theme;
  toggleTheme: () => void;
  zoom: number;
  densityLabel: string;
  cycleDensity: () => void;
  workspace: string;
  accent: string;
  setAccent: (hex: string) => void;
};

const DESIGN_W = 1800; // the css width the app was drawn for (1440 ÷ 0.8)
function autoZoom(): number {
  if (typeof window === "undefined") return 0.8;
  let z = (window.innerWidth || DESIGN_W) / DESIGN_W;
  if (z < 0.8) z = 0.8;
  if (z > 1.6) z = 1.6;
  return Math.round(z * 100) / 100;
}

/* ---- accent theming (mirrors shell.js AccentTheme) ---- */
export const ACCENT_DEFAULT = "#ff6300";
function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
/** Override the accent CSS vars on <html> so the ONE-accent recolors the whole app. */
function applyAccent(hex: string) {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  const vars = ["--accent", "--accent-2", "--accent-weak", "--accent-line", "--on-accent"];
  if (!hex || hex.toLowerCase() === ACCENT_DEFAULT) { vars.forEach((v) => el.style.removeProperty(v)); return; }
  const rgb = hexToRgb(hex);
  const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
  const lighter = rgb.map((c) => Math.round(c + (255 - c) * 0.22));
  el.style.setProperty("--accent", hex);
  el.style.setProperty("--accent-2", `rgb(${lighter.join(",")})`);
  el.style.setProperty("--accent-weak", `rgba(${rgb.join(",")},.13)`);
  el.style.setProperty("--accent-line", `rgba(${rgb.join(",")},.30)`);
  el.style.setProperty("--on-accent", lum > 150 ? "#1b1815" : "#ffffff");
}

const Ctx = createContext<StoreValue | null>(null);
export function useStore(): StoreValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useStore must be used within <StoreProvider>");
  return v;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light");
  const [zoomAuto, setZoomAuto] = useState(true);
  const [zoom, setZoom] = useState(0.8);
  const [accent, setAccentState] = useState(ACCENT_DEFAULT);
  const workspace = "Acme Capital · Diligence";

  useEffect(() => {
    try {
      const t = localStorage.getItem("atmos-theme") as Theme | null;
      if (t) setTheme(t);
      const a = localStorage.getItem("atmos-accent");
      if (a) { setAccentState(a); applyAccent(a); }
      const zm = localStorage.getItem("atmos-zoom-mode");
      if (zm && zm !== "auto") {
        const z = parseFloat(zm);
        if (z) { setZoomAuto(false); setZoom(z); return; }
      }
      setZoom(autoZoom());
    } catch {}
  }, []);

  useEffect(() => { document.documentElement.setAttribute("data-theme", theme); }, [theme]);

  useEffect(() => {
    if (!zoomAuto) return;
    const onResize = () => setZoom(autoZoom());
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [zoomAuto]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => {
      const n = t === "dark" ? "light" : "dark";
      try { localStorage.setItem("atmos-theme", n); } catch {}
      return n;
    });
  }, []);

  const cycleDensity = useCallback(() => {
    if (zoomAuto) {
      setZoomAuto(false); setZoom(0.8);
      try { localStorage.setItem("atmos-zoom-mode", "0.8"); } catch {}
      return;
    }
    const steps = [0.8, 0.9, 1.0];
    const i = steps.indexOf(zoom);
    if (i === -1 || i === steps.length - 1) {
      setZoomAuto(true); const z = autoZoom(); setZoom(z);
      try { localStorage.setItem("atmos-zoom-mode", "auto"); } catch {}
    } else {
      const z = steps[i + 1]; setZoom(z);
      try { localStorage.setItem("atmos-zoom-mode", String(z)); } catch {}
    }
  }, [zoomAuto, zoom]);

  const setAccent = useCallback((hex: string) => {
    setAccentState(hex);
    applyAccent(hex);
    try { localStorage.setItem("atmos-accent", hex); } catch {}
  }, []);

  const densityLabel = zoomAuto ? "Auto" : Math.round(zoom * 100) + "%";

  return (
    <Ctx.Provider value={{ theme, toggleTheme, zoom, densityLabel, cycleDensity, workspace, accent, setAccent }}>
      {children}
    </Ctx.Provider>
  );
}
