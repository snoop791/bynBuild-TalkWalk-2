import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "TalkiWalki Hybrid – Backend & Projektstatus",
  description:
    "Signalisierungs-Backend, Web-Client und ehrlicher Funktionsstatus der Android-Walkie-Talkie-Plattform TalkiWalki Hybrid.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <body className="bg-[#0b1020] text-slate-100 antialiased">{children}</body>
    </html>
  );
}
