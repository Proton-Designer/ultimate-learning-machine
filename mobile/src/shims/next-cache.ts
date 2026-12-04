// Stand-in for "next/cache" (shared/rules.js): the phone screens read again when they are shown, so there is nothing to renew.
export const revalidatePath = (_path?: string, _type?: string): void => {};
export const revalidateTag = (_tag?: string, _profile?: string): void => {};
export const unstable_cache = <T>(read: T): T => read;
