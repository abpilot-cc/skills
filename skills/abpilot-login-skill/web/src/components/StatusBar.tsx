import type { ReactNode } from "react";

export default function StatusBar({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <footer className="sticky bottom-0 mt-auto w-full border-t border-slate-200 bg-white/95 px-4 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] text-xs text-slate-500 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95 dark:text-slate-400">
      {children}
    </footer>
  );
}
