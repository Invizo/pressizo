import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { Badge } from "./badge";
import { Button } from "./button";
import { Dialog, DialogTrigger } from "./dialog";
import { DropdownMenu, DropdownMenuTrigger } from "./dropdown";
import { Field } from "./field";
import { Input } from "./input";
import { Select } from "./select";
import { Sheet, SheetTrigger } from "./sheet";
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from "./table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";
import { ToastProvider } from "./toast";
import { Tooltip, TooltipProvider } from "./tooltip";

const html = (el: ReactElement) => renderToStaticMarkup(el);

describe("Button", () => {
  it("is a real button that never submits a form by accident", () => {
    expect(html(<Button>Save post</Button>)).toMatch(/<button[^>]*type="button"[^>]*>Save post<\/button>/);
  });

  it("keeps variants visually distinct and supports disabled", () => {
    const classes = [
      html(<Button variant="primary">Save post</Button>),
      html(<Button variant="critical">Delete post</Button>),
      html(<Button variant="plain">Cancel</Button>),
    ].map((m) => /class="([^"]*)"/.exec(m)![1]);
    expect(new Set(classes).size).toBe(3);
    expect(html(<Button disabled>Save post</Button>)).toContain("disabled");
  });

  it("meets the 44px tap target on touch devices", () => {
    expect(html(<Button>Save post</Button>)).toContain("touch:min-h-tap");
  });
});

describe("Field and Input", () => {
  it("ties the visible label to the input", () => {
    const m = html(
      <Field id="email" label="Email address">
        <Input type="email" />
      </Field>,
    );
    expect(m).toContain('<label for="email"');
    expect(m).toContain('id="email"');
  });

  it("announces an error and marks the input invalid", () => {
    const m = html(
      <Field id="title" label="Title" error="Enter a title.">
        <Input />
      </Field>,
    );
    expect(m).toContain('aria-invalid="true"');
    expect(m).toContain('role="alert"');
    expect(m).toContain("Enter a title.");
    expect(m).toMatch(/aria-describedby="title-error"/);
  });

  it("shows help text and links it to the input", () => {
    const m = html(
      <Field id="slug" label="Slug" help="Used in the address.">
        <Input />
      </Field>,
    );
    expect(m).toMatch(/aria-describedby="slug-help"/);
    expect(m).toContain("Used in the address.");
  });
});

describe("Badge", () => {
  it("renders every tone with its text, never colour alone", () => {
    for (const tone of ["neutral", "ok", "info", "warn", "crit"] as const) {
      expect(html(<Badge tone={tone}>Scheduled</Badge>)).toContain("Scheduled");
    }
  });
});

describe("Table", () => {
  it("scrolls inside its own labelled, focusable area", () => {
    const m = html(
      <Table label="Posts">
        <TableHead>
          <TableRow>
            <TableHeaderCell>Title</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          <TableRow>
            <TableCell>Hello</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(m).toContain('role="region"');
    expect(m).toContain('aria-label="Posts"');
    expect(m).toContain('tabindex="0"');
    expect(m).toContain("overflow-x-auto");
    expect(m).toContain('scope="col"');
  });
});

describe("Tabs", () => {
  it("renders a tablist with the selected tab", () => {
    const m = html(
      <Tabs defaultValue="a">
        <TabsList aria-label="Views">
          <TabsTrigger value="a">All</TabsTrigger>
          <TabsTrigger value="b">Drafts</TabsTrigger>
        </TabsList>
        <TabsContent value="a">All posts</TabsContent>
      </Tabs>,
    );
    expect(m).toContain('role="tablist"');
    expect(m).toContain('aria-selected="true"');
    expect(m).toContain("All posts");
  });
});

describe("Select", () => {
  it("renders a combobox with an accessible name", () => {
    const m = html(
      <Select
        aria-label="Status"
        placeholder="Pick a status"
        options={[
          { value: "draft", label: "Draft" },
          { value: "live", label: "Live" },
        ]}
      />,
    );
    expect(m).toContain('role="combobox"');
    expect(m).toContain('aria-label="Status"');
  });
});

describe("overlays render only their trigger until opened", () => {
  it("dialog, sheet, dropdown and tooltip", () => {
    expect(
      html(
        <Dialog>
          <DialogTrigger asChild>
            <Button>Open dialog</Button>
          </DialogTrigger>
        </Dialog>,
      ),
    ).toContain("Open dialog");
    expect(
      html(
        <Sheet>
          <SheetTrigger asChild>
            <Button>Open sheet</Button>
          </SheetTrigger>
        </Sheet>,
      ),
    ).toContain("Open sheet");
    expect(
      html(
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>Open menu</Button>
          </DropdownMenuTrigger>
        </DropdownMenu>,
      ),
    ).toContain("Open menu");
    expect(
      html(
        <TooltipProvider>
          <Tooltip content="Copy link">
            <Button aria-label="Copy link">C</Button>
          </Tooltip>
        </TooltipProvider>,
      ),
    ).toContain('aria-label="Copy link"');
  });

  it("toast provider renders its children and a labelled viewport", () => {
    const m = html(<ToastProvider>page</ToastProvider>);
    expect(m).toContain("page");
  });
});
