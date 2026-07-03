import AppShell from "@/components/shell/AppShell";

/** Layout for every shelled route (sidebar + subnav + topbar + scrolling main).
    Full-screen routes like /auth live OUTSIDE this route group, so they render bare. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
