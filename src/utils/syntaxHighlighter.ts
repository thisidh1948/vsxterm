const ESC = "\x1b";
const RESET_FG = "\x1b[39m";
const MAX_PENDING_ESC = 512;

// Single-pass ordered regex (numbered groups keep compatibility with any TS target).
// Groups:
// 1: url | 2: timestamp | 3: ipv4 | 4: uuid
// 5..9: prompt (user@host, path, $/#, optional whitespace, optional command)
// 10..11: perms lead, perms | 12: errPhrase | 13: errWord | 14: warnWord | 15: okWord
// 16..17: flag lead, flag | 18..19: path lead, path | 20: size/time unit
const HIGHLIGHT_REGEX = new RegExp(
    [
        `(https?:\\/\\/[^\\s"'<>\\)\\]]+)`,
        `(\\b\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?Z?\\b)`,
        `(\\b(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)(?::\\d{1,5})?\\b)`,
        `(\\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\b)`,
        `([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+):([^\\s$#]+)([$#])(?:([ \\t]+)([a-zA-Z0-9._-]+))?`,
        `(^|[\\s])([dlcbps-][rwxstST-]{9}[.@+]?)(?=$|[\\s])`,
        `(\\b(?:permission denied|no such file or directory|not a directory|command not found|access denied|connection refused|connection timed out|connection closed|syntax error|segmentation fault|fatal error|authentication failed|out of memory|disk full|bad address|broken pipe)\\b)`,
        `(\\b(?:error|errors|err|fatal|failed|fail|failure|critical|crit|panic|exception|traceback|denied|unauthorized|forbidden|unreachable|timeout|invalid|killed|segfault|abort|aborted|corrupt|false)\\b)`,
        `(\\b(?:warn|warning|warnings|caution|deprecated|retry|retrying|pending|waiting|stale|notice|slow)\\b)`,
        `(\\b(?:ok|okay|success|succeeded|successful|connected|active|running|enabled|ready|healthy|passed|completed|online|listening|started|allowed|done|true)\\b)`,
        `(^|[ \\t])(--?[a-zA-Z][a-zA-Z0-9-]*)(?=$|[\\s=:,])`,
        `(^|[\\s:'"(=])((?:~|\\/)(?:[A-Za-z0-9._-]+)(?:\\/[A-Za-z0-9._-]*)*)`,
        `(\\b\\d+(?:\\.\\d+)?(?:B|KB|MB|GB|TB|KiB|MiB|GiB|ms|Hz|%)\\b)`,
    ].join("|"),
    "gim"
);

function wrap(code: string, text: string): string {
    return `\x1b[${code}m${text}${RESET_FG}`;
}

function highlightPlainText(text: string): string {
    return text.replace(HIGHLIGHT_REGEX, (match: string, ...args: string[]) => {
        if (args[0]) return wrap("96", args[0]); // URL -> bright cyan
        if (args[1]) return wrap("36", args[1]); // Timestamp -> cyan
        if (args[2]) return wrap("96", args[2]); // IPv4[:port] -> bright cyan
        if (args[3]) return wrap("35", args[3]); // UUID -> magenta
        if (args[4]) {
            // Prompt user@host:path$ [cmd]
            const userHost = wrap("92", args[4]);
            const path = wrap("94", args[5]);
            const sig = args[6];
            const cmdPart = args[8] ? `${args[7] ?? ""}${wrap("96", args[8])}` : "";
            return `${userHost}:${path}${sig}${cmdPart}`;
        }
        if (args[10]) return `${args[9] ?? ""}${wrap("95", args[10])}`; // Unix perms -> bright magenta
        if (args[11]) return wrap("91", args[11]); // Error phrase -> bright red
        if (args[12]) return wrap("91", args[12]); // Error keyword -> bright red
        if (args[13]) return wrap("93", args[13]); // Warning keyword -> bright yellow
        if (args[14]) return wrap("92", args[14]); // Success/OK keyword -> bright green
        if (args[16]) return `${args[15] ?? ""}${wrap("95", args[16])}`; // CLI flag -> bright magenta
        if (args[18]) return `${args[17] ?? ""}${wrap("94", args[18])}`; // File path -> bright blue
        if (args[19]) return wrap("93", args[19]); // Size/time unit -> bright yellow
        return match;
    });
}

export interface SyntaxHighlighter {
    setEnabled: (enabled: boolean) => void;
    process: (chunk: string, externalAltScreen?: boolean) => string;
}

export function createSyntaxHighlighter(initialEnabled: boolean): SyntaxHighlighter {
    let enabled = initialEnabled;
    let inAltScreen = false;
    let fgStyled = false;
    let bgStyled = false;
    let pendingEsc = "";

    const updateStateFromCsi = (seq: string) => {
        const finalByte = seq[seq.length - 1];
        const body = seq.slice(2, -1);

        if (finalByte === "h" || finalByte === "l") {
            if (body.startsWith("?")) {
                const flags = body.slice(1).split(";");
                if (flags.includes("1049") || flags.includes("1047") || flags.includes("47")) {
                    inAltScreen = finalByte === "h";
                }
            }
            return;
        }

        if (finalByte !== "m") return;
        if (body === "") {
            fgStyled = false;
            bgStyled = false;
            return;
        }

        const parts = body.split(";");
        let idx = 0;
        while (idx < parts.length) {
            const code = parts[idx] === "" ? 0 : Number(parts[idx]);
            if (Number.isNaN(code)) {
                idx++;
                continue;
            }
            if (code === 0) {
                fgStyled = false;
                bgStyled = false;
            } else if (code === 38) {
                fgStyled = true;
                const mode = Number(parts[idx + 1]);
                idx += mode === 5 ? 2 : mode === 2 ? 4 : 0;
            } else if (code === 48) {
                bgStyled = true;
                const mode = Number(parts[idx + 1]);
                idx += mode === 5 ? 2 : mode === 2 ? 4 : 0;
            } else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) {
                fgStyled = true;
            } else if (code === 39) {
                fgStyled = false;
            } else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) {
                bgStyled = true;
            } else if (code === 49) {
                bgStyled = false;
            }
            idx++;
        }
    };

    return {
        setEnabled(next: boolean) {
            enabled = next;
        },

        process(chunk: string, externalAltScreen = false): string {
            if (!chunk) return "";

            const data = pendingEsc + chunk;
            pendingEsc = "";
            let out = "";
            let i = 0;

            while (i < data.length) {
                if (data[i] === ESC) {
                    if (i + 1 >= data.length) {
                        pendingEsc = data.slice(i);
                        break;
                    }
                    const next = data[i + 1];

                    // CSI sequence: ESC [ ... finalByte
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
                        const seq = data.slice(i, end + 1);
                        updateStateFromCsi(seq);
                        out += seq;
                        i = end + 1;
                        continue;
                    }

                    // OSC sequence: ESC ] ... (BEL or ST)
                    if (next === "]") {
                        let end = i + 2;
                        let found = false;
                        while (end < data.length) {
                            if (data[end] === "\x07") {
                                out += data.slice(i, end + 1);
                                i = end + 1;
                                found = true;
                                break;
                            }
                            if (data[end] === ESC && data[end + 1] === "\\") {
                                out += data.slice(i, end + 2);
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

                    // DCS / APC / PM / SOS: ESC (P|_|^|X) ... ST
                    if (next === "P" || next === "_" || next === "^" || next === "X") {
                        let end = i + 2;
                        let found = false;
                        while (end < data.length) {
                            if (data[end] === ESC && data[end + 1] === "\\") {
                                out += data.slice(i, end + 2);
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

                    // 3-byte charset/line sequences
                    if (next === "(" || next === ")" || next === "*" || next === "+" || next === "#") {
                        if (i + 2 >= data.length) {
                            pendingEsc = data.slice(i);
                            break;
                        }
                        out += data.slice(i, i + 3);
                        i += 3;
                        continue;
                    }

                    // Generic 2-byte ESC sequence
                    out += data.slice(i, i + 2);
                    i += 2;
                    continue;
                }

                const nextEsc = data.indexOf(ESC, i);
                const plain = nextEsc === -1 ? data.slice(i) : data.slice(i, nextEsc);
                i = nextEsc === -1 ? data.length : nextEsc;

                if (
                    enabled &&
                    !inAltScreen &&
                    !externalAltScreen &&
                    !fgStyled &&
                    !bgStyled &&
                    plain.length > 1
                ) {
                    out += highlightPlainText(plain);
                } else {
                    out += plain;
                }
            }

            if (pendingEsc.length > MAX_PENDING_ESC) {
                out += pendingEsc;
                pendingEsc = "";
            }

            return out;
        },
    };
}