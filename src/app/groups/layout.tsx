import { ToastProvider } from "@/components/ui/toast";
import { AppHeader } from "../app-header";

export default function GroupsLayout({ children }: LayoutProps<"/groups">) {
  return (
    <ToastProvider>
      <AppHeader />
      <main className="mx-auto max-w-2xl px-5 pt-6 pb-24">{children}</main>
    </ToastProvider>
  );
}
