/** How many words a text has. A word has a letter or a digit: neither a dash nor a mark of the syntax is one. */
export const countWords = (text: string) => text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length;
