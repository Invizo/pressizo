import { createHash } from "node:crypto";

/** A small in-memory Git object database with real SHA-1 object ids, so ids look and behave like GitHub's. */
export interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit";
  sha: string;
  size?: number;
}

export interface CommitObject {
  sha: string;
  tree: string;
  parents: string[];
  message: string;
  author: { name: string; email: string; date: string };
  committer: { name: string; email: string; date: string };
}

const sha1 = (parts: Array<Buffer | string>) => {
  const h = createHash("sha1");
  for (const p of parts) h.update(p);
  return h.digest("hex");
};

export class ObjectStore {
  blobs = new Map<string, Buffer>();
  /** Direct entries of each tree (names, not full paths). */
  trees = new Map<string, TreeEntry[]>();
  commits = new Map<string, CommitObject>();

  addBlob(content: Buffer): string {
    const sha = sha1([`blob ${content.length}\0`, content]);
    this.blobs.set(sha, content);
    return sha;
  }

  /** Writes a tree from direct entries. Git orders names bytewise, directories as if they ended in "/". */
  addTree(entries: TreeEntry[]): string {
    const sorted = [...entries].sort((a, b) => {
      const ka = a.type === "tree" ? `${a.path}/` : a.path;
      const kb = b.type === "tree" ? `${b.path}/` : b.path;
      return Buffer.compare(Buffer.from(ka), Buffer.from(kb));
    });
    const body = Buffer.concat(
      sorted.map((e) =>
        Buffer.concat([Buffer.from(`${e.mode.replace(/^0+/, "")} ${e.path}\0`), Buffer.from(e.sha, "hex")]),
      ),
    );
    const sha = sha1([`tree ${body.length}\0`, body]);
    this.trees.set(
      sha,
      sorted.map((e) => ({ ...e, size: e.type === "blob" ? this.blobs.get(e.sha)?.length : undefined })),
    );
    return sha;
  }

  addCommit(input: Omit<CommitObject, "sha">): CommitObject {
    const lines = [
      `tree ${input.tree}`,
      ...input.parents.map((p) => `parent ${p}`),
      `author ${input.author.name} <${input.author.email}> ${Math.floor(Date.parse(input.author.date) / 1000)} +0000`,
      `committer ${input.committer.name} <${input.committer.email}> ${Math.floor(Date.parse(input.committer.date) / 1000)} +0000`,
      "",
      input.message,
    ].join("\n");
    const sha = sha1([`commit ${Buffer.byteLength(lines)}\0`, lines]);
    const commit = { sha, ...input };
    this.commits.set(sha, commit);
    return commit;
  }

  /** Every blob and subtree below a tree, with full paths, in git order. */
  flatten(treeSha: string, prefix = ""): TreeEntry[] {
    const direct = this.trees.get(treeSha);
    if (!direct) return [];
    return direct.flatMap((e) => {
      const full = prefix ? `${prefix}/${e.path}` : e.path;
      const self = { ...e, path: full };
      return e.type === "tree" ? [self, ...this.flatten(e.sha, full)] : [self];
    });
  }

  /** Blobs only, as a path to entry map. */
  files(treeSha: string): Map<string, TreeEntry> {
    return new Map(
      this.flatten(treeSha)
        .filter((e) => e.type !== "tree")
        .map((e) => [e.path, e]),
    );
  }

  /** Builds nested trees from a flat path map and returns the root tree sha. */
  buildTree(files: Map<string, TreeEntry>): string {
    interface Node {
      files: Map<string, TreeEntry>;
      dirs: Map<string, Node>;
    }
    const root: Node = { files: new Map(), dirs: new Map() };
    for (const [path, entry] of files) {
      const parts = path.split("/");
      let node = root;
      for (const dir of parts.slice(0, -1)) {
        if (!node.dirs.has(dir)) node.dirs.set(dir, { files: new Map(), dirs: new Map() });
        node = node.dirs.get(dir)!;
      }
      node.files.set(parts[parts.length - 1]!, entry);
    }
    const write = (node: Node): string => {
      const entries: TreeEntry[] = [...node.files].map(([name, e]) => ({
        path: name,
        mode: e.mode,
        type: e.type,
        sha: e.sha,
      }));
      for (const [name, child] of node.dirs)
        entries.push({ path: name, mode: "040000", type: "tree", sha: write(child) });
      return this.addTree(entries);
    };
    return write(root);
  }
}
