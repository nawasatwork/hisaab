import { AppHeader } from "../app-header";

export default function AccountLayout({ children }: LayoutProps<"/account">) {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-2xl px-5 pt-6 pb-24">{children}</main>
    </>
  );
}
