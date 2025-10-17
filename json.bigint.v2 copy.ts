// Credit to Ivan Korolenko
// Code adopted from https://github.com/Ivan-Korolenko/json-with-bigint

/*
  Function to serialize data to JSON string
  Converts BigInt values to custom format (strings with digits and "n" at the end) and then converts them to proper big integers in JSON string
*/

/**
 * Serialize a value to JSON
 * @param value A JavaScript value, usually an object or array, to be converted.
 * @param replacer A function that transforms the results.
 * @param space Adds indentation, white space, and line break characters to the return-value JSON text to make it easier to read.
 * @returns JSON string
 */
export const toJson = (
    data: unknown,
    replacer?: (this: unknown, key: string, value: unknown) => unknown,
    space?: string | number
): string => {
    if (typeof data === "bigint") {
        return data.toString();
    }
    if (typeof data !== "object") {
        return JSON.stringify(data, replacer, space);
    }

    // eslint-disable-next-line no-useless-escape
    const bigInts = /([\[:])?"(-?\d+)n"([,\}\]])/g;
    const preliminaryJSON = JSON.stringify(
        data,
        (key, value) =>
            typeof value === "bigint"
                ? value.toString() + "n"
                : typeof replacer === "undefined"
                  ? value
                  : replacer(key, value),
        space
    );
    const finalJSON = preliminaryJSON.replace(bigInts, "$1$2$3");

    return finalJSON;
};

/*
  Function to parse JSON
  If JSON has values presented in a lib's custom format (strings with digits and "n" character at the end), we just parse them to BigInt values (for backward compatibility with previous versions of the lib)
  If JSON has values greater than Number.MAX_SAFE_INTEGER, we convert those values to our custom format, then parse them to BigInt values.
  Other types of values are not affected and parsed as native JSON.parse() would parse them.

  Big numbers are found and marked using a Regular Expression with these conditions:

    1. Before the match there is no . and one of the following is present:
      1.1 ":
      1.2 ":[
      1.3 ":[anyNumberOf(anyCharacters)
      1.4 , with no ":"anyNumberOf(anyCharacters) before it
    All " required in the rule are not escaped. All whitespace and newline characters outside of string values are ignored.

    2. The match itself has more than 16 digits OR (16 digits and any digit of the number is greater than that of the Number.MAX_SAFE_INTEGER). And it may have a - sign at the start.

    3. After the match one of the following is present:
      3.1 , without anyNumberOf(anyCharacters) "} or anyNumberOf(anyCharacters) "] after it
      3.2 } without " after it
      3.3 ] without " after it
    All whitespace and newline characters outside of string values are ignored.
*/

/**
 * Parse JSON string to object, array, or other type
 * @param text A valid JSON string.
 * @param reviver A function that transforms the results. This function is called for each member of the object. If a member contains nested objects, the nested objects are transformed before the parent object is.
 * @returns Parsed object, array, or other type
 */

export function fromJson<T = unknown>(
    json: string,
    reviver?: (this: any, key: string, value: unknown) => unknown
): T {
    // Single-pass scan: wrap large integer tokens (outside of strings) as "<digits>n"
    // to preserve precision via a BigInt-aware reviver. Avoids O(n^2) concatenation
    // and costly Number() parsing by using lexicographic comparison against MAX_SAFE.
    const THRESH = "9007199254740991"; // Number.MAX_SAFE_INTEGER as string
    const THRESH_LEN = THRESH.length;
    const THRESH_CODES = [
        0x39,0x30,0x30,0x37,0x31,0x39,0x39,0x32,0x35,0x34,0x37,0x34,0x30,0x39,0x39,0x31
    ];
    const n = json.length;

    let inString = false;
    let escaped = false;
    let result = "";
    let lastCopied = 0;
    let hasChanges = false;

    // Helpers
    const isWS = (cc: number) => cc === 0x20 || cc === 0x0a || cc === 0x0d || cc === 0x09; // space,\n,\r,\t
    const isDigit = (cc: number) => cc >= 0x30 && cc <= 0x39; // '0'-'9'
    const isBoundaryBeforeValue = (i: number) => {
        if (i === 0) return true;
        let k = i - 1;
        while (k >= 0 && isWS(json.charCodeAt(k))) k--;
        if (k < 0) return true;
        const p = json.charCodeAt(k);
        // Valid value can start after: ':', ',', '[', '{'
        return p === 0x3a /* : */ || p === 0x2c /* , */ || p === 0x5b /* [ */ || p === 0x7b /* { */;
    };

    for (let i = 0; i < n; i++) {
        const c = json.charCodeAt(i);
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (c === 0x5c /* \\ */) {
                escaped = true;
            } else if (c === 0x22 /* '"' */) {
                inString = false;
            }
            continue;
        }

        if (c === 0x22 /* '"' */) {
            inString = true;
            escaped = false;
            continue;
        }

        // Try to detect a number start
        if (c === 0x2d /* '-' */ || isDigit(c)) {
            if (!isBoundaryBeforeValue(i)) {
                continue; // likely part of exponent or invalid start; let JSON.parse decide later
            }

            let j = i;
            if (json.charCodeAt(j) === 0x2d /* '-' */) {
                j++;
            }
            if (j >= n) continue;

            // Integer part
            const intStart = j;
            const first = json.charCodeAt(j);
            if (first === 0x30 /* '0' */) {
                j++; // single 0
            } else if (isDigit(first)) {
                j++;
                while (j < n && isDigit(json.charCodeAt(j))) j++;
            } else {
                // Not a valid number; skip
                continue;
            }
            const intEnd = j;

            // Fraction part
            let hasFrac = false;
            if (j < n && json.charCodeAt(j) === 0x2e /* '.' */) {
                hasFrac = true;
                j++;
                if (j >= n || !isDigit(json.charCodeAt(j))) {
                    // Invalid, but let JSON.parse handle; do not transform
                } else {
                    while (j < n && isDigit(json.charCodeAt(j))) j++;
                }
            }

            // Exponent part
            let hasExp = false;
            if (j < n) {
                const ec = json.charCodeAt(j);
                if (ec === 0x65 /* 'e' */ || ec === 0x45 /* 'E' */) {
                    hasExp = true;
                    j++;
                    if (j < n) {
                        const sc = json.charCodeAt(j);
                        if (sc === 0x2b /* + */ || sc === 0x2d /* - */) j++;
                    }
                    if (j >= n || !isDigit(json.charCodeAt(j))) {
                        // Invalid exponent; let JSON.parse handle; do not transform
                    } else {
                        while (j < n && isDigit(json.charCodeAt(j))) j++;
                    }
                }
            }

            // If it's a pure integer (no frac/exp), decide whether to wrap
            if (!hasFrac && !hasExp) {
                const len = intEnd - intStart;
                let shouldWrap = false;
                if (len > THRESH_LEN) {
                    shouldWrap = true;
                } else if (len === THRESH_LEN) {
                    // Lexicographically compare without allocating a substring
                    let gt = false;
                    for (let k = 0; k < len; k++) {
                        const d = json.charCodeAt(intStart + k);
                        const t = THRESH_CODES[k];
                        if (d !== t) { gt = d > t; break; }
                    }
                    if (gt) shouldWrap = true;
                }
                if (shouldWrap) {
                    // Build output inline: copy unchanged portion, then wrap the number
                    hasChanges = true;
                    result += json.slice(lastCopied, i);
                    result += '"';
                    result += json.slice(i, j);
                    result += 'n"';
                    lastCopied = j;
                }
            }

            // Skip past the number token
            i = j - 1;
            continue;
        }
    }

    // Finalize the output
    const rewritten = hasChanges ? result + json.slice(lastCopied) : json;

    // Now parse with reviver for 'n'-suffixed strings
    return JSON.parse(rewritten, function(this: any, key, value) {
        if (typeof value === 'string') {
            const s = value;
            const m = s.length;
            if (m >= 2 && s.charCodeAt(m - 1) === 0x6e /* 'n' */) {
                let start = 0;
                if (s.charCodeAt(0) === 0x2d /* '-' */) start = 1;
                if (start < m - 1) {
                    let ok = true;
                    for (let p = start; p < m - 1; p++) {
                        const cc = s.charCodeAt(p);
                        if (cc < 0x30 || cc > 0x39) { ok = false; break; }
                    }
                    if (ok) return BigInt(s.slice(0, -1));
                }
            }
        }
        return typeof reviver === 'function' ? reviver.call(this, key, value) : value;
    });
}

