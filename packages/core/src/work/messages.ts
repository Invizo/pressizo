import { STATE_LIMITS } from "./states";

export const WORK_LIMITS = {
  name: 200,
  note: 20_000,
  comment: 4_000,
  part: 200,
  files: 50,
  hours: 1_000,
} as const;

export const WORK_MESSAGES = {
  projectNotFound: "That project does not exist, or it belongs to an app you do not work on.",
  taskNotFound: "That task does not exist any more, or it belongs to an app you do not work on.",
  forbidden: "Your role does not allow this.",
  wholeTeam:
    "This project is for the whole team, and your role works on some apps only. Somebody who works on all apps can change it.",
  archived: "This project is archived. Bring it back first, then add the task.",
  projectName: "Give the project a name.",
  taskName: "Give the task a name.",
  partName: "Write what this part is.",
  nameLong: `Keep a name under ${WORK_LIMITS.name} characters.`,
  noteLong: "Keep the text of a task under 20,000 characters. A doc has room for more.",
  appNotFound: "That app does not exist, or you do not work on it.",
  stateName: "Give each state a name.",
  stateNameLong: `Keep the name of a state under ${STATE_LIMITS.name} characters.`,
  stateTwice: (name: string) => `Two states are called "${name}". Give one of them another name.`,
  stateCount: `A project has between ${STATE_LIMITS.least} and ${STATE_LIMITS.most} states.`,
  stateUnknown: "These states were changed since they were read. Read the project again.",
  doneLast: "The last state is always the one for what is done. It can be renamed and not removed.",
  stateGone: "That state does not exist any more. Read the project again and choose another one.",
  projectChanged: "Somebody changed this project since you opened it, so nothing was overwritten.",
  taskChanged: "Somebody changed this task since you opened it, so nothing was overwritten.",
  personOut: "This person cannot open the tasks of this project. Choose somebody else.",
  dayBad: "Choose a real day.",
  startLate: "The start is after the day it is due.",
  priorityBad: "The priority is urgent, high, low or none.",
  hoursBad: `Plan between 0 and ${WORK_LIMITS.hours} hours.`,
  repeatBad: "A task comes again every 1 to 365 days, weeks or months.",
  repeatNeedsDay: "A task that comes again needs the day it is due. The next one is counted from it.",
  waitsGone: "The task it should wait for is not in this project any more.",
  waitsSelf: "A task cannot wait for itself.",
  circle: (names: readonly string[]) =>
    `They would wait for each other: ${names.map((n) => `"${n}"`).join(" waits for ")}.`,
  filesBad: "One of these files does not exist any more, or you may not use it.",
  filesMany: `A task holds ${WORK_LIMITS.files} files.`,
  partGone: "That part does not exist any more.",
  partsMany: `A task has at most ${WORK_LIMITS.part} parts.`,
  tooLong: "This is too long to be saved, so nothing was changed.",
  commentNeeded: "Write something first.",
  commentLong: "Keep a comment under 4,000 characters.",
  commentGone: "That comment does not exist any more, or somebody else wrote it.",
  notDeleted: "That task was not deleted, or it is gone for good.",
} as const;

export type WorkFailure = { ok: false; status: number; code: string; message: string };
export const fail = (status: number, code: string, message: string): WorkFailure => ({
  ok: false,
  status,
  code,
  message,
});
export const projectNotFound = () => fail(404, "not_found", WORK_MESSAGES.projectNotFound);
export const taskNotFound = () => fail(404, "not_found", WORK_MESSAGES.taskNotFound);
export const workForbidden = () => fail(403, "forbidden", WORK_MESSAGES.forbidden);
