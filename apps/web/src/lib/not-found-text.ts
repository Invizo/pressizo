/**
 * Words for addresses that lead nowhere. A post or draft reads the same whether it is gone or belongs to an app the
 * member may not open, so the page never tells that something exists.
 */
export const notFoundText = {
  page: {
    title: "Page not found",
    body: "Nothing in the Studio has this address. Check it for a typing error, or go to a page from the menu.",
    signedOut:
      "Nothing in the Studio has this address. Check it for a typing error, or sign in and go to a page from the menu.",
  },
  post: {
    title: "Post not found",
    body: "You have no post with this address. It was deleted, or it belongs to an app you do not have access to.",
  },
  draft: {
    title: "Draft not found",
    body: "You have no social post with this address. It was deleted, or it belongs to an app you do not have access to.",
  },
  toHome: "Go to Home",
  toPosts: "Go to Posts",
  toSocialPosts: "Go to Social posts",
  signIn: "Sign in",
} as const;
