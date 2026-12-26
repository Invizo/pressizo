"use client";

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MoonIcon,
  SunIcon,
  SystemIcon,
  messages,
} from "@studio/ui";
import { parseThemePreference, type ThemePreference } from "../../lib/theme";
import { useTheme } from "./theme-provider";

const OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "light", label: messages.shell.themeLight },
  { value: "dark", label: messages.shell.themeDark },
  { value: "system", label: messages.shell.themeSystem },
];

const ICONS = { light: SunIcon, dark: MoonIcon, system: SystemIcon };

export function ThemeSwitch() {
  const { preference, setPreference } = useTheme();
  const Icon = ICONS[preference];
  const current = OPTIONS.find((o) => o.value === preference)?.label ?? messages.shell.themeSystem;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" aria-label={messages.shell.themeLabel(current)}>
          <Icon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup
          value={preference}
          onValueChange={(v) => setPreference(parseThemePreference(v))}
        >
          {OPTIONS.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
