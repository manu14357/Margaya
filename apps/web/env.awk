# BusyBox/POSIX awk only: the standalone nginx image has no Node.js runtime.
function json(value,    result, i, ch) {
    result = "\""
    for (i = 1; i <= length(value); i++) {
        ch = substr(value, i, 1)
        if (ch in escape) result = result escape[ch]
        else result = result ch
    }
    return result "\""
}

# A bare origin in lower case, or "" for anything else. Only letters, digits,
# dots, dashes and a port get through, so the result can't carry page policy or
# nginx syntax, a wildcard or a path. http is for a page on this computer only.
function frame_origin(value,    host, port, scheme) {
    value = tolower(value)
    sub(/\/$/, "", value)
    if (substr(value, 1, 8) == "https://") scheme = "https://"
    else if (substr(value, 1, 7) == "http://") scheme = "http://"
    else return ""
    host = substr(value, length(scheme) + 1)
    port = ""
    if (index(host, ":")) {
        port = substr(host, index(host, ":") + 1)
        host = substr(host, 1, index(host, ":") - 1)
        if (port !~ /^[0-9]+$/ || length(port) > 5 || port + 0 < 1 || port + 0 > 65535) return ""
        port = ":" port
    }
    if (length(host) > 253 || host !~ /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/ || index(host, "..")) return ""
    if (scheme == "http://" && host != "localhost" && host != "127.0.0.1") return ""
    return scheme host port
}

BEGIN {
    if (mode == "frames") {
        # One line for the nginx map of the same name. nginx reads words of
        # under 4096 characters, so what does not fit is left out.
        line = ""
        count = split(ENVIRON["MARGAYA_EXTENSION_ORIGINS"], entries, /[ \t\r\n,]+/)
        for (i = 1; i <= count; i++) {
            if (entries[i] == "") continue
            number++
            origin = frame_origin(entries[i])
            if (origin == "" || length(line) + length(origin) > 3000) {
                print "WARNING: entry " number " of MARGAYA_EXTENSION_ORIGINS was left out. Use https origins such as https://apps.example.com, without a path." | "cat 1>&2"
                continue
            }
            if (!(origin in listed)) line = line " " origin
            listed[origin] = 1
        }
        if (line != "") print "on \"" line "\";"
        exit
    }

    escape["\\"] = "\\\\"
    escape["\""] = "\\\""
    for (i = 1; i < 32; i++) escape[sprintf("%c", i)] = sprintf("\\u%04x", i)
    # Only these public build-time placeholders may enter browser assets.
    values["MARGAYA_API_URL"] = ENVIRON["MARGAYA_API_URL"]
    values["MARGAYA_CLIENT_URL"] = ENVIRON["MARGAYA_CLIENT_URL"]
    values["MARGAYA_TURNSTILE_SITE_KEY"] = ENVIRON["MARGAYA_TURNSTILE_SITE_KEY"]
    values["MARGAYA_PUBLIC_SITE_URL"] = ENVIRON["MARGAYA_PUBLIC_SITE_URL"]
    # A browser Sentry DSN is a public client key, not a secret.
    values["MARGAYA_SENTRY_DSN"] = ENVIRON["MARGAYA_SENTRY_DSN"]

    if (mode == "resource" || mode == "authorization" || mode == "desktop") {
        base = values["MARGAYA_API_URL"]
        if (base == "") { print "{}"; exit }
        sub(/[?#].*$/, "", base)
        sub(/\/*$/, "", base)
        sub(/\/api$/, "", base)
        if (mode == "desktop") {
            # The desktop app's discovery document: the API origin, no /api.
            print "{\"apiUrl\":" json(base) "}"
        } else if (mode == "resource") {
            print "{\"resource\":" json(base "/api/mcp") ",\"authorization_servers\":[" json(base "/api") "]}"
        } else {
            print "{\"issuer\":" json(base "/api") ",\"authorization_endpoint\":" json(base "/api/mcp/authorize") ",\"token_endpoint\":" json(base "/api/mcp/token") ",\"registration_endpoint\":" json(base "/api/mcp/register") ",\"response_types_supported\":[\"code\"],\"grant_types_supported\":[\"authorization_code\"],\"code_challenge_methods_supported\":[\"S256\"],\"token_endpoint_auth_methods_supported\":[\"none\"]}"
        }
        exit
    }
}

{
    rest = $0
    output = ""
    # Match entire quoted literals. The emitted JSON string is never scanned
    # again, so a value containing another placeholder remains literal data.
    # Vite can fold a static path suffix into the same literal (for example
    # MARGAYA_CLIENT_URL/auth/sign-in). Only accept an unescaped static path.
    while (match(rest, /["'`]MARGAYA_(API_URL|CLIENT_URL|TURNSTILE_SITE_KEY|PUBLIC_SITE_URL|SENTRY_DSN)(\/[-A-Za-z0-9_.\/]*)?["'`]/)) {
        token = substr(rest, RSTART, RLENGTH)
        key = substr(token, 2, length(token) - 2)
        suffix = ""
        slash = index(key, "/")
        if (slash) { suffix = substr(key, slash); key = substr(key, 1, slash - 1) }
        output = output substr(rest, 1, RSTART - 1)
        if (substr(token, 1, 1) == substr(token, length(token), 1)) {
            output = output json(values[key] suffix)
            replaced = 1
        }
        else output = output token
        rest = substr(rest, RSTART + RLENGTH)
    }
    print output rest
}

# env.sh tells nginx which files now carry this deployment's values. The path
# comes through ENVIRON, so awk never reads escapes in it.
END {
    if (replaced && ENVIRON["MARGAYA_ENV_MARKER"] != "") printf "" > ENVIRON["MARGAYA_ENV_MARKER"]
}
