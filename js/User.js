(function() {

  function bindXidAvatar(element, options, selector, props) {
    EpixAvatar.bind(element, props.key, Number(props["data-avatar-size"]), { background: true });
  }

  function bindLockrPhoto(image, options, selector, props) {
    EpixAvatar.bind(image, props.key, Number(props["data-avatar-size"]));
  }

  function updatePhotoFallback(event) {
    var avatar = event.target.parentElement;
    if (avatar) avatar.toggleAttribute("data-avatar-missing", event.type === "error");
  }

  function lockrPhoto(url, size) {
    return h("img", {
      key: url, alt: "", "data-avatar-size": String(size),
      afterCreate: bindLockrPhoto, afterUpdate: bindLockrPhoto,
      onerror: updatePhotoFallback, onload: updatePhotoFallback
    });
  }

  // Normalize only authored text, before recordSign. Leave signed history,
  // attachment metadata, and migrations unchanged.
  function portableBody(body) {
    return typeof body === "string" && window.SharedFiles ? window.SharedFiles.portableText(body) : body;
  }

  // Older profile links used a linked address instead of the xID directory.
  // Only the node's lookup can associate the two, never the display name.
  function followDirectory(address) {
    const profile = Page.xid_profiles?.[address];
    if (profile?.name && profile.tld && profile.active !== false) return profile.name + "." + profile.tld;
    return address;
  }

  function followKey(row) {
    return row.hub + "/" + followDirectory(row.auth_address);
  }

  function resolveFollows(rows, done) {
    const visible = rows.filter(row => row?.auth_address && PostRemoval.allowed(row.hub));
    const pending = [...new Set(visible.map(row => row.auth_address)
      .filter(address => /^epix1[a-z0-9]+$/.test(address) && !Page.xid_profiles[address]))];
    // xidResolveBatch accepts at most 50 addresses per request.
    const next = () => {
      if (!pending.length) return done(Object.fromEntries(visible.map(row => [followKey(row), row])));
      Page.resolveXidProfiles(pending.splice(0, 50), next);
    };
    next();
  }

  class User {
    constructor(row, item_list) {
      this.item_list = item_list;
      this.triggerCertXid = this.triggerCertXid.bind(this);
      this.resolveMyXidName = this.resolveMyXidName.bind(this);
      this.resolveXidName = this.resolveXidName.bind(this);
      this.renderList = this.renderList.bind(this);
      this.renderGridCard = this.renderGridCard.bind(this);
      this.handleCardClick = this.handleCardClick.bind(this);
      this.getHandle = this.getHandle.bind(this);
      this.handleMuteClick = this.handleMuteClick.bind(this);
      this.download = this.download.bind(this);
      this.handleFollowClick = this.handleFollowClick.bind(this);
      this.renderAvatar = this.renderAvatar.bind(this);
      this.hasHelp = this.hasHelp.bind(this);
      this.updateInfo = this.updateInfo.bind(this);
      this.getDirectory = this.getDirectory.bind(this);
      this.getDisplayIntro = this.getDisplayIntro.bind(this);
      this.getDisplayName = this.getDisplayName.bind(this);
      if (row) {
        this.setRow(row);
      }
      this.likes = {};
      // comment_uri -> true for comments THIS user has liked
      this.comment_likes = {};
      this.followed_users = {};
      this.submitting_follow = false;
    }

    setRow(row) {
      var ref;
      this.row = row;
      this.hub = row.hub;
      this.auth_address = row.auth_address;
      if ((ref = Page.xid_profiles) != null ? ref[this.auth_address] : void 0) {
        return this.xid_profile = Page.xid_profiles[this.auth_address];
      }
    }

    getDisplayName() {
      var ref1, ref2;
      const profile = this.xid_profile || Page.xid_profiles?.[this.auth_address];
      if (profile?.name) {
        return profile.name + "." + profile.tld;
      }
      if (this.auth_address && this.auth_address.indexOf(".") > 0) {
        return this.auth_address;
      }
      if ((ref1 = this.row) != null ? ref1.user_name : void 0) {
        return this.row.user_name;
      }
      if ((ref2 = this.row) != null ? ref2.cert_user_id : void 0) {
        return this.row.cert_user_id;
      }
      // Fresh profiles carry no user_name and the db row's cert columns only
      // appear after a full rebuild; fall back to our own selected cert.
      if (this.auth_address && Page.site_info && Page.site_info.auth_address === this.auth_address && Page.site_info.cert_user_id) {
        return Page.site_info.cert_user_id.replace(/@.*/, "");
      }
      if (this.auth_address) {
        return this.auth_address.slice(0, 16) + "...";
      }
      return _("Unknown");
    }

    getDisplayIntro() {
      const profile = this.xid_profile || Page.xid_profiles?.[this.auth_address];
      return profile?.bio || this.row?.intro || "";
    }

    // Short second line under the display name: the cert id, or a truncated
    // address when there is no cert.
    getHandle() {
      var ref;
      var cert = (ref = this.row) != null ? ref.cert_user_id : void 0;
      if (cert) {
        return cert;
      }
      if (this.auth_address && this.auth_address.length > 24) {
        return this.auth_address.slice(0, 14) + "..." + this.auth_address.slice(-6);
      }
      return this.auth_address || "";
    }

    getDirectory() {
      var profile, ref, ref1;
      if (this.auth_address === ((ref = Page.site_info) != null ? ref.auth_address : void 0)) {
        return Page.site_info.xid_directory || this.auth_address;
      }
      profile = (ref1 = Page.xid_profiles) != null ? ref1[this.auth_address] : void 0;
      if ((profile != null ? profile.name : void 0) && (profile != null ? profile.tld : void 0)) {
        return profile.name + "." + profile.tld;
      }
      return this.auth_address;
    }

    watchProfile(site, auth_address, cb) {
      const params = {
        site,
        directory: "data/users/" + this.getDirectory(),
        legacy: "data/users/" + auth_address
      };
      const query = new QueryRows(() => { if (!this.row) cb(false); });
      // Prefer the named directory, falling back to old address-based profiles.
      query.watch("SELECT * FROM json WHERE site = :site AND (directory = :directory OR directory = :legacy) " +
        "ORDER BY directory = :directory DESC, file_name = 'data.json' DESC LIMIT 1", params, rows => {
        const row = rows[0];
        if (row) {
          if (row.user_name === "") row.user_name = row.cert_user_id;
          row.auth_address = auth_address;
          row.hub = row.hub || site;
        }
        this.setRow(row || {auth_address, hub: site});
        cb(row);
      }, {hub: site});
      return query;
    }

    updateInfo(cb) {
      var p_comment_likes, p_followed_users, p_likes, user_dir;
      if (cb == null) {
        cb = null;
      }
      this.logStart("Info loaded");
      p_likes = new Deferred();
      p_comment_likes = new Deferred();
      p_followed_users = new Deferred();
      Page.cmd("dbQuery", ["SELECT * FROM follow WHERE json_id = " + this.row.json_id], (res) => {
        resolveFollows(Array.isArray(res) ? res : [], follows => {
          this.followed_users = follows;
          p_followed_users.resolve();
        });
      });
      user_dir = this.getDirectory();
      Page.cmd("dbQuery", ["SELECT post_like.* FROM json LEFT JOIN post_like USING (json_id) WHERE directory = 'data/users/" + user_dir + "' AND post_uri IS NOT NULL"], (res) => {
        var j, len, row;
        this.likes = {};
        for (j = 0, len = res.length; j < len; j++) {
          row = res[j];
          this.likes[row.post_uri] = true;
        }
        return p_likes.resolve();
      });
      Page.cmd("dbQuery", ["SELECT comment_like.* FROM json LEFT JOIN comment_like USING (json_id) WHERE directory = 'data/users/" + user_dir + "' AND comment_uri IS NOT NULL"], (res) => {
        var j, len, row;
        this.comment_likes = {};
        if (res && !res.error) {
          for (j = 0, len = res.length; j < len; j++) {
            row = res[j];
            this.comment_likes[row.comment_uri] = true;
          }
        }
        return p_comment_likes.resolve();
      });
      return Deferred.join(p_followed_users, p_likes, p_comment_likes).then(() => {
        this.logEnd("Info loaded");
        return typeof cb === "function" ? cb(true) : void 0;
      });
    }

    isFollowed() {
      const key = Page.user.hub ? followKey(this) : this.hub + "/" + this.auth_address;
      return Boolean(Page.user.followed_users[key]);
    }

    isSeeding() {
      return Page.merged_sites[this.hub];
    }

    hasHelp(cb) {
      return Page.cmd("OptionalHelpList", [this.hub], (helps) => {
        if (!helps || typeof helps !== "object" || Array.isArray(helps) || helps.error) {
          return cb(false, false);
        }
        return cb(Object.prototype.hasOwnProperty.call(helps, "data/users/" + this.getDirectory()), true);
      });
    }

    getPath(site) {
      var user_dir;
      if (site == null) {
        site = this.hub;
      }
      user_dir = this.getDirectory();
      return "merged-EpixPost/" + site + "/data/users/" + user_dir;
    }

    getLink() {
      return "?Profile/" + this.hub + "/" + this.auth_address + "/" + (this.row.cert_user_id || '');
    }

    getAvatarLink() {
      var cache_invalidation, ref, user_dir;
      if (this.row.avatar && this.row.avatar.match(/^https?:\/\//)) {
        return this.row.avatar;
      }
      cache_invalidation = "";
      if (this.auth_address === ((ref = Page.user) != null ? ref.auth_address : void 0)) {
        cache_invalidation = "?" + Page.cache_time;
      }
      user_dir = this.getDirectory();
      return "merged-EpixPost/" + this.hub + "/data/users/" + user_dir + "/avatar." + this.row.avatar + cache_invalidation;
    }

    getDefaultData() {
      // Posts live in posts.json (a signed-CRDT merge file), NOT here - so a
      // profile seed can never overwrite them. data.json keeps profile-adjacent
      // state (comments/follows/likes) that is still last-writer-wins for now.
      return {
        "next_comment_id": 1,
        "next_follow_id": 1,
        "hub": this.hub,
        "post_like": {},
        "comment": [],
        "follow": []
      };
    }

    // A 128-bit random nonce (hex) - the entropy that makes a post_id unique.
    randNonce() {
      var a = new Uint8Array(16);
      (window.crypto || window.msCrypto).getRandomValues(a);
      return Array.from(a).map((b) => b.toString(16).padStart(2, "0")).join("");
    }

    // recordSign takes the hub's own path and address separately. Only
    // fileGet, fileWrite and sitePublish use the merger routing prefix.
    recordTarget(site, file) {
      const hub = site ?? this.hub;
      const inner = "data/users/" + this.getDirectory();
      const base = "merged-EpixPost/" + hub + "/" + inner;
      const root = Page.merged_sites?.[hub]?.content;
      return {
        hub, innerPath: inner + "/" + file,
        file: base + "/" + file, manifest: base + "/content.json",
        signer: Page.site_info?.auth_address, generation: Page.user_identity_generation,
        cert: Page.site_info?.cert_user_id, directory: Page.site_info?.xid_directory,
        hybrid: Page.server_info?.hybrid_record_signing === true || !!root?.epix_record_keys
      };
    }

    recordCurrent(target) {
      const canonical = Page.merged_sites?.[target.hub]?.content?.address;
      return target.hub && (!canonical || canonical === target.hub) &&
        target.signer && target.signer === Page.site_info?.auth_address &&
        target.generation === Page.user_identity_generation &&
        target.cert === Page.site_info?.cert_user_id && target.directory === Page.site_info?.xid_directory &&
        (!target.linkedEdit || (Page.server_info?.xid_record_edits === true &&
          Page.merged_sites?.[target.hub]?.content?.merged_type === "EpixPost")) &&
        target.manifest === this.getPath(target.hub) + "/content.json";
    }

    hasHybridProof(signed) {
      const proof = signed.epix_record_proof;
      return proof?.v === 1 && proof.signer === signed.author &&
        typeof proof.ml_dsa_65 === "string" && proof.ml_dsa_65.length > 0 &&
        typeof proof.signature === "string" && proof.signature.length > 0;
    }

    // The node verifies signatures during the merge. Refuse an unexpected
    // signer, hub or collection here, before the first local write.
    signRecord(target, record, cb, previous) {
      const changed = {error: _("The account or hub changed. Please try again.")};
      if (!this.recordCurrent(target)) return cb(changed);
      return Page.cmd("recordSign", [record, target.innerPath, target.hub], signed => {
        if (!this.recordCurrent(target)) return cb(changed);
        if (signed?.error) return cb(signed);
        if (typeof signed?.sign !== "string" || !signed.sign || signed.author !== target.signer ||
            signed.ctx !== target.hub + "/" + target.innerPath) {
          return cb({error: _("Missing or mismatched record signature. Please update EpixNet.")});
        }
        const required = target.hybrid || previous?.epix_record_proof || signed.epix_record_proof !== undefined;
        if (required && !this.hasHybridProof(signed)) {
          return cb({error: _("Missing or incomplete ML-DSA proof. Please update EpixNet.")});
        }
        if (!signed.epix_record_proof && !Page.classicalSigningNotice) {
          Page.classicalSigningNotice = true;
          Page.cmd("wrapperNotification", ["info", _("This record was signed with secp256k1 only. The hub sets the signing policy for posts and comments.")]);
        }
        return cb(signed);
      });
    }

    readRecords(target, cb) {
      return Page.cmd("fileGet", [target.file, false], data => {
        const container = data ? JSON.parse(data) : null;
        return cb(container?.post ? container : {record_format: "epix-orset-1", post: []});
      });
    }

    // Keep all signed fields, including the context and the complete proof.
    writeRecords(target, records, cb) {
      if (!this.recordCurrent(target)) return cb({error: _("The account changed before saving.")});
      const container = {record_format: "epix-orset-1", post: records};
      return Page.cmd("fileWrite", [target.file, Text.fileEncode(container)], result => {
        if (result === "ok" && !this.recordCurrent(target)) {
          return cb({error: _("The account or hub changed after writing. Check the record before retrying.")});
        }
        if (/max_size/.test(result?.error || "")) {
          Page.cmd("wrapperNotification", ["error", _("This collection reached its size limit. Contact the hub owner.")]);
        }
        return cb(result);
      });
    }

    publishRecords(target, cb) {
      if (!this.recordCurrent(target)) return cb({error: _("The account changed before publishing.")});
      return Page.cmd("sitePublish", {inner_path: target.manifest}, cb);
    }

    // Write ONE signed record to posts.json and publish. The node union-merges
    // the record into the on-disk set (so this never overwrites other posts)
    // and signs+bumps the user content.json, which propagates the merge.
    // Edits use after_write to display the locally accepted signed record.
    // Existing create/delete callers wait for the publication attempt.
    savePost(record, target, after_publish, after_write, isCurrent) {
      return this.writeRecords(target, [record], (res_write) => {
        if (after_write) after_write(res_write, record);
        if (res_write !== "ok") {
          if (after_publish) after_publish(res_write);
          return;
        }
        if (isCurrent && !isCurrent()) {
          if (after_publish) after_publish(false, true);
          return;
        }
        return this.publishRecords(target, result => {
          if (after_publish) after_publish(result, true);
        });
      });
    }

    // The record is already on disk. A failed publish can be retried without
    // minting another nonce and creating a duplicate post.
    publishPost(site, cb) {
      return Page.cmd("sitePublish", {inner_path: this.getPath(site) + "/content.json"}, (result) => {
        if (cb) cb(result, true);
      });
    }

    editAnchor(versions, latest) {
      const ordinary = versions.filter(r => r.xid_edit_of === undefined);
      const linked = latest.xid_edit_of !== undefined;
      const anchor = linked ? ordinary.find(r => r.sign === latest.xid_edit_of) : latest;
      if (!anchor) return null;
      const authors = new Set(ordinary.map(r => r.author));
      if (authors.size === 1) return anchor;

      // Old clients could store an unmarked edit from a second signer that
      // the node ignored. Match EpixNet's derive_post_id to find the creator.
      // A legacy integer ID with conflicting authors has no safe fallback.
      const owners = [...authors].filter(author => {
        const digest = window.RemovalRegistry.sha256(author + ":" + anchor.nonce + ":" + anchor.date_added);
        return Number(BigInt("0x" + digest.slice(0, 16)) >> 11n) === anchor.post_id;
      });
      if (owners.length !== 1 || (linked && anchor.author !== owners[0])) return null;
      return ordinary.find(r => r.author === owners[0]);
    }

    // The CRDT contains every version, including edits from other devices.
    // Keep the original creator's signed record as the anchor. A later edit
    // by the creator uses the ordinary signature and supersedes all versions.
    signEdit(target, records, matches, changes, cb) {
      const invalid = {error: _("Could not identify the original record. Sync this hub and try again.")};
      const deleted = {error: _("This record was deleted. Sync this hub to refresh the thread.")};
      const candidates = records.filter(matches);
      if (!candidates.length) return cb(invalid);
      const versions = candidates.filter(r => r.deleted !== true);
      if (!versions.length) return cb(deleted);
      const latest = versions.reduce((a, b) => b.clock > a.clock ||
        (b.clock === a.clock && b.sign > a.sign) ? b : a);
      const anchor = this.editAnchor(versions, latest);
      const keys = ["post_id", "nonce", "date_added", "comment_id", "post_uri", "reply_to"];
      // comment_id is an app timestamp. Two devices can generate the same
      // one for different comments. Never pick one just by its higher clock.
      if (!anchor?.sign || !anchor.author || anchor.key !== undefined ||
          !Number.isSafeInteger(anchor.post_id) || !anchor.nonce || !Number.isSafeInteger(latest.clock) ||
          (changes.post_uri !== undefined && changes.post_uri !== anchor.post_uri) ||
          versions.some(r => keys.some(key => r[key] !== anchor[key]))) return cb(invalid);

      // EpixNet applies tombstones by post_id, even for comments. A moderator
      // may target another author's copy of this ID. That tombstone cannot
      // delete this creator's version or advance its edit clock.
      if (records.some(r => r?.deleted === true && r.post_id === anchor.post_id &&
          (typeof r.target_author !== "string" || r.target_author === anchor.author))) return cb(deleted);

      const record = {
        post_id: anchor.post_id, nonce: anchor.nonce, date_added: anchor.date_added,
        clock: Math.max(latest.clock + 1, Date.now()), supersedes: latest.clock,
        deleted: changes.deleted === true, body: changes.deleted ? "" : portableBody(changes.body) ?? latest.body
      };
      if (anchor.comment_id !== undefined) {
        record.comment_id = anchor.comment_id;
        record.post_uri = anchor.post_uri;
        if (anchor.reply_to !== undefined) record.reply_to = anchor.reply_to;
      } else if (!record.deleted) {
        record.date_edited = Time.timestamp();
      }
      if (!record.deleted && anchor.meta !== undefined) record.meta = anchor.meta;

      const sign = () => this.signRecord(target, record, signed => {
        if (signed.error) return cb(signed);
        // Check the returned link too. An older node silently dropping it
        // would leave an edit that looked saved but never won the merge.
        if (signed.xid_edit_of !== record.xid_edit_of ||
            Object.keys(record).some(key => signed[key] !== record[key])) {
          return cb({error: _("The signed edit did not match this record. Update EpixNet and try again.")});
        }
        return cb(signed);
      }, versions.find(r => r.epix_record_proof));
      if (anchor.author === target.signer) return sign();
      if (Page.server_info?.xid_record_edits !== true) {
        return cb({error: _("Update EpixNet to edit from another linked device, or use the original device.")});
      }
      const root = Page.merged_sites?.[target.hub]?.content;
      const requiresContext = root?.epix_record_keys !== undefined || root?.record_context === "required";
      if (typeof anchor.sign !== "string" ||
          (anchor.ctx === undefined ? requiresContext : anchor.ctx !== target.hub + "/" + target.innerPath)) return cb(invalid);
      target.linkedEdit = true;
      record.xid_edit_of = anchor.sign;
      return window.HubCommunity.verifyEditSigners(target, () => this.recordCurrent(target), anchor.author,
        error => error ? cb(error) : sign());
    }

    editPost(post_id, changes, cb, site = this.hub) {
      const target = this.recordTarget(site, "posts.json");
      return this.readRecords(target, container => {
        return this.signEdit(target, container.post, r => r?.post_id === post_id, changes, signed => {
          if (signed.error) {
            if (changes.deleted) Page.cmd("wrapperNotification", ["error", signed.error]);
            if (cb) cb(signed);
            return;
          }
          if (changes.deleted) return this.savePost(signed, target, cb);
          return this.savePost(signed, target, null, cb);
        });
      });
    }

    getData(site, cb, onError) {
      return Page.cmd("fileGet", [this.getPath(site) + "/data.json", false], (data) => {
        try {
          data = JSON.parse(data);
        } catch (error) {
          if (onError) return onError();
          throw error;
        }
        if (onError && (!data || typeof data !== "object" || Array.isArray(data))) return onError();
        if (data == null) {
          data = {
            "next_comment_id": 1,
            "hub": this.hub,
            "post_like": {},
            "comment": []
          };
        }
        return cb(data);
      });
    }

    renderAvatar(attrs, size = 40, selector = "a.avatar") {
      if (this.hub && !PostRemoval.allowed(this.hub)) {
        // Callers may pass profile links and identifying titles. Clear those
        // attributes as well as the image when a previously visible hub changes.
        attrs = attrs || {};
        Object.keys(attrs).forEach((key) => delete attrs[key]);
        attrs.style = "background-image: url('img/default-avatar.svg')";
        return h("span.avatar", attrs);
      }
      var avatar_url, ref, ref1, ref2, ref3, ref4, ref5;
      if (attrs == null) {
        attrs = {};
      }
      avatar_url = ((ref = this.xid_profile) != null ? ref.avatar : void 0) || ((ref1 = Page.xid_profiles) != null ? (ref2 = ref1[this.auth_address]) != null ? ref2.avatar : void 0 : void 0);
      if (avatar_url) {
        // Each source owns its DOM node. A late thumbnail reply cannot paint
        // a locally uploaded avatar or a removed hub's fallback.
        attrs.key = avatar_url;
        if (EpixAvatar.isLockr(avatar_url)) return h(selector, attrs, [lockrPhoto(avatar_url, size)]);
        attrs["data-avatar-size"] = String(size);
        attrs.afterCreate = bindXidAvatar;
        attrs.afterUpdate = bindXidAvatar;
      } else if (((ref3 = this.row) != null ? ref3.avatar : void 0) && this.row.avatar.match(/^https?:\/\//)) {
        attrs.style = "background-image: url(" + JSON.stringify(this.row.avatar) + ")";
      } else if (this.isSeeding() && (((ref4 = this.row) != null ? ref4.avatar : void 0) === "png" || ((ref5 = this.row) != null ? ref5.avatar : void 0) === "jpg")) {
        attrs.style = "background-image: url('" + (this.getAvatarLink()) + "')";
      } else {
        // Flat fallback: solid color derived from the address plus the
        // display name's initial (no gradients)
        attrs.style = "background-color: " + Text.toColor(this.auth_address || "");
        var name = this.getDisplayName();
        var initial = name && name !== _("Unknown") ? name.charAt(0).toUpperCase() : "?";
        return h(selector + ".letter", attrs, initial);
      }
      return h(selector, attrs);
    }

    // cb fires once the file is written (the node has it, still unsigned);
    // cb_published once the sign + publish round-trip is over, with the
    // sitePublish result ("ok", or {error}).
    save(data, site, cb, cb_published, isCurrent) {
      if (site == null) {
        site = this.hub;
      }
      if (cb == null) {
        cb = null;
      }
      if (isCurrent && !isCurrent()) return;
      var reject = () => {
        var failure = {error: _("The hub is unavailable under the current removal policy.")};
        if (cb) cb(failure);
        if (cb_published) cb_published(failure);
      };
      if (!PostRemoval.allowed(site) || (data.hub && !PostRemoval.allowed(data.hub))) { reject(); return; }
      if (Array.isArray(data.hub_announce)) {
        // This is the selected author's next signed profile version. Do not
        // re-announce targets that are now removed when saving other fields.
        data = Object.assign({}, data, {hub_announce: data.hub_announce.filter((row) => PostRemoval.check(row.address).status !== "removed")});
        if (data.hub_announce.some((row) => !PostRemoval.allowed(row.address))) { reject(); return; }
      }
      var inner_path = this.getPath(site) + "/data.json";
      return Page.cmd("fileWrite", [inner_path, Text.fileEncode(data)], (res_write) => {
        if (isCurrent && !isCurrent()) return;
        if (typeof cb === "function") {
          cb(res_write);
        }
        if (isCurrent && !isCurrent()) return;
        if (res_write !== "ok") { if (cb_published) cb_published(res_write); return; }
        if (!PostRemoval.allowed(site) || (data.hub_announce || []).some((row) => !PostRemoval.allowed(row.address))) {
          if (cb_published) cb_published({error: _("The removal policy changed before publication. Save again after verification.")});
          return;
        }
        return Page.cmd("sitePublish", {
          "inner_path": inner_path
        }, (res_sign) => {
          if (isCurrent && !isCurrent()) return;
          // Following or liking changes which records the feed queries.
          // Other watched views pick up the signed rows from EpixFrame.
          if (Page.content === Page.content_feed || !Page.content.stopWatching) Page.content.update();
          this.log("Save result", res_write, res_sign);
          if (typeof cb_published === "function") {
            cb_published(res_sign);
          }
        });
      });
    }

    like(site, post_uri, cb) {
      if (cb == null) {
        cb = null;
      }
      this.log("Like", site, post_uri);
      this.likes[post_uri] = true;
      return this.getData(site, (data) => {
        data.post_like[post_uri] = Time.timestamp();
        return this.save(data, site, (res) => {
          if (cb) {
            return cb(res);
          }
        });
      });
    }

    dislike(site, post_uri, cb) {
      if (cb == null) {
        cb = null;
      }
      this.log("Dislike", site, post_uri);
      delete this.likes[post_uri];
      return this.getData(site, (data) => {
        delete data.post_like[post_uri];
        return this.save(data, site, (res) => {
          if (cb) {
            return cb(res);
          }
        });
      });
    }

    // Write ONE signed comment record to comments.json and publish. The node
    // union-merges the record into the on-disk set (so this never overwrites
    // another comment) and validates a merge file by each record's OWN
    // signature rather than by a whole-file digest in content.json - which is
    // why the comment reaches the database on the write itself, instead of
    // waiting for the sign + publish round-trip the way a plain file must.
    // cb(res, record) fires on the write, cb_published once publishing is over.
    saveComment(record, target, cb, cb_published) {
      return this.writeRecords(target, [record], (res_write) => {
        if (typeof cb === "function") cb(res_write, record);
        if (res_write !== "ok") return;
        return this.publishRecords(target, res_pub => {
          this.log("saveComment", res_write, res_pub);
          if (typeof cb_published === "function") {
            cb_published(res_pub);
          }
        });
      });
    }

    // A new comment is a fresh signed record. The node fills in `author` and
    // the derived immutable CRDT key, then signs it. `comment_id` stays the
    // app-level identity that the comment URI and every reply_to are built
    // from, minted from the millisecond clock the way Epix Talk mints its own,
    // so permalinks and reply targets survive the move off data.json.
    // cb(res, record); cb_published as in saveComment.
    comment(site, post_uri, body, cb, reply_to, cb_published) {
      if (cb == null) {
        cb = null;
      }
      if (reply_to == null) {
        reply_to = null;
      }
      var record = {
        "nonce": this.randNonce(),
        "clock": Date.now(),
        "supersedes": 0,
        "deleted": false,
        "comment_id": Date.now(),
        "post_uri": post_uri,
        "body": portableBody(body),
        "date_added": Time.timestamp()
      };
      if (reply_to) {
        record["reply_to"] = reply_to;
      }
      const target = this.recordTarget(site, "comments.json");
      return this.signRecord(target, record, signed => {
        if (signed.error) {
          if (cb) cb(signed, record);
          return;
        }
        return this.saveComment(signed, target, cb, cb_published);
      });
    }

    // A signed tombstone removes a comment. A missing record never does.
    editComment(comment_id, changes, cb, site = this.hub) {
      const target = this.recordTarget(site, "comments.json");
      return this.readRecords(target, container => {
        return this.signEdit(target, container.post, r => r?.comment_id === comment_id, changes, signed => {
          if (signed.error) {
            Page.cmd("wrapperNotification", ["error", signed.error]);
            if (cb) cb(false);
            return;
          }
          return this.saveComment(signed, target, res => {
            if (cb) cb(res === "ok");
          });
        });
      });
    }

    // Like or unlike a comment. A like is a KEYED signed record: the node
    // derives a stable per-(author, comment_uri) CRDT key, so liking again
    // supersedes rather than piling up, and an unlike is a signed tombstone
    // for that same key. One like per user per comment falls out of the key,
    // not out of any check the client has to make.
    //
    // cb(true/false) fires on the WRITE, not on the publish. Signing and
    // publishing a user content.json takes seconds, and the node serializes
    // them, so a like queued behind a comment used to sit disabled for ten
    // seconds for work the reader does not care about: the record is already
    // on disk and already theirs. cb_published reports the network outcome
    // for anyone who does care.
    toggleCommentLike(comment_uri, liked, cb, cb_published) {
      if (cb == null) cb = null;
      const target = this.recordTarget(this.hub, "comment_likes.json");
      return this.readRecords(target, (container) => {
        var maxClock = 0, orig = null;
        container.post.forEach((r) => {
          if (r.key === comment_uri) {
            if (r.clock > maxClock) {
              maxClock = r.clock;
            }
            if (!orig || (r.clock || 0) >= (orig.clock || 0)) {
              orig = r;
            }
          }
        });
        var record = {
          "key": comment_uri,
          "nonce": orig && orig.nonce ? orig.nonce : this.randNonce(),
          "clock": Math.max(maxClock + 1, Date.now()),
          "supersedes": maxClock,
          "deleted": !liked,
          "comment_uri": comment_uri,
          // Names the reaction for the hub's EDX reaction feed, which counts
          // per target and kind.
          "reaction": "like",
          "date_added": Time.timestamp()
        };
        return this.signRecord(target, record, signed => {
          if (signed.error) {
            if (cb) cb(false);
            return;
          }
          return this.writeRecords(target, [signed], result => {
            if (result !== "ok") {
              if (cb) cb(false);
              return;
            }
            if (liked) this.comment_likes[comment_uri] = true;
            else delete this.comment_likes[comment_uri];
            if (cb) cb(true);
            return this.publishRecords(target, result => {
              if (cb_published) cb_published(result);
            });
          });
        }, orig);
      });
    }

    // Keep legacy IDs and attachment/reply metadata. Migrations are additive,
    // never strip data.json, and only write a completely signed batch.
    migrateComments(cb, isCurrent) {
      return this.migrateRecords("comment", cb, isCurrent);
    }

    migratePosts(cb, isCurrent) {
      return this.migrateRecords("post", cb, isCurrent);
    }

    migrateRecords(kind, cb, isCurrent) {
      const target = this.recordTarget(this.hub, kind + "s.json");
      const current = () => (!isCurrent || isCurrent()) && this.recordCurrent(target);
      const done = result => { if (cb) cb(result); };
      if (!current()) return;
      return this.getData(target.hub, data => {
        if (!current()) return;
        const legacy = data?.[kind] || [];
        if (!legacy.length) return done();
        return this.readRecords(target, container => {
          if (!current()) return;
          const id = kind + "_id";
          const have = new Set(container.post.map(r => String(r[id])));
          const todo = legacy.filter(r => !have.has(String(r[id])));
          if (!todo.length) return done();
          const signed = [];
          const next = () => {
            if (!current()) return;
            if (signed.length === todo.length) {
              return this.writeRecords(target, signed, result => {
                if (!current()) return;
                if (result !== "ok") return done(result);
                return this.publishRecords(target, done);
              });
            }
            const item = todo[signed.length];
            const record = {
              nonce: this.randNonce(), clock: 1, supersedes: 0, deleted: false,
              [id]: item[id], body: item.body, date_added: item.date_added
            };
            if (kind === "comment") {
              record.post_uri = item.post_uri;
              if (item.reply_to != null) record.reply_to = item.reply_to;
            } else if (item.meta != null) record.meta = item.meta;
            return this.signRecord(target, record, result => {
              if (!current()) return;
              if (result.error) {
                Page.cmd("wrapperNotification", ["error", _("Could not sign older records.") + " " + result.error]);
                return done(result);
              }
              signed.push(result);
              return next();
            });
          };
          return next();
        });
      });
    }

    // Announce a hub in the user's data.json so other users can discover it
    // on the Hubs page. The announce lands on the default hub when the user
    // has a profile there (widest audience), otherwise on the user's active
    // hub. One entry per hub address: announcing again replaces the old one.
    announceHub(hub_address, title, description, cb, isCurrent) {
      if (!PostRemoval.allowed(hub_address)) {
        if (cb) cb({error: PostRemoval.message(PostRemoval.check(hub_address))});
        return;
      }
      if (cb == null) {
        cb = null;
      }
      var target = null;
      var ref, ref1, ref2;
      var default_hubs = ((ref = Page.site_info) != null ? (ref1 = ref.content) != null ? (ref2 = ref1.settings) != null ? ref2.default_hubs : void 0 : void 0 : void 0) || {};
      for (var address in default_hubs) {
        if (PostRemoval.allowed(address) && Page.user_hubs && Page.user_hubs[address]) {
          target = address;
          break;
        }
      }
      if (!target) {
        target = this.hub;
      }
      this.log("Announcing hub", hub_address, "on", target);
      if (!PostRemoval.allowed(target)) { if (cb) cb({error: PostRemoval.message(PostRemoval.check(target))}); return; }
      const stillCurrent = () => {
        if (!isCurrent || isCurrent()) return true;
        if (cb) cb({error: _("The account changed before the hub was announced.")});
        return false;
      };
      const readFailed = () => {
        if (cb) cb({error: _("Could not read your existing profile to announce the hub.")});
      };
      return this.getData(target, (data) => {
        if (!stillCurrent()) return;
        if (!PostRemoval.allowed(hub_address) || !PostRemoval.allowed(target)) {
          if (cb) cb({error: _("The hub is unavailable under the current removal policy.")});
          return;
        }
        if (data.hub_announce == null) data.hub_announce = [];
        if (!Array.isArray(data.hub_announce) ||
            data.hub_announce.some(entry => !entry || typeof entry.address !== "string")) return readFailed();
        var row = {
          "address": hub_address,
          "title": title,
          "description": description || "",
          "date_added": Time.timestamp()
        };
        var replaced = false;
        for (var i = 0; i < data.hub_announce.length; i++) {
          if (data.hub_announce[i].address === hub_address) {
            data.hub_announce[i] = row;
            replaced = true;
          }
        }
        if (!replaced) {
          data.hub_announce.push(row);
        }
        return this.save(data, target, null, cb, stillCurrent);
      }, readFailed);
    }

    checkContentJson(cb, isCurrent) {
      return Page.cmd("fileGet", [this.getPath(this.hub) + "/content.json", false], (res) => {
        if (isCurrent && !isCurrent()) return cb(false);
        let content_json;
        try { content_json = JSON.parse(res); }
        catch { return cb(false); }
        if (!content_json || typeof content_json !== "object" || Array.isArray(content_json)) return cb(false);
        if (content_json.optional) return cb("ok");
        content_json.optional = "(?!avatar).*jpg";
        return Page.cmd("fileWrite", [this.getPath(this.hub) + "/content.json", Text.fileEncode(content_json)], cb);
      });
    }

    fileWrite(file_name, content_base64, cb, isCurrent) {
      return this.checkContentJson((result) => {
        if (result !== "ok") return cb(result);
        if (isCurrent && !isCurrent()) return cb(false);
        return Page.cmd("fileWrite", [this.getPath(this.hub) + "/" + file_name, content_base64], cb);
      }, isCurrent);
    }

    post(body, meta, image_base64, cb, isCurrent) {
      // A new post is a fresh signed record. The node fills in `author` and the
      // derived immutable `post_id`, then signs it; savePost union-merges it
      // into posts.json (never overwriting other posts) and publishes.
      var record = {
        "nonce": this.randNonce(),
        "clock": Date.now(),
        "supersedes": 0,
        "deleted": false,
        "body": portableBody(body),
        "date_added": Time.timestamp()
      };
      if (meta) {
        record["meta"] = Text.jsonEncode(meta);
      }
      const target = this.recordTarget(this.hub, "posts.json");
      const current = () => this.hub === target.hub && this.recordCurrent(target) && (!isCurrent || isCurrent());
      return this.signRecord(target, record, signed => {
        if (signed.error || signed.post_id == null || !current()) {
          if (cb) cb(false);
          return;
        }
        var afterImage = (result) => {
          if (result !== "ok" || !current()) {
            if (cb) cb(false);
            return;
          }
          return this.savePost(signed, target, cb, null, current);
        };
        // The image is keyed by the node-derived post_id.
        if (image_base64) {
          return this.fileWrite(signed.post_id + ".jpg", image_base64, afterImage, current);
        }
        return afterImage("ok");
      });
    }

    followUser(hub, auth_address, user_name, cb) {
      this.download();
      return this.changeFollow({hub, auth_address, user_name}, true, cb);
    }

    unfollowUser(hub, auth_address, cb) {
      return this.changeFollow({hub, auth_address}, false, cb);
    }

    changeFollow(target, following, cb) {
      const current = () => Page.user === this;
      const failed = () => cb?.(false);
      return this.getData(this.hub, data => {
        if (!Array.isArray(data.follow)) return failed();
        resolveFollows(data.follow, follows => {
          if (!current() || !PostRemoval.allowed(target.hub)) return failed();
          const key = followKey(target);
          const done = result => {
            if (result === "ok") this.followed_users = follows;
            cb?.(result);
          };
          // A different device can change the file after the index was read.
          if (Boolean(follows[key]) === following) return done("ok");
          if (following) {
            const row = {...target, auth_address: followDirectory(target.auth_address),
              follow_id: data.next_follow_id, date_added: Time.timestamp()};
            data.next_follow_id += 1;
            data.follow.push(row);
            follows[key] = row;
            Page.needSite(target.hub);
          } else {
            data.follow = data.follow.filter(row => !row || followKey(row) !== key);
            delete follows[key];
          }
          this.save(data, this.hub, done, null, current);
        });
      }, failed);
    }

    handleFollowClick(e) {
      if (this.submitting_follow) return false;
      this.submitting_follow = true;
      if (!this.isFollowed()) {
        Page.user.followUser(this.hub, this.auth_address, this.row.user_name, (res) => {
          this.submitting_follow = false;
          return Page.projector.scheduleRender();
        });
      } else {
        Page.user.unfollowUser(this.hub, this.auth_address, (res) => {
          this.submitting_follow = false;
          return Page.projector.scheduleRender();
        });
      }
      return false;
    }

    download() {
      if (!Page.merged_sites[this.hub]) {
        return Page.cmd("mergerSiteAdd", this.hub, () => {
          return Page.updateSiteInfo();
        });
      }
    }

    handleMuteClick(e) {
      Page.cmd("muteAdd", [this.auth_address, this.row.cert_user_id, "Muted from [page](/" + Page.address + "/?" + Page.history_state.url + ")"]);
      return false;
    }

    // Clicks anywhere on a grid card open the profile. Nested links (follow
    // button, avatar, name) handle themselves; the click still bubbles here,
    // so skip anything that came from an anchor.
    handleCardClick(e) {
      if (e.target && e.target.closest && e.target.closest("a")) {
        return true;
      }
      return Page.navigate(this.getLink());
    }

    renderFollowButton(link, followed) {
      const title = followed ? _("Unfollow") : _("Follow");
      return h("a.button.button-follow", {
        href: link,
        onclick: this.handleFollowClick,
        title,
        "aria-label": title,
        classes: {loading: this.submitting_follow}
      }, followed ? "✓" : "+");
    }

    // Compact centered card for the Users page grid. list_type is the
    // UserList type ("active", "suggested", ...) the card is rendered in.
    renderGridCard(list_type) {
      if (!PostRemoval.allowed(this.hub)) return null;
      var intro, link, meta, name;
      link = this.getLink();
      const followed = this.isFollowed();
      name = this.getDisplayName();
      // The "active" query counts the user's posts from the last 7 days; the
      // other user list queries have no date_added column (json table), so
      // only show Time.since for a real timestamp (follower lists have one).
      if (list_type === "active" && this.row.posts) {
        meta = this.row.posts + " " + _("posts this week");
      } else if (typeof this.row.date_added === "number" && isFinite(this.row.date_added)) {
        meta = Time.since(this.row.date_added);
      } else {
        meta = null;
      }
      intro = this.getDisplayIntro();
      return h("div.user.card.grid", {
        key: this.hub + "/" + this.auth_address,
        classes: {
          followed,
          notseeding: !this.isSeeding()
        },
        onclick: this.handleCardClick
      }, [
        this.renderFollowButton(link, followed), this.renderAvatar({
          href: link,
          onclick: Page.handleLinkClick
        }, 56), h("a.name.link", {
          href: link,
          onclick: Page.handleLinkClick
        }, name), meta ? h("div.meta", meta) : void 0,
        this.row.followed_by ? h("div.intro.followedby", [
          _("Followed by") + " ", h("a.name.link", {
            href: "?ProfileName/" + this.row.followed_by,
            onclick: Page.handleLinkClick
          }, this.row.followed_by)
        ]) : intro ? h("div.intro", intro) : void 0
      ]);
    }

    renderList(type, list_type) {
      if (!PostRemoval.allowed(this.hub)) return null;
      var followed, link, seeding;
      if (type == null) {
        type = "normal";
      }
      if (list_type == null) {
        list_type = null;
      }
      if (type === "grid") {
        return this.renderGridCard(list_type);
      }
      link = this.getLink();
      followed = this.isFollowed();
      seeding = this.isSeeding();
      return h("div.user", {
        key: this.hub + "/" + this.auth_address,
        classes: {
          followed: followed,
          notseeding: !seeding
        },
        enterAnimation: Animation.slideDown,
        exitAnimation: Animation.slideUp
      }, [
        this.renderFollowButton(link, followed), h("a", {
          href: link,
          onclick: Page.handleLinkClick
        }, this.renderAvatar()), h("div.nameline", [
          h("a.name.link", {
            href: link,
            onclick: Page.handleLinkClick
          }, this.getDisplayName())
        ]), this.row.followed_by ? h("div.intro.followedby", [
          _("Followed by") + " ", h("a.name.link", {
            href: "?ProfileName/" + this.row.followed_by,
            onclick: Page.handleLinkClick
          }, this.row.followed_by)
        ]) : h("div.intro", this.getDisplayIntro())
      ]);
    }

    resolveXidName(name, cb) {
      if (cb == null) {
        cb = null;
      }
      return Page.cmd("xidResolveName", [name], (result) => {
        if (result != null ? result.address : void 0) {
          return typeof cb === "function" ? cb(result.address) : void 0;
        } else {
          return typeof cb === "function" ? cb(false) : void 0;
        }
      });
    }

    resolveMyXidName(cb) {
      if (cb == null) {
        cb = null;
      }
      if (!this.auth_address) {
        if (typeof cb === "function") {
          cb(false);
        }
        return;
      }
      return Page.cmd("xidResolve", [this.auth_address], (result) => {
        if (result != null ? result.name : void 0) {
          return typeof cb === "function" ? cb(result.name) : void 0;
        } else {
          return typeof cb === "function" ? cb(false) : void 0;
        }
      });
    }

    triggerCertXid() {
      Page.cmd("certXid", {}, (res) => {
        return this.log("certXid result", res);
      });
      return false;
    }
  }

  Object.assign(User.prototype, LogMixin);
  window.User = User;

})();
