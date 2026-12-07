import type { Metadata } from "next";
import { TerminalView } from "@/components/admin/terminal-view";

export const metadata: Metadata = { title: "Terminal" };

// Access: admins only (routes-control.ts); the shell needs ADMIN_TERMINAL=on on the server (#428).
export default function AdminTerminalPage() {
  return <TerminalView />;
}
