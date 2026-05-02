# Jira ticket linkifier for NuGerrit

Userscript that turns Jira issue keys in **NuGerrit** change commit messages into links to Nutanix Jira.

## What it does

- **Where it runs:** `https://nugerrit.ntnxdpro.com` (any path, including change URLs such as `/c/project/+/12345`).
- **Where it linkifies:** Only inside PolyGerrit’s **commit message** block (`#commitMessage`). It does not rewrite arbitrary text across the whole UI.
- **Pattern:** `\b[A-Z]{2,}-\d+\b` (for example `ENG-12345`, `FOO-1`).
- **Link target:** `https://jira.nutanix.com/browse/<KEY>` (opens in a new tab).

The script walks the DOM including **open shadow roots** (PolyGerrit uses them heavily) and skips text inside existing links, scripts, styles, inputs, and `<code>` so inline or fenced code is not altered.

## Prerequisites

- **Microsoft Edge** (or another Chromium browser) with a userscript manager:
  - [Tampermonkey for Edge](https://microsoftedge.microsoft.com/addons/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo), or
  - [Violentmonkey](https://violentmonkey.github.io/) (same metadata format).

“Greasemonkey” in the Firefox sense is different; on Edge, Tampermonkey or Violentmonkey is the usual choice.

## Installation

1. Install **Tampermonkey** (or Violentmonkey) from your browser’s extension store.
2. Open Tampermonkey’s dashboard (**Dashboard** from the extension menu).
3. Click **Create a new script** (or **+**).
4. Delete the template contents, then open [`jira-nugerrit-linkify.user.js`](jira-nugerrit-linkify.user.js) in this repo, copy **everything**, paste into the editor, and **Save** (Ctrl+S).
5. Confirm the script is **enabled** (toggle on in the dashboard).
6. Open a NuGerrit change page, for example  
   `https://nugerrit.ntnxdpro.com/c/<project>/+/<change-id>`  
   and refresh. The Tampermonkey icon should show **1** (or similar) active script for that tab.

### Optional: install from a local file URL

If you serve or open the raw `.user.js` file, some managers offer a one-click install. Saving via the dashboard is the most reliable method on corporate machines.

## Verifying it works

1. Open a change whose **commit message** (description block under the subject) contains a key like `ABC-1234`.
2. That substring should become a clickable link to  
   `https://jira.nutanix.com/browse/ABC-1234`.
3. Keys that already sit inside a normal hyperlink, or inside `<code>`, should stay unchanged.

## Updating

When this repo changes, open the script in Tampermonkey, replace the file body from the latest `jira-nugerrit-linkify.user.js`, bump the `@version` line if you maintain a fork, and save.

## Troubleshooting

| Issue | What to check |
|--------|----------------|
| Tampermonkey says the script **did not run** on the tab | URL must be `https://nugerrit.ntnxdpro.com…`. The script uses a regex `@include` so **deep paths** (e.g. `/c/.../+/...`) match. If your host differs (typo, `www`, `http`), edit the `@include` line in the script header to match your real origin. |
| Script runs but **no links** in the message | The message must appear in PolyGerrit’s `#commitMessage` area. Very old or customized Gerrit UIs might use different markup; you would need to adjust the script’s `findCommitMessageRoots()` logic. |
| **Closed** shadow DOM | Scripts cannot read or modify closed shadow trees; stock PolyGerrit uses open shadows. |

## File in this repo

| File | Purpose |
|------|--------|
| [`jira-nugerrit-linkify.user.js`](jira-nugerrit-linkify.user.js) | The userscript source (metadata + implementation). |

## Disclaimer

This is an unofficial helper for your browser only. It does not call Jira or Gerrit APIs; it only changes how text is rendered locally. Use it in line with your organization’s policies for browser extensions and NuGerrit access.
