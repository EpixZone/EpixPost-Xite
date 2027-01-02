const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const signedRecord = require("./helpers/signed-record.cjs");

const source = fs.readFileSync(path.join(__dirname, "../js/User.js"), "utf8");
const home = "epix12fdtj0j77kltvdw2eqfzw392mr34r2al22mqrf";
const other = "epix1" + "a".repeat(58);
const author = "epix1writer";
const topic = { post_id: 5, nonce: "first", clock: 3, date_added: 7, body: "Start", meta: "preview" };
const comment = { ...topic, comment_id: 6, post_uri: "bob.epix_5", reply_to: "bob.epix_2" };

function setup(options = {}) {
  const writes = [], published = [], signs = [], notices = [], replies = [];
  const page = {
    site_info: { address: "merger", auth_address: author, xid_directory: "alice.epix" },
    server_info: options.legacy ? { version: "0.7.9" } : { hybrid_record_signing: true },
    merged_sites: { [home]: {content: {address: home}}, [other]: {content: {address: other}} },
    content: {update() {}},
    cmd(name, args, cb) {
      if (name === "fileGet") {
        const data = args[0].endsWith("/data.json") ? options.data : {post: options.existing || []};
        return cb(JSON.stringify(data));
      }
      if (name === "recordSign") {
        signs.push(args);
        const result = signedRecord(args, author);
        if (options.legacy) delete result.epix_record_proof;
        options.change?.(result, page);
        replies.push(result);
        return cb(result);
      }
      if (name === "fileWrite") {
        const collection = JSON.parse(Buffer.from(args[1], "base64"));
        writes.push({path: args[0], ...collection});
        return cb(options.writeResult || "ok");
      }
      if (name === "sitePublish") {
        published.push(args.inner_path);
        return cb("ok");
      }
      if (name === "wrapperNotification") return notices.push(args);
      throw Error("Unexpected command " + name);
    }
  };
  const context = vm.createContext({
    Page: page, window: {crypto: require("node:crypto").webcrypto, SharedFiles: options.lockr}, LogMixin: {log() {}},
    _: s => s, Time: {timestamp: () => 100},
    Text: {fileEncode: data => Buffer.from(JSON.stringify(data)).toString("base64"), jsonEncode: JSON.stringify}
  });
  vm.runInContext(source, context);
  const user = page.user = new context.window.User({hub: home, auth_address: "alice.epix"});
  function check(hub, file) {
    const dir = "data/users/alice.epix/";
    assert.ok(signs.length);
    for (const [input, inner, address] of signs) {
      assert.equal(inner, dir + file);
      assert.equal(address, hub);
      for (const key of ["ctx", "epix_record_proof", "sign", "author"]) assert.ok(!(key in input));
    }
    assert.equal(writes.length, 1);
    assert.equal(writes[0].path, "merged-EpixPost/" + hub + "/" + dir + file);
    assert.deepEqual(writes[0].post, replies);
    assert.deepEqual(published, ["merged-EpixPost/" + hub + "/" + dir + "content.json"]);
    return replies[0];
  }
  return {user, page, writes, published, signs, notices, check};
}

test("new posts and replies bind the selected hub, independent of the app's address", () => {
  const post = setup();
  post.user.post("Home", {magnet: "link"});
  assert.equal(post.check(home, "posts.json").meta, '{"magnet":"link"}');
  assert.deepEqual(post.notices, []);
  const reply = setup();
  reply.user.comment(other, comment.post_uri, "🌐", null, comment.reply_to);
  assert.equal(reply.check(other, "comments.json").reply_to, comment.reply_to);
});

test("only the authored body is made portable before signing posts, replies and edits", () => {
  const path = home + "/?file=" + "a".repeat(32);
  const local = "http://localhost:49001/" + path;
  const ref = "epix://" + path;
  const {SharedFiles: lockr} = require("./helpers/lockr.cjs");
  const post = setup({lockr});
  post.user.post(local, {magnet: local});
  assert.equal(post.signs[0][0].body, ref);
  assert.equal(post.check(home, "posts.json").meta, JSON.stringify({magnet: local}));

  const reply = setup({lockr});
  reply.user.comment(home, comment.post_uri, local, null, comment.reply_to);
  assert.equal(reply.check(home, "comments.json").body, ref);

  for (const item of [topic, comment]) {
    const edit = setup({lockr, existing: [signedRecord([item, "old/path", other], author)]});
    if (item === topic) edit.user.editPost(topic.post_id, {body: local}, null, other);
    else edit.user.editComment(comment.comment_id, {body: local}, null, other);
    assert.equal(edit.signs[0][0].body, ref);
    assert.equal(edit.check(other, item === topic ? "posts.json" : "comments.json").body, ref);
  }
});

for (const deleted of [false, true]) {
  test("edits and tombstones stay on their original hub, deleted=" + deleted, () => {
    const post = setup({ existing: [signedRecord([topic, "old/path", other], author)] });
    post.user.editPost(topic.post_id, {deleted, body: "New"}, null, other);
    const edited = post.check(other, "posts.json");
    assert.equal(edited.body, deleted ? "" : "New");
    assert.equal(edited.deleted, deleted);
    assert.equal(edited.post_id, topic.post_id);
    assert.equal(edited.supersedes, topic.clock);
    const reply = setup({ existing: [signedRecord([comment, "old/path", other], author)] });
    reply.user.editComment(comment.comment_id, {deleted, body: "New"}, null, other);
    const changed = reply.check(other, "comments.json");
    assert.equal(changed.reply_to, comment.reply_to);
    assert.equal(changed.post_id, comment.post_id);
    assert.equal(changed.deleted, deleted);
    const like = setup();
    like.user.toggleCommentLike("bob.epix_2", !deleted);
    assert.equal(like.check(home, "comment_likes.json").deleted, deleted);
  });
}

for (const [kind, item, method] of [["post", topic, "migratePosts"], ["comment", comment, "migrateComments"]]) {
  test(kind + " migration signs only missing records for the correct file and retains metadata", () => {
    const next = {...item, [kind + "_id"]: 99};
    const h = setup({existing: [item], data: {[kind]: [item, next]}});
    h.user[method]();
    const migrated = h.check(home, kind + "s.json");
    assert.equal(h.signs.length, 1);
    assert.equal(migrated[kind + "_id"], 99);
    assert.equal(migrated[kind === "post" ? "meta" : "reply_to"], kind === "post" ? topic.meta : comment.reply_to);
  });

  test(kind + " migration never writes half a batch or retries a failed signature", () => {
    const second = {...item, [kind + "_id"]: 99, body: "Second"};
    const h = setup({data: {[kind]: [item, second]}, change: r => {
      if (r.body === "Second") delete r.epix_record_proof;
    }});
    h.user[method]();
    assert.equal(h.signs.length, 2);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.published, []);
    assert.match(h.notices[0][1], /ML-DSA/);
  });
}

for (const [reason, change] of [
  ["wrong hub", r => r.ctx = r.ctx.replace(other, home)],
  ["wrong path", r => r.ctx = r.ctx.replace("comments.json", "posts.json")],
  ["missing context", r => delete r.ctx],
  ["missing classical signature", r => delete r.sign],
  ["missing proof", r => delete r.epix_record_proof],
  ["proof for another signer", r => r.epix_record_proof.signer = "another"],
  ["empty ML-DSA signature", r => r.epix_record_proof.signature = ""],
  ["hub-only proof", r => r.epix_record_proof.v = 2],
  ["identity change", (_, page) => page.site_info.auth_address = "another"]
]) {
  test("stops before writing or retrying after " + reason, () => {
    const h = setup({change}), results = [];
    h.user.comment(other, "bob.epix_5", "Hello", result => results.push(result));
    assert.equal(h.signs.length, 1);
    assert.ok(results[0].error);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.published, []);
  });
}

test("a classical signature describes the record, even on a hybrid-capable node", () => {
  const h = setup({legacy: true});
  h.page.server_info = {version: "0.7.10", xid_record_edits: true};
  h.page.merged_sites[home].content.epix_publisher = {v: 1};
  h.user.comment(home, "bob.epix_5", "One");
  h.user.comment(home, "bob.epix_5", "Two");
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0][1], /this record.*secp256k1 only/i);
  assert.doesNotMatch(h.notices[0][1], /this node|update EpixNet/i);
  assert.equal(h.writes.length, 2);
  assert.equal(h.published.length, 2);
});

test("classical signatures cannot downgrade an existing proof or a hub requirement", () => {
  const h = setup({legacy: true, existing: [signedRecord([topic, "path", home], author)]});
  h.user.editPost(topic.post_id, {deleted: true});
  h.page.merged_sites[other].content.epix_record_keys = {};
  h.user.comment(other, "bob.epix_5", "Three");
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.published, []);
});

test("quota errors on a reaction preserve the previous state and block publication", () => {
  const h = setup({writeResult: {error: "exceeds max_size"}});
  h.user.toggleCommentLike("bob.epix_2", true);
  assert.equal(h.user.comment_likes["bob.epix_2"], undefined);
  assert.equal(h.signs.length, 1);
  assert.equal(h.writes.length, 1);
  assert.match(h.notices[0][1], /size limit/);
  assert.deepEqual(h.published, []);
});

test("a mismatched signed hub address cancels the operation before requesting any signature", () => {
  const h = setup();
  h.page.merged_sites[other].content.address = home;
  h.user.comment(other, "bob.epix_5", "Wrong destination");
  assert.deepEqual(h.signs, []);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.published, []);
});
