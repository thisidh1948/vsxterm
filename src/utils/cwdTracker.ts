import type { CwdSource } from "../store/useTerminalCwdStore";

const ESC = "\x1b";
const MAX_PENDING_ESC = 2048;

// Common prompt shapes anchored to the start of the last line (allowing optional venv prefix):
//   user@host:~/projects$  |  user@host:/var/log#  |  (venv) user@host:/app$
//   [user@host /etc/nginx]#
//   ~/dir$  |  /var/log>
const PROMPT_PATTERNS: RegExp[] = [
  /^(?:\([^)]+\)\s+)?[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+:(~(?:\/[^$#%\r\n]*?)?|\/[^$#%\r\n]*?)\s*[$#%][ \t]*$/,
  /^(?:\([^)]+\)\s+)?\[[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\s+(~(?:\/[^\]$#%\r\n]*?)?|\/[^\]$#%\r\n]*?)\]\s*[$#%][ \t]*$/,
  /^(?:\([^)]+\)\s+)?(~(?:\/[^>$#%\r\n]*?)?|\/[^>$#%\r\n]*?)[>$#%][ \t]*$/,
];

function parseOsc7Payload(body: string): string | null {
  // Expected: "7;file://hostname/percent-encoded-path"
  if (!body.startsWith("7;")) return null;
  const uri = body.slice(2).trim();
  if (!uri.startsWith("file://")) return null;

  const afterScheme = uri.slice("file://".length);
  const slashIdx = afterScheme.indexOf("/");
  if (slashIdx === -1) return null;

  const encodedPath = afterScheme.slice(slashIdx);
  try {
    const decoded = decodeURIComponent(encodedPath);
    return decoded.startsWith("/") ? decoded : null;
  } catch {
    return encodedPath.startsWith("/") ? encodedPath : null;
  }
}

function detectPromptCwd(plainText: string): string | null {
  const lines = plainText.split(/\r?\n/);
  // Inspect only the final non-empty line in the chunk (where an active prompt sits)
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.trim()) continue;
    // Handle carriage-return prompt redraws (keep text after last bare '\r')
    const lastCr = line.lastIndexOf("\r");
    const candidate = lastCr >= 0 ? line.slice(lastCr + 1) : line;

    for (const re of PROMPT_PATTERNS) {
      const m = candidate.match(re);
      if (m?.[1]) {
        const path = m[1].trim();
        if (path && (path === "~" || path.startsWith("~/") || path.startsWith("/"))) {
          return path;
        }
      }
    }
    break;
  }
  return null;
}

export interface CwdTracker {
  process: (chunk: string, externalAltScreen?: boolean) => void;
}

export function createCwdTracker(
  onCwd: (path: string, source: CwdSource) => void
): CwdTracker {
  let pendingEsc = "";
  let inAltScreen = false;
  let osc7Seen = false;

  return {
    process(chunk: string, externalAltScreen = false) {
      if (!chunk) return;
      const data = pendingEsc + chunk;
      pendingEsc = "";

      let plain = "";
      let i = 0;

      while (i < data.length) {
        if (data[i] === ESC) {
          if (i + 1 >= data.length) {
            pendingEsc = data.slice(i);
            break;
          }
          const next = data[i + 1];

          // CSI sequence: track alt screen toggle and strip from plain text
          if (next === "[") {
            let end = i + 2;
            while (end < data.length) {
              const code = data.charCodeAt(end);
              if (code >= 0x40 && code <= 0x7e) break;
              end++;
            }
            if (end >= data.length) {
              pendingEsc = data.slice(i);
              break;
            }
            const finalByte = data[end];
            const body = data.slice(i + 2, end);
            if ((finalByte === "h" || finalByte === "l") && body.startsWith("?")) {
              const flags = body.slice(1).split(";");
              if (flags.includes("1049") || flags.includes("1047") || flags.includes("47")) {
                inAltScreen = finalByte === "h";
              }
            }
            i = end + 1;
            continue;
          }

          // OSC sequence: capture OSC 7 CWD notifications
          if (next === "]") {
            let end = i + 2;
            let bodyEnd = -1;
            let seqEnd = -1;
            while (end < data.length) {
              if (data[end] === "\x07") {
                bodyEnd = end;
                seqEnd = end + 1;
                break;
              }
              if (data[end] === ESC && data[end + 1] === "\\") {
                bodyEnd = end;
                seqEnd = end + 2;
                break;
              }
              if (data[end] === ESC && end + 1 >= data.length) break;
              end++;
            }
            if (seqEnd === -1) {
              pendingEsc = data.slice(i);
              break;
            }
            const oscPath = parseOsc7Payload(data.slice(i + 2, bodyEnd));
            if (oscPath) {
              osc7Seen = true;
              onCwd(oscPath, "osc7");
            }
            i = seqEnd;
            continue;
          }

          // DCS / APC / PM / SOS
          if (next === "P" || next === "_" || next === "^" || next === "X") {
            let end = i + 2;
            let found = false;
            while (end < data.length) {
              if (data[end] === ESC && data[end + 1] === "\\") {
                i = end + 2;
                found = true;
                break;
              }
              if (data[end] === ESC && end + 1 >= data.length) break;
              end++;
            }
            if (!found) {
              pendingEsc = data.slice(i);
              break;
            }
            continue;
          }

          // 3-byte charset / line sequences
          if (next === "(" || next === ")" || next === "*" || next === "+" || next === "#") {
            if (i + 2 >= data.length) {
              pendingEsc = data.slice(i);
              break;
            }
            i += 3;
            continue;
          }

          i += 2;
          continue;
        }

        const nextEsc = data.indexOf(ESC, i);
        plain += nextEsc === -1 ? data.slice(i) : data.slice(i, nextEsc);
        i = nextEsc === -1 ? data.length : nextEsc;
      }

      if (pendingEsc.length > MAX_PENDING_ESC) {
        pendingEsc = "";
      }

      if (!osc7Seen && !inAltScreen && !externalAltScreen && plain.length > 2) {
        const promptPath = detectPromptCwd(plain);
        if (promptPath) {
          onCwd(promptPath, "prompt");
        }
      }
    },
  };
}