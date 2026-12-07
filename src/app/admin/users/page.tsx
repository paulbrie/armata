import type { Metadata } from "next";
import { UsersView } from "@/components/admin/users-view";

export const metadata: Metadata = { title: "Users" };

// Access: admins only (routes-control.ts): who may sign in (#430).
export default function AdminUsersPage() {
  return <UsersView />;
}
