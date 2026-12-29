/** Where a task is opened: beside the others of its project. */
export const taskLink = (projectId: string, id: string) => `/tasks/projects/${projectId}?task=${id}`;
