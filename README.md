# Epix Post

A decentralized social network on [EpixNet](https://epixnet.io).

## Features

- Post feed with markdown support
- User profiles with avatar and bio
- Follow system with activity feed
- Comments and likes on posts
- xID identity integration
- Image uploads
- Merger site architecture (multi-hub)
- Maquette virtual DOM for fast rendering
- 11 language translations

## Structure

```
epix1p0stmcza0xjkvv0vnjlk0ypr7xsunt4lxkhgcm/
├── index.html
├── content.json
├── dbschema.json          # EpixPost DB (v3, merger)
├── LICENSE                # MIT
├── css/
│   └── all.css            # Stylesheet (flat theme, light/dark)
├── img/                   # Logo, favicon, default avatar
├── js/
│   ├── EpixPost.js        # Main app (extends EpixFrame)
│   ├── Shell.js           # App shell: navigation, account menu
│   ├── Onboarding.js      # First-run steps
│   ├── Post.js            # Post component
│   ├── PostCreate.js      # Composer teaser on the feed
│   ├── PostList.js        # Post feed
│   ├── PostMeta.js        # Post images
│   ├── ComposerModal.js   # Shared post composer
│   ├── User.js            # User profiles and auth
│   ├── UserList.js        # User directory
│   ├── ContentFeed.js     # Feed view
│   ├── ContentThread.js   # Post thread view
│   ├── ContentProfile.js  # Profile view
│   ├── ContentCreateProfile.js
│   ├── ContentUsers.js    # Users browse
│   ├── ContentHubs.js     # Hub management
│   ├── HubCommunityView.js # Hub filters, evidence and reviews
│   ├── ContentSettings.js # Settings
│   ├── ActivityList.js    # Activity feed
│   ├── AnonUser.js        # Anonymous user fallback
│   ├── lib/               # Maquette, EpixFrame, marked, anime, clone
│   └── utils/             # Animation, Deferred, Text, Time, Menu, etc.
└── languages/             # da, fa, fr, hu, it, nl, pt-br, sk, tr, zh, zh-tw
```

## Hub

You can join a hub using its 43-character legacy or 63-character hybrid
Xite address. New hub clones keep their full address when announced,
reviewed or moderated. Review signatures still use linked xID accounts.

- **Address:** `epix12fdtj0j77kltvdw2eqfzw392mr34r2al22mqrf`
- **Merged type:** `EpixPost`

## Signing user records

Posts, comments, replies and comment likes use `recordSign`. Each signature
binds the destination hub and the exact file inside that hub. For example,
a reply is signed for `data/users/alice.epix/comments.json` on the selected
hub. The merger prefix is used only for file operations and publication.
Edits, deletions and imports from older profiles use the same rules.

The destination hub sets the signing policy for user records. Enabling
hybrid publishing on the app or hub signs its own manifest. To require
hybrid signatures on user records, the hub owner must also
[enroll record signers](https://github.com/EpixZone/EpixNet/blob/main/docs/hybrid-publishing.md#protect-attributed-merge-records)
in the hub's `epix_record_keys` roster. Migrate existing records first.
A strict roster rejects older records without proofs and excludes unlisted signers.

Epix Post requires an ML-DSA-65 proof alongside the secp256k1 signature
when the hub has a roster or the node advertises `serverInfo.hybrid_record_signing`.
Otherwise even a hybrid-capable node can sign a record with secp256k1 alone.
Epix Post shows a one-time notice for that record. It refuses to downgrade
an existing hybrid record or retry an unscoped signature.

Hybrid proofs add roughly 7 KiB per record, including edits and deletions.
Hub owners can review the per-collection `merge_files` limits in
`data/users/content.json` when planning capacity. Changing a hub policy
requires signing and publishing the updated manifest.

### Editing on a second device

Link each device to the same xID with its own key. Keep both keys active.
Select that xID on each device and let the hub sync the original post or
comment. You do not need to copy keys between devices.

Linked edits require EpixNet nodes that advertise `serverInfo.xid_record_edits`
and a chain-backed xID directory. Each new edit signs the original record's
signature in `xid_edit_of` and keeps its post and reply identifiers. The
creator can keep editing with the original key. Older readers can show the
previous text until they upgrade.

## Database

- **File:** `merged-EpixPost/EpixPost.db`
- **Tables:** `post`, `post_like`, `comment`, `follow`, `hub_review`, `json`

## Tech Stack

- Vanilla ES6 JavaScript (no build step)
- Maquette virtual DOM
- EpixFrame WebSocket bridge
- marked.js + anime.js
- All JS wrapped in IIFEs

## License

MIT

## Hub discovery and community reviews

The Hubs page shows community information before a hub is downloaded. A review
can include a General, Mature, or Adult content rating; topic labels; an
availability observation; a problem report; and a short public note. Reviewers
can update or withdraw their own review. The current availability estimate uses
the last 30 days. **Reported unavailable** also matches older verified reports
until the reviewer updates or withdraws them. Older reports are marked with
their age, and conflicting observations are shown together.

By default, discovery hides hubs reported as Adult, unavailable, Spam,
Scam or phishing, Malware, or Abuse or exploitation. Expand **Hub Filters**
to change these filters or exclude topics. Readers can also hide
individual hubs, inspect filtered metadata, or explicitly download a filtered
hub. These preferences are local. Hiding a hub does not delete files already
downloaded or stop seeding an existing hub. Seeded hubs remain visible for
management.

After you grant data merging on a fresh setup, Epix Post downloads the first
featured hub automatically. It waits for saved preferences, the hub list, removal
policy and community reports. An existing hub selection, an already seeded hub,
a hidden or removed default, or a matching filter prevents automatic setup.
Other hubs are opt-in. Entering an address creates a preview first. You can
retry a failed or incomplete download from Hubs. Profile creation waits for
a verified, complete copy.

Reviews are stored in `data/users/<xid>/hub_reviews.json` on an already joined
hub, preferring a featured hub where the reviewer has a profile. Reading or
reporting a target hub does not download that target. Readers see reviews from
hubs they already seed; someone with no hubs has no community evidence yet.
No reports does not establish that a hub is safe or available. Reports cannot
recover content when no peer has a copy.

The client counts one latest review per canonical xID and target address across
source hubs. Each review and withdrawal carries an independent author signature
over its identity, target, fields, and timestamp. The client checks this signature
against the xID's active keys from the node's proof-verified name resolution,
along with the source certificate rules. A hub owner's signature alone cannot
impersonate a reviewer. Invalid reviews are excluded with a visible warning;
verification service failures keep new downloads gated until reports reload.
If RPC attestations briefly lag behind the node's validator pin (`HeightBeforePin`),
the client waits six seconds and requests a fresh verified proof once. Other
verification errors remain visible, and an unsuccessful retry never permits signing
or writing a review.
The policy uses reported classifications as personal filtering signals, not a
claim of community consensus or protection against coordinated identities.

The dedicated review file uses the existing signed-file format so current hub
operators do not need new merge-file permissions. Writes from one page are
serialized and withdrawals retain tombstones. Concurrent edits from different
devices still follow the node's whole-file last-writer-wins behavior. Review
writes and publication failures are surfaced; a timed-out publication may have
succeeded, so reload before retrying.

### Live updates

The feed, open threads, profiles, activity and user directory subscribe to
the local index through EpixFrame’s `watchDbQuery`. Each subscription reads
once on opening. It checks again after relevant hub events, successful local
writes, a socket reconnect or a return to the foreground. The node still
has to receive and index a peer’s record before a query can display it.

A post can gain a reply or a like while its own row stays unchanged. Epix Post
therefore reads replies and counts with each post result and displays the
complete set together. Incoming events during a read request one follow-up
read. The app shows signed content while names and avatars resolve, and
cancels obsolete subscriptions when the reader navigates or changes filters.

### Development checks

No build step or additional packages are required:

```sh
node --test tests/*.test.cjs
```

Tests cover community identity and provenance, duplicate reports, withdrawals,
expiry, write failures, account changes, download lifecycle and retries, filters,
first-run hub setup, explicit hub selection, and feed and profile behavior.

For browser regression checks, serve the repository over local HTTP:

- `tests/lightbox.html` opens and closes square, landscape, portrait and small
  images using the post renderer. Check the reported fit and scroll position,
  then tap a photo, rotate the device and try scrolling while the image is open.
- `tests/editor-layout.html` checks editor sizing, Save/Cancel behavior and
  composer layering. Add `?touch=1` to apply the stylesheet's coarse-pointer
  rules on a desktop browser, or `?preview=buttons&touch=1` to keep the editor
  open for inspection. Check both desktop and mobile viewport widths.
- `tests/navigation-history.html` uses the real router and frame message
  dispatcher with native browser history and local view fixtures. Follow its
  Back/Forward steps and check that the view, stored route and loaded state
  agree. No node or account is required.
- `tests/startup-recovery.html` recreates the real app startup inside an iframe
  while its local wrapper remains connected. Check that it reaches Ready with
  one server-info request and one language load, including when the wrapper
  sends no open notification. Its reconnect button should refresh data without
  loading the language again. No node or account is required.
- `tests/avatar-navigation.html` switches feed tabs with a test wrapper and
  fresh user cards. It should report one thumbnail request after five switches.

For the optional three-account test, use Node.js 24 and Playwright with the
corresponding browser binaries installed. Run `node tests/hub-sharing.browser.cjs`
for Chromium or `BROWSER=firefox node tests/hub-sharing.browser.cjs` for Firefox.
Set `BROWSER_PATH` to select a browser executable. Each account runs the app in
a separate browser context with its own SQLite index. The test simulates
EpixNet commands, signing, and file transfers in memory. It covers creating and
announcing a hub, discovering and joining it, and downloading by address without
joining. It checks that open desktop and phone-width views display incoming
posts and replies during scrolling while xID lookups are pending, then checks
the data again after reload. It uses no live keys or peers.

To compare navigation or startup with the original source, extract commit `b4df249` into
an `EpixPost-before` directory next to this repository, serve their parent
directory, and open the corresponding fixture with `?source=before` or
`?source=after`.

### Share files and films

Choose **Attach from Lockr** in the editor to select existing files. You
can also drop files or paste a screenshot into the draft. Choose the
destination in Lockr and review the file permissions before uploading.
When the links appear, review the draft before posting or replying.
Cancel a pending attachment to keep editing without it.

Thumbnail creation is off by default. In **Review attachments**, check
**Create thumbnails for these images and videos** for this batch only.
For a shared public file, choose **…** then **Show thumbnail** to view
the small image or video poster. Unlock private thumbnails in Lockr.

Paste a copied xID picture or Lockr file address into a post, comment
or reply. Epix Post converts the body link to `epix://` before signing.
With Data saver on, select **Show image** to load an inline xID picture.

The reader uses their own EpixNet port. Signed xID pictures load on demand
and stay pinned to the copied revision. Code examples and other URLs keep
their original text.

For other Lockr files, **Show** requests read permission for the source
Lockr. After approval, the viewer checks the manifest, catalog and selected
public file. It supports images, audio, video and PDFs. Use **Open in Lockr**
for encrypted files. Keep password links private and send the password
separately.

Paste a DeFlix film link (`epix://<address>/?Watch/<id>`) or a signed
media link from another Xite (`epix://<address>/<path>?sha512=<digest>`).
You can also paste the local URL from your browser. Choose **Show** and
approve the source Xite to start streaming. For a film link,
**Open source Xite** takes you to the original film page.

The [EpixFiles viewer](https://github.com/EpixZone/epixframe) reopens
visible previews when the read grant, file and any required viewer are
already on the node. Missing files stay behind **Show**. Reopening never
downloads missing content or asks for access. Only the configured xID
photo slot can load without a grant.
See `js/utils/SharedFiles.js` for the integration.
Data saver keeps all previews manual.

Choose **Show** for images, audio, video and PDFs. **Download** saves a ZIP
through the browser. For a Lockr ID, a filename in the Markdown link title
can suggest an icon before access is granted. The signed catalog determines
the file type. Opening the page never saves an archive.

Choose **…** then **Open source lockr** to open that file in the owner's
Lockr. A personal Lockr is an independent clone of the template. Only the
owner sees file management controls. For ordinary signed paths and user
slots, **Open source Xite** opens the publishing Xite.

**×** closes the preview. For optional downloads, EpixNet asks before
removing the local copy. Dismiss the prompt to keep it. Leaving the page
keeps your downloads.

Select the signal bars on an audio or video player to see downloaded
chunks, buffering, speed and peer details.

Include `js/lib/epix-files.js`, `js/utils/SharedFiles.js` and
`lockr-worker.js` when signing a release. Keep the worker local so it
can serve ranges from this Xite. Only PDFs need the optional Epix Lockr
Xite declared in `content.json`. EpixNet asks before downloading it.
The viewer loads three [pinned scripts from Epix Lockr](https://github.com/EpixZone/EpixLockr-Xite/blob/3d73aba10d6df2527fcb6f74e19415023ac2f9f8/docs/shared-viewer.md)
from the installed copy. Update the address and all three hashes together
when changing releases.

### Updating the avatar helper

The shared `js/lib/epix-avatar.js` helper reads a public xID Lockr picture
through EpixNet when its card becomes visible. Multiple cards reuse the same
picture until its revision changes or the account cache expires. A missing
picture uses the local default. Ordinary web avatars and hub photos keep
their existing display paths. Rerun the profile avatar and navigation tests
when updating the helper from EpixNet.

### Publishing this update

A GitHub merge alone does not update `post.epix`. The app owner must install the
updated source, regenerate and sign the app manifest with its own key, publish,
and seed the app. Include the new JavaScript files and `dbschema.json` when
signing. Keep database schema `version` at `3`, which selects merger semantics.
The new `hub_review` table is added on rebuild; existing posts, profiles, follows,
and hub announcements use their existing tables. No production signing keys or
user content belong in this repository.

### Adopted removal policy

Hub removals are separate from community reports, Adult/Mature classifications,
user filters, and voluntary unseeding. A report cannot remove a hub by itself.
The app owner adopts a removal snapshot through `content.json` settings; the
node-verified owner manifest pins its checkpoint. `RemovalRegistry.js` validates
the complete snapshot and `RemovalPolicy.js` handles loading and rollback state.
Owner-maintained removals have no per-user "Download anyway" override.

Removed hub cards and review panels show a hashed removal key and bounded reason
instead of the address, title, description, avatars, evidence notes or copy links.
Hub additions, profile creation, announcements, merged writes, signing and
publication check the policy. Incoming and cached feeds, profiles, threads,
settings and hub discovery suppress removed targets. Ordinary personal filtering
continues to offer its existing explicit override for hubs that policy allows.
Missing or invalid verification holds new actions and shows a retry control.
Removed cards retain a non-identifying Stop seeding action.

When an author next saves their own profile, obsolete announcements of known
removed hubs are omitted from that new version. Other authors' signed records
are not rewritten. Existing replicas, browser history and previous public
addresses remain outside this UI guarantee. Hashes allow someone who already
knows a candidate address to test it; they do not make historical addresses secret.
These are application policy gates, not a network-wide ban or a way to force
other nodes to delete copies. App-managed node notification queries are refreshed
while this application is running; already-delivered notifications are not erased.

Owner deployment must include the shared scripts, `removals.json`, and the matching
checkpoint in the signed app manifest. Updating a snapshot requires publishing
its new owner-pinned checkpoint together with the snapshot. Individual reports
and user-authored hub data never supply policy authority. Clones must deliberately
adopt and sign their own owner policy configuration.

See [removal policy operations](docs/removals.md) for snapshot updates, checkpoint
publication, recovery, and the limits of hashed-address privacy.
