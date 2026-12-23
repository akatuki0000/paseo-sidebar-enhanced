// Takes logins out of text that is shown on screen. It knows the usual spellings only; what a
// program keeps to itself cannot be told from other text.
const NAME =
  "[\\w.-]*(?:password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|credential)[\\w.-]*";
const VALUE = "(?:\"[^\"]*\"|'[^']*'|[^\\s\"'&;]+)";
// NAME=x, "name": "x"
const ASSIGNED = new RegExp("(" + NAME + "[\"']?\\s*[=:]\\s*)" + VALUE, "gi");
// --name x
const OPTION = new RegExp("(--?" + NAME + "\\s+)(?!-)" + VALUE, "gi");
export function hideSecrets(text: string) {
  return (
    text
      // scheme://user:password@host
      .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@"']*@/gi, "$1")
      // Authorization: Bearer …
      .replace(/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, "$1 ***")
      .replace(ASSIGNED, "$1***")
      .replace(OPTION, "$1***")
      // Tokens that are known by their beginning.
      .replace(
        /\b(?:gh[a-z]_|github_pat_|glpat-|sk-|xox[a-z]-)[\w-]{8,}/g,
        "***",
      )
  );
}
/** An address without its login, query and fragment. */
export function plainAddress(address: string) {
  const text = address.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text))
    // git@github.com:owner/name, or a folder.
    return text
      .replace(/^[^\s@/\\]+@(?=[^\s/\\]+:)/, "")
      .replace(/[?#].*$/, "");
  const m = /^([a-z][a-z0-9+.-]*:\/\/)(?:[^/?#]*@)?([^?#]*)/i.exec(text);
  return m ? m[1] + m[2] : "";
}
