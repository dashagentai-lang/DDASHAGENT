import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "DDASHAGENT — AI Agent Authorization & Kill-Switch",
  description:
    "Authorization, mandate and kill-switch control plane for financial AI agents, built for Indian fintech and BFSI teams.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
