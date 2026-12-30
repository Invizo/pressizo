/** Whose key a text is written with. */
const keyOf = (team: boolean) => (team ? "the key of your team" : "your own key");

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
  goesTo: (provider: string, team: boolean) =>
    `Send passes this chat to ${provider} with ${keyOf(team)}. No other post, member or credential is included.`,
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
  teamModelNeeded:
    "No model has been chosen for the team yet. Ask the person who connected the AI provider to choose one.",
  teamModel: "chosen for the team",
  modelSearch: "Search or type a model id",
  modelsLoading: "Loading the models",
  modelsNone: "No model matches.",
  useTyped: (id: string) => `Use ${id}`,
  modelNotSaved: (reason: string) => `The model was not changed. ${reason}`,
  manageKeys: "Add or change keys in Settings",

  notConnectedHeading: "Connect an AI provider first",
  notConnectedBody:
    "AI writing help needs a key for the AI provider you choose. You can share it with your team. Nothing is sent until one is connected.",
  notConnectedAction: "Open Settings",
  askHeading: "No AI provider is connected yet",
  askBody:
    "Ask an Owner to connect one for the team on the Settings page. After that you can write with it here, without a key of your own.",

  // Settings: connect panel
  settingsHeading: "AI writing help",
  settingsIntro:
    "Connect a key from one of these providers to draft, rewrite and shorten text in the composer and the blog editor, and to ask the assistant. Share it, and the team writes with it too. Each key is stored encrypted, and nobody can read it, Owners included. Text is sent only when somebody presses Send. To answer, the assistant also sends what it reads in the Studio. Autopilot in the Content plan, once it is switched on, writes planned ideas by itself.",
  teamIntro:
    "Your team is connected to an AI provider, so you can draft, rewrite and shorten text and ask the assistant without a key of your own. Text is sent only when you press Send. To answer you, the assistant also sends what it reads in the Studio.",
  teamUses: (name: string, model: string | null, by: string) =>
    model
      ? `You write with ${name} and the model ${model}. ${by} connected it for the team.`
      : `${by} connected ${name} for the team, but has not chosen a model yet. Ask them to choose one in the model menu of the writing help.`,
  teamInstead: (name: string, by: string) =>
    `You write with ${name}, which ${by} connected for the team. If you connect a key here, you write with that one instead.`,
  keptIntro:
    "Your role does not connect AI providers. The key you connected before is still yours, and only you can remove it.",
  keptThenTeam: "Without it you write with the provider of your team, when one is connected.",
  shareLabel: "Share with the team",
  shareHelp:
    "Everybody whose role has AI writing help writes with this key and with the model you chose. Your account there pays for it. Nobody can read the key.",
  sharedToast: (name: string) => `Your team can write with your ${name} key now.`,
  unsharedToast: (name: string) => `Your ${name} key is only yours again.`,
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
  noModelShared: "Until then your team cannot write with this key.",
} as const;

/** Settings: the model that makes cover pictures. */
export const aiPictureModelText = {
  modelHeading: "Picture model for covers",
  modelIntro:
    "Makes the cover pictures in the blog editor, for everyone who writes with that provider. Each picture is charged to the account the key belongs to. Pick a model that needs less than 90 seconds for a picture: the Studio does not wait longer.",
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
  intro: (provider: string, team: boolean) =>
    `Only the text below leaves the Studio, to ${provider} with ${keyOf(team)}. The account there is charged for each picture.`,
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
  notConnected: (names: string[], mayConnect: boolean) =>
    `Covers can be made with ${names.join(" or ")}. ${mayConnect ? "Connect a key for one of them on the Settings page first." : "Ask an Owner to connect one of them for the team."}`,
  noModel: (provider: string) =>
    `No picture model has been chosen for ${provider} yet. An Owner picks one on the Settings page.`,
} as const;
