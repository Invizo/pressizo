import { blogFileName } from "@studio/core/media/names";
import { imageUrl, type SiteView } from "@studio/core/site/profile";

type Site = Pick<SiteView, "imageUrl"> | null;
type Image = { id: string; fileName: string; mimeType: string };

/** How a post refers to a library image: the address the site serves it from. The checks look for the same one. */
export const imageAddress = (site: Site, app: string, m: Image): string =>
  site ? imageUrl(site, app, blogFileName(m)) : blogFileName(m);

/** Address in a post -> where the Studio can show it, for the preview. */
export const previewMap = (site: Site, app: string, images: (Image & { fileUrl: string })[]) =>
  Object.fromEntries(images.map((m) => [imageAddress(site, app, m), m.fileUrl]));
