/** Words for the assistant: its field, its panel, the changes it asks for and the earlier chats. */
export const assistantText = {
  name: "Assistant",
  open: "Ask the assistant",
  openPanel: "Open the assistant",
  panel: "Assistant",
  heading: "What do you want to do?",
  homeLabel: "Ask the assistant",

  chats: "Earlier chats",
  backToChat: "Back to the chat",
  newChat: "New chat",
  expand: "Expand",
  collapse: "Collapse",
  close: "Close the assistant",

  message: "Message",
  placeholder: "Ask about your posts, or say what to do",
  send: "Send",
  stop: "Stop",
  more: "Add to the message",
  upload: "Upload files",
  uploadText: "Add a text file",
  pasteImage: "Paste image",
  pasteNone: "There is no picture on the clipboard. Copy one first.",
  pasteBlocked:
    "The browser did not give access to the clipboard. Click in the message and press Ctrl+V, or Cmd+V on a Mac.",
  uploading: "Uploading",
  attached: "Attached files",
  removeFile: (name: string) => `Remove ${name}`,
  openFile: (name: string) => `Open ${name}`,
  tooManyFiles: (max: number) => `A message takes at most ${max} files.`,
  wrongFile: (name: string) =>
    `${name} cannot be attached. Use a JPEG, PNG, WebP, GIF or SVG image, an MP4 video, or a text file (TXT, MD or CSV).`,
  textOnly: (name: string) =>
    `${name} cannot be attached. Your role does not add images to Files, so only text files (TXT, MD or CSV) work here.`,
  textTooLong: (name: string, max: number) =>
    `${name} is too long. Attached texts can have ${max.toLocaleString("en-US")} characters together.`,
  uploadFailed: (name: string) => `${name} could not be uploaded. Check your connection and try again.`,
  mention: "Mention a post, a doc or a task",
  mentions: "What you can mention",
  mentionBlog: "Blog post",
  mentionSocial: "Social post",
  mentionDoc: "Doc",
  mentionProject: "Project",
  mentionTask: "Task",
  mentionNone: "Nothing matches.",
  mentionLoading: "Looking for what matches",
  sees: (provider: string, team: boolean) =>
    `${provider} gets this chat and what the assistant reads in the Studio, with ${team ? "the key of your team" : "your own key"}.`,
  modelNeeded: "Choose a model first. It writes the answers.",
  tooLong: (max: number) => `Keep your message under ${max.toLocaleString("en-US")} characters.`,

  you: "You",
  thread: "Chat",
  working: "Working on it",
  finished: "The answer is finished.",
  waiting: "Changes wait for your decision.",
  stopped: "Stopped here.",
  goOn: "Go on",
  tryAgain: "Try again",
  notFinished: "The assistant has not finished.",
  elsewhere: "The assistant is answering in another window.",
  brokeOff: "The connection broke before the answer was finished.",
  noNetwork: "Could not reach the Studio. Check your connection and try again.",
  loading: "Loading the chat",
  copy: "Copy answer",
  copied: "Copied",
  copyFailed: "The browser did not allow copying.",
  queued: "Sent when this answer is finished",
  queuedAfter: "Sent after your decision",
  unqueue: (text: string) => `Do not send: ${text}`,
  times: (step: string, n: number) => (n > 1 ? `${step} (${n} times)` : step),

  changes: (n: number) => (n === 1 ? "1 change to approve" : `${n} changes to approve`),
  changesDone: (n: number) => (n === 1 ? "1 change" : `${n} changes`),
  changeLabel: (n: number, of: number) => `Change ${n} of ${of}`,
  nothingYet: "Nothing is changed until you apply it.",
  apply: "Apply",
  applyAll: "Apply all",
  applying: "Applying",
  discard: "Discard",
  discardAll: "Discard all",
  review: "Start review",
  showOriginal: "Show original",
  hideOriginal: "Hide original",
  original: "Original",
  emptyValue: "Empty",
  public: "The public can see the result.",
  destructive: "This is hard to undo.",
  access: "This changes who can use the Studio, or what they can do in it.",
  status: {
    waiting: "Waiting for you",
    running: "Being applied",
    done: "Applied",
    failed: "Not applied",
    discarded: "Discarded",
  },
  openItem: "Open",
  reloadPage: "Reload this page to see it",
  decisionFailed: "Your decision did not reach the Studio. Nothing more was changed. Try again.",

  search: "Search your chats",
  noChats: "You have no earlier chats. They stay here for 90 days after the last message.",
  noMatch: "No chat has these words.",
  kept: "Chats are deleted 90 days after the last message. Only you can see them.",
  chatMenu: (title: string) => `Options for ${title}`,
  rename: "Rename",
  renameTitle: "Rename chat",
  nameLabel: "Name",
  save: "Save name",
  delete: "Delete",
  deleteTitle: "Delete this chat?",
  deleteBody: (title: string) =>
    `"${title}" is deleted for good. What the assistant changed in the Studio stays as it is.`,
  deleteConfirm: "Delete chat",
  cancel: "Cancel",
  listFailed: "Your chats could not be loaded.",

  noKeyTitle: "Connect an AI provider first",
  noKeyBody:
    "The assistant looks things up and prepares changes in the Studio for you. It needs a key for the AI provider you choose, which you can share with your team. Nothing is sent until one is connected.",
  askTitle: "No AI provider is connected yet",
  askBody:
    "The assistant looks things up and prepares changes in the Studio for you. Ask an Owner to connect an AI provider for the team. You do not need a key of your own.",
  noKeyAction: "Open Settings",
} as const;

export type Suggestion = {
  label: string;
  /** What is sent. Ends with a space when the person still has to add something: then it is only typed in. */
  text: string;
};

const ANYWHERE: { needs?: string; suggestion: Suggestion }[] = [
  { suggestion: { label: "What needs my attention?", text: "What needs my attention?" } },
  {
    needs: "/calendar",
    suggestion: { label: "What goes out this week?", text: "What goes out this week, and when?" },
  },
  { needs: "/posts", suggestion: { label: "Write a blog post about...", text: "Write a blog post about " } },
  {
    needs: "/plan",
    suggestion: {
      label: "Suggest three new ideas",
      text: "Look at my last posts and suggest three new ideas for the content plan.",
    },
  },
];
const ON_POST: Suggestion[] = [
  {
    label: "Improve the SEO of this post",
    text: "Improve the SEO title, the description and the focus keyword of this post.",
  },
  { label: "Correct spelling and grammar", text: "Correct the spelling and grammar of this post." },
  { label: "Write a social post about it", text: "Write a social post about this blog post." },
  { label: "Change this post so that...", text: "Change this post so that " },
];

const ON_DOC: Suggestion[] = [
  { label: "Sum up this doc", text: "Sum up this doc in a few sentences." },
  { label: "Write a blog post from this doc", text: "Write a blog post draft from this doc." },
  { label: "Add to this doc...", text: "Add to the end of this doc: " },
];

/** What to offer in an empty chat: about the open post or doc, or about the Studio pages this person sees. */
export const suggestionsFor = (path: string, visibleHrefs: readonly string[]): Suggestion[] =>
  /^\/posts\/[0-9a-f-]{36}/.test(path)
    ? ON_POST
    : /^\/docs\/[0-9a-f-]{36}/.test(path)
      ? ON_DOC
      : ANYWHERE.filter((s) => !s.needs || visibleHrefs.includes(s.needs)).map((s) => s.suggestion);
