/** Words for AI writing help: the chat, its model menu and the card on Settings. */
export const aiText = {
  appliesTo: (field: string) => `Works on ${field}.`,
  groupHeading: "AI writing help",
  draft: "Draft",
  rewrite: "Rewrite",
  shorten: "Shorten",

  close: "Close writing help",
  newChat: "New chat",
  threadLabel: "Messages",
  empty: "The answer appears here as it is written. Your text changes only when you put an answer into it.",
  textSelection: "The text you selected",
  textWhole: "The whole text, because nothing is selected",
  nothingToSend: "There is no text in this field to send. Type or select some text first.",
  askDraft: "What should the text be about?",
  askRewrite: "How should it read? (optional)",
  askShorten: "What must stay in? (optional)",
  askNext: "What should change?",
  askedRewrite: "Rewrite this text.",
  askedShorten: "Shorten this text.",
  you: "You",
  send: "Send",
  stop: "Stop",
  cancel: "Cancel",
  goesTo: (provider: string) =>
    `Send passes this chat to ${provider} with your own key. No other post, member or credential is included.`,
  enterSends: "Enter sends. Shift and Enter starts a new line.",
  sentSummary: "See exactly what is sent",
  sentInstruction: "Instruction",
  sentText: "Text",
  sentAnswer: "Answer",

  waiting: (provider: string) => `Waiting for ${provider}`,
  writing: (provider: string) => `${provider} is writing.`,
  finished: "The answer is finished.",
  stopped: "Stopped. You can still use this part.",
  stoppedEarly: "Stopped before the answer began.",
  brokeOff: "The connection broke before the answer was finished.",
  acceptSelection: "Replace the selected text",
  acceptWhole: "Replace the whole text",
  acceptInsert: "Insert at the cursor",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Not copied",
  tryAgain: "Try again",
  changedWhileOpen:
    "Your text has changed since this chat began, so the answer was not put into it. Copy the answer, or start a new chat with the text as it is now.",
  tooLong: (count: number, max: number) =>
    `This is ${count} characters, over the limit of ${max}. You can still use it and shorten it by hand.`,

  chooseModel: "Choose a model",
  modelButton: (model: string) => `Model: ${model}`,
  modelInUse: "in use",
  modelNeeded: "Choose a model to send.",
  modelSearch: "Search or type a model id",
  modelsLoading: "Loading the models",
  modelsNone: "No model matches.",
  useTyped: (id: string) => `Use ${id}`,
  modelNotSaved: (reason: string) => `The model was not changed. ${reason}`,
  manageKeys: "Add or change keys in Settings",

  notConnectedHeading: "Connect your own key first",
  notConnectedBody:
    "AI writing help uses your own key for the AI provider you choose. Nothing is sent until you connect one.",
  notConnectedAction: "Open Settings",

  // Settings: connect panel
  settingsHeading: "AI writing help",
  settingsIntro:
    "Connect your own key from one of these providers to draft, rewrite and shorten text in the composer and the blog editor, and to ask the assistant. Each key is stored encrypted for you only. Nobody else, including Owners, can read it. Text is sent only when you press Send. To answer you, the assistant also sends what it reads in the Studio. Autopilot in the Content plan, once you switch it on, writes planned ideas with your key.",
  providerLabel: "Provider",
  optionInUse: (name: string) => `${name} (in use)`,
  optionConnected: (name: string) => `${name} (connected)`,
  inUseNote: (name: string) => `Suggestions come from ${name}.`,
  use: (name: string) => `Use ${name}`,
  usingToast: (name: string) => `Suggestions now come from ${name}.`,
  statusConnected: "Connected",
  statusNotConnected: "Not connected",
  checkedAt: (when: string) => `Last checked ${when}.`,
  keyHelp: "It is checked once when you save it. After that only its last four characters are shown.",
  keyPageLink: (name: string) => `Create a key at ${name}`,
  connect: "Check and connect key",
  replace: "Check and replace key",
  remove: "Remove my key",
  checking: "Checking the key",
  connectedToast: "Connected. The key was accepted and is stored encrypted.",
  removedToast: (name: string) => `Your ${name} key is removed.`,
  removedNextToast: (name: string, next: string) =>
    `Your ${name} key is removed. Suggestions now come from ${next}.`,
  keyEmpty: "Paste your key first.",
  noNetwork: "Could not reach the Studio. Check your connection and try again.",
  keyMasked: "This is your saved key. Paste a new one to replace it.",
  keyUnreadable: "Your saved key can no longer be read. Paste it again.",
  modelNote: (model: string) =>
    `Your model is ${model}. Change it in the model menu of the writing help, in the composer or the blog editor.`,
  noModelNote:
    "You have not chosen a model yet. Choose one in the model menu of the writing help, in the composer or the blog editor.",
} as const;

/** Settings: the model that makes cover pictures. */
export const aiPictureModelText = {
  modelHeading: "Picture model for covers",
  modelIntro:
    "Makes the cover pictures in the blog editor, for everyone whose key is from that provider. Each picture is charged to that person's own account there. Pick a model that needs less than 90 seconds for a picture: the Studio does not wait longer.",
  modelProviderLabel: "Set the picture model for",
  modelLabel: "Picture model",
  modelNone: "No picture model chosen yet, so nobody can make covers with this provider.",
  modelSave: "Save picture model",
  modelClear: "Clear picture model",
  modelSaved: "Picture model saved.",
  modelCleared: "Picture model cleared.",
  modelPick: "Picture models at this provider",
  modelListLoading: "Loading the list of models",
  modelPickPlaceholder: "Choose from the list",
  modelLoadFailed: "Reload the page and try again.",
} as const;

/** "Make with AI" in the Cover image card. */
export const aiCoverText = {
  open: "Make with AI",
  title: "Make a cover with AI",
  intro: (provider: string) =>
    `Only the text below leaves the Studio, to ${provider} with your own key. Your account there is charged for each picture.`,
  wish: "What the picture should show",
  wishHelp: "Optional. For example the subject, the style or the colours. It is added to the text below.",
  wishNeeded: "The post has no title yet, so say here what the picture should show.",
  sent: "Text that will be sent",
  make: "Make picture",
  making: (provider: string) =>
    `Waiting for ${provider}. This can take up to a minute and a half. If you close this, the picture is lost.`,
  previewAlt: "The new picture, not saved yet",
  check:
    'Not saved yet. Look at it closely: AI pictures can show things that are wrong. "Use as cover" adds it to your files.',
  another: "Make another",
  back: "Change and try again",
  saving: "Adding to your files...",
  notConnected: (names: string[]) =>
    `Covers can be made with ${names.join(" or ")}. Connect your own key for one of them on the Settings page first.`,
  noModel: (provider: string) =>
    `No picture model has been chosen for ${provider} yet. An Owner picks one on the Settings page.`,
} as const;
