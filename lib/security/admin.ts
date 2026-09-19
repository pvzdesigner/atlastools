import { currentUser } from "@clerk/nextjs/server";

const DEFAULT_REVIEW_ADMIN = "paulovictorsilvaoli7@gmail.com";

export async function isReviewModerator() {
  const user = await currentUser();
  if (!user) return false;
  const allowed = (process.env.ATLAS_REVIEW_ADMIN_EMAIL || DEFAULT_REVIEW_ADMIN).trim().toLowerCase();
  return user.emailAddresses.some((item) => item.emailAddress.trim().toLowerCase() === allowed);
}
