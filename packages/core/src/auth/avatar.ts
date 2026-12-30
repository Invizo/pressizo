/** Side of the square a profile picture is stored as, in pixels. */
export const AVATAR_SIZE = 256;

/** Where a member's picture is in the storage. `file` is new for every picture. */
export const avatarKey = (memberId: string, file: string): string => `avatars/${memberId}/${file}.webp`;

/** Changes with every new picture and says nothing about the member. */
export const avatarFile = (key: string): string =>
  key
    .split("/")
    .at(-1)!
    .replace(/\.webp$/, "");
