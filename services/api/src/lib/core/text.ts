// TEXT CHECKS
// Control characters such as the null byte or escape have no place in names, titles, descriptions or reasons. They can
// break logs, exports and the programs that read the text later. Tab, line feed and carriage return stay allowed,
// because a description may have lines.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const hasControlChars = (text: string): boolean => CONTROL.test(text);

export const CONTROL_CHARS_MESSAGE = "must not contain control characters";
