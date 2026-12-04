// Stand-in for "next/cache" (shared/rules.js): the phone has no server pages to renew.
export const revalidatePath = (): void => {};
export const revalidateTag = (): void => {};
export const unstable_cache = <T>(read: T): T => read;
