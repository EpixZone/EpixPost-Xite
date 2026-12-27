const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const signedRecord = require("./helpers/signed-record.cjs");

const hub = "epix12fdtj0j77kltvdw2eqfzw392mr34r2al22mqrf";
const laptop = "epix1p0stmcza0xjkvv0vnjlk0ypr7xsunt4lxkhgcm";
const phone = "epix1searchd8hcnyfacvklmszzxwx9ptnf5rde04xf";
const directory = "alice.epix";

function fixture(kind) {
  const inner = "data/users/" + directory + "/";
  const file = inner + kind + "s.json";
  const prefix = "merged-EpixPost/" + hub + "/";
  const item = {post_id: 11, nonce: "initial", clock: 10, supersedes: 0, deleted: false,
    date_added: 7, body: "Original"};
  if (kind === "comment") Object.assign(item, {comment_id: 27, post_uri: "bob.epix_9", reply_to: "bob.epix_12"});
  else item.meta = '{"img":"100,100,fff,0"}';

  const anchor = signedRecord([item, file, hub], laptop);
  anchor.sign = "original-signature";
  const records = [anchor], notices = [], requests = [], publishes = [], signs = [];
  const snapshot = {name: "alice", tld: "epix", identities: [laptop, phone].map(address => ({address, active: true}))};
  const rules = {user_address: directory, cert_signers: {"xid.epix": ["chain"]}, signers: [directory]};
  const Page = {
    site_info: {auth_address: phone, cert_user_id: "alice@xid.epix", xid_directory: directory},
    server_info: {hybrid_record_signing: true, xid_record_edits: true},
    user_identity_generation: 1,
    merged_sites: {[hub]: {content: {address: hub, merged_type: "EpixPost"}}},
    cmd(name, args, cb) {
      requests.push(name);
      const respond = value => { Page.beforeReply?.(name, value); cb(value); };
      if (name === "fileGet") {
        assert.equal(args[0], prefix + file);
        return respond(JSON.stringify({post: records}));
      }
      if (name === "fileRules") {
        assert.equal(args[0], prefix + inner + "content.json");
        return respond(rules);
      }
      if (name === "xidResolveName") {
        assert.equal(args[0], directory);
        return respond(snapshot);
      }
      if (name === "recordSign") {
        assert.deepEqual(Array.from(args.slice(1)), [file, hub]);
        signs.push(args[0]);
        const signed = signedRecord(args, Page.site_info.auth_address);
        signed.sign = "signature-" + signs.length;
        return respond(signed);
      }
      if (name === "fileWrite") {
        assert.equal(args[0], prefix + file);
        const container = JSON.parse(Buffer.from(args[1], "base64"));
        assert.equal(container.post.length, 1);
        records.push(...container.post);
        return respond("ok");
      }
      if (name === "sitePublish") {
        publishes.push(args.inner_path);
        return respond("ok");
      }
      if (name === "wrapperNotification") return notices.push(args[1]);
      throw Error("Unexpected command " + name);
    }
  };
  const context = vm.createContext({window: {RemovalRegistry: require("../js/utils/RemovalRegistry.js")},
    Page, LogMixin: {log() {}}, _: text => text,
    setTimeout, clearTimeout, Time: {timestamp: () => 100},
    Text: {fileEncode: value => Buffer.from(JSON.stringify(value)).toString("base64")}});
  for (const file of ["utils/HubCommunity", "User"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/" + file + ".js"), "utf8"), context);
  }
  const user = Page.user = new context.window.User({hub: "another-hub", auth_address: directory});
  function edit(body, options = {}) {
    const answers = [];
    const cb = result => answers.push(result);
    if (kind === "comment") user.editComment(item.comment_id, {body, post_uri: item.post_uri, ...options}, cb, hub);
    else user.editPost(anchor.post_id, {body, ...options}, cb, hub);
    assert.equal(answers.length, 1);
    return answers[0];
  }
  function reject(pattern, options) {
    const result = edit("Not allowed", options);
    if (kind === "comment") {
      assert.equal(result, false);
      assert.match(notices.at(-1), pattern);
    } else assert.match(result.error, pattern);
    assert.ok(!requests.includes("fileWrite"));
    assert.deepEqual(publishes, []);
  }
  return {Page, records, anchor, rules, snapshot, signs, requests, publishes, edit, reject};
}

for (const kind of ["post", "comment"]) {
  const ok = kind === "post" ? "ok" : true;
  test(kind + " edits on a linked phone retain the creator's signed anchor across versions", () => {
    const f = fixture(kind);
    for (const body of ["First phone edit", "Next phone edit"]) {
      assert.equal(f.edit(body), ok);
      const edited = f.records.at(-1);
      assert.equal(edited.xid_edit_of, f.anchor.sign);
      assert.equal(f.signs.at(-1).xid_edit_of, f.anchor.sign);
      assert.equal(edited.author, phone);
      assert.equal(edited.epix_record_proof.signer, phone);
      assert.equal(edited.ctx, f.anchor.ctx);
      assert.equal(edited.body, body);
      for (const key of ["post_id", "nonce", "date_added", "meta", "comment_id", "post_uri", "reply_to"]) {
        assert.equal(edited[key], f.anchor[key]);
      }
      assert.equal(edited.supersedes, f.records.at(-2).clock);
      assert.ok(edited.clock > edited.supersedes);
    }
    f.Page.site_info.auth_address = laptop;
    f.Page.user_identity_generation++;
    assert.equal(f.edit("Back on laptop"), ok);
    const returned = f.records.at(-1);
    assert.equal(returned.author, laptop);
    assert.equal(returned.xid_edit_of, undefined);
    assert.equal(returned.post_id, f.anchor.post_id);
    assert.equal(returned.supersedes, f.records.at(-2).clock);
    assert.equal(f.requests.filter(name => name === "xidResolveName").length, 2);
    assert.equal(f.publishes.length, 3);
  });

  test(kind + " ignores an old unmarked second-device write when the ID proves the creator", () => {
    const f = fixture(kind);
    const data = [laptop, f.anchor.nonce, f.anchor.date_added].join(":");
    f.anchor.post_id = Number(crypto.createHash("sha256").update(data).digest().readBigUInt64BE() >> 11n);
    f.records.push({...f.anchor, author: phone, clock: 20, supersedes: 10, sign: "ignored-on-old-node"});
    assert.equal(f.edit("Fixed"), ok);
    assert.equal(f.records.at(-1).xid_edit_of, f.anchor.sign);
    assert.equal(f.records.at(-1).supersedes, 20);
  });

  test(kind + " legacy integer ID with conflicting authors fails closed", () => {
    const f = fixture(kind);
    f.records.push({...f.anchor, author: phone, clock: 20, supersedes: 10, sign: "ambiguous"});
    f.reject(/original record/);
    assert.equal(f.signs.length, 0);
  });

  test(kind + " linked deletion retains the signed anchor and immutable thread identifiers", () => {
    const f = fixture(kind);
    assert.equal(f.edit("", {deleted: true}), ok);
    const deleted = f.records.at(-1);
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.body, "");
    assert.equal(deleted.xid_edit_of, f.anchor.sign);
    assert.equal(deleted.post_id, f.anchor.post_id);
    assert.equal(deleted.post_uri, f.anchor.post_uri);
    assert.equal(deleted.reply_to, f.anchor.reply_to);
    assert.equal(deleted.comment_id, f.anchor.comment_id);
  });

  test(kind + " targeted deletion of another author's copy does not affect edits or clocks", () => {
    const f = fixture(kind);
    f.records.push({...f.anchor, author: hub, target_author: phone, moderated: true,
      nonce: "copy", clock: 40, deleted: true, body: "", sign: "unrelated-removal"});
    assert.equal(f.edit("From phone"), ok);
    assert.equal(f.signs[0].supersedes, f.anchor.clock);
    assert.equal(f.signs[0].xid_edit_of, f.anchor.sign);
    f.Page.site_info.auth_address = laptop;
    assert.equal(f.edit("From laptop"), ok);
    assert.equal(f.signs[1].xid_edit_of, undefined);
  });

  test(kind + " moderation of the creator and untargeted deletions block edits", () => {
    for (const fields of [{target_author: laptop, moderated: true}, {}]) {
      const f = fixture(kind);
      // A moderator only needs the CRDT id, not the app's comment_id.
      f.records.push({...fields, post_id: f.anchor.post_id, author: hub, sign: "removal",
        nonce: "removal", date_added: 7, clock: 40, deleted: true, body: ""});
      f.reject(/deleted/);
      assert.equal(f.signs.length, 0);
    }
  });

  test(kind + " a linked deletion prevents the original device editing stale content", () => {
    const f = fixture(kind);
    f.records.push({...f.anchor, author: phone, clock: 20, supersedes: 10,
      xid_edit_of: f.anchor.sign, deleted: true, body: "", sign: "linked-delete"});
    f.Page.site_info.auth_address = laptop;
    f.reject(/deleted/);
    assert.equal(f.signs.length, 0);
  });

  test(kind + " ordinary edits still work on the original device without a chain request", () => {
    const f = fixture(kind);
    f.Page.site_info.auth_address = laptop;
    delete f.Page.server_info.xid_record_edits;
    assert.equal(f.edit("Same device"), ok);
    assert.equal(f.records.at(-1).xid_edit_of, undefined);
    assert.deepEqual(f.requests, ["fileGet", "recordSign", "fileWrite", "sitePublish"]);
  });

  test(kind + " legacy anchor can be referenced but the edit is always file bound", () => {
    const f = fixture(kind);
    delete f.anchor.ctx;
    assert.equal(f.edit("New"), ok);
    assert.equal(f.records.at(-1).ctx, hub + "/data/users/alice.epix/" + kind + "s.json");
    assert.equal(f.records.at(-1).xid_edit_of, f.anchor.sign);
  });

  for (const [why, change, message] of [
    ["old node", f => delete f.Page.server_info.xid_record_edits, /[Uu]pdate EpixNet/],
    ["unscoped anchor and old node", f => { delete f.Page.server_info.xid_record_edits; delete f.anchor.ctx; }, /[Uu]pdate EpixNet/],
    ["unscoped anchor on a strict hub", f => { delete f.anchor.ctx; f.Page.merged_sites[hub].content.record_context = "required"; }, /original record/],
    ["unscoped anchor on a hybrid hub", f => { delete f.anchor.ctx; f.Page.merged_sites[hub].content.epix_record_keys = {}; }, /original record/],
    ["another hub's anchor", f => f.anchor.ctx = "other/file", /original record/],
    ["tombstoned original", f => f.anchor.deleted = true, /deleted/],
    ["unknown anchor", f => f.anchor.xid_edit_of = "missing", /original record/],
    ["different identity", f => f.Page.site_info.cert_user_id = "bob@xid.epix", /xID/],
    ["non-chain directory", f => f.rules.cert_signers = {}, /xID directory/],
    ["wrong forward name", f => f.snapshot.name = "bob", /verify/],
    ["unavailable proof", f => f.snapshot.error = "offline", /connection/],
    ["unlinked phone", f => f.snapshot.identities.pop(), /active/],
    ["inactive laptop", f => f.snapshot.identities[0].active = false, /active/],
    ["revoked phone", f => f.snapshot.identities[1].revoked_at = 40, /active/],
    ["revoked laptop", f => f.snapshot.identities[0].revoked_at_time = 30, /active/],
    ["identity switched during lookup", f => f.Page.beforeReply = name => {
      if (name === "xidResolveName") f.Page.user_identity_generation++;
    }, /account/]
  ]) {
    test(kind + " rejects " + why + " before signing", () => {
      const f = fixture(kind);
      change(f);
      f.reject(message);
      assert.equal(f.signs.length, 0);
    });
  }

  test(kind + " does not write a response that omitted the signed anchor", () => {
    const f = fixture(kind);
    f.Page.beforeReply = (name, signed) => { if (name === "recordSign") delete signed.xid_edit_of; };
    f.reject(/signed edit/);
  });

  test(kind + " does not write after the linked hub is removed during signing", () => {
    const f = fixture(kind);
    f.Page.beforeReply = name => { if (name === "recordSign") delete f.Page.merged_sites[hub]; };
    f.reject(/account or hub/);
  });
}

test("a comment timestamp collision cannot edit a different record", () => {
  const f = fixture("comment");
  f.records.push({...f.anchor, post_id: 99, sign: "unrelated", clock: f.anchor.clock + 1});
  f.reject(/original record/);
  assert.equal(f.signs.length, 0);
});

test("a deletion on another comment with the same timestamp does not block this comment", () => {
  const f = fixture("comment");
  f.records.push({...f.anchor, post_id: 99, sign: "unrelated", deleted: true, body: "", clock: 40});
  assert.equal(f.edit("Still visible"), true);
  assert.equal(f.signs[0].post_id, f.anchor.post_id);
  assert.equal(f.signs[0].supersedes, f.anchor.clock);
});

test("a comment from another post cannot be edited by reusing the same comment ID", () => {
  const f = fixture("comment");
  f.reject(/original record/, {post_uri: "bob.epix_10"});
  assert.equal(f.signs.length, 0);
});
