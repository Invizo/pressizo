"use client";

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  messages,
  useToast,
} from "@studio/ui";
import Link from "next/link";
import { postOwn } from "../../lib/post-own";
import type { ShellMember } from "../../lib/shell-context";
import { Avatar } from "../avatar";

/** Who is signed in, the way to their own settings, and the way out. */
export function AccountMenu({ member, csrfToken }: { member: ShellMember; csrfToken: string }) {
  const toast = useToast();

  async function signOut() {
    const result = await postOwn("/api/auth/sign-out", csrfToken, {});
    if (result.ok) window.location.assign("/sign-in");
    else toast.show({ title: result.message, tone: "error" });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="plain" className="hover:no-underline">
          <Avatar name={member.name} email={member.email} src={member.picture} size={28} />
          <span className="sr-only">{messages.shell.accountMenu(member.email)}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-w-72">
        <DropdownMenuLabel className="[overflow-wrap:anywhere]">
          {member.name ? <span className="block text-sm text-text">{member.name}</span> : null}
          {member.email}
          <span className="block">{member.roleName}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings" className="no-underline">
            {messages.shell.accountSettings}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void signOut()}>{messages.shell.signOut}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
