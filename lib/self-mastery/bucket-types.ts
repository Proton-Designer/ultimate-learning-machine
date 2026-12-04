// What the app may send to the private `books` bucket. Pure: screens import it.

/**
 * The types the real project's bucket takes (docs/SETUP.md section 6). The first database file's own list is wider, but a bucket that already
 * existed keeps its list, so anything else is refused there: never name or send another type.
 */
export const BOOKS_BUCKET_TYPES: readonly string[] = ["application/pdf", "application/epub+zip", "text/plain", "text/markdown"];

/**
 * The same file under the type the server named. The storage library sends a file under the type the file itself carries and ignores the
 * `contentType` option for it, and a browser calls a web page "text/html" and often calls .md or .epub nothing at all.
 */
export const asNamedType = (file: Blob, name: string, type: string): File => new File([file], name, { type });
